import { angleDelta, approach, clamp } from '../core/math.js';
import { hypot } from './enforcer-nav.js';

/** Top pursuit speed by trace level (m/s). A sports car (59) always gets away, a hatchback (39) has to use its corners. */
const CRUISE = [ 12, 20, 26, 29, 31, 33 ];
const CORNER = 9.2, BRAKE = 9.5;
const STOP_AT = 12;

const point = { x: 0, z: 0 }, muzzle = { x: 0, y: 0, z: 0 }, dir = { x: 0, y: 0, z: 0 };
const feeler = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
const feelerOpts = { vehicles: false, characters: false, ground: false, water: true, out: feeler };
const eye = { x: 0, y: 0.8, z: 0 };

/**
 * Patrol SUV with a crew. On the road network it follows the intersection distance field (PursuitNav), always in its own right
 * lane; close to a visible player it steers freely: ram and block a vehicle, or stop at a distance and let the crew out.
 */
export class Suv {

	constructor( P, vehicle ) {

		this.P = P; this.game = P.game; this.v = vehicle;
		this.kind = 'suv';
		this.c = null;
		/** Guard units that came with it. */
		this.crew = [];
		this.leaving = false;
		/** Part of a roadblock: never drives. */
		this.fixed = false;
		this.mode = 'drive'; // drive | parked
		/** 0 rams from behind, 1 tries to get in front. */
		this.role = 0;
		this.dist = 999; this.sees = false;
		/** Time since the last update(), see enforcers.js. */
		this.lag = P.units.length % 2 / 60;
		this.thinkT = 0; this.waitT = 0; this.stopT = 0; this.free = false; this.arrived = false;
		/** Current road leg: edge being driven and the intersection it leads to; -1 = none. */
		this.edge = - 1; this.to = - 1; this.next = - 1; this.nextEdge = - 1; this.final = false;
		this.shift = 0; this.shiftTo = 0; this.blockedSpeed = Infinity; this.bias = 0;
		this.stuckT = 0; this.reverseT = 0; this.reverseSteer = 0; this.fails = 0; this.goodT = 0; this.turnT = 0;
		this.fireT = 1; this.burst = 0;
		this._dx = 0; this._dz = 1; this._desired = 0;
		this._scan = ( o ) => this.scan( o );

	}

	/** Out of play: wreck, stolen or removed. */
	get gone() { return this.v.removed || this.v.destroyed || this.v.owner !== 'enforcer'; }
	get x() { return this.v.x; }
	get z() { return this.v.z; }

	/** A crew member took a seat again. */
	boarded() { this.waitT = 1.6; }

	update( dt ) {

		const { P, v } = this, k = v.controls;
		this.dist = hypot( P.tx - v.x, P.tz - v.z );
		if ( ! v.driver || this.fixed ) {

			this.mode = 'parked';
			k.throttle = 0; k.steer = 0; k.brake = 1; k.handbrake = true;
			if ( ! v.driver && ! this.fixed && v.occupants[ 1 ] && ! v.occupants[ 1 ].dead ) this.shuffle();
			this.sees = false;
			return;

		}

		if ( this.mode === 'parked' ) { // somebody is back at the wheel, give the partner a moment

			if ( ( this.waitT -= dt ) > 0 && ! v.occupants[ 1 ] && this.crew.length > 1 ) return;
			this.mode = 'drive'; this.edge = - 1; this.stopT = 0;

		}

		if ( ( this.thinkT -= dt ) <= 0 ) { this.thinkT = 0.18; this.think(); }
		k.handbrake = false;
		if ( this.reverseT > 0 ) {

			this.reverseT -= dt;
			k.throttle = - 1; k.brake = 0; k.steer = this.reverseSteer;
			if ( this.reverseT <= 0 ) { this.edge = - 1; this.thinkT = 0; }
			return;

		}

		this.shift = approach( this.shift, this.shiftTo, 5 * dt );
		if ( this.free ) this.chase( dt ); else this.route();
		this.steer( dt );
		this.gunner( dt );

	}

	/** The passenger takes the wheel when the driver is gone. */
	shuffle() {

		const c = this.v.occupants[ 1 ];
		if ( this.v.velocity > 3 ) return;
		c.leaveVehicle(); c.enterVehicle( this.v, 0 );

	}

