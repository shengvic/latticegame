import { DataTexture, RGBAFormat, UnsignedByteType, LinearFilter, Color, ClampToEdgeWrapping } from 'three/webgpu';
import { LIGHT_MAP_HALF } from './tsl/common.js';

/**
 * Bakes every street lamp and neon sign into one top-down light texture. All lit materials sample it by world
 * position (see cityLight() in tsl/common.js), which gives thousands of night lights for one texture fetch.
 * @param emitters [{ x, z, color, power, radius }]
 */
export function bakeCityLight( emitters, size = 1024 ) {

	const acc = new Float32Array( size * size * 3 );
	const scale = size / ( LIGHT_MAP_HALF * 2 );
	const c = new Color();
	for ( const e of emitters ) {

		c.set( e.color );
		const cx = ( e.x + LIGHT_MAP_HALF ) * scale - 0.5, cz = ( e.z + LIGHT_MAP_HALF ) * scale - 0.5, r = e.radius * scale;
		const i0 = Math.max( 0, Math.ceil( cx - r ) ), i1 = Math.min( size - 1, Math.floor( cx + r ) );
		const j1 = Math.min( size - 1, Math.floor( cz + r ) );
		for ( let j = Math.max( 0, Math.ceil( cz - r ) ); j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const d = Math.hypot( i - cx, j - cz ) / r;
			if ( d >= 1 ) continue;
			const f = ( 1 - d ) * ( 1 - d ) * ( 1 + d * 0.6 ) * e.power, k = ( j * size + i ) * 3;
			acc[ k ] += c.r * f; acc[ k + 1 ] += c.g * f; acc[ k + 2 ] += c.b * f;

		}

	}

	const data = new Uint8Array( size * size * 4 );
	for ( let k = 0; k < size * size; k ++ ) {

		// soft shoulder keeps overlapping signs from clipping to white
		for ( let q = 0; q < 3; q ++ ) data[ k * 4 + q ] = 255 * ( 1 - Math.exp( - acc[ k * 3 + q ] ) );
		data[ k * 4 + 3 ] = 255;

	}

	const tex = new DataTexture( data, size, size, RGBAFormat, UnsignedByteType );
	tex.magFilter = tex.minFilter = LinearFilter;
	tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
	tex.needsUpdate = true;
	return tex;

}
