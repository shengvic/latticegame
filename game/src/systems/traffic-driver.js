import { clamp, approach } from '../core/math.js';
import { driverSteer } from '../entities/vehicle.js';
import { laneFrame, frameAt } from './ambient-util.js';

const TURN_SPEED = { car: 4.6, carRight: 3.3, scooter: 5.4, alley: 3.4 };
/** Comfortable deceleration the driver plans with, m/s2. */
const BRAKE = 3.4;
const MAX_SAMPLES = 32;

// scratch state of the path scan (one scan at a time)
const _px = new Float32Array( MAX_SAMPLES ), _pz = new Float32Array( MAX_SAMPLES ), _tx = new Float32Array( MAX_SAMPLES ), _tz = new Float32Array( MAX_SAMPLES ), _u = new Float32Array( MAX_SAMPLES );
let _tight = false, _n = 0, _self = null, _best = 0, _hit = null;
// Numbers with fractions are kept in objects: a plain variable of the module would get a new one on the heap with every assignment.
const _num = { hw: NaN, hitV: NaN, speed: NaN }, _f = { s: NaN, x: NaN, z: NaN, tx: NaN, tz: NaN }, _g = { s: NaN, x: NaN, z: NaN, tx: NaN, tz: NaN };
/** Point and direction the callbacks below compare with. */
const _merge = { x: NaN, z: NaN, tx: NaN, tz: NaN }, _spot = { x: NaN, z: NaN };

/** Does entity `e` stand (or will it be) on one of the path samples? Keeps the closest hit. */
function testEntity( e ) {

	if ( e === _self || e.dead ) return;
	const isCar = e.type === 'vehicle';
	const ambient = isCar && e.owner === 'traffic';
	const er = isCar ? e.radius : _tight ? e.radius : e.radius + 0.15, reach = er + _num.hw;
	const moving = ! ambient && e.vx * e.vx + e.vz * e.vz > 0.2;
	for ( let i = 0; i < _best; i ++ ) {

		let ex = e.x, ez = e.z;
		if ( moving ) { const t = Math.min( 1.3, _u[ i ] / Math.max( 3, _num.speed ) ); ex += e.vx * t; ez += e.vz * t; }
		const dx = _px[ i ] - ex, dz = _pz[ i ] - ez;
		if ( dx * dx + dz * dz > reach * reach ) continue;
		if ( isCar ) {

			const lz = Math.abs( dx * e.sin + dz * e.cos ) - e.hz, lx = Math.abs( dx * e.cos - dz * e.sin ) - e.hx;
			if ( lz > _num.hw || lx > _num.hw || ( lz > 0 && lx > 0 && lz * lz + lx * lx > _num.hw * _num.hw ) ) continue;

		}

		_best = i; _hit = e; _num.hitV = e.vx * _tx[ i ] + e.vz * _tz[ i ];
		return;

	}

}

/** Who holds which way through a junction. */
export class Junctions {

	constructor( city ) {

		this.city = city;
		this.claims = city.net.intersections.map( () => [] );
		this.hold = city.net.intersections.map( () => null );
		this._conflict = new Map();

	}

	/** Do the ways of two connector lanes touch? Cached. */
	conflict( a, b ) {

		if ( a === b ) return false;
		const key = a.id < b.id ? a.id * 65536 + b.id : b.id * 65536 + a.id;
		let c = this._conflict.get( key );
		if ( c !== undefined ) return c;
		const from = ( l ) => l.points[ 0 ] * 4096 + l.points[ 1 ];
		c = false;
		if ( from( a ) !== from( b ) ) {

			c = a.next[ 0 ] === b.next[ 0 ];
			for ( let s = 0; s <= a.length && ! c; s += 1 ) { laneFrame( a, s, _f ); for ( let r = 0; r <= b.length; r += 1 ) { laneFrame( b, r, _g ); if ( ( _f.x - _g.x ) ** 2 + ( _f.z - _g.z ) ** 2 < 2.4 * 2.4 ) { c = true; break; } } }

		}

		this._conflict.set( key, c );
		return c;

	}

	tryClaim( d, inter, way ) {

		const list = this.claims[ inter ];
		const h = this.hold[ inter ];
		if ( h && h !== d && ( h.gone || h.waited < 1 || h.claim || h.redWait ) ) this.hold[ inter ] = null;
		else if ( h && h !== d && this.conflict( h.way, way ) ) return false;
		for ( let i = 0; i < list.length; i ++ ) {

			const o = list[ i ];
			if ( o === d || o.blocked > 8 || ! this.conflict( o.claimWay, way ) ) continue;
			if ( d.waited > 5 && ! this.hold[ inter ] ) this.hold[ inter ] = d; // next in line
			return false;

		}

		if ( this.hold[ inter ] === d ) this.hold[ inter ] = null;
		list.push( d ); d.claim = inter + 1; d.claimWay = way;
		return true;

	}