	// ---- decisions, about 6 times a second -------------------------------------------------------------------

	think() {

		const { P, v, game } = this, { physics } = game;
		eye.x = v.x; eye.y = 1.5; eye.z = v.z;
		this.sees = P.alive && this.dist < 80 && physics.lineOfSight( eye, P.targetEye );
		this.free = ! this.leaving && P.alive && P.knownAge < 0.8 && this.dist < 70 && P.road !== 'alley' && ( P.road !== null || this.dist < 40 ) && P.clearPath( v.x, v.z, P.tx, P.tz );
		if ( ! this.free ) this.plan();

		// something in the lane ahead: move over, or slow down behind it
		this.shiftTo = 0; this.blockedSpeed = Infinity;
		if ( v.speed > 2 ) physics.queryEntities( v.x + v.sin * 9, v.z + v.cos * 9, 10 + v.speed * 0.6, this._scan, 'vehicle' );
		// feelers keep the free pursuit out of walls, trees and the lake
		this.bias = 0;
		if ( this.free && v.speed > 3 ) for ( let s = - 1; s <= 1; s += 2 ) {

			const h = v.heading + s * 0.3, reach = 5 + v.speed * 0.42;
			eye.x = v.x + v.sin * 2; eye.y = 0.25; eye.z = v.z + v.cos * 2;
			dir.x = Math.sin( h ); dir.y = 0; dir.z = Math.cos( h );
			const hit = physics.raycast( eye, dir, reach, feelerOpts );
			// heading grows to the left, steering is positive to the right
			if ( hit && ! hit.collider?.breakable ) this.bias += s * 0.9 * ( 1 - hit.distance / reach );

		}

		// the crew gets out next to a player who is on foot or stands still
		const near = this.free ? this.dist < STOP_AT + 6 : this.arrived && this.dist < 60;
		const slow = ! P.v || P.tspeed < 1.5;
		if ( ! this.leaving && near && slow && P.knownAge < 3 && v.velocity < 2.5 ) this.stopT += 0.18; else this.stopT = Math.max( 0, this.stopT - 0.09 );
		if ( this.stopT > ( P.v ? 1.6 : 0.3 ) ) this.dismount();

	}

	scan( o ) {

		const v = this.v;
		if ( o === v || o === this.P.v ) return;
		const dx = o.x - v.x, dz = o.z - v.z, along = dx * this._dx + dz * this._dz, side = - dx * this._dz + dz * this._dx; // + = right
		const reach = 7 + v.speed * 0.95;
		if ( along < 2 || along > reach || Math.abs( side ) > 2.3 ) return;
		const os = o.vx * this._dx + o.vz * this._dz;
		if ( os > v.speed + 1 ) return;
		this.shiftTo = side > 0 ? - 3.1 : 3.1;
		if ( along < reach * 0.45 ) this.blockedSpeed = Math.min( this.blockedSpeed, Math.max( 7, os + 7 ) );

	}

	/** Picks the leg to drive: this.edge / this.to and the one after it. */
	plan() {

		const { P, v, game } = this, { nav } = P, { net } = nav, road = game.world.city.roadAt( v.x, v.z );
		const wander = this.leaving || ( P.knownAge > 2.5 && this.arrived );
		let edge = - 1;
		if ( road?.type === 'edge' ) edge = road.ref.id;
		else if ( road?.type === 'inter' ) {

			// inside an intersection: commit to the exit once. `to` has to be the far end of that road: on the player's own road (`final`) it is not kept up.
			const c = this.edge >= 0 ? net.edges[ this.edge ] : null;
			if ( c !== null && ( c.a === road.ref.id && this.to === c.b || c.b === road.ref.id && this.to === c.a ) ) { this.follow( wander ); return; }
			const e = this.exit( road.ref.id, - 1, wander );
			if ( e >= 0 ) { this.edge = e; const q = net.edges[ e ]; this.to = q.a === road.ref.id ? q.b : q.a; this.follow( wander ); }
			return;

		}

		if ( edge < 0 ) { this.edge = - 1; return; } // off the road: route() heads for the nearest lane
		const q = net.edges[ edge ];
		if ( ! wander && edge === nav.goal.edge ) { this.edge = edge; this.final = true; return; }
		this.final = false;
		if ( wander && this.edge === edge && this.to >= 0 ) { this.follow( wander ); return; }
		// turning round costs time, more at speed
		const A = net.intersections[ q.a ], B = net.intersections[ q.b ];
		const ax = q.axis === 'z' ? 0 : - 1, az = q.axis === 'z' ? - 1 : 0, f = v.sin * ax + v.cos * az;
		const turn = 18 + Math.max( 0, v.speed ) * 2.2, far = this.leaving ? - 1 : 1;
		const ca = ( hypot( A.x - v.x, A.z - v.z ) + Math.min( 5000, nav.roadField[ q.a ] ) ) * far + ( f < - 0.2 ? turn : 0 );
		const cb = ( hypot( B.x - v.x, B.z - v.z ) + Math.min( 5000, nav.roadField[ q.b ] ) ) * far + ( f > 0.2 ? turn : 0 );
		this.edge = edge; this.to = ca <= cb ? q.a : q.b;
		this.follow( wander );

	}

