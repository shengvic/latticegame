import { WORLD } from '../core/config.js';
import { SUPERBLOCKS } from './roads.js';

/**
 * Blocks -> lots -> buildings. Pure data.
 *
 * Building: { id, block, district, style, variant, x, z, w, d, h, floorH, front, windows, ground, roof, color, trim, seed, tiers }
 *  - w/d are the extents along X/Z of the footprint (axis aligned), h the total height above the kerb.
 *  - front: direction index of the main facade (0:+Z 1:+X 2:-Z 3:-X); windows: bitmask of sides that have windows.
 *  - tiers: stacked volumes [{ x, z, w, d, y0, y1, shape: box|chamfer|round }]; tiers[0] is the footprint used for collision.
 */

/** District letter per grid cell, north row first. */
const MAP = [
	'OOORRRLLLLL',
	'OOOORRRLLLL',
	'OOOODDDLLLL',
	'OOODDDDDLLL',
	'OODDDDDDDRR',
	'RRDDDPDDDRR',
	'RRDDDDDDDHH',
	'RRRDDDDDHHH',
	'RRRRDDDHHHH',
	'RRRRRRHHHHH',
	'RRRRRRHHHHH'
];

export const DISTRICTS = {
	downtown: { id: 'downtown', vi: 'Trung tâm Lõi', en: 'Core Downtown' },
	oldquarter: { id: 'oldquarter', vi: 'Phố Cổ', en: 'Old Quarter' },
	residential: { id: 'residential', vi: 'Khu Dân Cư', en: 'Residential' },
	lakeside: { id: 'lakeside', vi: 'Ven Hồ', en: 'Lakeside' },
	harbor: { id: 'harbor', vi: 'Cảng Hải Đăng', en: 'Hải Đăng Harbor' },
	void: { id: 'void', vi: 'Rìa Mô Phỏng', en: 'Simulation Edge' }
};
const LETTER = { D: 'downtown', P: 'downtown', O: 'oldquarter', R: 'residential', L: 'lakeside', H: 'harbor' };

const PALETTE = {
	tube: [ 0xe8c77e, 0x8fc7bd, 0xe09a7f, 0xf0e2c0, 0x9fc3a0, 0xd9a3a8, 0x8fb2cf, 0xd8b98c, 0xc9d6c2, 0xe6d3b3, 0xb8a1c9 ],
	old: [ 0xe3b95a, 0xe9c777, 0xd9a25a, 0xf0ddb0, 0xcfa877 ],
	apart: [ 0xd8cdbb, 0xc7c2b8, 0xb9c4c4, 0xe0d2b8, 0xcab6a5, 0xa9b4b0 ],
	glass: [ 0x5d7f92, 0x4a6b78, 0x6f7f95, 0x7b6d5c, 0x3f5d6b, 0x86949c ],
	warehouse: [ 0x7d8b8f, 0x8a6f5e, 0x5f7a86, 0x9a9684, 0x6d7f6a ]
};
const TRIM = [ 0x2f6f62, 0x7a3b2e, 0x3b5168, 0x8b6a35, 0x4a4a4a ];
const FLOOR = { tube: 3.4, old: 3.8, apart: 3.1, glass: 3.9, warehouse: 4.5 };
const VARIANTS = { tube: 6, old: 2, apart: 3, glass: 3, warehouse: 2 };