	release( d ) {

		if ( ! d.claim ) return;
		const list = this.claims[ d.claim - 1 ], i = list.indexOf( d );
		if ( i >= 0 ) { list[ i ] = list[ list.length - 1 ]; list.pop(); }
		d.claim = 0;

	}

	reset() { for ( const l of this.claims ) l.length = 0; this.hold.fill( null ); }

}

/**
 * The brain behind one moving ambient vehicle: `sense()` looks around about ten times a second, `drive()` steers every step.
 * Path = current lane, then `way` (a connector), then the road lane the connector ends in. Lateral offsets are + to the right.
 */
export class Driver {

	constructor( traffic, vehicle, lane, s ) {

		const { game } = traffic, rng = game.rng;
		this.traffic = traffic; this.game = game; this.city = game.world.city; this.vehicle = vehicle;
		this.scooter = vehicle.def.kind === 'scooter';
		this.gone = false;
		// numbers that may hold a fraction start as one, see entities/vehicle.js
		this.s = this.exitS = this.home = this.off = this.offT = this.lat = this.pace = this.nerve = this.gap = this.gapV = this.stand = this.stop = this.waited = this.blocked = NaN;
		this.passT = this.passTry = this.reverse = this.lost = this.still = this.ax = this.az = this.turning = this.scare = this.daze = this.panic = this.hornT = this.hornNext = this.caught = this.fails = NaN;
		this.lane = lane; this.s = s; this.exitS = lane.length; this.way = null; this.claim = 0; this.claimWay = null; this.caught = 0; this.fails = 0;
		/** Kept offset inside the lane: scooters ride staggered, cars in the middle. */
		this.home = this.scooter ? rng.range( - 1.05, 0.95 ) : rng.range( - 0.15, 0.15 );
		this.off = this.offT = this.home; this.lat = 0;
		this.pace = this.scooter ? rng.range( 0.72, 1.05 ) : rng.range( 0.82, 1.08 );
		this.nerve = rng.next();
		/** Distances from the front bumper: obstacle (with its speed along our path) and stop line. */
		this.gap = 99; this.gapV = 0; this.stand = 1.2; this.stop = 999; this.other = null;
		this.redWait = false; this.waited = 0; this.blocked = 0; this.passT = 0; this.passTry = 0; this.reverse = 0; this.lost = 0;
		/** Seconds without real progress (3 m), red lights excluded; unlike `blocked` no manoeuvre resets it. */
		this.still = 0; this.ax = vehicle.x; this.az = vehicle.z;
		this.turning = 0; this.scare = 0; this.duck = false; this.daze = 0; this.panic = 0; this.hornT = 0; this.hornNext = 0;
		this.tick = 0; this.kind = null; this.pillion = null; this.pillionKind = null;
		this._enter( lane );

	}

	/** Chooses where to go after `lane`. */
	_enter( lane ) {

		const rng = this.game.rng, lanes = this.city.net.lanes;
		this.lane = lane; this.exitS = lane.length;
		this.way = null;
		if ( lane.kind === 'connector' ) { this.way = lanes[ lane.next[ 0 ] ]; return; }
		if ( this.scooter && lane.branches.length && rng.chance( 0.3 ) && ! ( lane.kind === 'road' && this.traffic.alleyJam( this.vehicle.x, this.vehicle.z ) ) ) {

			const b = lane.branches[ rng.int( 0, lane.branches.length - 1 ) ];
			if ( b.s > this.s + 10 ) { this.exitS = b.s; this.way = lanes[ b.to ]; return; }

		}

		this._choose( lane );

	}

	_choose( lane ) {

		const rng = this.game.rng, lanes = this.city.net.lanes;
		this.way = null;
		// ways that lead back towards the player are more popular: the few vehicles there are stay where they can be seen
		const px = this.game.player.x, pz = this.game.player.z, n = lane.points.length, ex = lane.points[ n - 2 ] - px, ez = lane.points[ n - 1 ] - pz, here = ex * ex + ez * ez;
		let sum = 0;
		for ( let k = 0; k < 2 && ! this.way; k ++ ) {

			let r = k ? rng.next() * sum : 0;
			for ( let i = 0; i < lane.next.length; i ++ ) {

				const c = lanes[ lane.next[ i ] ], p = lanes[ c.next[ 0 ] ].points, m = p.length;
				const closer = here > 45 * 45 && ( p[ m - 2 ] - px ) ** 2 + ( p[ m - 1 ] - pz ) ** 2 < here;
				const w = ( c.turn === 'straight' ? 3 : 1 ) * ( closer ? 4 : 1 );
				if ( k === 0 ) sum += w; else if ( ( r -= w ) <= 0 ) { this.way = c; break; }

			}

		}

		this.way ??= lanes[ lane.next[ 0 ] ];

	}

