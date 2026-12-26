import { DIRS } from '../world/roads.js';

/**
 * Finds spots for missions in the generated city and measures driving distances. Everything returned is on open ground
 * (tested against colliders, water included) and next to a street.
 */
export class Places {

	constructor( game ) { this.game = game; this._dist = null; this._prev = null; }

	get city() { return this.game.world.city; }
	free( x, z, r = 0.5 ) { return this.game.physics.isFree( x, z, r ); }

	// ---- routes ----------------------------------------------------------------------------------------------

	/** Closest road edge with the distances from there to both of its intersections. */
	_attach( x, z ) {

		const l = this.city.nearestLane( x, z, { max: 260 } );
		if ( ! l ) return null;
		const e = this.city.net.edges[ l.lane.edge ], { intersections: n } = this.city.net;
		const d = ( i ) => Math.abs( n[ i ].x - l.x ) + Math.abs( n[ i ].z - l.z );
		return { e, off: Math.hypot( l.x - x, l.z - z ), da: d( e.a ), db: d( e.b ), x: l.x, z: l.z };

	}

	/**
	 * Shortest way along the streets. @returns {{ length: number, nodes: number[] }} metres and intersection ids in order;
	 * falls back to the grid distance when a point is far from any street.
	 */
	route( ax, az, bx, bz ) {

		const A = this._attach( ax, az ), B = this._attach( bx, bz );
		if ( ! A || ! B ) return { length: Math.abs( ax - bx ) + Math.abs( az - bz ), nodes: [] };
		const extra = A.off + B.off;
		if ( A.e === B.e ) return { length: extra + Math.hypot( A.x - B.x, A.z - B.z ), nodes: [] };

		const { intersections: N, edges: E } = this.city.net;
		const dist = this._dist ??= new Float64Array( N.length ), prev = this._prev ??= new Int32Array( N.length ), done = new Uint8Array( N.length );
		dist.fill( Infinity ); prev.fill( - 1 );
		dist[ A.e.a ] = A.da; dist[ A.e.b ] = A.db;
		for ( ;; ) {

			let k = - 1;
			for ( let i = 0; i < N.length; i ++ ) if ( ! done[ i ] && dist[ i ] < Infinity && ( k < 0 || dist[ i ] < dist[ k ] ) ) k = i;
			if ( k < 0 ) break;
			done[ k ] = 1;
			for ( const id of N[ k ].edges ) {

				if ( id < 0 ) continue;
				const o = E[ id ].a === k ? E[ id ].b : E[ id ].a, d = dist[ k ] + Math.abs( N[ o ].x - N[ k ].x ) + Math.abs( N[ o ].z - N[ k ].z );
				if ( d < dist[ o ] ) { dist[ o ] = d; prev[ o ] = k; }

			}

		}

		const viaA = dist[ B.e.a ] + B.da < dist[ B.e.b ] + B.db;
		const nodes = [];
		for ( let k = viaA ? B.e.a : B.e.b; k >= 0; k = prev[ k ] ) nodes.unshift( k );
		return { length: extra + Math.min( dist[ B.e.a ] + B.da, dist[ B.e.b ] + B.db ), nodes };

	}

	routeLength( ax, az, bx, bz ) { return this.route( ax, az, bx, bz ).length; }

	// ---- spots -----------------------------------------------------------------------------------------------

	/** Uniform pick from the items that pass `ok`. */
	_pick( items, ok ) { const { rng } = this.game; let n = 0, best = null; for ( const it of items ) if ( ok( it ) && rng.next() * ++ n < 1 ) best = it; return best; }

	/**
	 * Point on the pavement beside a street, reachable by car and on foot. The range is measured along the streets and is
	 * widened until something fits.
	 * opts: { min, max, district, filter( node ), avoid: [ { x, z } ], gap }
	 */
	kerb( x, z, opts = {} ) {

		const { min = 100, max = 400, district = null, filter = null, avoid = [], gap = 60 } = opts;
		const nodes = this.city.net.walk.nodes;
		for ( let k = 0; k < 5; k ++ ) {

			const lo = min * ( 1 - k * 0.2 ), hi = max * ( 1 + k * 0.5 );
			const n = this._pick( nodes, ( n ) => {

				if ( n.kind !== 'side' || n.nx === undefined || Math.abs( n.x ) > 545 || Math.abs( n.z ) > 545 ) return false;
				const d = Math.hypot( n.x - x, n.z - z );
				if ( d > hi || d < lo * 0.5 || ( district && this.city.districtAt( n.x + n.nx * 6, n.z + n.nz * 6 ) !== district ) || ( filter && ! filter( n ) ) ) return false;
				if ( avoid.some( ( a ) => Math.hypot( a.x - n.x, a.z - n.z ) < gap ) || ! this.free( n.x, n.z, 0.6 ) ) return false;
				const l = this.routeLength( x, z, n.x, n.z );
				return l >= lo && l <= hi;

			} );
			if ( n ) return { x: n.x, z: n.z, heading: Math.atan2( - n.nx, - n.nz ) };

		}

		const n = this.city.nearestWalkNode( x, z, 800, ( q ) => q.kind === 'side' && Math.hypot( q.x - x, q.z - z ) > 40 );
		return { x: n.x, z: n.z, heading: Math.atan2( - n.nx, - n.nz ) };

	}