export function createBlocks( net, rng, ctx ) {

	const { xLines, zLines } = net;
	const taken = new Set();
	const blocks = [];
	const push = ( i0, i1, j0, j1, special ) => {

		const x0 = xLines[ i0 ].pos + xLines[ i0 ].half, x1 = xLines[ i1 + 1 ].pos - xLines[ i1 + 1 ].half;
		const z0 = zLines[ j0 ].pos + zLines[ j0 ].half, z1 = zLines[ j1 + 1 ].pos - zLines[ j1 + 1 ].half;
		const letter = MAP[ j0 ][ i0 ];
		const s = WORLD.sidewalk;
		blocks.push( { id: blocks.length, i0, i1, j0, j1, x0, x1, z0, z1, district: LETTER[ letter ], special: letter === 'P' ? 'plaza' : special,
			/** Surface of the block interior: paved | grass | concrete | plaza | park | dock. */
			ground: 'paved', inner: { x0: x0 + s, x1: x1 - s, z0: z0 + s, z1: z1 - s }, alleys: [], buildings: [], loops: [] } );

	};

	for ( const s of SUPERBLOCKS ) {

		for ( let j = s.j0; j <= s.j1; j ++ ) for ( let i = s.i0; i <= s.i1; i ++ ) taken.add( i + ',' + j );
		push( s.i0, s.i1, s.j0, s.j1, s.id );

	}

	for ( let j = 0; j < zLines.length - 1; j ++ ) for ( let i = 0; i < xLines.length - 1; i ++ ) if ( ! taken.has( i + ',' + j ) ) push( i, i, j, j, null );

	const gen = new BlockFiller( net, rng, ctx );
	for ( const b of blocks ) gen.fill( b );
	return { blocks, buildings: gen.buildings };

}

/** ctx: { props: add(kind,x,z,yaw,opts), solids: push(box), water: [] , poi: add(kind,x,z,heading,opts) } */
class BlockFiller {

	constructor( net, rng, ctx ) {

		this.net = net;
		this.rng = rng;
		this.ctx = ctx;
		this.buildings = [];

	}

	fill( b ) {

		this.r = this.rng.fork( 'block' + b.id );
		if ( b.special ) this[ b.special ]( b );
		else this[ b.district ]( b );

	}

	/** Adds one building; `o` overrides the defaults. */
	add( b, style, x0, x1, z0, z1, h, front, o = {} ) {

		const r = this.r;
		const floorH = FLOOR[ style ];
		const w = x1 - x0, d = z1 - z0, x = ( x0 + x1 ) / 2, z = ( z0 + z1 ) / 2;
		const bld = { id: this.buildings.length, block: b.id, district: b.district, style, variant: r.int( 0, VARIANTS[ style ] - 1 ), x, z, w, d, h, floorH, front,
			windows: 1 << front, ground: 'shop', roof: 'flat', color: r.pick( PALETTE[ style ] ), trim: r.pick( TRIM ), seed: r.int( 1, 4000 ), sign: null, ...o };
		bld.tiers ??= [ { x, z, w, d, y0: 0, y1: h, shape: 'box' } ];
		bld.h = bld.tiers.reduce( ( m, t ) => Math.max( m, t.y1 ), 0 );
		b.buildings.push( bld.id );
		this.buildings.push( bld );
		return bld;

	}

	// ---- districts -------------------------------------------------------------------------------------------

	oldquarter( b ) {

		const r = this.r, i = b.inner;
		const half = WORLD.roadHalf.alley;
		const cx = Math.round( ( i.x0 + i.x1 ) / 2 + r.range( - 7, 7 ) ), cz = Math.round( ( i.z0 + i.z1 ) / 2 + r.range( - 6, 6 ) );
		const ns = r.chance( 0.85 ), ew = ! ns || r.chance( 0.6 );
		if ( ns ) b.alleys.push( { block: b.id, x0: cx, x1: cx, z0: i.z0, z1: i.z1, half } );
		if ( ew ) b.alleys.push( { block: b.id, x0: i.x0, x1: i.x1, z0: cz, z1: cz, half } );

		const xs = ns ? [ [ i.x0, cx - half ], [ cx + half, i.x1 ] ] : [ [ i.x0, i.x1 ] ];
		const zs = ew ? [ [ i.z0, cz - half ], [ cz + half, i.z1 ] ] : [ [ i.z0, i.z1 ] ];
		for ( const [ x0, x1 ] of xs ) for ( const [ z0, z1 ] of zs ) this.houseRows( b, x0, x1, z0, z1, [ 2, 5 ], 0.14 );

	}