	follow( wander ) {

		const e = this.exit( this.to, this.edge, wander, this.nextEdge );
		this.nextEdge = e;
		this.final = false;

	}

	/** Best edge out of intersection `i` (not back along `from` unless it is a dead end). */
	exit( i, from, wander, keep = - 1 ) {

		const { P, v, game } = this, { nav } = P, { net } = nav, n = net.intersections[ i ];
		if ( ! wander && ( n.edges[ 0 ] === nav.goal.edge || n.edges[ 1 ] === nav.goal.edge || n.edges[ 2 ] === nav.goal.edge || n.edges[ 3 ] === nav.goal.edge ) ) return nav.goal.edge;
		let best = - 1, bd = Infinity;
		for ( let d = 0; d < 4; d ++ ) {

			const id = n.edges[ d ];
			if ( id < 0 || id === from ) continue;
			if ( wander && id === keep ) return keep;
			const q = net.edges[ id ], o = q.a === i ? q.b : q.a, O = net.intersections[ o ];
			let c;
			if ( this.leaving ) c = - hypot( O.x - P.tx, O.z - P.tz ) + game.rng.next() * 40;
			else if ( wander ) c = Math.max( 0, hypot( O.x - P.kx, O.z - P.kz ) - 110 ) * 5 + game.rng.next() * 100;
			else c = q.length + nav.roadField[ o ];
			if ( from < 0 && ! wander ) c += ( 1 - ( v.sin * Math.sign( O.x - n.x ) * ( q.axis === 'x' ? 1 : 0 ) + v.cos * Math.sign( O.z - n.z ) * ( q.axis === 'z' ? 1 : 0 ) ) ) * 12;
			if ( c < bd ) { bd = c; best = id; }

		}

		return best >= 0 ? best : from;

	}

	// ---- where to steer: sets _dx/_dz (direction to the look-ahead point) and _desired speed ----------------------