	/** Path frame `u` metres ahead of the vehicle centre. */
	at( u, out ) { out.s = u; return this.ahead( out ); }

	/** The same with the distance in `out.s`. */
	ahead( out ) {

		let lane = this.lane, s = this.s + out.s;
		if ( s > this.exitS && this.way ) {

			s -= this.exitS;
			if ( lane.kind === 'connector' ) s += lane.joinS;
			lane = this.way;
			if ( lane.kind === 'connector' && s > lane.length ) { s += lane.joinS - lane.length; lane = this.city.net.lanes[ lane.next[ 0 ] ]; }

		}

		out.s = s;
		return frameAt( lane, out );

	}

	/** Offset to hold on the current piece of road. Alley mouths have posts: go through the middle. */
	_homeOffset() {

		const l = this.lane;
		if ( l.cls !== 'alley' ) {

			if ( l.kind === 'connector' ) return l.turn === 'right' && ! this.scooter ? 0.9 : this.home * 0.5; // long cars cut the corner a little
			// side by side in one lane: whoever turns left keeps left, whoever turns right keeps right
			if ( ! this.scooter || ! this.way || this.exitS - this.s > 45 ) return this.home;
			return this.way.turn === 'left' ? - 0.95 : this.way.turn === 'right' ? 0.9 : clamp( this.home, - 0.4, 0.5 );

		}

		if ( l.kind === 'alley' ) return this.s < 3 || l.length - this.s < 7.5 ? - 0.42 : 0.12;
		return this.way?.kind === 'alley' ? - 0.42 * clamp( this.s / 5, 0, 1 ) : 0;

	}

	/**
	 * Free distance along the path when moving over to lateral offset `off`, from `u0` to `dist` (from the vehicle centre).
	 * Fills _hit / _num.hitV; returns the distance from the front bumper, or 99.
	 */
	scan( off, u0, dist, margin ) {

		const v = this.vehicle, blend = clamp( 4 + v.velocity * 0.8, 4, 12 ), step = Math.max( this.scooter ? 1 : 1.4, ( dist - u0 ) / ( MAX_SAMPLES - 1 ) );
		const was = this.lat;
		_n = 0;
		for ( let u = u0; u <= dist && _n < MAX_SAMPLES; u += step ) {

			_f.s = u; this.ahead( _f );
			const k = u >= blend ? 0 : u <= 0 ? 1 : 1 - u / blend, lat = off + ( was - off ) * k * k * ( 3 - 2 * k );
			_px[ _n ] = _f.x - _f.tz * lat; _pz[ _n ] = _f.z + _f.tx * lat; _tx[ _n ] = _f.tx; _tz[ _n ] = _f.tz; _u[ _n ++ ] = u > 0 ? u : 0;

		}

		if ( _n === 0 ) return 99;
		_self = v; _num.hw = v.hx + margin; _best = _n; _hit = null; _num.hitV = 0; _num.speed = v.velocity;
		const mid = _n >> 1;
		const reach = Math.max( ( _px[ 0 ] - _px[ mid ] ) ** 2 + ( _pz[ 0 ] - _pz[ mid ] ) ** 2, ( _px[ _n - 1 ] - _px[ mid ] ) ** 2 + ( _pz[ _n - 1 ] - _pz[ mid ] ) ** 2 );
		_spot.x = _px[ mid ]; _spot.z = _pz[ mid ];
		this.game.physics.around( _spot, Math.ceil( Math.sqrt( reach ) + 4.5 ), testEntity );
		return _hit ? Math.max( 0, _u[ _best ] - v.hz - 0.3 ) : 99;

	}

	// ---- looking around ----------------------------------------------------------------------------------------