	/** Fills a rectangle with two back-to-back rows of narrow houses along its long axis. */
	houseRows( b, x0, x1, z0, z1, floors, oldChance ) {

		const r = this.r;
		const alongX = ( x1 - x0 ) >= ( z1 - z0 );
		const a0 = alongX ? x0 : z0, a1 = alongX ? x1 : z1, c0 = alongX ? z0 : x0, c1 = alongX ? z1 : x1;
		const depth = Math.min( 19, ( c1 - c0 ) / 2 - 0.4 );

		for ( const side of [ 0, 1 ] ) {

			let a = a0;
			while ( a < a1 - 2.5 ) {

				const old = r.chance( oldChance );
				let w = old ? r.range( 8.5, 12 ) : r.range( 3.9, 5.6 );
				if ( a1 - ( a + w ) < 3.6 ) w = a1 - a;
				const corner = a === a0 || a + w >= a1 - 0.01;
				const dd = depth - ( r.chance( 0.3 ) ? r.range( 0, 1.4 ) : 0 );
				const lo = side === 0 ? c0 : c1 - dd, hi = side === 0 ? c0 + dd : c1;
				const style = old ? 'old' : 'tube';
				const n = old ? r.int( 2, 3 ) : r.int( floors[ 0 ], floors[ 1 ] ) + ( r.chance( 0.1 ) ? 2 : 0 );
				const front = alongX ? ( side === 0 ? 2 : 0 ) : ( side === 0 ? 3 : 1 );
				const left = alongX ? 3 : 2, right = alongX ? 1 : 0;
				let windows = 1 << front;
				if ( corner && a === a0 ) windows |= 1 << left;
				if ( corner && a !== a0 ) windows |= 1 << right;
				const h = 4 + ( n - 1 ) * FLOOR[ style ];
				const rect = alongX ? [ a, a + w, lo, hi ] : [ lo, hi, a, a + w ];
				this.add( b, style, ...rect, h, front, { windows, roof: old ? 'pitch' : r.chance( 0.3 ) ? 'pitch' : r.chance( 0.5 ) ? 'terrace' : 'flat',
					ground: r.chance( 0.84 ) ? 'shop' : 'wall', balcony: ! old && r.chance( 0.55 ) } );
				a += w;

			}

		}

	}

	downtown( b ) {

		const r = this.r, i = b.inner;
		const W = i.x1 - i.x0, D = i.z1 - i.z0;
		const cx = ( i.x0 + i.x1 ) / 2, cz = ( i.z0 + i.z1 ) / 2;
		const dist = Math.hypot( cx, cz );
		const nx = W > 100 ? 3 : 2, nz = D > 100 ? 3 : 2;
		const gap = 3;
		b.ground = 'plaza';
		for ( let gx = 0; gx < nx; gx ++ ) for ( let gz = 0; gz < nz; gz ++ ) {

			const x0 = i.x0 + W * gx / nx + ( gx ? gap : 0 ), x1 = i.x0 + W * ( gx + 1 ) / nx - ( gx < nx - 1 ? gap : 0 );
			const z0 = i.z0 + D * gz / nz + ( gz ? gap : 0 ), z1 = i.z0 + D * ( gz + 1 ) / nz - ( gz < nz - 1 ? gap : 0 );
			const front = gz === 0 ? 2 : gz === nz - 1 ? 0 : gx === 0 ? 3 : 1;

			if ( nx * nz > 4 && r.chance( 0.14 ) ) { this.pocketPark( x0, x1, z0, z1 ); continue; }

			const fall = Math.max( 0, 1 - dist / 360 );
			let h = 22 + r.range( 0, 34 ) + fall * fall * r.range( 90, 290 );
			const style = r.chance( 0.42 + fall * 0.35 ) ? 'glass' : r.chance( 0.75 ) ? 'apart' : 'old';
			if ( style === 'old' ) h = Math.min( h, 23 );
			const fh = FLOOR[ style ];
			h = 4 + Math.round( ( h - 4 ) / fh ) * fh;
			const x = ( x0 + x1 ) / 2, z = ( z0 + z1 ) / 2, w = x1 - x0, d = z1 - z0;
			const tiers = [];
			let roof = 'flat';
			if ( style === 'old' ) { tiers.push( { x, z, w, d, y0: 0, y1: h, shape: 'box' } ); roof = 'pitch'; } else {

				const pod = 4 + fh * r.int( 1, 3 );
				tiers.push( { x, z, w, d, y0: 0, y1: Math.min( pod, h ), shape: 'box' } );
				let k = r.range( 0.66, 0.84 ), y = pod;
				const shape = style === 'glass' ? r.pick( [ 'box', 'box', 'chamfer', 'chamfer', 'round' ] ) : 'box';
				const ox = r.range( - 1, 1 ) * w * ( 1 - k ) * 0.35, oz = r.range( - 1, 1 ) * d * ( 1 - k ) * 0.35;
				const steps = h > 80 ? r.int( 2, 3 ) : h > 50 ? r.int( 1, 2 ) : 1;
				for ( let s = 0; s < steps && y < h - 1; s ++ ) {

					const top = s === steps - 1 ? h : y + Math.round( ( h - y ) * r.range( 0.45, 0.7 ) / fh ) * fh;
					const m = shape === 'round' ? Math.min( w, d ) : 0;
					tiers.push( { x: x + ox, z: z + oz, w: ( m || w ) * k, d: ( m || d ) * k, y0: y, y1: top, shape } );
					y = top; k *= r.range( 0.72, 0.88 );

				}

				if ( h > 80 && r.chance( 0.7 ) ) roof = r.pick( [ 'antenna', 'crown', 'helipad' ] );

			}

			this.add( b, style, x0, x1, z0, z1, h, front, { windows: 15, tiers, roof, ground: r.chance( 0.75 ) ? 'shop' : 'lobby', billboard: h > 26 && r.chance( 0.5 ) } );

		}

	}

