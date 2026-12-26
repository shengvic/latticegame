import { WORLD } from '../core/config.js';
import { StaticWorld } from './static-world.js';
import { LooseProps } from './loose-props.js';
import { circleBox, circleCircle, boxBox, boxCircle, rayBox, rayCylinder, makeContact } from './collide.js';

const DYN_CELL = 12, DYN_N = 112, DYN_HALF = DYN_CELL * DYN_N / 2;
const RESTITUTION = 0.16, FRICTION = 0.32;
const MAX_SUBSTEP_TRAVEL = 0.45;

/**
 * Arcade physics on a flat world. Characters are circles, vehicles oriented boxes; heights only matter for rays.
 * Vehicles integrate their own dynamics (`vehicle.integrate(dt)`), this class moves and separates everything.
 */
export class Physics {

	constructor( game ) {

		this.game = game;
		this.statics = new StaticWorld( game.world.city );
		this.loose = new LooseProps( game, this.statics );
		this._dyn = Array.from( { length: DYN_N * DYN_N }, () => [] );
		this._used = [];
		this._c = makeContact();
		this._n = { x: 0, y: 0, z: 0 };

	}

	// ---- step ------------------------------------------------------------------------------------------------

	step( dt ) {

		const { vehicles, characters } = this.game.entities;
		for ( let i = 0; i < vehicles.length; i ++ ) this._stepVehicle( vehicles[ i ], dt );
		this.rebuildDynamic();
		for ( let i = 0; i < vehicles.length; i ++ ) if ( ! vehicles[ i ].asleep ) this._vehicleVsVehicles( vehicles[ i ] );
		for ( let i = 0; i < characters.length; i ++ ) this._stepCharacter( characters[ i ], dt );
		this.loose.step( dt );

	}

	/** Refreshes the dynamic hash. Runs every step; call it by hand only after teleporting many entities. */
	rebuildDynamic() {

		for ( let i = 0; i < this._used.length; i ++ ) this._used[ i ].length = 0;
		this._used.length = 0;
		const { vehicles, characters } = this.game.entities;
		for ( let i = 0; i < vehicles.length; i ++ ) this._put( vehicles[ i ] );
		for ( let i = 0; i < characters.length; i ++ ) if ( ! characters[ i ].vehicle ) this._put( characters[ i ] );

	}

	_put( e ) {

		const c = this._dyn[ dyn( e.z ) * DYN_N + dyn( e.x ) ];
		if ( c.length === 0 ) this._used.push( c );
		c.push( e );

	}