	sense( dt ) {

		const v = this.vehicle, now = this.game.time, sp = v.velocity;
		if ( this.panic > 0 ) this.panic -= dt;
		if ( this.daze > 0 ) this.daze -= dt;

		if ( this.scare > 0 ) this.scare -= dt;
		this._alarm( now, sp );

		// --- junction ahead
		this.stop = 999; this.redWait = false;
		if ( this.lane.kind !== 'connector' && this.way && ! this.claim ) this._junction( dt, sp );

		// --- way ahead
		const squeeze = this.blocked > 24;
		_tight = this.blocked > 5 || this.offT !== this._homeOffset();
		const look = v.hz + clamp( 6 + sp * 2.1, 8, 34 );
		this.gap = this.scan( this.offT, v.hz + 0.3, look, squeeze ? - 0.1 : ! this.scooter ? 0.24 : this.lane.cls === 'alley' && _tight ? 0.03 : 0.14 );
		this.other = _hit; this.gapV = Math.max( 0, _num.hitV );
		const o = this.other;
		this.stand = ! o ? 0 : o.type === 'character' ? 1.8 : squeeze ? 0.2 : this.scooter ? 0.8 : 1.5;

		// --- is somebody we queue behind waiting for a light?
		const lead = o && o.type === 'vehicle' && o.owner === 'traffic' ? o.controller : null;
		if ( lead && lead.redWait && this.gap < 7 ) this.redWait = true;

		// --- patience
		const parked = o && o.type === 'vehicle' && ! lead && o.velocity < 0.5;
		if ( sp > 1.2 ) { this.blocked = Math.max( 0, this.blocked - dt * 4 ); this.waited = 0; } else if ( sp < 0.5 && ! this.redWait && this.daze <= 0 ) { this.blocked += dt; if ( this.stop < 4 ) this.waited += dt; }

		if ( ( v.x - this.ax ) ** 2 + ( v.z - this.az ) ** 2 > 9 ) { this.ax = v.x; this.az = v.z; this.still = 0; } else if ( ! this.redWait && this.daze <= 0 ) this.still += dt;

		if ( o && this.gap < 9 && this.blocked > ( lead ? 5 : 2.2 ) && now > this.hornNext ) this.honk( now, 0.2 + this.nerve * 0.5 );

		const home = this._homeOffset();
		if ( this.offT !== home && now > this.passT ) {

			if ( this.lane.kind === 'connector' || ( this.lane.kind === 'alley' && ( this.s < 3 || this.lane.length - this.s < 7.5 ) ) || Math.abs( this.off - home ) < 0.3 || this.scan( home, - v.hz - 2, v.hz + 11, this.lane.cls === 'alley' ? 0.14 : 0.3 ) === 99 ) this.offT = home;
			else this.passT = now + 0.4;

		}

		if ( o && now > this.passTry && this.gap < 16 ) {

			const slow = lead && o.velocity > 0.6 && o.velocity < sp + 0.5 && o.velocity < this.lane.speed * this.pace * 0.75 && this.gap < 9;
			// nose to nose between two walls: both keep right, and the one with the higher number backs off when that is not enough
			const duel = lead && this.lane.kind === 'alley' && o.sin * v.sin + o.cos * v.cos < - 0.3;
			if ( parked || o.destroyed || ( duel && this.blocked > 0.8 ) || ( this.blocked > 5 && ! lead?.redWait ) || ( slow && this.scooter ) || ( o.type === 'character' && ( this.scooter && o.vx * o.vx + o.vz * o.vz < 0.3 || this.blocked > ( this.scooter ? 0.6 : 3 ) ) ) ) {

				this.passTry = now + 0.7;
				// too close to get round it: back off and look again
				if ( ! this.tryPass( o, slow ) && this.reverse <= 0 && this.gap < 3.5 && ( this.blocked > 6 && this.blocked % 6 < 1.2 || this.scooter && this.blocked > 1.5 && ( ! lead || duel && v.id > o.id ) ) && this._rearClear() ) this.reverse = 1.1;

			}

		}

		// nothing on the way but no progress: caught on a post, a kerb-side prop or a corner
		if ( this.caught > 1.6 && this.reverse <= 0 && this._rearClear() ) { this.reverse = 0.9 + this.nerve; this.fails ++; } else if ( sp > 3 && this.fails > 0 ) this.fails -= dt;

		if ( this.turning > 0 ) this.turning -= dt;
		else if ( ( this.blocked > 14 || this.still > ( this.lane.cls === 'alley' && ! lead ? 11 : 18 ) ) && o && ( ! lead || lead.blocked > 14 || this.still > ( this.lane.cls === 'alley' ? 18 : 30 ) ) && this.gap < 5 && ( this.scooter || this.blocked > 20 || this.still > 30 ) && this.lane.kind !== 'connector' ) this._turnBack();
		this._bearings( dt );

	}

	/** No way through: use the lane in the other direction. Scooters are walked around on the spot, cars take a few moves. */
	_turnBack() {

		const { net } = this.city, lane = this.lane, v = this.vehicle;
		const ids = lane.kind === 'alley' ? net.alleys.find( ( a ) => a.lanes.includes( lane.id ) )?.lanes : net.edges[ lane.edge ]?.lanes;
		const back = ids?.map( ( id ) => net.lanes[ id ] ).find( ( l ) => l.dir !== lane.dir );
		this.blocked = 6;
		if ( ! back ) return;
		const s = back.kind === 'alley' ? lane.length - this.s : ( v.x - back.points[ 0 ] ) * ( back.points[ 2 ] - back.points[ 0 ] ) / back.length + ( v.z - back.points[ 1 ] ) * ( back.points[ 3 ] - back.points[ 1 ] ) / back.length;
		if ( s < 2 || s > back.length - 8 ) return;
		this.traffic.junctions.release( this );
		this.s = s; this._enter( back );
		this.turning = 14; this.other = null; this.offT = this._homeOffset(); this.lost = 0;

	}

