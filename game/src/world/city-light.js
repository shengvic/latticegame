import { DataTexture, RGBAFormat, UnsignedByteType, LinearFilter, LinearMipmapLinearFilter, Color, ClampToEdgeWrapping } from 'three/webgpu';
import { LIGHT_MAP_HALF, CITY_TOP } from './tsl/common.js';

/** Coarse grid for how much sky a place in the street sees. */
const OPEN = 256;

/**
 * Bakes two top-down maps of the city, which every lit material samples by world position (see tsl/common.js):
 *
 *  - `light`: street lamps and neon as soft pools (rgb: thousands of night lights for one texture read) and, in alpha, how
 *    open the place is to the sky: street canyons, the foot of a wall, the ground under a bench. This contact shade costs
 *    nothing and is there on every preset and beyond the reach of the shadow map.
 *  - `city`: the same lights small and sharp (rgb) and the height of the buildings (alpha). Wet ground and water march through it
 *    to mirror the street (tsl/reflect.js).
 *
 * @param emitters [{ x, z, color, power, radius, sharp? }] `power` of the soft pool, `sharp` of the source itself
 * @param city the City, for buildings and props
 * @param size edge of `light` in texels
 */
export function bakeCityMaps( emitters, city, size = 1024 ) {

	const light = new Uint8Array( size * size * 4 ), sharp = Math.max( 1024, size );
	const acc = splat( emitters, size, ( e ) => e.power, ( e ) => e.radius, ( d ) => ( 1 - d ) * ( 1 - d ) * ( 1 + d * 0.6 ) );
	const open = openness( city, size );
	for ( let k = 0; k < size * size; k ++ ) {

		// soft shoulder keeps overlapping signs from clipping to white
		for ( let q = 0; q < 3; q ++ ) light[ k * 4 + q ] = 255 * ( 1 - Math.exp( - acc[ k * 3 + q ] ) );
		light[ k * 4 + 3 ] = 255 * open[ k ];

	}

	const small = splat( emitters, sharp, ( e ) => e.sharp ?? e.power * 0.7, ( e ) => Math.min( Math.max( e.radius * 0.16, 1.4 ), 2 ), ( d ) => 1 - d * d ), high = heights( city, sharp );
	const map = new Uint8Array( sharp * sharp * 4 );
	for ( let k = 0; k < sharp * sharp; k ++ ) {

		for ( let q = 0; q < 3; q ++ ) map[ k * 4 + q ] = 255 * ( 1 - Math.exp( - small[ k * 3 + q ] ) );
		map[ k * 4 + 3 ] = 255 * Math.min( 1, high[ k ] / CITY_TOP );

	}

	return { light: toTexture( light, size, 'light_map' ), city: toTexture( map, sharp, 'city_map' ) };

}

