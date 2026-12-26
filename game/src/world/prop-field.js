import { PROP_DEFS } from './prop-defs.js';

const CELL = 32, HALF = 640, N = HALF * 2 / CELL;
const idx = ( v ) => Math.min( N - 1, Math.max( 0, Math.floor( ( v + HALF ) / CELL ) ) );

/**
 * All placed props. Record: { id, kind, x, y, z, yaw, scale, alive, fixed }.
 * `alive = false` means it was knocked over (the loose body is simulated by physics/loose-props.js).
 */
export class PropField {

	constructor() {

		this.list = [];
		this.cells = Array.from( { length: N * N }, () => [] );
		/** Bumped whenever a record changes so the renderer refreshes its instances. */
		this.version = 0;

	}

	add( kind, x, z, yaw = 0, opts = {} ) {

		if ( ! PROP_DEFS[ kind ] ) throw new Error( `unknown prop kind ${ kind }` );
		const p = { id: this.list.length, kind, x, y: opts.y ?? null, z, yaw, scale: opts.scale ?? 1, alive: true, fixed: !! opts.fixed, removed: false };
		this.list.push( p );
		this.cells[ idx( z ) * N + idx( x ) ].push( p );
		return p;

	}

	/** Generation-time only: drops props too close to a point. */
	clear( x, z, r ) { this.query( x, z, r, ( p ) => { if ( p.y === null && ! p.fixed ) p.removed = true; } ); }

	query( x, z, r, fn ) {

		const r2 = r * r, i0 = idx( x - r ), i1 = idx( x + r ), j1 = idx( z + r );
		for ( let j = idx( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const c = this.cells[ j * N + i ];
			for ( let k = 0; k < c.length; k ++ ) {

				const p = c[ k ];
				if ( p.removed ) continue;
				const dx = p.x - x, dz = p.z - z;
				if ( dx * dx + dz * dz <= r2 ) fn( p );

			}

		}

	}

}
