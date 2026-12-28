import { WORLD } from '../core/config.js';
import { StaticWorld } from './static-world.js';
import { LooseProps } from './loose-props.js';
import { circleBox, circleCircle, boxBox, boxCircle, brushPast, rayBox, rayCylinder, makeContact } from './collide.js';

const DYN_CELL = 12, DYN_N = 112, DYN_HALF = DYN_CELL * DYN_N / 2;
const RESTITUTION = 0.16, FRICTION = 0.32;
/** Scraping along something: bodywork slides, it does not bite. */
const SCRAPE_RESTITUTION = 0.06, SCRAPE_FRICTION = 0.1;
/** Overlap in metres up to which a clipped corner lets a car past, and how far one sub-step moves it aside. */
const BRUSH = 0.45, BRUSH_STEP = 0.14;
/** Wider than half the diagonal of any vehicle, and than anybody: constants, so that looking around costs no garbage. */
const BODY = 3.2, PERSON = 0.5;
const MAX_SUBSTEP_TRAVEL = 0.45;
/** Colliders are looked for this much further out (m); when there are none the search rests until the body has moved that far. */
const CLEAR = 1;

/**
 * Arcade physics on a flat world. Characters are circles, vehicles oriented boxes; heights only matter for rays.
 * Vehicles integrate their own dynamics (`vehicle.integrate(dt)`), this class moves and separates everything.
 */
export class Physics {

	constructor( game ) {

		this.game = game;
		this.statics = new StaticWorld( game.world.city );
		this.loose = new LooseProps( game, this.statics );
		// dynamic hash: first entity per cell and the next one in the same cell, as indices into _ents
		this._head = new Int32Array( DYN_N * DYN_N ).fill( - 1 );
		this._next = new Int32Array( 1024 );
		this._cell = new Int32Array( 1024 );
		this._ents = [];
		this._count = 0;
		this._tick = 0;
		this._c = makeContact();
		this._n = { x: NaN, y: NaN, z: NaN };
		/** Question and answer of sweep(). */
		this.ray = { x: NaN, y: NaN, z: NaN, dx: NaN, dy: NaN, dz: NaN, max: NaN, pad: NaN, free: NaN };

	}

	// ---- step ------------------------------------------------------------------------------------------------

	step( dt ) {

		const { vehicles, characters } = this.game.entities;
		this._tick ++;
		for ( let i = 0; i < vehicles.length; i ++ ) this._stepVehicle( vehicles[ i ], dt );
		this.rebuildDynamic();
		for ( let i = 0; i < vehicles.length; i ++ ) if ( ! vehicles[ i ].asleep ) this._vehicleVsVehicles( vehicles[ i ] );
		for ( let i = 0; i < characters.length; i ++ ) this._stepCharacter( characters[ i ], dt );
		this.loose.step( dt );

	}

	/** Refreshes the dynamic hash. Runs every step; call it by hand only after teleporting many entities. */
	rebuildDynamic() {

		const before = this._count;
		for ( let i = 0; i < before; i ++ ) this._head[ this._cell[ i ] ] = - 1;
		this._count = 0;
		const { vehicles, characters } = this.game.entities;
		for ( let i = 0; i < vehicles.length; i ++ ) this._put( vehicles[ i ] );
		for ( let i = 0; i < characters.length; i ++ ) if ( ! characters[ i ].vehicle ) this._put( characters[ i ] );
		for ( let i = this._count; i < before; i ++ ) this._ents[ i ] = null;

	}

	_put( e ) {

		const n = this._count, c = dyn( e.z ) * DYN_N + dyn( e.x );
		if ( n >= this._next.length ) return;
		this._ents[ n ] = e; this._cell[ n ] = c;
		this._next[ n ] = this._head[ c ]; this._head[ c ] = n;
		this._count = n + 1;

	}