	pocketPark( x0, x1, z0, z1 ) {

		const r = this.r;
		for ( let k = 0; k < 5; k ++ ) this.ctx.props.add( r.chance( 0.5 ) ? 'prop_tree_a' : 'prop_tree_palm', r.range( x0 + 3, x1 - 3 ), r.range( z0 + 3, z1 - 3 ), r.range( 0, 6.28 ), { scale: r.range( 0.8, 1.1 ) } );
		this.ctx.props.add( 'prop_bench', ( x0 + x1 ) / 2, ( z0 + z1 ) / 2, r.int( 0, 3 ) * Math.PI / 2 );
		this.ctx.props.add( 'prop_stall', ( x0 + x1 ) / 2 + 5, ( z0 + z1 ) / 2 + 4, 0 );

	}

	residential( b ) {

		const r = this.r, i = b.inner;
		const W = i.x1 - i.x0, D = i.z1 - i.z0;
		if ( r.chance( 0.5 ) ) {

			// Perimeter of town houses around a shared green yard.
			b.ground = 'grass';
			const dep = r.range( 13, 16 );
			this.oneRow( b, i.x0, i.x1, i.z0, i.z0 + dep, 2 );
			this.oneRow( b, i.x0, i.x1, i.z1 - dep, i.z1, 0 );
			if ( D > dep * 2 + 26 ) {

				this.oneRow( b, i.z0 + dep + 4, i.z1 - dep - 4, i.x0, i.x0 + dep, 3 );
				this.oneRow( b, i.z0 + dep + 4, i.z1 - dep - 4, i.x1 - dep, i.x1, 1 );

			}

			this.scatterTrees( i.x0 + dep + 4, i.x1 - dep - 4, i.z0 + dep + 4, i.z1 - dep - 4, 7 );

		} else {

			// Slab apartment blocks with planted courtyards.
			b.ground = 'grass';
			const n = Math.max( 2, Math.floor( D / 34 ) );
			const pitch = D / n;
			for ( let k = 0; k < n; k ++ ) {

				const z0 = i.z0 + pitch * k + ( k ? 4 : 0 ), z1 = z0 + r.range( 13, 16 );
				const h = 4 + r.int( 4, 13 ) * FLOOR.apart;
				const x0 = i.x0 + r.range( 0, 6 ), x1 = i.x1 - r.range( 0, 6 );
				const color = r.pick( PALETTE.apart );
				if ( W > 80 && r.chance( 0.6 ) ) {

					const m = ( x0 + x1 ) / 2;
					this.add( b, 'apart', x0, m - 4, z0, z1, h, k === 0 ? 2 : 0, { windows: 15, color, balcony: true } );
					this.add( b, 'apart', m + 4, x1, z0, z1, h + r.int( - 2, 2 ) * FLOOR.apart, k === 0 ? 2 : 0, { windows: 15, color, balcony: true } );

				} else this.add( b, 'apart', x0, x1, z0, z1, h, k === 0 ? 2 : 0, { windows: 15, color, balcony: true } );
				this.scatterTrees( i.x0 + 3, i.x1 - 3, z1 + 3, Math.min( i.z1 - 2, z0 + pitch - 3 ), 5 );

			}

		}

	}

