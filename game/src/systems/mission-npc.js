import { angleDelta, clamp } from '../core/math.js';

/** Stands at a post and looks at the player who comes close. */
export function postController( game, x, z, heading ) {

	return { think( c ) {

		const dx = x - c.x, dz = z - c.z, d2 = dx * dx + dz * dz;
		if ( d2 > 0.25 ) { c.face( null ); c.setMove( dx, dz, 1.6 ); return; }
		c.stop();
		const px = game.player.x - c.x, pz = game.player.z - c.z;
		c.face( px * px + pz * pz < 64 ? Math.atan2( px, pz ) : heading );

	} };

}

/** Walks away from the player (or towards a heading) at a steady pace. */
export function leaveController( game, speed = 1.7, run = false ) {

	let h = null;
	return { think( c, dt ) {

		if ( h === null ) h = run ? Math.atan2( c.x - game.player.x, c.z - game.player.z ) : c.heading;
		if ( c.moveSpeed < speed * 0.3 ) h += dt * 2.5; // slide along whatever blocks the way
		c.face( null );
		c.setMove( Math.sin( h ), Math.cos( h ), speed );

	} };

}

/**
 * Someone who travels with the player: walks to the vehicle when it stops close by, takes a free seat, follows on foot
 * otherwise. `mode`: 'wait' (stays put until the player is within `reach`), 'follow' or 'out' (done, does nothing).
 */
export class Companion {

	/** opts: { seat: first seat index to try, reach, only: vehicle or null = the player's } */
	constructor( game, character, { seat = 1, reach = 11, only = null } = {} ) {

		this.game = game; this.character = character; this.seat = seat; this.reach = reach; this.only = only;
		this.mode = 'wait'; this._walk = 0; this._p = { x: 0, z: 0 };
		character.controller = this;

	}

	get riding() { return this.character.vehicle !== null; }

	think( c, dt ) {

		const pl = this.game.player, pv = pl.vehicle;
		if ( c.vehicle ) {

			const v = c.vehicle;
			if ( this.mode === 'out' ) return;
			if ( v.destroyed || ( this.only === null && pv !== v && ( pl.x - v.x ) ** 2 + ( pl.z - v.z ) ** 2 > 100 && v.velocity < 2 ) ) { c.leaveVehicle(); this.mode = 'follow'; }
			return;

		}

		if ( this.mode === 'out' ) { c.stop(); return; }
		const v = this.only ?? pv, d2 = v ? ( v.x - c.x ) ** 2 + ( v.z - c.z ) ** 2 : 0;
		const seat = v && ! v.destroyed ? v.freeSeat( this.seat ) : - 1;
		if ( v && pv === v && seat > 0 && v.velocity < 1.8 && d2 < this.reach * this.reach ) {

			const door = v.def.doors[ seat ], p = v.localToWorld( door.x, door.z, this._p ), q = d2 < 2.4 * 2.4;
			const dx = p.x - c.x, dz = p.z - c.z;
			this._walk += dt;
			if ( dx * dx + dz * dz < 0.8 || ( q && this._walk > 2.5 ) || this._walk > 8 ) { this._walk = 0; c.face( null ); c.enterVehicle( v, seat ); if ( this.mode === 'wait' ) this.mode = 'follow'; return; }
			c.face( null ); c.setMove( dx, dz, 3.2 );
			return;

		}

		this._walk = 0;
		if ( this.mode === 'follow' && this.only === null ) {

			const dx = pl.x - c.x, dz = pl.z - c.z, d = Math.hypot( dx, dz );
			if ( d > 45 && ! pv ) { const n = this.game.world.city.nearestWalkNode( pl.x - Math.sin( pl.heading ) * 14, pl.z - Math.cos( pl.heading ) * 14, 60 ); if ( n ) c.teleport( n.x, n.z ); }
			c.face( null );
			if ( d > 2.6 ) c.setMove( dx, dz, d > 7 ? 6.4 : 3.4 ); else c.stop();

		} else c.stop();

	}

}

const FLEE = 1, _s = { x: 0, z: 0, heading: 0 };

/**
 * Drives a vehicle along the lane graph, at junctions preferring the way that leads away from the player.
 * Set as `vehicle.controller`. `pace` = cruising speed in m/s (changed from outside at will).
 */
export class LaneDriver {

	constructor( game, vehicle, { pace = 13 } = {} ) {

		this.game = game; this.pace = pace; this.vehicle = vehicle;
		this.route = []; this.s = 0;
		this._stuck = 0; this._reverse = 0; this._dodge = 0; this._want = 0;
		this._look = ( o ) => this._obstacle( o );
		this._snap();

	}