	route() {

		const { P, v } = this, { nav } = P, { net } = nav, cruise = this.leaving ? 10 : P.knownAge > 6 && this.arrived ? 13 : CRUISE[ P.level ];
		const look = clamp( 5 + v.velocity * 0.55, 6, 20 );
		if ( this.edge < 0 ) { // off the network: back to the nearest road

			// preferably a lane that runs the way the car already points, so it does not have to turn on the pavement
			ONWARD.heading = v.heading;
			const { city } = this.game.world, l = city.nearestLane( v.x, v.z, ONWARD ) ?? city.nearestLane( v.x, v.z, OFFROAD );
			if ( l ) this.towards( l.x + Math.sin( l.heading ) * 9, l.z + Math.cos( l.heading ) * 9, 8 );
			return;

		}

		const q = net.edges[ this.edge ], z = q.axis === 'z', half = q.half;
		if ( this.final ) {

			const g = z ? nav.goal.z - v.z : nav.goal.x - v.x, s = g < 0 ? - 1 : 1, d = Math.abs( g );
			if ( d < 9 ) this.arrived = true;
			this.along( q, z ? v.z : v.x, s, Math.min( look, Math.max( 5, d ) ), 0 );
			this.towards( point.x, point.z, d < 7 ? 0 : Math.min( cruise, 4 + d * 0.75 ) );
			return;

		}

		const n = net.intersections[ this.to ], s = Math.sign( z ? n.z - ( q.z0 + q.z1 ) / 2 : n.x - ( q.x0 + q.x1 ) / 2 ) || 1;
		const pos = z ? v.z : v.x, end = z ? n.z : n.x;
		const e2 = this.nextEdge >= 0 && this.nextEdge !== this.edge ? net.edges[ this.nextEdge ] : null, turning = e2 !== null && e2.axis !== q.axis;
		if ( hypot( P.kx - v.x, P.kz - v.z ) > 70 ) this.arrived = false;
		let vmax = cruise;
		if ( ! turning ) this.along( q, pos, s, look, 0 );
		else {

			const m = net.intersections[ e2.a === this.to ? e2.b : e2.a ], s2 = Math.sign( e2.axis === 'z' ? m.z - n.z : m.x - n.x ), off2 = lane( e2.half );
			// corner = crossing of the two lane lines; the lateral position on the second leg is fixed by its right-hand side
			const corner = ( z ? n.z : n.x ) + ( z ? s2 * off2 : - s2 * off2 ), d = ( corner - pos ) * s;
			vmax = Math.min( vmax, Math.sqrt( CORNER * CORNER + 2 * BRAKE * Math.max( 0, d - 5 ) ) );
			if ( d > look ) this.along( q, pos, s, look, 0 );
			else {

				const over = look - Math.max( d, 0 );
				if ( z ) { point.z = corner; point.x = n.x + s2 * Math.max( over, d < 2 ? half : 0 ); } else { point.x = corner; point.z = n.z + s2 * Math.max( over, d < 2 ? half : 0 ); }

			}

		}

		// dead end (cannot happen on the ring, but a superblock border may turn back)
		if ( e2 === null && ( end - pos ) * s < 12 ) vmax = 5;
		this.towards( point.x, point.z, vmax );

	}

	/** Point on the right-hand lane of an edge, `ahead` metres further in direction s; the overtaking shift stays on the carriageway. */
	along( q, pos, s, ahead ) {

		const lat = clamp( lane( q.half ) + this.shift, - q.half + 1.4, q.half - 1.3 );
		if ( q.axis === 'z' ) { point.x = q.x0 - s * lat; point.z = pos + s * ahead; } else { point.x = pos + s * ahead; point.z = q.z0 + s * lat; }

	}

	towards( x, z, speed ) {

		const v = this.v, dx = x - v.x, dz = z - v.z, d = hypot( dx, dz ) || 1;
		this._dx = dx / d; this._dz = dz / d; this._desired = speed;

	}

	/** The player is right there. */
	chase( dt ) {

		const { P, v } = this, max = CRUISE[ P.level ];
		if ( ! P.v ) {

			// stop beside the player rather than on top of him
			this.towards( P.tx, P.tz, clamp( ( this.dist - STOP_AT ) * 0.95, 0, max * 0.75 ) );
			return;

		}

		const t = P.v, tv = Math.max( P.tspeed, 0.01 ), ux = tv > 2 ? P.tvx / tv : t.sin, uz = tv > 2 ? P.tvz / tv : t.cos;
		const along = ( v.x - P.tx ) * ux + ( v.z - P.tz ) * uz; // > 0: ahead of the player
		if ( tv < 1.5 ) { // cornered or parked: box in and get out

			this.towards( P.tx, P.tz, clamp( ( this.dist - 7 ) * 1.1, 0, 16 ) );
			return;

		}

		if ( this.role === 1 && this.dist < 45 ) {

			// overtake on the free side, then close the door
			if ( along < 5 ) { const s = ( v.x - P.tx ) * - uz + ( v.z - P.tz ) * ux >= 0 ? 1 : - 1; this.towards( P.tx + ux * ( 9 + tv * 0.7 ) - uz * s * 3.1, P.tz + uz * ( 9 + tv * 0.7 ) + ux * s * 3.1, Math.min( max + 3, tv + 9 ) ); } else this.towards( P.tx + ux * ( along + 9 ), P.tz + uz * ( along + 9 ), Math.max( 3, tv * 0.62 ) );
			return;

		}

		const lead = clamp( this.dist / 30, 0, 1 ) * 0.7;
		this.towards( P.tx + P.tvx * lead + ( - this._dz ) * this.shift, P.tz + P.tvz * lead + this._dx * this.shift, Math.min( max, tv + clamp( this.dist * 0.55, 4 + P.level, 16 ) ) );

	}