	/** Single row of houses. For fronts 0/2 the row runs along X, for 1/3 along Z (a = along, c = across). */
	oneRow( b, a0, a1, c0, c1, front, o = {} ) {

		const r = this.r;
		let a = a0;
		while ( a < a1 - 3 ) {

			let w = r.range( 4.4, 7 );
			if ( a1 - a - w < 4.2 ) w = a1 - a;
			const h = 4 + r.int( 1, 4 ) * FLOOR.tube;
			const rect = front % 2 === 0 ? [ a, a + w, c0, c1 ] : [ c0, c1, a, a + w ];
			const back = ( front + 2 ) % 4;
			const ends = ( a === a0 ? 1 << ( front % 2 === 0 ? 3 : 2 ) : 0 ) | ( a + w >= a1 - 0.01 ? 1 << ( front % 2 === 0 ? 1 : 0 ) : 0 );
			this.add( b, 'tube', ...rect, h, front, { windows: 1 << front | 1 << back | ends, roof: r.chance( 0.4 ) ? 'pitch' : r.chance( 0.5 ) ? 'terrace' : 'flat',
				ground: r.chance( 0.4 ) ? 'shop' : 'wall', balcony: r.chance( 0.6 ), ...o } );
			a += w;

		}

	}

	scatterTrees( x0, x1, z0, z1, n ) {

		if ( x1 - x0 < 2 || z1 - z0 < 2 ) return;
		const r = this.r;
		for ( let k = 0; k < n; k ++ ) this.ctx.props.add( r.chance( 0.7 ) ? 'prop_tree_a' : 'prop_tree_palm', r.range( x0, x1 ), r.range( z0, z1 ), r.range( 0, 6.28 ), { scale: r.range( 0.75, 1.15 ) } );

	}

	lakeside( b ) {

		const r = this.r, i = b.inner;
		b.ground = 'grass';
		if ( r.chance( 0.3 ) ) {

			this.scatterTrees( i.x0 + 3, i.x1 - 3, i.z0 + 3, i.z1 - 3, 26 );
			const cx = ( i.x0 + i.x1 ) / 2, cz = ( i.z0 + i.z1 ) / 2;
			this.add( b, 'old', cx - 9, cx + 9, cz - 7, cz + 7, 7.8, 0, { windows: 15, roof: 'pitch', ground: 'shop' } );
			b.loops.push( ringLoop( cx, cz, 18, 16, 8, b ) );
			return;

		}

		// Villas and cafes with gardens on both long sides.
		const W = i.x1 - i.x0;
		const n = Math.max( 3, Math.round( W / 20 ) );
		for ( const side of [ 0, 1 ] ) for ( let k = 0; k < n; k ++ ) {

			const x0 = i.x0 + W * k / n + 2, x1 = i.x0 + W * ( k + 1 ) / n - 2;
			const dep = r.range( 11, 15 ), set = r.range( 0.5, 4 );
			const z0 = side ? i.z1 - set - dep : i.z0 + set;
			const cafe = r.chance( 0.45 );
			const floors = r.int( 1, 2 );
			this.add( b, 'old', x0, x1, z0, z0 + dep, 4 + floors * FLOOR.old, side ? 0 : 2, { windows: 15, roof: r.chance( 0.75 ) ? 'pitch' : 'terrace', ground: cafe ? 'shop' : 'wall', color: r.pick( PALETTE.tube ) } );

		}

		this.scatterTrees( i.x0 + 3, i.x1 - 3, i.z0 + 20, i.z1 - 20, 12 );

	}

