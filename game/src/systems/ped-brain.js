import { clamp } from '../core/math.js';
import { redLeft } from './ambient-util.js';
import { holdPose } from './ambient-poses.js';

/** Steps between two looks around. The time in between costs almost nothing. */
export const THINK_EVERY = 8;
const RADIUS = 0.26;

/** What the callbacks look at: a point with a radius, and the seconds until the nearest danger. In an object, so that the numbers stay off the heap. */
const _at = { x: NaN, z: NaN, r: NaN, t: NaN };
let _c = null, _blocked = false, _danger = null, _dangerSide = 0, _weaver = null, _busy = false;

function staticHit( s ) {

	if ( s.kind === 'water' ) { _blocked = true; return true; }
	let dx = _at.x - s.x, dz = _at.z - s.z;
	if ( s.shape === 'box' ) {

		const lx = Math.abs( dx * s.cos - dz * s.sin ) - s.hx, lz = Math.abs( dx * s.sin + dz * s.cos ) - s.hz;
		if ( lx > _at.r || lz > _at.r ) return;

	} else if ( dx * dx + dz * dz > ( _at.r + s.r ) ** 2 ) return;
	_blocked = true;
	return true;

}

function personHit( e ) { if ( e !== _c && ! e.dead && ( e.x - _at.x ) ** 2 + ( e.z - _at.z ) ** 2 < ( _at.r + e.radius ) ** 2 && e.moveSpeed < 0.6 ) { _blocked = true; return true; } }

function carHit( v ) { const dx = _at.x - v.x, dz = _at.z - v.z; if ( v.vx * v.vx + v.vz * v.vz < 10 && Math.abs( dx * v.cos - dz * v.sin ) < v.hx + _at.r && Math.abs( dx * v.sin + dz * v.cos ) < v.hz + _at.r ) { _blocked = true; return true; } }

/** Vehicles that will run somebody over: too fast to stop in time. */
function dangerTest( v ) {

	const vv = v.vx * v.vx + v.vz * v.vz;
	if ( vv < 9 ) return;
	const rx = _c.x - v.x, rz = _c.z - v.z, sp = Math.sqrt( vv );
	const along = ( rx * v.vx + rz * v.vz ) / sp, across = ( rz * v.vx - rx * v.vz ) / sp;
	const front = along - v.hz;
	if ( along < 0 || Math.abs( across ) > v.hx + 0.75 || front > sp * 1.15 ) return;
	const calm = v.owner === 'traffic' && v.controller && ! ( v.controller.panic > 0 );
	if ( calm && vv / ( 2 * Math.max( 0.2, front ) ) < 7 ) return; // it will manage to brake
	if ( front / sp < _at.t ) { _at.t = front / sp; _danger = v; _dangerSide = across >= 0 ? 1 : - 1; }

}

function weaverTest( e ) { if ( e.faction === 'weaver' && ! e.dead ) { _weaver = e; return true; } }

/** A car that reaches the crossing (point _at.x, _at.z) soon. */
function crossTest( v ) {

	const vv = v.vx * v.vx + v.vz * v.vz;
	if ( vv < 4 ) return;
	const rx = _at.x - v.x, rz = _at.z - v.z;
	if ( ( rx * v.vx + rz * v.vz ) > 0 && Math.abs( rz * v.vx - rx * v.vz ) < 5 * Math.sqrt( vv ) ) { _busy = true; return true; }

}

/**
 * One civilian on the sidewalk graph. States:
 *   walk (along the link from -> to)   wait (at the kerb)   spot (stands or sits at a stall, bus stop, bench)   idle (pause)
 *   flee   cower   dodge   down (knocked over)   stumble
 */
export class PedBrain {