	/** Entities whose centre is within `r`: fn(entity, distanceSquared). type: 'vehicle' | 'character' | undefined. Return true to stop. */
	queryEntities( x, z, r, fn, type ) {

		const r2 = r * r, i0 = dyn( x - r ), i1 = dyn( x + r ), j1 = dyn( z + r );
		for ( let j = dyn( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			for ( let k = this._head[ j * DYN_N + i ]; k >= 0; k = this._next[ k ] ) {

				const e = this._ents[ k ];
				if ( e.removed || ( type && e.type !== type ) ) continue;
				const dx = e.x - x, dz = e.z - z, d2 = dx * dx + dz * dz;
				if ( d2 <= r2 && fn( e, d2 ) === true ) return;

			}

		}

	}

	/** Like queryEntities() around the point `p` ({ x, z }), fn(entity) only. Numbers handed to a function end up on the heap: make `r` a constant or whole. */
	around( p, r, fn, type ) {

		const { x, z } = p, r2 = r * r, i0 = dyn( x - r ), i1 = dyn( x + r ), j1 = dyn( z + r );
		for ( let j = dyn( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			for ( let k = this._head[ j * DYN_N + i ]; k >= 0; k = this._next[ k ] ) {

				const e = this._ents[ k ];
				if ( e.removed || ( type && e.type !== type ) ) continue;
				const dx = e.x - x, dz = e.z - z;
				if ( dx * dx + dz * dz <= r2 && fn( e ) === true ) return;

			}

		}

	}

	// ---- vehicles --------------------------------------------------------------------------------------------

	_stepVehicle( v, dt ) {

		v.integrate( dt );
		if ( v.asleep ) return;
		const travel = Math.sqrt( v.vx * v.vx + v.vz * v.vz ) * dt;
		const n = Math.min( 12, Math.max( 1, Math.ceil( travel / MAX_SUBSTEP_TRAVEL ) ) );
		const h = dt / n;
		for ( let k = 0; k < n; k ++ ) {

			v.x += v.vx * h; v.z += v.vz * h; v.heading += v.yawRate * h;
			v.sin = Math.sin( v.heading ); v.cos = Math.cos( v.heading );
			this._vehicleVsStatics( v );

		}

		const b = WORLD.bounds - 2;
		if ( v.x > b || v.x < - b ) { v.x = v.x > 0 ? b : - b; v.vx *= - 0.3; }
		if ( v.z > b || v.z < - b ) { v.z = v.z > 0 ? b : - b; v.vz *= - 0.3; }

	}

	_vehicleVsStatics( v ) {

		if ( this._isClear( v ) ) return;
		const c = this._c, list = _hits;
		// colliders are gathered first: breaking a prop edits the grid
		_nh = 0; _who = v;
		this.statics.around( v, BODY + CLEAR, gatherNear );
		if ( _nh === 0 ) { this._setClear( v ); return; }
		v.clear = 0;
		const ghost = v.ghost > 0, hx = v.hx, hz = v.hz;
		if ( ghost ) { v.hx *= 0.85; v.hz *= 0.92; }
		for ( let i = 0, n = _nh; i < n; i ++ ) {

			const s = list[ i ];
			if ( ! ( s.shape === 'box' ? boxBox( v, s, c ) : boxCircle( v, s.x, s.z, s.r, c ) ) ) continue;
			const speed = Math.sqrt( v.vx * v.vx + v.vz * v.vz );

			if ( ghost && s.kind === 'prop' && s.prop.kind !== 'prop_bollard' ) { v.ghost = Math.max( v.ghost, 0.1 ); continue; } // still inside: stays open
			if ( s.breakable && ( speed > breakSpeed( v, s ) || v._jam > 0.5 ) ) {

				const keep = Math.max( v.controller === null ? 0.72 : 0, 1 - s.drag * ( 1200 / v.def.mass ) / Math.max( speed, 0.1 ) );
				this.loose.knock( s.prop, v.vx, v.vz, v );
				v.vx *= keep; v.vz *= keep;
				this.game.events.emit( 'vehicle:collide', { vehicle: v, other: s, x: c.cx, z: c.cz, impulse: s.drag } );
				continue;

			}

			if ( speed > 4 && brushPast( v, s, s.shape !== 'box', BRUSH, c ) ) { if ( c.depth > BRUSH_STEP ) c.depth = BRUSH_STEP; this._scrape( v, s, speed, c ); }
			v.x += c.nx * c.depth; v.z += c.nz * c.depth;
			const dv = this._impulse( v, null, c );
			if ( dv > 0.6 ) this.game.events.emit( 'vehicle:collide', { vehicle: v, other: s, x: c.cx, z: c.cz, impulse: dv } );

		}

		v.hx = hx; v.hz = hz;

	}

	_vehicleVsVehicles( v ) {

		const c = this._c, list = _hits;
		_nh = 0;
		this.around( v, BODY * 2, gather, 'vehicle' );
		for ( let i = 0, n = _nh; i < n; i ++ ) {

			const o = list[ i ];
			// each awake pair once: the lower id handles it unless the other one sleeps
			if ( o === v || ( ! o.asleep && o.id < v.id ) || ! boxBox( v, o, c ) ) continue;
			const rvx = v.vx - o.vx, rvz = v.vz - o.vz;
			if ( rvx * rvx + rvz * rvz > 16 && brushPast( v, o, false, BRUSH, c ) ) { if ( c.depth > BRUSH_STEP * 2 ) c.depth = BRUSH_STEP * 2; /* this runs once per step */ this._scrape( v, o, 9, c ); }
			const mv = 1 / v.def.mass, mo = 1 / o.def.mass, k = c.depth / ( mv + mo );
			v.x += c.nx * k * mv; v.z += c.nz * k * mv;
			o.x -= c.nx * k * mo; o.z -= c.nz * k * mo;
			o.wake();
			const dv = this._impulse( v, o, c );
			if ( dv > 0.6 ) {

				this.game.events.emit( 'vehicle:collide', { vehicle: v, other: o, x: c.cx, z: c.cz, impulse: dv } );
				this.game.events.emit( 'vehicle:collide', { vehicle: o, other: v, x: c.cx, z: c.cz, impulse: dv * v.def.mass / o.def.mass } );

			}

		}

	}

	/** Nothing was within CLEAR metres where it was last looked at, and it is still that close to the spot, however it got here. */
	_isClear( e ) { return e.clear > 0 && e.clearVersion === this.statics.version && ( e.x - e.clearX ) ** 2 + ( e.z - e.clearZ ) ** 2 < e.clear * e.clear; }
	_setClear( e ) { e.clear = CLEAR; e.clearVersion = this.statics.version; e.clearX = e.x; e.clearZ = e.z; }

	/** Brushing past costs hardly any speed, but it is heard and seen: a light contact now and then. */
	_scrape( v, other, speed, c ) {

		const { events, time } = this.game;
		if ( speed < 6 || time - v.scraped < 0.25 ) return;
		v.scraped = time;
		events.emit( 'vehicle:collide', { vehicle: v, other, x: c.cx, z: c.cz, impulse: 1.4 } );
		if ( other.type === 'vehicle' ) events.emit( 'vehicle:collide', { vehicle: other, other: v, x: c.cx, z: c.cz, impulse: 1.4 } );

	}

	/** Resolves velocities at contact `c` (normal towards a). b may be null (static). Returns the speed change of `a` in m/s. */
	_impulse( a, b, c ) {

		const rax = c.cx - a.x, raz = c.cz - a.z;
		const rbx = b ? c.cx - b.x : 0, rbz = b ? c.cz - b.z : 0;
		const { nx, nz } = c;
		const rvx = a.vx + a.yawRate * raz - ( b ? b.vx + b.yawRate * rbz : 0 );
		const rvz = a.vz - a.yawRate * rax - ( b ? b.vz - b.yawRate * rbx : 0 );
		const vn = rvx * nx + rvz * nz;
		if ( vn >= 0 ) return 0;
		const ia = 1 / a.def.mass, ib = b ? 1 / b.def.mass : 0, ja = a.invInertia, jb = b ? b.invInertia : 0;
		const ca = raz * nx - rax * nz, cb = rbz * nx - rbx * nz;
		const tx = - nz, tz = nx;
		const vt = rvx * tx + rvz * tz, scrape = Math.abs( vt ) > - vn * 1.2;
		const j = - ( 1 + ( scrape ? SCRAPE_RESTITUTION : RESTITUTION ) ) * vn / ( ia + ib + ca * ca * ja + cb * cb * jb );
		const ta = raz * tx - rax * tz, tb = rbz * tx - rbx * tz;
		let jt = - vt / ( ia + ib + ta * ta * ja + tb * tb * jb );
		const lim = ( scrape ? SCRAPE_FRICTION : FRICTION ) * j;
		jt = jt > lim ? lim : jt < - lim ? - lim : jt;
		const ix = nx * j + tx * jt, iz = nz * j + tz * jt;
		a.vx += ix * ia; a.vz += iz * ia; a.yawRate += ( raz * ix - rax * iz ) * ja;
		a.onImpact( - vn );
		if ( b ) { b.vx -= ix * ib; b.vz -= iz * ib; b.yawRate -= ( rbz * ix - rbx * iz ) * jb; b.onImpact( - vn ); }
		return j * ia;

	}

	// ---- characters ------------------------------------------------------------------------------------------

	_stepCharacter( ch, dt ) {

		if ( ch.vehicle || ch.noCollide ) return;
		const mx = ch.vx + ch.pushX, mz = ch.vz + ch.pushZ, me = this.game.player.character;
		// people further off are separated from each other less often
		const far = me !== null && ch !== me && ( ch.x - me.x ) ** 2 + ( ch.z - me.z ) ** 2 > 40 * 40;
		const turn = ( ch.id + this._tick ) % ( far ? 4 : 2 ) === 0 || ch === me;
		if ( mx !== 0 || mz !== 0 ) {

			ch.x += mx * dt; ch.z += mz * dt;
			if ( ch.pushX !== 0 || ch.pushZ !== 0 ) { const f = Math.exp( - 5 * dt ); ch.pushX *= f; ch.pushZ *= f; if ( ch.pushX * ch.pushX + ch.pushZ * ch.pushZ < 1e-4 ) ch.pushX = ch.pushZ = 0; }

		} else if ( ! turn ) return;
		if ( ! ch.dead && turn ) {

			const list = _hitsC; _nc = 0;
			this.around( ch, 4.2, gatherC );
			for ( let i = 0, n = _nc; i < n; i ++ ) {

				const o = list[ i ];
				if ( o === ch ) continue;
				if ( o.type === 'vehicle' ) this._characterVsVehicle( ch, o );
				else if ( ! o.dead && o.id > ch.id && circleCircle( ch.x, ch.z, ch.radius, o.x, o.z, o.radius, this._c ) ) {

					const k = this._c.depth * 0.5;
					ch.x += this._c.nx * k; ch.z += this._c.nz * k; o.x -= this._c.nx * k; o.z -= this._c.nz * k;

				}

			}

		}

		if ( ch === this.game.player.character ) this._climb( ch );
		else {

			if ( this._isClear( ch ) ) return;
			_nh = 0; _who = ch;
			this.statics.around( ch, PERSON + CLEAR, gatherNear );
			if ( _nh === 0 ) { this._setClear( ch ); return; }
			ch.clear = 0;
			this.resolveCircle( ch );

		}

	}

	/** The player gets over and onto low things (crates, benches, planters): what the feet are above, or nearly, does not push back but carries. */
	_climb( ch ) {

		_climb.y = ch.grounded ? ch.y + 0.12 : ch.y + 0.3; _climb.x = ch.x; _climb.z = ch.z; _climb.top = 0; _climb.c = this._c;
		this.statics.around( ch, PERSON, underfoot );
		ch.support = _climb.top;
		this.resolveCircle( ch, undefined, _climb.y );

	}

	_characterVsVehicle( ch, v ) {

		const c = this._c;
		if ( ch.y > v.def.size[ 2 ] || ! circleBox( ch.x, ch.z, ch.radius, v, c ) ) return;
		ch.x += c.nx * c.depth; ch.z += c.nz * c.depth;
		// the vehicle's own share of the closing speed: whoever runs into a parked car is not hit by it, and running away from a moving one still softens the blow
		const own = ( v.vx + v.yawRate * ( c.cz - v.z ) ) * c.nx + ( v.vz - v.yawRate * ( c.cx - v.x ) ) * c.nz, into = Math.min( own, own - ch.vx * c.nx - ch.vz * c.nz );
		if ( into > 2.5 && ch.hitCooldown <= 0 ) {

			ch.hitCooldown = 0.6;
			ch.pushX += c.nx * into * 1.1 + v.vx * 0.25; ch.pushZ += c.nz * into * 1.1 + v.vz * 0.25;
			this.game.events.emit( 'vehicle:hitCharacter', { vehicle: v, character: ch, speed: into, x: c.cx, z: c.cz } );

		}

	}

	/** Pushes a circle ({x, z}, with a radius of its own unless one is given) out of all static colliders (that reach above `feet`) and the world bounds. Returns true when something was touched. */
	resolveCircle( p, radius = undefined, feet = - 1 ) {

		const c = this._c, r = radius === undefined ? p.radius : radius;
		let hit = false;
		for ( let pass = 0; pass < 2; pass ++ ) {

			let any = false;
			const list = _hitsR; _nr = 0;
			this.statics.around( p, r < PERSON ? PERSON : Math.ceil( r ), gatherR );
			for ( let i = 0, n = _nr; i < n; i ++ ) {

				const s = list[ i ];
				if ( s.y1 < feet && s.kind !== 'water' ) continue;
				if ( ! ( s.shape === 'box' ? circleBox( p.x, p.z, r, s, c ) : circleCircle( p.x, p.z, r, s.x, s.z, s.r, c ) ) ) continue;
				p.x += c.nx * c.depth; p.z += c.nz * c.depth; any = hit = true;

			}

			if ( ! any ) break;

		}

		const b = WORLD.bounds - r;
		p.x = p.x > b ? b : p.x < - b ? - b : p.x; p.z = p.z > b ? b : p.z < - b ? - b : p.z;
		return hit;

	}

	/**
	 * How far something `pad` metres thick can go along `ray` before a building stops it (`ray.free`): for the camera, no garbage, which is
	 * why question and answer are fields. A building the start is closer to than `pad` counts with the gap there is, so the answer changes
	 * smoothly along a wall. dx, dy, dz must be normalised.
	 */
	sweep() {

		const { x, y, z, dx, dy, dz, max, pad } = this.ray;
		_ns = 0;
		_mid.x = x + dx * max * 0.5; _mid.z = z + dz * max * 0.5;
		this.statics.around( _mid, Math.ceil( max * 0.5 + pad ), gatherS );
		let best = max;
		for ( let i = 0; i < _ns; i ++ ) {

			const c = _sweep[ i ], px = x - c.x, pz = z - c.z, y0 = c.y0, y1 = c.y1 + pad;
			if ( c.shape !== 'box' ) {

				const gap = Math.sqrt( px * px + pz * pz ) - c.r;
				if ( gap <= 0.02 && y < c.y1 && y > y0 ) continue; // starts inside: nothing useful to say
				const d = rayCylinder( x, y, z, dx, dy, dz, c.x, c.z, c.r + Math.max( 0, Math.min( pad, gap - 0.02 ) ), y0, y1, best, this._n );
				if ( d >= 0 && d < best ) best = d;
				continue;

			}

			// rayBox() written out
			const lx = px * c.cos - pz * c.sin, lz = px * c.sin + pz * c.cos, gap = Math.max( Math.abs( lx ) - c.hx, Math.abs( lz ) - c.hz );
			if ( gap <= 0.02 && y < c.y1 && y > y0 ) continue;
			const p = Math.max( 0, Math.min( pad, gap - 0.02 ) ), hx = c.hx + p, hz = c.hz + p;
			const rx = dx * c.cos - dz * c.sin, rz = dx * c.sin + dz * c.cos;
			let t0 = 0, t1 = best;
			if ( Math.abs( rx ) < 1e-9 ) { if ( Math.abs( lx ) > hx ) continue; }
			else { const m = - lx / rx, h = hx / Math.abs( rx ); t0 = Math.max( t0, m - h ); t1 = Math.min( t1, m + h ); }
			if ( Math.abs( rz ) < 1e-9 ) { if ( Math.abs( lz ) > hz ) continue; }
			else { const m = - lz / rz, h = hz / Math.abs( rz ); t0 = Math.max( t0, m - h ); t1 = Math.min( t1, m + h ); }
			if ( Math.abs( dy ) < 1e-9 ) { if ( y < y0 || y > y1 ) continue; }
			else { const a = ( y0 - y ) / dy, b = ( y1 - y ) / dy; t0 = Math.max( t0, Math.min( a, b ) ); t1 = Math.min( t1, Math.max( a, b ) ); }
			if ( t0 > 0 && t0 <= t1 && t0 < best ) best = t0;

		}

		this.ray.free = best;

	}

	/** Is the point inside a building, or closer to its walls than `pad`? */
	inWalls( x, y, z, pad ) {

		_ns = 0;
		this.statics.query( x, z, pad, gatherS );
		for ( let i = 0; i < _ns; i ++ ) {

			const c = _sweep[ i ];
			if ( y < c.y1 + pad && y > c.y0 - pad && circleBoxOrRound( x, z, pad, c, this._c ) ) return true;

		}

		return false;

	}

	/** True when a circle fits at (x, z) without touching statics or vehicles. */
	isFree( x, z, r, ignore = null ) {

		if ( Math.abs( x ) >= WORLD.bounds - r || Math.abs( z ) >= WORLD.bounds - r ) return false;
		_free.x = x; _free.z = z; _free.r = r; _free.c = this._c; _free.ignore = ignore; _free.ok = true;
		this.statics.query( x, z, r, freeStatic );
		if ( _free.ok ) this.queryEntities( x, z, r + 3.2, freeVehicle, 'vehicle' );
		return _free.ok;

	}

	// ---- rays ------------------------------------------------------------------------------------------------

	/**
	 * Nearest hit along a ray. `dir` must be normalised.
	 * opts: { statics = true, props = true, vehicles = true, characters = true, ground = true, water = false,
	 *         ignore: entity | entity[] , out: result object to reuse }
	 * @returns {{ type: 'building'|'solid'|'landmark'|'prop'|'vehicle'|'character'|'ground', entity, collider, point:{x,y,z}, normal:{x,y,z}, distance } | null}
	 */
	raycast( origin, dir, maxDist = 100, opts = {} ) {

		const { statics = true, props = true, vehicles = true, characters = true, ground = true, water = false, ignore = null } = opts;
		const ox = origin.x, oy = origin.y, oz = origin.z, dx = dir.x, dy = dir.y, dz = dir.z;
		const n = this._n;
		let best = maxDist, type = null, entity = null, collider = null, nx = 0, ny = 1, nz = 0;

		if ( ground && dy < - 1e-6 ) { const t = - oy / dy; if ( t >= 0 && t < best ) { best = t; type = 'ground'; } }

		if ( statics || props ) {

			// Walk the static grid cell by cell, stop once a hit is closer than the next cell.
			const S = this.statics, stamp = S.nextStamp();
			let i = S.cellIndex( ox ), j = S.cellIndex( oz );
			const si = dx > 0 ? 1 : - 1, sj = dz > 0 ? 1 : - 1;
			const ix = Math.abs( dx ) < 1e-9 ? Infinity : 1 / dx, iz = Math.abs( dz ) < 1e-9 ? Infinity : 1 / dz;
			let tx = ix === Infinity ? Infinity : ( S.cellBorder( i + ( si > 0 ? 1 : 0 ) ) - ox ) * ix, tz = iz === Infinity ? Infinity : ( S.cellBorder( j + ( sj > 0 ? 1 : 0 ) ) - oz ) * iz;
			const stepX = Math.abs( S.cellBorder( 1 ) - S.cellBorder( 0 ) ) * Math.abs( ix ), stepZ = Math.abs( S.cellBorder( 1 ) - S.cellBorder( 0 ) ) * Math.abs( iz );
			let t = 0;
			for ( let guard = 0; guard < 400 && t < best; guard ++ ) {

				const cell = S.cellAt( i, j );
				if ( cell ) for ( let k = 0; k < cell.length; k ++ ) {

					const c = cell[ k ];
					if ( c.stamp === stamp ) continue;
					c.stamp = stamp;
					if ( c.kind === 'prop' ? ! props : c.kind === 'water' ? ! water : ! statics ) continue;
					const d = c.shape === 'box' ? rayBox( ox, oy, oz, dx, dy, dz, c, c.y0, c.y1, best, n ) : rayCylinder( ox, oy, oz, dx, dy, dz, c.x, c.z, c.r, c.y0, c.y1, best, n );
					if ( d >= 0 && d < best ) { best = d; type = c.kind; entity = c.prop ?? c.building ?? null; collider = c; nx = n.x; ny = n.y; nz = n.z; }

				}

				if ( tx < tz ) { t = tx; tx += stepX; i += si; } else { t = tz; tz += stepZ; j += sj; }

			}

		}

		const { vehicles: cars, characters: people } = this.game.entities;
		if ( vehicles ) for ( let i = 0; i < cars.length; i ++ ) {

			const v = cars[ i ];
			if ( skip( v, ignore ) || ! near( v, v.radius, ox, oz, dx, dz, best ) ) continue;
			const d = rayBox( ox, oy, oz, dx, dy, dz, v, 0.12, v.def.size[ 2 ], best, n );
			if ( d >= 0 && d < best ) { best = d; type = 'vehicle'; entity = v; collider = null; nx = n.x; ny = n.y; nz = n.z; }

		}

		if ( characters ) for ( let i = 0; i < people.length; i ++ ) {

			const c = people[ i ];
			if ( skip( c, ignore ) || c.dead || ( c.vehicle && ! c.vehicle.def.open ) || ! near( c, 0.6, ox, oz, dx, dz, best ) ) continue;
			const d = rayCylinder( ox, oy, oz, dx, dy, dz, c.x, c.z, 0.33, c.y, c.y + c.height, best, n );
			if ( d >= 0 && d < best ) { best = d; type = 'character'; entity = c; collider = null; nx = n.x; ny = n.y; nz = n.z; }

		}

		if ( type === null ) return null;
		const out = opts.out ?? { type, entity, collider, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
		out.type = type; out.entity = entity; out.collider = collider; out.distance = best;
		out.point.x = ox + dx * best; out.point.y = oy + dy * best; out.point.z = oz + dz * best;
		out.normal.x = nx; out.normal.y = ny; out.normal.z = nz;
		return out;

	}

	/** Cheap visibility test between two points ({x,y,z}) against buildings and solids only. */
	lineOfSight( a, b ) {

		_d.x = b.x - a.x; _d.y = b.y - a.y; _d.z = b.z - a.z;
		const l = Math.sqrt( _d.x * _d.x + _d.y * _d.y + _d.z * _d.z );
		if ( l < 0.01 ) return true;
		_d.x /= l; _d.y /= l; _d.z /= l;
		return this.raycast( a, _d, l, _losOpts ) === null;

	}

	reset() { this.loose.reset(); this.rebuildDynamic(); }

}

/**
 * Speed at which a vehicle takes a prop with it. Whoever drives by hand goes through street furniture that is not anchored
 * (bins, crates, benches) at walking pace and through posts and stalls at a trot; the AI keeps the numbers of prop-defs.js.
 */
const breakSpeed = ( v, s ) => v.controller === null && v.occupants[ 0 ] !== null ? Math.min( s.breakSpeed, s.drag > 1.5 ? 3 : 1 ) * ( v.def.mass < 400 ? 1.5 : 1 ) : s.breakSpeed * ( v.def.mass < 400 ? 1.8 : 1 );

const skip = ( e, ignore ) => ignore !== null && ( e === ignore || ( Array.isArray( ignore ) && ignore.includes( e ) ) );
/** Bounding circle against a ray on the ground plane. */
function near( e, r, ox, oz, dx, dz, max ) {

	const px = e.x - ox, pz = e.z - oz, h2 = dx * dx + dz * dz;
	const t = h2 > 1e-9 ? Math.min( max, Math.max( 0, ( px * dx + pz * dz ) / h2 ) ) : 0;
	const qx = px - dx * t, qz = pz - dz * t;
	return qx * qx + qz * qz <= r * r;

}

const _free = { x: NaN, z: NaN, r: NaN, c: null, ignore: null, ok: true };
const freeStatic = ( s ) => { if ( circleBoxOrRound( _free.x, _free.z, _free.r, s, _free.c ) ) { _free.ok = false; return true; } };
const freeVehicle = ( v ) => { if ( v !== _free.ignore && circleBox( _free.x, _free.z, _free.r, v, _free.c ) ) { _free.ok = false; return true; } };
const circleBoxOrRound = ( x, z, r, s, c ) => s.shape === 'box' ? circleBox( x, z, r, s, c ) : circleCircle( x, z, r, s.x, s.z, s.r, c );
const _climb = { x: NaN, y: NaN, z: NaN, top: NaN, c: null };
const underfoot = ( s ) => { if ( s.kind !== 'water' && s.y1 < _climb.y && s.y1 > _climb.top && circleBoxOrRound( _climb.x, _climb.z, 0.2, s, _climb.c ) ) _climb.top = s.y1; };
const _sweep = [], _mid = { x: NaN, z: NaN };
const gatherS = ( s ) => { if ( s.kind !== 'prop' && s.kind !== 'water' ) _sweep[ _ns ++ ] = s; };

const dyn = ( v ) => { const i = Math.floor( ( v + DYN_HALF ) / DYN_CELL ); return i < 0 ? 0 : i >= DYN_N ? DYN_N - 1 : i; };
// one scratch list per caller: event handlers may re-enter resolveCircle while a vehicle loop is running
const _hits = [], _hitsC = [], _hitsR = [];
// lists with their own counters: setting length = 0 would throw the storage away every time
let _nh = 0, _nc = 0, _nr = 0, _ns = 0;
const gather = ( c ) => { _hits[ _nh ++ ] = c; }, gatherC = ( c ) => { _hitsC[ _nc ++ ] = c; }, gatherR = ( c ) => { _hitsR[ _nr ++ ] = c; };
/** Only what is really within CLEAR of the body that asks. */
let _who = null;
const gatherNear = ( c ) => { const r = _who.radius + CLEAR; if ( Math.abs( c.x - _who.x ) <= c.ex + r && Math.abs( c.z - _who.z ) <= c.ez + r ) _hits[ _nh ++ ] = c; };
const _d = { x: NaN, y: NaN, z: NaN };
const _losOpts = { props: false, vehicles: false, characters: false, ground: false, out: { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 } };