	/** Spot in front of a street-facing house. Same options as kerb(). */
	door( x, z, opts = {} ) {

		const { min = 80, max = 350, district = null, avoid = [], gap = 60 } = opts;
		const at = ( b ) => { const [ fx, fz ] = DIRS[ b.front ]; return { x: b.x + fx * ( b.w / 2 + 0.95 ), z: b.z + fz * ( b.d / 2 + 0.95 ), heading: Math.atan2( fx, fz ), fx, fz }; };
		for ( let k = 0; k < 5; k ++ ) {

			const lo = min * ( 1 - k * 0.2 ), hi = max * ( 1 + k * 0.4 );
			const b = this._pick( this.city.buildings, ( b ) => {

				if ( ( b.style !== 'tube' && b.style !== 'old' ) || ( district && b.district !== district ) ) return false;
				const p = at( b ), d = Math.hypot( p.x - x, p.z - z );
				if ( d > hi || d < lo * 0.5 || avoid.some( ( a ) => Math.hypot( a.x - p.x, a.z - p.z ) < gap ) ) return false;
				// pavement in front, carriageway within a few steps, nothing in the way
				if ( Math.abs( p.x ) > 550 || Math.abs( p.z ) > 550 || this.city.roadAt( p.x, p.z ) || ! this.city.isOnRoad( p.x + p.fx * 5, p.z + p.fz * 5 ) ) return false;
				if ( ! this.free( p.x, p.z, 0.5 ) || ! this.free( p.x + p.fx * 1.3, p.z + p.fz * 1.3, 0.5 ) ) return false;
				const l = this.routeLength( x, z, p.x, p.z );
				return l >= lo && l <= hi;

			} );
			if ( b ) return at( b );

		}

		return this.kerb( x, z, { min, max, avoid, gap } );

	}

	/** Room for a scooter on the pavement next to a point that faces the street (`heading`). */
	pavement( at ) {

		const s = Math.sin( at.heading ), c = Math.cos( at.heading );
		for ( const d of [ 3, - 3, 4.2, - 4.2, 5.5, - 5.5, 7, - 7, 9, - 9, 12, - 12 ] ) for ( const o of [ 0.6, 0, - 0.6 ] ) {

			const x = at.x + c * d + s * o, z = at.z - s * d + c * o;
			if ( this.free( x, z, 0.95 ) && ! this.city.isOnRoad( x, z ) ) return { x, z, heading: at.heading };

		}

		return this.bay( at.x, at.z, { car: false } );

	}

	/** Free kerbside place for a vehicle near a point: a parking bay, otherwise the edge of the closest lane. */
	bay( x, z, { min = 0, max = 90, car = true, filter = null, avoid = [], gap = 0 } = {} ) {

		const fits = ( p ) => { const s = Math.sin( p.heading ), c = Math.cos( p.heading ), h = car ? 2 : 0.7, r = car ? 1.05 : 0.5; return this.free( p.x, p.z, r ) && this.free( p.x + s * h, p.z + c * h, r ) && this.free( p.x - s * h, p.z - c * h, r ); };
		let best = null, bd = max;
		for ( const p of this.city.parking ) {

			if ( car && p.size !== 'car' ) continue;
			const d = Math.hypot( p.x - x, p.z - z );
			if ( d < bd && d >= min && ( ! filter || filter( p ) ) && ! avoid.some( ( a ) => Math.hypot( a.x - p.x, a.z - p.z ) < gap ) && fits( p ) ) { bd = d; best = p; }

		}

		if ( best ) return { x: best.x, z: best.z, heading: best.heading };
		const l = this.city.nearestLane( x, z, { max: 200 } );
		return { x: l.x - Math.cos( l.heading ) * 1.2, z: l.z + Math.sin( l.heading ) * 1.2, heading: l.heading };

	}

	/** Spots inside a block that can be walked to from the pavement around it (flood fill), `gap` metres apart. */
	inBlock( b, n, gap, r = 0.7 ) {

		const S = 1.6, w = Math.ceil( ( b.x1 - b.x0 ) / S ), h = Math.ceil( ( b.z1 - b.z0 ) / S ), seen = new Uint8Array( w * h ), queue = [], open = [];
		const X = ( i ) => b.x0 + ( i + 0.5 ) * S, Z = ( j ) => b.z0 + ( j + 0.5 ) * S;
		const visit = ( i, j ) => { if ( i < 0 || j < 0 || i >= w || j >= h || seen[ j * w + i ] ) return; seen[ j * w + i ] = 1; if ( this.free( X( i ), Z( j ), 0.45 ) ) queue.push( j * w + i ); };
		for ( let i = 0; i < w; i ++ ) { visit( i, 0 ); visit( i, h - 1 ); }
		for ( let j = 0; j < h; j ++ ) { visit( 0, j ); visit( w - 1, j ); }
		for ( let k = 0; k < queue.length; k ++ ) {

			const i = queue[ k ] % w, j = ( queue[ k ] - i ) / w;
			if ( i > 5 && j > 5 && i < w - 6 && j < h - 6 && this.free( X( i ), Z( j ), r ) ) open.push( { x: X( i ), z: Z( j ) } );
			visit( i + 1, j ); visit( i - 1, j ); visit( i, j + 1 ); visit( i, j - 1 );

		}

		const out = [];
		for ( let g = gap; out.length < n && g > 3 && open.length; g *= 0.75 ) for ( let k = 0; k < 60 && out.length < n; k ++ ) { const p = this.game.rng.pick( open ); if ( out.every( ( q ) => Math.hypot( q.x - p.x, q.z - p.z ) >= g ) ) out.push( p ); }
		return out;

	}

}

/** Seconds a normal driver needs, with room for mistakes. `stops` = places where one gets off or brakes to a halt. */
export const timeFor = ( metres, stops = 1, speed = 8.5 ) => Math.ceil( metres / speed + stops * 13 );