	constructor( system, c ) {

		this.system = system; this.game = system.game; this.city = system.game.world.city;
		this.c = c;
		// numbers that may hold a fraction start as one, see entities/vehicle.js
		this.pace = this.nerve = this.lat = this.t = this.hurry = this.fx = this.fz = this.fear = this.detour = this.detourX = this.detourZ = this.cx = this.cz = this.check = this.waited = this.squeeze = NaN;
		const rng = this.game.rng;
		c.owner = 'ped'; c.controller = this; c.radius = RADIUS;
		this.pace = c.kind === 'char_ped_elder' ? rng.range( 0.85, 1.15 ) : rng.range( 1.15, 1.75 );
		this.nerve = rng.next();
		this.lat = rng.range( - 0.16, 0.16 );
		this.state = 'idle'; this.t = 0.5; this.hurry = 1;
		this.from = null; this.to = null; this.link = null; this.spot = null;
		this.fx = 0; this.fz = 0; this.fear = 0;
		this.detour = 0; this.detourX = 0; this.detourZ = 0;
		this.cx = c.x; this.cz = c.z; this.check = 0; this.tries = 0; this.waited = 0;
		this.squeeze = 0;

	}

	// ---- orders ------------------------------------------------------------------------------------------------

	/** Walks from node `a` to node `b` over `link`. */
	go( a, b, link ) { this.from = a; this.to = b; this.link = link; this.state = this.fear > 0 ? 'flee' : 'walk'; this.waited = 0; this.c.face( null ); }

	/** Back to the graph from wherever we are. */
	rejoin() {

		const c = this.c, n = this.city.nearestWalkNode( c.x, c.z, 90 );
		if ( ! n ) { this.idle( 5 ); return; }
		this.go( null, n, null );

	}

	idle( seconds, heading = null ) { this.state = 'idle'; this.t = seconds; this.c.stop(); this.c.face( heading ); }

	settle( spot ) {

		const c = this.c;
		this.spot = spot; spot.by = this;
		this.state = 'spot'; this.t = this.game.rng.range( 18, 60 ) * ( spot.vendor ? 6 : 1 );
		c.stop(); c.face( spot.heading );
		if ( spot.sit ) { c.noCollide = true; c.teleport( spot.x, spot.z, spot.heading ); holdPose( c, 'sit', 600 ); }

	}

	leaveSpot() {

		const s = this.spot, c = this.c;
		if ( ! s ) return;
		this.spot = null;
		if ( s.by === this ) s.by = null;
		if ( s.sit && this.state === 'spot' ) { c.noCollide = false; c.animator.stopShot( 0.3 ); c.x += Math.sin( s.heading ) * 0.55; c.z += Math.cos( s.heading ) * 0.55; }

	}

	/** Something frightening at (x, z). */
	scare( x, z, seconds, mayCower ) {

		const c = this.c;
		if ( c.dead || this.state === 'down' ) { this.fx = x; this.fz = z; this.fear = Math.max( this.fear, seconds ); return; }
		this.fx = x; this.fz = z;
		const fresh = this.fear <= 0;
		this.fear = Math.max( this.fear, seconds );
		if ( ! fresh ) return;
		this.leaveSpot();
		c.face( null );
		const d2 = ( c.x - x ) ** 2 + ( c.z - z ) ** 2;
		if ( mayCower && this.nerve < 0.28 && d2 < 24 * 24 && this.link?.kind !== 'cross' ) { this.state = 'cower'; this.t = 5 + this.nerve * 18; c.stop(); return; }
		this.runAway();

	}

	/** Continues on the current link in the direction away from the danger, or joins the graph. */
	runAway() {

		this.state = 'flee'; this.hurry = 1;
		if ( ! this.to ) { this.rejoin(); return; }
		if ( ! this.from ) return;
		const c = this.c, a = this.from, b = this.to;
		if ( ( a.x - c.x ) * ( this.fx - c.x ) + ( a.z - c.z ) * ( this.fz - c.z ) < ( b.x - c.x ) * ( this.fx - c.x ) + ( b.z - c.z ) * ( this.fz - c.z ) ) { this.from = b; this.to = a; }

	}

	/** Thrown over by a vehicle; gets up again and runs. */
	knock( x, z, hard ) {

		const c = this.c;
		if ( c.dead || this.state === 'down' ) return;
		this.leaveSpot();
		c.noCollide = false; c.stop(); c.face( null );
		this.fx = x; this.fz = z; this.fear = 9;
		if ( hard ) { this.state = 'down'; this.t = 2.6 + this.nerve; c.playOneShot( 'die', { fade: 0.08, speed: 1.3 } ); } else { this.state = 'stumble'; this.t = 0.55; c.playOneShot( 'hit', { fade: 0.05 } ); }

	}

	// ---- every step --------------------------------------------------------------------------------------------