	harbor( b ) {

		const r = this.r, i = b.inner;
		b.ground = 'concrete';
		const W = i.x1 - i.x0, D = i.z1 - i.z0;
		const n = W > 90 ? 2 : 1;
		const rows = D > 70 ? 2 : 1;
		for ( let k = 0; k < n; k ++ ) for ( let q = 0; q < rows; q ++ ) {

			const x0 = i.x0 + W * k / n + 3, x1 = i.x0 + W * ( k + 1 ) / n - 3;
			const z0 = i.z0 + D * q / rows + ( q ? 7 : 1.5 ), z1 = i.z0 + D * ( q + 1 ) / rows - ( q ? 1.5 : 7 );
			if ( r.chance( 0.22 ) ) { this.containers( x0, x1, z0, z1 ); continue; }
			this.add( b, 'warehouse', x0, x1, z0, z1, r.range( 8.5, 13 ), q ? 0 : 2, { windows: 15, roof: 'pitch', ground: 'dock' } );

		}

		for ( let k = 0; k < 6; k ++ ) this.ctx.props.add( 'prop_crate', r.range( i.x0 + 4, i.x1 - 4 ), ( i.z0 + i.z1 ) / 2 + r.range( - 3, 3 ), r.range( 0, 6.28 ) );

	}

	/** Rows of stacked shipping containers (static solids, rendered as detail boxes). */
	containers( x0, x1, z0, z1 ) {

		const r = this.r;
		for ( let z = z0 + 2; z < z1 - 2; z += 5.6 ) for ( let x = x0 + 3.2; x < x1 - 3; x += 6.6 ) {

			if ( r.chance( 0.24 ) ) continue;
			const n = r.int( 1, 3 );
			for ( let k = 0; k < n; k ++ ) this.ctx.solids.push( { kind: 'container', x, z, w: 6.06, d: 2.44, y0: k * 2.6, y1: k * 2.6 + 2.59, color: r.pick( [ 0x9c4a2f, 0x2f6e8c, 0x3f7f5b, 0xb58a2e, 0x7a7f86, 0x6d3654 ] ), collide: k === 0, h: n * 2.6 } );

		}

	}

	// ---- special blocks --------------------------------------------------------------------------------------

	plaza( b ) {

		b.ground = 'plaza';
		const r = 33;
		this.ctx.landmarks.coreTower = { x: ( b.x0 + b.x1 ) / 2, z: ( b.z0 + b.z1 ) / 2, radius: 13.5, height: 236, plazaRadius: 30 };
		const { x, z } = this.ctx.landmarks.coreTower;
		b.loops.push( ringLoop( x, z, r + 6, r + 6, 12, b ) );
		for ( let k = 0; k < 12; k ++ ) {

			const a = ( k + 0.5 ) / 12 * Math.PI * 2;
			this.ctx.props.add( 'prop_tree_palm', x + Math.sin( a ) * 47, z + Math.cos( a ) * 47, a, { scale: 0.9 } );
			if ( k % 2 ) this.ctx.props.add( 'prop_planter', x + Math.sin( a ) * 28, z + Math.cos( a ) * 28, a );
			else this.ctx.props.add( 'prop_bench', x + Math.sin( a ) * 28, z + Math.cos( a ) * 28, a );

		}

	}

	lake( b ) {

		b.ground = 'park';
		const cx = ( b.x0 + b.x1 ) / 2, cz = ( b.z0 + b.z1 ) / 2, r = this.r;
		const L = [ [ cx - 12, cz - 48, 50 ], [ cx + 16, cz + 8, 54 ], [ cx - 14, cz + 58, 40 ] ];
		this.ctx.landmarks.lake = { x: cx, z: cz, circles: L };
		for ( const [ x, z, rad ] of L ) this.ctx.water.push( { type: 'circle', x, z, r: rad } );
		b.loops.push( ringLoop( cx, cz, 76, 116, 18, b ) );
		const inLake = ( x, z, m ) => L.some( ( c ) => Math.hypot( x - c[ 0 ], z - c[ 1 ] ) < c[ 2 ] + m );
		for ( let k = 0; k < 130; k ++ ) {

			const x = r.range( b.inner.x0 + 2, b.inner.x1 - 2 ), z = r.range( b.inner.z0 + 2, b.inner.z1 - 2 );
			const ring = Math.hypot( ( x - cx ) / 76, ( z - cz ) / 116 );
			if ( inLake( x, z, 4 ) || Math.abs( ring - 1 ) < 0.05 ) continue;
			this.ctx.props.add( r.chance( 0.75 ) ? 'prop_tree_a' : 'prop_tree_palm', x, z, r.range( 0, 6.28 ), { scale: r.range( 0.8, 1.35 ) } );

		}

		for ( let k = 0; k < 14; k ++ ) {

			const a = k / 14 * Math.PI * 2;
			this.ctx.props.add( k % 3 ? 'prop_bench' : 'prop_lamp', cx + Math.sin( a ) * 80, cz + Math.cos( a ) * 121, a + Math.PI );

		}

	}