	/**
	 * Somebody drives like a madman: the player's car comes close within the next moments. Whoever is cut off stands on the brake and
	 * leans on the horn, whoever is approached from behind or head-on makes room to the side the car does not come from.
	 */
	_alarm( now, sp ) {

		const p = this.game.player.vehicle, v = this.vehicle;
		if ( ! p || p === v || this.panic > 0 || this.turning > 0 ) return;
		const rx = p.x - v.x, rz = p.z - v.z, d2 = rx * rx + rz * rz;
		if ( d2 > 55 * 55 ) return;
		const ps = p.velocity;
		if ( ps < 9 ) return;
		const wx = p.vx - v.vx, wz = p.vz - v.vz, w2 = wx * wx + wz * wz, closing = - ( rx * wx + rz * wz );
		if ( closing <= 0 || w2 < 16 ) return;
		const t = closing / w2; // seconds until it is closest
		if ( t > 0.9 + this.nerve * 0.9 ) return;
		const cx = rx + wx * t, cz = rz + wz * t, ahead = cx * v.sin + cz * v.cos, side = cz * v.sin - cx * v.cos; // where it is then; + = right of us
		if ( Math.abs( side ) > v.hx + p.hx + 1.3 || Math.abs( ahead ) > v.hz + p.hz + 1.5 ) return;
		const fresh = this.scare <= 0;
		this.scare = 1.3;
		const along = ( p.vx * v.sin + p.vz * v.cos ) / ps;
		// brake for what comes from the side or cuts in; not for what comes from behind
		this.duck = Math.abs( along ) < 0.75 || rx * v.sin + rz * v.cos > 0;
		if ( fresh && now > this.hornNext ) this.honk( now, 0.35 + this.nerve * 0.7 );
		const lane = this.lane, e = lane.kind === 'road' && lane.edge >= 0 ? this.city.net.edges[ lane.edge ] : null;
		if ( ! e || ! fresh || Math.abs( along ) < 0.6 ) return;
		// as far as the lane has room: to the kerb, or towards the middle without crossing it
		const base = lane.cls === 'avenue' ? ( lane.index ? 5.35 : 1.95 ) : 1.8, maxR = e.half - base - v.hx - 0.15, maxL = - Math.max( 0, base - v.hx - 0.2 );
		const off = clamp( this.off + ( side > 0 ? - 1.5 : 1.5 ), maxL, maxR );
		if ( Math.abs( off - this.off ) > 0.3 && this.scan( off, v.hz + 0.3, v.hz + 9, 0.05 ) === 99 ) { this.offT = off; this.passT = now + 1.6; }

	}

	_junction( dt, sp ) {

		const v = this.vehicle, lane = this.lane, way = this.way, city = this.city, J = this.traffic.junctions;
		const left = this.exitS - this.s - v.hz - 0.4;
		if ( lane.kind === 'alley' ) {

			// merge from an alley: look left along the road
			if ( left > 16 ) return;
			if ( left < - 1.5 || this.waited > 7 || this.panic > 0 ) return;
			if ( left > 4 ) { // somebody is coming in through the gate: wait where two fit side by side

				this.at( this.exitS - this.s, _g );
				_merge.tx = _g.tx; _merge.tz = _g.tz; _busy = false; _self = v;
				this.game.physics.around( _g, 5.5, enterTest, 'vehicle' );
				if ( _busy ) { this.stop = Math.max( 0, left - 8 ); return; }

			}
			const to = city.net.lanes[ way.next[ 0 ] ];
			laneFrame( to, Math.max( 0, way.joinS - 7 ), _g );
			_merge.x = _g.x; _merge.z = _g.z; _merge.tx = _g.tx; _merge.tz = _g.tz; _busy = false; _self = v;
			this.game.physics.around( _g, 15, mergeTest, 'vehicle' );
			if ( _busy ) this.stop = Math.max( 0, left );
			return;

		}

		if ( way.inter < 0 ) {

			// turning into an alley: let people out first, the gate is one scooter wide; do not wait for long
			if ( left > 9 || left < - 1.5 ) return;
			laneFrame( way, way.length, _g );
			_merge.x = _g.x; _merge.z = _g.z; _merge.tx = _g.tx; _merge.tz = _g.tz; _busy = false; _self = v;
			_spot.x = _g.x + _g.tx * 3; _spot.z = _g.z + _g.tz * 3;
			this.game.physics.around( _spot, 9, gateTest, 'vehicle' );
			if ( ! _busy ) return;
			this.stop = Math.max( 0, left );
			if ( this.waited > 2.5 ) { this.waited = 0; this.exitS = lane.length; this._choose( lane ); this.stop = 999; }
			return;

		}

		if ( lane.inter < 0 ) return;
		if ( left < - 1 ) { this._claimAnyway( J, lane.inter, way ); return; }
		this.stop = Math.max( 0, left );
		const sig = this.panic > 0 ? 'none' : city.signal( lane.inter, lane.axis );
		if ( sig === 'red' || ( sig === 'yellow' && sp * sp / ( 2 * 4.5 ) < left + 0.5 ) ) { this.redWait = left < 5; this.waited = 0; return; }
		if ( left > 12 + sp * 1.4 ) return;
		// only the first in the queue asks for the way; the next one when that one has it
		const o = this.other;
		if ( o && ! o.removed && o.type === 'vehicle' && this.gap < left && o.owner === 'traffic' && ! ( o.controller?.claim - 1 === lane.inter ) ) return;
		if ( this.blocked > 16 || this.panic > 0 ) { this._claimAnyway( J, lane.inter, way ); this.stop = 999; return; }

		// keep the box clear: is there room behind the junction?
		const to = city.net.lanes[ way.next[ 0 ] ];
		laneFrame( to, v.hz + 1.5, _g );
		const lat = this.home;
		_merge.x = _g.x - _g.tz * lat; _merge.z = _g.z + _g.tx * lat; _busy = false; _self = v;
		this.game.physics.around( _merge, this.scooter ? 2.2 : 4, roomTest, 'vehicle' );
		if ( _busy ) return;
		if ( J.tryClaim( this, lane.inter, way ) ) this.stop = 999;

	}