	/** Entities whose centre is within `r`: fn(entity, distanceSquared). type: 'vehicle' | 'character' | undefined. Return true to stop. */
	queryEntities( x, z, r, fn, type ) {

		const r2 = r * r, i0 = dyn( x - r ), i1 = dyn( x + r ), j1 = dyn( z + r );
		for ( let j = dyn( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const c = this._dyn[ j * DYN_N + i ];
			for ( let k = 0; k < c.length; k ++ ) {

				const e = c[ k ];
				if ( e.removed || ( type && e.type !== type ) ) continue;
				const dx = e.x - x, dz = e.z - z, d2 = dx * dx + dz * dz;
				if ( d2 <= r2 && fn( e, d2 ) === true ) return;

			}

		}

	}

	// ---- vehicles --------------------------------------------------------------------------------------------

	_stepVehicle( v, dt ) {

		v.integrate( dt );
		if ( v.asleep ) return;
		const travel = Math.hypot( v.vx, v.vz ) * dt;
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

		const c = this._c, reach = v.radius;
		// colliders are gathered first: breaking a prop edits the grid
		const list = _hits; list.length = 0;
		this.statics.query( v.x, v.z, reach, gather );
		for ( let i = 0; i < list.length; i ++ ) {

			const s = list[ i ];
			if ( ! ( s.shape === 'box' ? boxBox( v, s, c ) : boxCircle( v, s.x, s.z, s.r, c ) ) ) continue;
			const speed = Math.hypot( v.vx, v.vz );

			if ( s.breakable && speed > s.breakSpeed * ( v.def.mass < 400 ? 1.8 : 1 ) ) {

				const keep = Math.max( 0, 1 - s.drag * ( 1200 / v.def.mass ) / speed );
				this.loose.knock( s.prop, v.vx, v.vz, v );
				v.vx *= keep; v.vz *= keep;
				this.game.events.emit( 'vehicle:collide', { vehicle: v, other: s, x: c.cx, z: c.cz, impulse: s.drag } );
				continue;

			}

			v.x += c.nx * c.depth; v.z += c.nz * c.depth;
			const dv = this._impulse( v, null, c );
			if ( dv > 0.6 ) this.game.events.emit( 'vehicle:collide', { vehicle: v, other: s, x: c.cx, z: c.cz, impulse: dv } );

		}

	}

	_vehicleVsVehicles( v ) {

		const c = this._c, list = _hits; list.length = 0;
		this.queryEntities( v.x, v.z, v.radius + 3.2, gather, 'vehicle' );
		for ( let i = 0; i < list.length; i ++ ) {

			const o = list[ i ];
			// each awake pair once: the lower id handles it unless the other one sleeps
			if ( o === v || ( ! o.asleep && o.id < v.id ) || ! boxBox( v, o, c ) ) continue;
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
		const j = - ( 1 + RESTITUTION ) * vn / ( ia + ib + ca * ca * ja + cb * cb * jb );
		const tx = - nz, tz = nx;
		const vt = rvx * tx + rvz * tz;
		const ta = raz * tx - rax * tz, tb = rbz * tx - rbx * tz;
		let jt = - vt / ( ia + ib + ta * ta * ja + tb * tb * jb );
		const lim = FRICTION * j;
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
		ch.x += ( ch.vx + ch.pushX ) * dt; ch.z += ( ch.vz + ch.pushZ ) * dt;
		const f = Math.exp( - 5 * dt );
		ch.pushX *= f; ch.pushZ *= f;
		if ( ! ch.dead ) {

			const list = _hitsC; list.length = 0;
			this.queryEntities( ch.x, ch.z, 4.2, gatherC );
			for ( let i = 0; i < list.length; i ++ ) {

				const o = list[ i ];
				if ( o === ch ) continue;
				if ( o.type === 'vehicle' ) this._characterVsVehicle( ch, o );
				else if ( ! o.dead && o.id > ch.id && circleCircle( ch.x, ch.z, ch.radius, o.x, o.z, o.radius, this._c ) ) {

					const k = this._c.depth * 0.5;
					ch.x += this._c.nx * k; ch.z += this._c.nz * k; o.x -= this._c.nx * k; o.z -= this._c.nz * k;

				}

			}

		}

		this.resolveCircle( ch, ch.radius );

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

	/** Pushes a circle ({x, z}) out of all static colliders and the world bounds. Returns true when something was touched. */
	resolveCircle( p, r ) {

		const c = this._c;
		let hit = false;
		for ( let pass = 0; pass < 2; pass ++ ) {

			let any = false;
			const list = _hitsR; list.length = 0;
			this.statics.query( p.x, p.z, r, gatherR );
			for ( let i = 0; i < list.length; i ++ ) {

				const s = list[ i ];
				if ( ! ( s.shape === 'box' ? circleBox( p.x, p.z, r, s, c ) : circleCircle( p.x, p.z, r, s.x, s.z, s.r, c ) ) ) continue;
				p.x += c.nx * c.depth; p.z += c.nz * c.depth; any = hit = true;

			}

			if ( ! any ) break;

		}

		const b = WORLD.bounds - r;
		p.x = p.x > b ? b : p.x < - b ? - b : p.x; p.z = p.z > b ? b : p.z < - b ? - b : p.z;
		return hit;

	}

	/** True when a circle fits at (x, z) without touching statics or vehicles. */
	isFree( x, z, r, ignore = null ) {

		let free = Math.abs( x ) < WORLD.bounds - r && Math.abs( z ) < WORLD.bounds - r;
		const c = this._c;
		if ( free ) this.statics.query( x, z, r, ( s ) => { if ( s.shape === 'box' ? circleBox( x, z, r, s, c ) : circleCircle( x, z, r, s.x, s.z, s.r, c ) ) { free = false; return true; } } );
		if ( free ) this.queryEntities( x, z, r + 3.2, ( v ) => { if ( v !== ignore && circleBox( x, z, r, v, c ) ) { free = false; return true; } }, 'vehicle' );
		return free;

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
			const inv = ( d ) => Math.abs( d ) < 1e-9 ? Infinity : 1 / d;
			const ix = inv( dx ), iz = inv( dz );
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

		const skip = ( e ) => e === ignore || ( Array.isArray( ignore ) && ignore.includes( e ) );
		const near = ( e, r ) => { // bounding circle against the ray on the ground plane
			const px = e.x - ox, pz = e.z - oz, h2 = dx * dx + dz * dz;
			const t = h2 > 1e-9 ? Math.min( best, Math.max( 0, ( px * dx + pz * dz ) / h2 ) ) : 0;
			const qx = px - dx * t, qz = pz - dz * t;
			return qx * qx + qz * qz <= r * r;
		};

		if ( vehicles ) for ( const v of this.game.entities.vehicles ) {

			if ( skip( v ) || ! near( v, v.radius ) ) continue;
			const d = rayBox( ox, oy, oz, dx, dy, dz, v, 0.12, v.def.size[ 2 ], best, n );
			if ( d >= 0 && d < best ) { best = d; type = 'vehicle'; entity = v; collider = null; nx = n.x; ny = n.y; nz = n.z; }

		}

		if ( characters ) for ( const c of this.game.entities.characters ) {

			if ( skip( c ) || c.dead || ( c.vehicle && ! c.vehicle.def.open ) || ! near( c, 0.6 ) ) continue;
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
		const l = Math.hypot( _d.x, _d.y, _d.z );
		if ( l < 0.01 ) return true;
		_d.x /= l; _d.y /= l; _d.z /= l;
		return this.raycast( a, _d, l, _losOpts ) === null;

	}

	reset() { this.loose.reset(); this.rebuildDynamic(); }

}

const dyn = ( v ) => { const i = Math.floor( ( v + DYN_HALF ) / DYN_CELL ); return i < 0 ? 0 : i >= DYN_N ? DYN_N - 1 : i; };
// one scratch list per caller: event handlers may re-enter resolveCircle while a vehicle loop is running
const _hits = [], _hitsC = [], _hitsR = [];
const gather = ( c ) => { _hits.push( c ); }, gatherC = ( c ) => { _hitsC.push( c ); }, gatherR = ( c ) => { _hitsR.push( c ); };
const _d = { x: 0, y: 0, z: 0 };
const _losOpts = { props: false, vehicles: false, characters: false, ground: false, out: { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 } };