	// ---- controls ----------------------------------------------------------------------------------------------

	steer( dt ) {

		const v = this.v, k = v.controls, err = angleDelta( v.heading, Math.atan2( this._dx, this._dz ) );
		let want = Math.min( this._desired, this.blockedSpeed );
		const wants = want > 2.5;
		if ( ( this.turnT -= dt ) <= 0 && Math.abs( err ) > 1.9 && v.velocity < 7 && wants ) { // target behind: back up once, then swing round forwards

			this.reverseT = 1.1; this.turnT = 2.6; this.reverseSteer = err > 0 ? 1 : - 1;
			return;

		}

		if ( Math.abs( err ) > 0.5 ) want = Math.min( want, Math.max( 5, 15 - Math.abs( err ) * 8 ) );
		k.steer = clamp( - err * 2.3 + this.bias, - 1, 1 );
		const dv = want - v.speed;
		k.throttle = dv > 0 ? clamp( dv * 0.5, 0, 1 ) : 0;
		k.brake = dv < - 1 ? clamp( - dv * 0.22, 0, 1 ) : want === 0 ? 1 : 0;

		if ( wants && Math.abs( v.speed ) < 0.9 ) {

			if ( ( this.stuckT += dt ) > 1.1 ) {

				this.stuckT = 0; this.goodT = 0; this.fails ++;
				this.reverseT = 0.9 + this.fails * 0.25;
				this.reverseSteer = this.fails % 2 ? ( err > 0 ? 1 : - 1 ) : ( err > 0 ? - 1 : 1 );
				if ( this.fails >= 3 && ! this.leaving && this.dist < 55 && this.P.knownAge < 4 ) this.dismount();

			}

		} else this.stuckT = Math.max( 0, this.stuckT - dt );
		if ( v.speed > 6 && ( this.goodT += dt ) > 3 ) { this.goodT = 0; this.fails = 0; }

	}

	dismount() {

		const { v } = this;
		this.stopT = 0;
		if ( v.velocity > 4 ) return;
		for ( const u of this.crew ) if ( ! u.gone && u.c.vehicle === v ) { u.c.leaveVehicle(); u.node = - 1; u.fireT = 0.8; }

	}

	/** The passenger shoots out of the window at level 3+. */
	gunner( dt ) {

		const { P, v, game } = this, c = v.occupants[ 1 ];
		this.fireT -= dt;
		if ( ! c || c.dead || P.level < 3 || this.fireT > 0 || ! this.sees || this.dist > 34 || ! P.mayShoot ) return;
		const side = ( P.tx - v.x ) * - v.cos + ( P.tz - v.z ) * v.sin; // + = right
		v.localToWorld( side > 0 ? - 1.1 : 1.1, 0.4, point );
		muzzle.x = point.x; muzzle.y = 1.3; muzzle.z = point.z;
		const dx = P.tx - muzzle.x, dy = P.targetEye.y - 0.2 - 1.3, dz = P.tz - muzzle.z, l = hypot( dx, dy, dz ) || 1;
		dir.x = dx / l; dir.y = dy / l; dir.z = dz / l;
		if ( this.burst <= 0 ) this.burst = game.rng.int( 2, 5 );
		game.systems.combat.fire( c, P.level > 3 ? 'smg' : 'pistol', muzzle, dir, 0.06 * ( 1 + this.dist / 25 ) * ( 1 + hypot( v.vx - P.tvx, v.vz - P.tvz ) / 12 ) * ( 1 + P.tspeed / 20 ) );
		this.fireT = -- this.burst > 0 ? 0.17 : game.rng.range( 1.4, 2.6 );

	}

}

/** Lateral offset of the lane a patrol car uses, by road half width. */
const lane = ( half ) => half > 7 ? 3.4 : 1.8;
const OFFROAD = { max: 200 }, ONWARD = { max: 32, heading: 0 };