	_claimAnyway( J, inter, way ) { if ( ! this.claim ) { J.claims[ inter ].push( this ); this.claim = inter + 1; this.claimWay = way; } }

	/** Looks for a free offset around `o` and starts moving over. */
	tryPass( o, weaveOnly ) {

		const v = this.vehicle, lane = this.lane;
		if ( lane.cls === 'alley' && ( weaveOnly || lane.kind !== 'alley' || this.s < 4 || this.exitS - this.s < 8 ) ) return false; // the gates have posts
		const e = lane.edge >= 0 ? this.city.net.edges[ lane.edge ] : null;
		// position of the lane centre right of the road's centre line
		const base = lane.cls === 'alley' ? 0.45 : ! e ? 0 : lane.cls === 'avenue' ? ( lane.index ? 5.35 : 1.95 ) : 1.8;
		const half = lane.cls === 'alley' ? 1.5 : e ? e.half : 4;
		const maxR = half - base - v.hx - 0.15, maxL = - ( base + ( lane.cls === 'avenue' ? 0 : half ) - v.hx - 0.3 );
		const dist = v.hz + this.gap + ( o.type === 'vehicle' ? o.hz * 2 + 4 : 4 );
		if ( weaveOnly && ( lane.kind === 'connector' || this.exitS - this.s < 20 ) ) return false;
		if ( e && lane.kind === 'road' && this.exitS - this.s < 16 && this.blocked < 9 && o.controller ) return false; // too close to the junction
		const alley = lane.cls === 'alley', offs = alley ? PASS_ALLEY : PASS;
		for ( let k = 0; k < offs.length; k ++ ) {

			const off = alley ? offs[ k ] : this.off + offs[ k ];
			if ( off > maxR || off < maxL || ( weaveOnly && Math.abs( off ) > 1.5 ) ) continue;
			if ( base + off < 0.3 && lane.cls !== 'alley' && ! this._oncomingClear( off ) ) continue;
			if ( this.scan( off, v.hz + 0.3, Math.min( dist, 32 ), alley ? 0.06 : _tight ? 0.04 : 0.12 ) !== 99 ) continue;
			this.offT = off; this.passT = this.game.time + ( weaveOnly ? 2.2 : 2.6 );
			this.blocked *= 0.4;
			return true;

		}

		return false;

	}

	_oncomingClear( off ) {

		this.at( 18, _g );
		_merge.x = _g.x - _g.tz * off; _merge.z = _g.z + _g.tx * off; _merge.tx = _g.tx; _merge.tz = _g.tz; _busy = false; _self = this.vehicle;
		this.game.physics.around( _merge, 24, oncomingTest, 'vehicle' );
		return ! _busy;

	}

	_rearClear() {

		const v = this.vehicle;
		_merge.x = v.x - v.sin * ( v.hz + 1.4 ); _merge.z = v.z - v.cos * ( v.hz + 1.4 ); _busy = false; _self = v;
		this.game.physics.around( _merge, this.scooter ? 2 : 2.6, anyTest );
		return ! _busy;

	}