	think( c, dt ) { if ( ( c.id + this.system.step ) % THINK_EVERY === 0 ) this.look( c, dt * THINK_EVERY ); }

	look( c, dt ) {

		if ( this.fear > 0 && this.state !== 'cower' && this.state !== 'down' ) { this.fear -= dt; if ( this.fear <= 0 && this.state === 'flee' ) { this.state = 'walk'; if ( ( c.x - this.fx ) ** 2 + ( c.z - this.fz ) ** 2 < 30 * 30 ) this.fear = 3, this.state = 'flee'; } }
		if ( this.state !== 'down' ) this._watch( c );

		switch ( this.state ) {

			case 'walk': case 'flee': this._walk( c, dt ); break;
			case 'wait': this._wait( c, dt ); break;
			case 'idle': if ( ( this.t -= dt ) <= 0 ) { if ( this.to ) { this.state = 'walk'; c.face( null ); } else this.rejoin(); } break;
			case 'spot':
				if ( this.spot.sit ) holdPose( c, 'sit', 600 );
				if ( this.spot.prop && ! this.spot.prop.alive ) this.t = 0;
				if ( ( this.t -= dt ) <= 0 ) { const n = this.spot.node; this.leaveSpot(); this.go( null, n, null ); }
				break;
			case 'cower':
				holdPose( c, 'cower', 20 );
				if ( ( this.t -= dt ) <= 0 ) { c.animator.stopShot( 0.3 ); this.runAway(); }
				break;
			case 'dodge': if ( ( this.t -= dt ) <= 0 ) { if ( this.to ) this.state = this.fear > 0 ? 'flee' : 'walk'; else this.rejoin(); } break;
			case 'stumble': if ( ( this.t -= dt ) <= 0 ) this.runAway(); break;
			case 'down':
				if ( ( this.t -= dt ) <= 0 ) { c.animator.stopShot( 0.45 ); this.state = 'stumble'; this.t = 0.6; }
				break;

		}

	}

	/** Danger from vehicles and Weavers. */
	_watch( c ) {

		_c = c; _danger = null; _at.t = 9;
		const mine = this.game.player.vehicle;
		this.game.physics.around( c, 22, dangerTest, 'vehicle' );
		if ( _danger ) {

			const v = _danger, sp = v.velocity;
			this.leaveSpot();
			if ( this.state === 'cower' ) c.animator.stopShot( 0.1 );
			const on = this.state === 'dodge' && this._free( c, c._wish.x, c._wish.z, 0.75 ); // no second thoughts on the way
			this.state = 'dodge'; this.t = 0.45;
			if ( v === mine ) { this.fear = Math.max( this.fear, 2.5 + this.nerve * 2 ); this.fx = v.x; this.fz = v.z; }
			if ( ! on ) this._jump( c, v, v.vx / sp, v.vz / sp );
			return;

		}

		if ( this.system.weavers ) { _weaver = null; this.game.physics.around( c, 15, weaverTest, 'character' ); if ( _weaver ) this.scare( _weaver.x, _weaver.z, 9, true ); }

	}

	/**
	 * Out of the way of vehicle `v` that comes along (ux, uz): to the nearer side of its path, slanting when something stands there, across
	 * to the other side only while there is time for it. Looked at again at every look around, until the danger is over.
	 */
	_jump( c, v, ux, uz ) {

		const side = ( c.z - v.z ) * ux - ( c.x - v.x ) * uz, off = Math.abs( side ), way = v.hx + c.radius + 0.15;
		const sx = - uz * _dangerSide, sz = ux * _dangerSide, cross = ( off + way ) / 5.6 + 0.35 < _at.t;
		c.face( null );
		for ( let far = 1.5; far > 0.7; far -= 0.75 ) for ( let k = 0; k < ( cross ? WAYS.length : 6 ); k += 2 ) {

			const x = sx * WAYS[ k ] + ux * WAYS[ k + 1 ], z = sz * WAYS[ k ] + uz * WAYS[ k + 1 ];
			if ( this._free( c, x, z, 0.75 ) && ( far < 1 || this._free( c, x, z, far ) ) ) { c.setMove( x, z, 5.6 ); return; }

		}

		// nowhere to go: flat against whatever is there
		c.setMove( sx, sz, off > way ? 0 : 5.6 );

	}