function splat( emitters, size, power, radius, shape ) {

	const acc = new Float32Array( size * size * 3 ), scale = size / ( LIGHT_MAP_HALF * 2 ), c = new Color();
	for ( const e of emitters ) {

		c.set( e.color );
		const p = power( e );
		const cx = ( e.x + LIGHT_MAP_HALF ) * scale - 0.5, cz = ( e.z + LIGHT_MAP_HALF ) * scale - 0.5, r = radius( e ) * scale;
		const i0 = Math.max( 0, Math.ceil( cx - r ) ), i1 = Math.min( size - 1, Math.floor( cx + r ) );
		const j1 = Math.min( size - 1, Math.floor( cz + r ) );
		for ( let j = Math.max( 0, Math.ceil( cz - r ) ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const d = Math.sqrt( ( i - cx ) * ( i - cx ) + ( j - cz ) * ( j - cz ) ) / r;
			if ( d >= 1 ) continue;
			const f = shape( d ) * p, k = ( j * size + i ) * 3;
			acc[ k ] += c.r * f; acc[ k + 1 ] += c.g * f; acc[ k + 2 ] += c.b * f;

		}

	}

	return acc;

}

/** Calls fn( index, x, z ) for the texels of a rectangle in world metres. */
function cells( size, x0, x1, z0, z1, fn ) {

	const s = size / ( LIGHT_MAP_HALF * 2 ), at = ( v ) => ( v + LIGHT_MAP_HALF ) * s - 0.5;
	const i0 = Math.max( 0, Math.ceil( at( x0 ) ) ), i1 = Math.min( size - 1, Math.floor( at( x1 ) ) ), j1 = Math.min( size - 1, Math.floor( at( z1 ) ) );
	for ( let j = Math.max( 0, Math.ceil( at( z0 ) ) ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) fn( j * size + i, ( i + 0.5 ) / s - LIGHT_MAP_HALF, ( j + 0.5 ) / s - LIGHT_MAP_HALF );

}

function heights( city, size ) {

	const h = new Float32Array( size * size );
	for ( const b of city.buildings ) for ( const t of b.tiers ) {

		const rx = t.w / 2, rz = t.d / 2, round = t.shape === 'round', top = t.y1;
		cells( size, t.x - rx, t.x + rx, t.z - rz, t.z + rz, ( k, x, z ) => { if ( ! round || ( x - t.x ) ** 2 + ( z - t.z ) ** 2 < rx * rx ) h[ k ] = Math.max( h[ k ], top ); } );

	}

	const c = city.landmarks.coreTower;
	if ( c ) for ( const [ r, top ] of [ [ 13, 118 ], [ 8, 160 ] ] ) cells( size, c.x - r, c.x + r, c.z - r, c.z + r, ( k, x, z ) => { if ( ( x - c.x ) ** 2 + ( z - c.z ) ** 2 < r * r ) h[ k ] = Math.max( h[ k ], top ); } );
	return h;

}

/** Share of the sky seen from the ground, 0..1: a wide blur of the building heights, times narrow shade along walls and under props. */
function openness( city, size ) {

	let h = heights( city, OPEN );
	for ( let k = 0; k < h.length; k ++ ) h[ k ] = Math.min( h[ k ], 45 );
	h = blur( blur( h, OPEN, 3 ), OPEN, 2 ); // about 25 m around

	const out = new Float32Array( size * size ), s = OPEN / size;
	for ( let j = 0; j < size; j ++ ) for ( let i = 0; i < size; i ++ ) {

		const x = Math.min( OPEN - 1.001, Math.max( 0, ( i + 0.5 ) * s - 0.5 ) ), z = Math.min( OPEN - 1.001, Math.max( 0, ( j + 0.5 ) * s - 0.5 ) );
		const a = Math.floor( x ), b = Math.floor( z ), u = x - a, v = z - b, k = b * OPEN + a;
		const m = ( h[ k ] * ( 1 - u ) + h[ k + 1 ] * u ) * ( 1 - v ) + ( h[ k + OPEN ] * ( 1 - u ) + h[ k + OPEN + 1 ] * u ) * v;
		out[ j * size + i ] = 1 / ( 1 + m * 0.03 );

	}

	const shade = ( x0, x1, z0, z1, reach, amount ) => cells( size, x0 - reach, x1 + reach, z0 - reach, z1 + reach, ( k, x, z ) => {

		const dx = Math.max( x0 - x, 0, x - x1 ), dz = Math.max( z0 - z, 0, z - z1 ), d = Math.min( 1, Math.sqrt( dx * dx + dz * dz ) / reach );
		out[ k ] *= 1 - amount * ( 1 - d ) * ( 1 - d );

	} );
	for ( const b of city.buildings ) { const t = b.tiers[ 0 ]; shade( t.x - t.w / 2, t.x + t.w / 2, t.z - t.d / 2, t.z + t.d / 2, 2.6, 0.5 ); }
	for ( const p of city.props.list ) {

		if ( p.removed || p.y > 1 ) continue;
		const r = REACH[ p.kind ];
		if ( r ) shade( p.x - r * 0.4, p.x + r * 0.4, p.z - r * 0.4, p.z + r * 0.4, r, 0.42 );

	}

	return out;

}

/** Props that stand for good and are wide enough to show in a map of this resolution. */
const REACH = { prop_tree_a: 2.8, prop_tree_palm: 1.9, prop_stall: 1.9, prop_booth: 1.4, prop_vending: 1.2, prop_busstop: 2, prop_planter: 1.2, prop_bench: 1.2 };

function blur( src, n, r ) {

	const tmp = new Float32Array( n * n ), out = new Float32Array( n * n ), w = r * 2 + 1;
	for ( let pass = 0; pass < 2; pass ++ ) {

		const a = pass ? tmp : src, b = pass ? out : tmp, si = pass ? n : 1, sj = pass ? 1 : n;
		for ( let j = 0; j < n; j ++ ) {

			let sum = 0;
			for ( let i = - r; i <= r; i ++ ) sum += a[ j * sj + Math.min( n - 1, Math.max( 0, i ) ) * si ];
			for ( let i = 0; i < n; i ++ ) {

				b[ j * sj + i * si ] = sum / w;
				sum += a[ j * sj + Math.min( n - 1, i + r + 1 ) * si ] - a[ j * sj + Math.max( 0, i - r ) * si ];

			}

		}

	}

	return out;

}

function toTexture( data, size, name ) {

	const tex = new DataTexture( data, size, size, RGBAFormat, UnsignedByteType );
	tex.name = name;
	tex.magFilter = LinearFilter; tex.minFilter = LinearMipmapLinearFilter; tex.generateMipmaps = true;
	tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
	tex.needsUpdate = true;
	return tex;

}