	/** After crashes: find a lane again, or report being lost. */
	_bearings( dt ) {

		const v = this.vehicle;
		this.at( 0, _f );
		const along = v.sin * _f.tx + v.cos * _f.tz;
		if ( this.turning > 0 ) { if ( along > 0.8 ) this.turning = 0; else if ( ! this.scooter && this.reverse <= 0 && v.velocity < 0.4 && this.blocked % 3 < 1.5 && this._rearClear() ) this.reverse = 1.3; return; }
		if ( Math.abs( this.lat ) < 5.5 && along > 0.2 ) { this.lost = 0; return; }
		this.lost += dt;
		if ( this.lost < 1.2 ) return;
		_opts.heading = v.heading; _opts.alleys = this.scooter;
		const n = this.city.nearestLane( v.x, v.z, _opts );
		if ( n && ( n.lane !== this.lane || Math.abs( n.s - this.s ) > 6 ) && n.s < n.lane.length - 6 && this._reachable( n ) ) { this.traffic.junctions.release( this ); this.s = n.s; this._enter( n.lane ); this.lat = 0; this.lost = 0; this.offT = this._homeOffset(); return; }
		if ( this.reverse <= 0 && v.velocity < 0.5 && this.blocked > 2 && this.blocked % 5 < 2 && this._rearClear() ) this.reverse = 1.2;

	}

	/** No wall between us and a lane point (somebody at an alley mouth is close to the road behind the house). */
	_reachable( n ) { _from.x = this.vehicle.x; _from.z = this.vehicle.z; _dest.x = n.x; _dest.z = n.z; return this.game.physics.lineOfSight( _from, _dest ); }

	honk( now, seconds ) { this.hornT = seconds; this.hornNext = now + 3.5 + this.nerve * 5 + seconds; this.vehicle.setHorn( true ); }

	// ---- driving -----------------------------------------------------------------------------------------------

	drive( v, dt ) {

		const c = v.controls, sp = v.velocity;
		if ( this.hornT > 0 && ( this.hornT -= dt ) <= 0 ) v.setHorn( false );

		// --- progress along the path
		this.at( 0, _f );
		const rx = v.x - _f.x, rz = v.z - _f.z;
		this.s += clamp( rx * _f.tx + rz * _f.tz, - 1, 2 );
		this.lat = rz * _f.tx - rx * _f.tz;
		if ( this.s > this.exitS && this.way ) this._advance();
		else if ( this.claim && this.lane.kind === 'road' && this.claim - 1 !== this.lane.inter && this.s > v.hz + 1.5 ) this.traffic.junctions.release( this );

		// --- speed
		const turn = this.lane.cls === 'alley' && this.lane.kind === 'connector' ? TURN_SPEED.alley : this.scooter ? TURN_SPEED.scooter : ( this.lane.kind === 'connector' ? this.lane : this.way ).turn === 'right' ? TURN_SPEED.carRight : TURN_SPEED.car;
		let want = this.lane.speed * this.pace;
		if ( this.panic > 0 ) want = Math.min( 19, want * 1.75 );
		if ( this.lane.kind === 'connector' ) { if ( this.lane.turn !== 'straight' ) want = Math.min( want, turn ); } else if ( this.way && this.way.turn !== 'straight' && this.way.kind === 'connector' ) {

			const vt = this.way.cls === 'alley' || this.lane.cls === 'alley' || this.exitS < this.lane.length ? TURN_SPEED.alley : turn;
			want = Math.min( want, Math.sqrt( vt * vt + 2 * 2.6 * Math.max( 0, this.exitS - this.s ) ) );

		}

		if ( this.lost > 0 || Math.abs( this.lat ) > 4.5 ) want = Math.min( want, 3 );
		if ( this.stop < 900 ) { this.stop -= v.speed * dt; want = Math.min( want, Math.sqrt( 2 * BRAKE * Math.max( 0, this.stop ) ) ); if ( this.stop < 0.25 ) want = 0; }
		if ( this.other ) {

			this.gap -= ( v.speed - this.gapV ) * dt;
			const room = this.gap - this.stand;
			want = Math.min( want, room > 0 ? Math.sqrt( this.gapV * this.gapV + 2 * BRAKE * room ) : this.gapV * 0.7 );
			if ( room < 0.3 && this.gapV < 0.4 ) want = 0;

		}

		if ( this.scare > 0 && this.duck ) want *= 0.3;
		if ( this.daze > 0 ) want = 0;
		this.caught = want > 1.5 && sp < 0.3 && this.reverse <= 0 ? this.caught + dt : 0;

		// --- steering: pure pursuit on the offset path
		this.off = approach( this.off, this.offT, ( 0.25 + sp * ( this.scare > 0 ? 0.45 : 0.28 ) ) * dt );
		const wb = v.def.wheelbase, Ld = clamp( wb * 0.8 + 1.1 + sp * 0.5, 2.2, 15 );
		_f.s = Ld; this.ahead( _f );
		const tx = _f.x - _f.tz * this.off - v.x, tz = _f.z + _f.tx * this.off - v.z;
		const right = tz * v.sin - tx * v.cos, fwd = tx * v.sin + tz * v.cos, d2 = Math.max( 1, tx * tx + tz * tz );
		const max = driverSteer( v.def, sp );
		let steer = fwd < 0 ? Math.sign( right ) : clamp( Math.atan( wb * 2 * right / d2 ) / max, - 1, 1 );

		if ( this.turning > 0 && this.scooter && fwd < 0.8 * Math.sqrt( d2 ) ) {

			c.throttle = 0; c.brake = 1; c.steer = 0;
			if ( sp < 0.4 ) { v.wake(); v.heading -= Math.sign( right || 1 ) * 1.5 * dt; v.sin = Math.sin( v.heading ); v.cos = Math.cos( v.heading ); }
			return;

		}

		if ( this.turning > 0 && this.scooter && sp < 0.8 ) {

			// ... and pushed sideways into the new lane (walls and others still stop it)
			const side = clamp( this.off - this.lat, - 1, 1 );
			if ( Math.abs( side ) > 0.15 ) { v.wake(); this.at( 0, _f ); v.x -= _f.tz * side * 0.8 * dt; v.z += _f.tx * side * 0.8 * dt; }

		}

		if ( this.reverse > 0 ) {

			this.reverse -= dt;
			c.throttle = - 0.6; c.brake = 0; c.steer = - steer; c.handbrake = false;
			return;

		}

		c.handbrake = false;
		if ( want < 0.05 && sp < 0.15 ) { c.throttle = 0; c.brake = 1; c.steer = 0; return; }
		c.steer = steer;
		const dv = want - v.speed;
		if ( dv > 0.15 ) { c.throttle = clamp( dv * 0.35, 0.08, ( this.panic > 0 ? 6.5 : this.scooter ? 3.4 : 2.9 ) / v.def.accel ); c.brake = 0; } else if ( dv < - 0.35 ) { c.throttle = 0; c.brake = clamp( - dv * 5 / v.def.brake, 0.05, 1 ); } else { c.throttle = want > 1 ? 0.2 : 0; c.brake = 0; }

	}