	_walk( c, dt ) {

		const a = this.from, b = this.to, flee = this.state === 'flee';
		if ( ! b ) { this.rejoin(); return; }
		let tx = b.x, tz = b.z, left;
		if ( a ) {

			// follow the line a-b at a small offset, back to the middle where the way is narrow
			const len = this.link.length || 1, ux = ( b.x - a.x ) / len, uz = ( b.z - a.z ) / len;
			const along = ( c.x - a.x ) * ux + ( c.z - a.z ) * uz;
			left = len - along;
			const kind = this.link.kind, ahead = clamp( along + 2.4, 0, len );
			const lat = kind === 'walk' ? this.lat : ( kind === 'cross' ? this.lat * 7 : kind === 'alley' ? 0.85 + this.lat : this.lat * 4 ) * clamp( Math.min( ahead - 1.5, len - ahead ) / 3, 0, 1 );
			tx = a.x + ux * ahead - uz * lat; tz = a.z + uz * ahead + ux * lat;

		} else left = Math.sqrt( ( tx - c.x ) ** 2 + ( tz - c.z ) ** 2 );

		if ( left < 0.7 ) { this._arrive( c, flee ); return; }

		// --- stuck?
		if ( ( this.check += dt ) > 1.6 ) {

			const moved = ( c.x - this.cx ) ** 2 + ( c.z - this.cz ) ** 2;
			this.cx = c.x; this.cz = c.z; this.check = 0;
			if ( moved < 0.5 * 0.5 ) { if ( this._stuck( c ) ) return; } else if ( this.tries > 0 && moved > 1 ) this.tries --;

		}

		if ( this.squeeze > 0 && ( this.squeeze -= dt ) <= 0 ) c.radius = RADIUS;

		let dx = tx - c.x, dz = tz - c.z;
		if ( this.detour > 0 ) { this.detour -= dt; dx = this.detourX; dz = this.detourZ; } else {

			const l = Math.sqrt( dx * dx + dz * dz ) || 1;
			dx /= l; dz /= l;
			if ( ! this._free( c, dx, dz, 0.75 ) ) for ( let k = 0; k < TURNS.length; k ++ ) {

				const s = Math.sin( TURNS[ k ] ), q = Math.cos( TURNS[ k ] ), ex = dx * q + dz * s, ez = dz * q - dx * s;
				if ( ! this._free( c, ex, ez, 0.75 ) ) continue;
				dx = this.detourX = ex; dz = this.detourZ = ez; this.detour = 0.3;
				break;

			}

		}

		let speed = this.pace * this.hurry;
		if ( flee ) speed = 4.4 + this.nerve * 1.8;
		else if ( this.link?.kind === 'cross' ) { const inter = this.link.inter, t = redLeft( this.city, inter, this.link.axis ); speed = this.city.net.intersections[ inter ].signal && left / speed > t - 0.5 ? 3.2 : Math.max( speed, 1.5 ); }
		c.setMove( dx, dz, speed );

	}

	/** Room `far` metres away in direction (dx, dz)? */
	_free( c, dx, dz, far ) {

		_blocked = false; _c = c; _at.r = c.radius - 0.02;
		_at.x = c.x + dx * far; _at.z = c.z + dz * far;
		this.game.physics.statics.around( _at, 0.5, staticHit );
		if ( ! _blocked ) this.game.physics.around( _at, 1, personHit, 'character' );
		if ( ! _blocked ) this.game.physics.around( _at, 3.3, carHit, 'vehicle' );
		return ! _blocked;

	}

	/** Returns true when the state changed. */
	_stuck( c ) {

		const rng = this.game.rng;
		this.tries ++;
		if ( this.tries <= 2 ) { c.radius = 0.13; this.squeeze = 2.5; const a = c.heading + rng.range( - 1.8, 1.8 ); this.detour = 0.5; this.detourX = Math.sin( a ); this.detourZ = Math.cos( a ); return false; }
		if ( this.tries === 3 && this.from ) { const a = this.from; this.from = this.to; this.to = a; return false; }
		if ( this.tries <= 5 ) { this.rejoin(); return true; }
		this.system.giveUp( this );
		this.tries = 3; this.idle( 4 );
		return true;

	}