	yard( b ) {

		b.ground = 'concrete';
		const i = b.inner, mx = ( i.x0 + i.x1 ) / 2, mz = ( i.z0 + i.z1 ) / 2;
		this.containers( i.x0 + 4, mx - 6, i.z0 + 4, mz - 7 );
		this.containers( mx + 6, i.x1 - 4, mz + 7, i.z1 - 4 );
		this.add( b, 'warehouse', mx + 8, i.x1 - 6, i.z0 + 2, mz - 9, 12, 2, { windows: 15, roof: 'pitch', ground: 'dock' } );
		this.add( b, 'warehouse', i.x0 + 6, mx - 8, mz + 9, i.z1 - 2, 11, 0, { windows: 15, roof: 'pitch', ground: 'dock' } );

	}

	depot( b ) {

		b.ground = 'concrete';
		const i = b.inner, W = i.x1 - i.x0;
		this.add( b, 'warehouse', i.x0 + 3, i.x0 + W * 0.42, i.z0 + 2, i.z1 - 14, 12, 0, { windows: 15, roof: 'pitch', ground: 'dock' } );
		this.add( b, 'warehouse', i.x0 + W * 0.55, i.x1 - 3, i.z0 + 2, i.z1 - 14, 10, 0, { windows: 15, roof: 'pitch', ground: 'dock' } );

	}

	dock( b ) {

		b.ground = 'dock';
		const i = b.inner;
		const basin = { x0: i.x0 + 30, x1: i.x1 - 6, z0: i.z0 + 40, z1: i.z1 - 6 };
		this.ctx.landmarks.dock = { basin, quay: b };
		this.ctx.water.push( { type: 'box', x: ( basin.x0 + basin.x1 ) / 2, z: ( basin.z0 + basin.z1 ) / 2, hx: ( basin.x1 - basin.x0 ) / 2, hz: ( basin.z1 - basin.z0 ) / 2 } );
		this.containers( i.x0 + 34, i.x1 - 8, i.z0 + 4, i.z0 + 24 );
		this.add( b, 'warehouse', i.x0 + 1, i.x0 + 18, i.z0 + 40, i.z1 - 10, 9, 1, { windows: 15, roof: 'pitch', ground: 'dock' } );
		// Portal cranes on the quay and a moored freighter in the basin.
		for ( const k of [ 0.3, 0.7 ] ) this.ctx.landmarks[ 'crane' + ( k > 0.5 ? 2 : 1 ) ] = { x: basin.x0 + ( basin.x1 - basin.x0 ) * k, z: basin.z0 - 6, height: 34 };
		this.ctx.landmarks.ship = { x: ( basin.x0 + basin.x1 ) / 2, z: basin.z0 + 14, length: 78, width: 15 };

	}

}

function ringLoop( cx, cz, rx, rz, n, b ) {

	const points = [];
	for ( let k = 0; k < n; k ++ ) { const a = k / n * Math.PI * 2; points.push( [ cx + Math.sin( a ) * rx, cz + Math.cos( a ) * rz ] ); }
	const s = WORLD.sidewalk / 2;
	return { points, entries: [ [ cx, b.z0 + s ], [ cx, b.z1 - s ], [ b.x0 + s, cz ], [ b.x1 - s, cz ] ] };

}

/** District id of a grid cell. */
export const districtOfCell = ( i, j ) => LETTER[ MAP[ j ]?.[ i ] ] ?? 'void';
