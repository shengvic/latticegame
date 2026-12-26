/** Uniform grid of (x, z, item) points for radius queries on static data. */
export class PointGrid {

	constructor( cell = 40, half = 700 ) {

		this.cell = cell; this.half = half;
		this.n = Math.ceil( half * 2 / cell );
		this.cells = Array.from( { length: this.n * this.n }, () => [] );

	}

	_i( v ) { const i = Math.floor( ( v + this.half ) / this.cell ); return i < 0 ? 0 : i >= this.n ? this.n - 1 : i; }

	insert( x, z, item ) { this.cells[ this._i( z ) * this.n + this._i( x ) ].push( { x, z, item } ); }

	/** Calls fn(item, distanceSquared, x, z) for each point within `r`. Return true to stop. */
	query( x, z, r, fn ) {

		const r2 = r * r, i0 = this._i( x - r ), i1 = this._i( x + r ), j1 = this._i( z + r );
		for ( let j = this._i( z - r ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const list = this.cells[ j * this.n + i ];
			for ( let k = 0; k < list.length; k ++ ) {

				const p = list[ k ], dx = p.x - x, dz = p.z - z, d2 = dx * dx + dz * dz;
				if ( d2 <= r2 && fn( p.item, d2, p.x, p.z ) === true ) return;

			}

		}

	}

	/** Closest item accepted by `filter`, searching growing radii up to `max`. */
	nearest( x, z, max = 200, filter = null ) {

		for ( let r = this.cell * 0.6; ; r *= 2 ) {

			const rr = Math.min( r, max );
			let best = null, bd = Infinity;
			this.query( x, z, rr, ( item, d2 ) => { if ( d2 < bd && ( ! filter || filter( item ) ) ) { bd = d2; best = item; } } );
			if ( best || rr >= max ) return best;

		}

	}

}