	_snap() {

		const v = this.vehicle, l = this.game.world.city.nearestLane( v.x, v.z, { heading: v.heading, max: 60 } ) ?? this.game.world.city.nearestLane( v.x, v.z, { max: 200 } );
		this.route.length = 0; this.route.push( l.lane ); this.s = l.s;
		this._extend();

	}

	/** Keeps the current lane plus the next connector and road planned. */
	_extend() {

		const { city } = this.game.world, p = this.game.player;
		while ( this.route.length < 4 ) {

			const last = this.route[ this.route.length - 1 ];
			let best = null, bs = - Infinity;
			for ( const id of last.next ) {

				const l = city.lane( id );
				if ( l.scooterOnly ) continue;
				const far = l.kind === 'connector' && l.next.length ? city.lane( l.next[ 0 ] ) : l, n = far.points.length;
				const ex = far.points[ n - 2 ], ez = far.points[ n - 1 ];
				// the outer ring has fewer ways out
				const score = Math.hypot( ex - p.x, ez - p.z ) * FLEE + this.game.rng.range( 0, 70 ) - ( Math.max( Math.abs( ex ), Math.abs( ez ) ) > 540 ? 60 : 0 ) + ( l.turn === 'straight' ? 25 : 0 );
				if ( score > bs ) { bs = score; best = l; }

			}

			if ( ! best ) return;
			this.route.push( best );

		}

	}

	/** Lane point `ahead` metres in front, across lane borders, into _s. */
	_point( ahead ) {

		let s = this.s + ahead, k = 0;
		while ( k < this.route.length - 1 && s > this.route[ k ].length ) { s -= this.route[ k ].length; k ++; }
		return this.game.world.city.sampleLane( this.route[ k ], Math.min( s, this.route[ k ].length ), _s );

	}

	_obstacle( o ) {

		const v = this.vehicle;
		if ( o === v || o.velocity > this.pace ) return;
		const dx = o.x - v.x, dz = o.z - v.z, f = dx * v.sin + dz * v.cos, side = dx * v.cos - dz * v.sin; // side > 0: on the left
		if ( f > 1 && f < 17 && Math.abs( side ) < 2.3 ) this._want = side > 0 ? - 3 : 3;

	}

	drive( v, dt ) {

		const c = v.controls;
		if ( this._reverse > 0 ) { this._reverse -= dt; c.throttle = - 1; c.brake = 0; c.steer = this._side; if ( this._reverse <= 0 ) this._snap(); return; }

		// progress along the lane: the projection of the vehicle on it
		this._point( 0 );
		const along = ( v.x - _s.x ) * Math.sin( _s.heading ) + ( v.z - _s.z ) * Math.cos( _s.heading );
		const off = Math.abs( ( v.x - _s.x ) * Math.cos( _s.heading ) - ( v.z - _s.z ) * Math.sin( _s.heading ) );
		this.s += clamp( along, - 1, 4 );
		while ( this.s > this.route[ 0 ].length && this.route.length > 1 ) { this.s -= this.route[ 0 ].length; this.route.shift(); this._extend(); }
		if ( off > 14 ) this._snap();

		this._want = 0;
		this.game.physics.queryEntities( v.x, v.z, 18, this._look, 'vehicle' );
		this._dodge += clamp( this._want - this._dodge, - 5 * dt, 5 * dt );

		// brake for turns
		let limit = this.pace, dist = - this.s;
		for ( let k = 0; k < this.route.length; k ++ ) {

			const l = this.route[ k ];
			if ( l.kind === 'connector' && l.turn !== 'straight' ) { limit = Math.min( limit, Math.sqrt( 49 + 2 * 5.5 * Math.max( 0, dist ) ) ); break; }
			dist += l.length;

		}

		const p = this._point( 5 + v.velocity * 0.5 );
		const tx = p.x + Math.cos( p.heading ) * this._dodge, tz = p.z - Math.sin( p.heading ) * this._dodge;
		const turn = angleDelta( v.heading, Math.atan2( tx - v.x, tz - v.z ) );
		c.steer = clamp( - turn * 2.2, - 1, 1 );
		c.handbrake = false; c.brake = 0;
		c.throttle = clamp( ( limit - v.speed ) * 0.6, - 1, 1 );

		if ( v.velocity < 0.9 ) { if ( ( this._stuck += dt ) > 1.4 ) { this._stuck = 0; this._reverse = 1.1; this._side = turn > 0 ? 1 : - 1; } } else this._stuck = 0;

	}

}