	/** At node `to`: choose the next link. */
	_arrive( c, flee ) {

		const rng = this.game.rng, at = this.to, from = this.from, nodes = this.city.net.walk.nodes;
		let best = null, bw = 0, sum = 0;
		for ( let k = 0; k < at.links.length; k ++ ) {

			const l = at.links[ k ], n = nodes[ l.to ];
			let w;
			if ( flee ) w = ( ( n.x - at.x ) * ( at.x - this.fx ) + ( n.z - at.z ) * ( at.z - this.fz ) ) / l.length / ( Math.sqrt( ( at.x - this.fx ) ** 2 + ( at.z - this.fz ) ** 2 ) + 0.1 ) + 1.05 + ( l.kind === 'cross' ? - 0.2 : 0 );
			else w = ( l.kind === 'cross' ? 0.55 : l.kind === 'walk' ? 1 : 1.4 ) * ( n === from ? 0.03 : 1 ) * ( Math.abs( n.x ) > 566 || Math.abs( n.z ) > 566 ? 0.15 : 1 );
			if ( flee ) { if ( w > bw ) { bw = w; best = l; } } else if ( ( sum += w ) * rng.next() < w ) best = l;

		}

		best ??= at.links[ 0 ];
		if ( ! flee ) {

			// have a rest: a free place at a stall, bus stop or bench nearby
			const spots = this.system.spotsAt( at );
			if ( spots && rng.chance( 0.3 ) ) for ( let k = 0; k < spots.length; k ++ ) { const s = spots[ k ]; if ( ! s.by && ! s.sit && ! s.vendor && s.prop.alive ) { s.by = this; this.spot = s; this.from = null; this.link = null; this.to = _spotNode( this, s ); this.state = 'walk'; return; } }
			if ( at.spotFor ) { const s = at.spotFor; if ( this.spot === s ) { this.to = s.node; this.settle( s ); return; } }
			if ( at.kind === 'side' && rng.chance( 0.05 ) ) { this.go( at, nodes[ best.to ], best ); this.idle( rng.range( 2, 7 ), at.nx !== undefined ? Math.atan2( - at.nx, - at.nz ) : null ); return; }

		}

		const n = nodes[ best.to ];
		if ( best.kind === 'cross' && ! flee ) { this.go( at, n, best ); this.state = 'wait'; this.c.stop(); this.c.face( Math.atan2( n.x - at.x, n.z - at.z ) ); this._wait( c, 0 ); return; }
		this.go( at, n, best );

	}

	/** At the kerb, `link` leads across. */
	_wait( c, dt ) {

		this.waited += dt;
		const l = this.link;
		if ( ! l || l.kind !== 'cross' ) { this.state = 'walk'; c.face( null ); return; }
		const n = this.city.net.intersections[ l.inter ];
		let ok;
		if ( n.signal ) ok = redLeft( this.city, l.inter, l.axis ) > l.length / 2.1;
		else {

			_at.x = ( this.from.x + this.to.x ) / 2; _at.z = ( this.from.z + this.to.z ) / 2; _busy = false;
			this.game.physics.around( _at, 19, crossTest, 'vehicle' );
			ok = ! _busy || this.waited > 7;

		}

		if ( ok ) { this.state = 'walk'; this.waited = 0; this.check = 0; this.cx = c.x + 9; c.face( null ); }

	}

	/** Frees everything that refers to this person. */
	drop() { const s = this.spot; if ( s && s.by === this ) s.by = null; this.spot = null; if ( this.c.controller === this ) this.c.controller = null; }

}

/** A walk target that stands for a spot: shaped like a graph node. */
function _spotNode( brain, s ) { return s.asNode ??= { id: - 1, x: s.x, z: s.z, kind: 'spot', links: [ { to: s.node.id, kind: 'walk', inter: - 1, axis: null, length: Math.max( 0.1, Math.hypot( s.x - s.node.x, s.z - s.node.z ) ) } ], spotFor: s }; }

/** Ways to jump aside: share to the side, share along the way the vehicle goes. */
const WAYS = [ 1, 0, 0.8, 0.6, 0.8, - 0.6, - 1, 0, - 0.8, 0.6, - 0.8, - 0.6 ];
const TURNS = [ 0.6, - 0.6, 1.1, - 1.1, 1.6, - 1.6 ];