	_advance() {

		const from = this.lane, to = this.way;
		this.s -= this.exitS;
		if ( from.kind === 'connector' ) { this.s += from.joinS; this._enter( to ); } else { this.lane = to; this.exitS = to.length; this.way = this.city.net.lanes[ to.next[ 0 ] ]; }
		this.waited = 0;
		this.offT = this._homeOffset(); this.passT = 0;

	}

}

/** Offsets tried when going around something, relative to the current one. */
const PASS = [ 0.8, - 0.8, 1.3, - 1.3, 1.9, - 1.9, 2.6, - 2.6, 3.4, - 3.4, - 4 ];
/** The same between the walls of an alley, from the lane's own line. */
const PASS_ALLEY = [ 0.12, 0.54, 0.34, - 0.3, - 0.62, - 0.9, - 1.12, - 1.29 ];
const _from = { x: 0, y: 0.8, z: 0 }, _dest = { x: 0, y: 0.8, z: 0 };
const _opts = { heading: 0, max: 14, alleys: false };
let _busy = false;

/** Something on the merge lane that is close or arrives soon. */
function mergeTest( e ) {

	if ( e === _self || e.owner === 'parked' ) return;
	const dx = e.x - _merge.x, dz = e.z - _merge.z, across = dz * _merge.tx - dx * _merge.tz;
	if ( Math.abs( across ) < 2.2 && e.vx * _merge.tx + e.vz * _merge.tz > 0.5 ) { _busy = true; return true; }

}

/** Somebody in or in front of the gate who is not going our way. */
function gateTest( e ) { if ( e !== _self && e.owner !== 'parked' && e.sin * _merge.tx + e.cos * _merge.tz < 0.3 ) { _busy = true; return true; } }
/** Somebody rides into the alley we are about to leave. */
function enterTest( e ) {

	const d = e.controller;
	if ( e === _self || e.owner !== 'traffic' || ! d || ! d.lane || d.lane.cls !== 'alley' || e.sin * _merge.tx + e.cos * _merge.tz > - 0.3 && d.lane.kind !== 'connector' ) return;
	if ( d.lane.kind === 'alley' ? d.s < 6 : d.lane.kind === 'connector' && d.way?.kind === 'alley' && d.s > d.lane.length - 5 ) { _busy = true; return true; }

}

function roomTest( e ) { if ( e !== _self && e.owner !== 'parked' && e.velocity < 1.2 ) { _busy = true; return true; } }
function anyTest( e ) { if ( e !== _self ) { _busy = true; return true; } }

function oncomingTest( e ) {

	if ( e === _self ) return;
	const dx = e.x - _merge.x, dz = e.z - _merge.z, across = dz * _merge.tx - dx * _merge.tz;
	if ( Math.abs( across ) < 2 && e.vx * _merge.tx + e.vz * _merge.tz < - 0.5 ) { _busy = true; return true; }

}
