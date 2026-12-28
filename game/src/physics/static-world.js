import { PROP_DEFS } from '../world/prop-defs.js';

const CELL = 16, HALF = 656, N = HALF * 2 / CELL;
const idx = ( v ) => { const i = Math.floor( ( v + HALF ) / CELL ); return i < 0 ? 0 : i >= N ? N - 1 : i; };
export const STATIC_CELL = CELL;

/** All colliders have this one shape, with room for fractions from the start (see entities/vehicle.js). */
class Collider {

	constructor( shape, kind, x, z, hx, hz, yaw, r, y0, y1, extra ) {

		this.shape = shape; this.kind = kind;
		this.x = this.z = this.hx = this.hz = this.sin = this.cos = this.r = this.y0 = this.y1 = this.ex = this.ez = this.breakSpeed = this.drag = NaN;
		this.x = x; this.z = z; this.hx = hx; this.hz = hz; this.sin = Math.sin( yaw ); this.cos = Math.cos( yaw ); this.r = r; this.y0 = y0; this.y1 = y1;
		const c = Math.abs( this.cos ), s = Math.abs( this.sin ), box = shape === 'box';
		this.ex = box ? hx * c + hz * s : r; this.ez = box ? hx * s + hz * c : r;
		this.building = extra?.building ?? null; this.prop = extra?.prop ?? null;
		this.breakable = !! extra?.breakable; this.breakSpeed = extra?.breakSpeed ?? 0; this.drag = extra?.drag ?? 0;
		this.id = 0; this.stamp = 0;

	}

}

/**
 * Immovable colliders in a uniform grid.
 * Collider: { id, shape: 'box'|'circle', kind: 'building'|'solid'|'prop'|'water'|'landmark', x, z, hx, hz, sin, cos, r, y0, y1,
 *             breakable, breakSpeed, drag, prop, building }
 */
export class StaticWorld {

	constructor( city ) {

		this.cells = Array.from( { length: N * N }, () => [] );
		this._stamp = 0;
		this._nextId = 1;
		this.count = 0;
		/** Goes up with every new collider, so remembered clearances expire. */
		this.version = 0;

		for ( const b of city.buildings ) this.addBox( 'building', b.x, b.z, b.w / 2, b.d / 2, 0, 0, b.h, { building: b } );
		for ( const s of city.solids ) if ( s.collide ) this.addBox( 'solid', s.x, s.z, s.w / 2, s.d / 2, 0, s.y0, s.h );
		for ( const w of city.water ) {

			if ( w.type === 'circle' ) this.addCircle( 'water', w.x, w.z, w.r, 0, 0.3 );
			else this.addBox( 'water', w.x, w.z, w.hx, w.hz, 0, 0, 0.3 );

		}

		const { coreTower, crane1, crane2 } = city.landmarks;
		if ( coreTower ) this.addCircle( 'landmark', coreTower.x, coreTower.z, coreTower.radius, 0, coreTower.height );
		for ( const c of [ crane1, crane2 ] ) if ( c ) for ( const sx of [ - 6, 6 ] ) for ( const sz of [ - 4, 4 ] ) this.addBox( 'landmark', c.x + sx, c.z + sz, 0.6, 0.6, 0, 0, 24 );
		for ( const p of city.props.list ) if ( ! p.removed ) this.addProp( p );

	}

	addProp( p ) {

		const def = PROP_DEFS[ p.kind ];
		if ( def.roof ) return null;
		const extra = { prop: p, breakable: def.breakable && ! p.fixed, breakSpeed: def.breakSpeed, drag: def.drag };
		p.collider = def.box
			? this.addBox( 'prop', p.x, p.z, def.box[ 0 ] * p.scale, def.box[ 1 ] * p.scale, p.yaw, 0, def.h * p.scale, extra )
			: this.addCircle( 'prop', p.x, p.z, def.r * p.scale, 0, def.h * p.scale, extra );
		return p.collider;

	}

	addBox( kind, x, z, hx, hz, yaw, y0, y1, extra ) {

		return this._insert( new Collider( 'box', kind, x, z, hx, hz, yaw, 0, y0, y1, extra ) );

	}

	addCircle( kind, x, z, r, y0, y1, extra ) {

		return this._insert( new Collider( 'circle', kind, x, z, r, r, 0, r, y0, y1, extra ) );

	}

	remove( c ) {

		if ( ! c ) return;
		this._each( c, ( cell ) => { const i = cell.indexOf( c ); if ( i >= 0 ) { cell[ i ] = cell[ cell.length - 1 ]; cell.pop(); } } );
		this.count --;

	}

	/** Calls fn(collider) once per collider whose bounds touch the square around (x, z). Return true to stop. Not re-entrant. */
	query( x, z, r, fn ) {

		const stamp = ++ this._stamp;
		const i0 = idx( x - r ), i1 = idx( x + r ), j1 = idx( z + r );
		for ( let j = idx( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const cell = this.cells[ j * N + i ];
			for ( let k = 0; k < cell.length; k ++ ) {

				const c = cell[ k ];
				if ( c.stamp === stamp ) continue;
				c.stamp = stamp;
				if ( Math.abs( c.x - x ) <= c.ex + r && Math.abs( c.z - z ) <= c.ez + r && fn( c ) === true ) return;

			}

		}

	}

	/** The same around the point `p` ({ x, z }): `r` should be a constant, then nothing at all goes to the heap. */
	around( p, r, fn ) {

		const { x, z } = p, stamp = ++ this._stamp;
		const i0 = idx( x - r ), i1 = idx( x + r ), j1 = idx( z + r );
		for ( let j = idx( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const cell = this.cells[ j * N + i ];
			for ( let k = 0; k < cell.length; k ++ ) {

				const c = cell[ k ];
				if ( c.stamp === stamp ) continue;
				c.stamp = stamp;
				if ( Math.abs( c.x - x ) <= c.ex + r && Math.abs( c.z - z ) <= c.ez + r && fn( c ) === true ) return;

			}

		}

	}

	/** Colliders of one grid cell, for the ray walker. */
	cellAt( i, j ) { return i < 0 || j < 0 || i >= N || j >= N ? null : this.cells[ j * N + i ]; }
	nextStamp() { return ++ this._stamp; }
	cellIndex( v ) { return Math.floor( ( v + HALF ) / CELL ); }
	cellBorder( i ) { return i * CELL - HALF; }

	_insert( c ) {

		c.id = this._nextId ++;
		this._each( c, ( cell ) => cell.push( c ) );
		this.count ++; this.version ++;
		return c;

	}

	_each( c, fn ) {

		const i1 = idx( c.x + c.ex ), j1 = idx( c.z + c.ez );
		for ( let j = idx( c.z - c.ez ); j <= j1; j ++ ) for ( let i = idx( c.x - c.ex ); i <= i1; i ++ ) fn( this.cells[ j * N + i ] );

	}

}
