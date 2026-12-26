import { MeshStandardNodeMaterial, DoubleSide } from 'three/webgpu';
import { attribute, uv, vec2, vec3, float, floor, fract, mix, step, smoothstep, positionWorld, texture, fwidth, sin } from 'three/tsl';
import { U, valueNoise, applyShade, band } from './common.js';

/** Surface patterns of the detail material (aInfo.w). */
export const PATTERN = { plain: 0, tiles: 1, corrugated: 2, stripes: 3, flatroof: 4, foliage: 5 };

/**
 * Vertex-coloured catch-all: roofs, parapets, balconies, awnings, containers, props.
 * aInfo = (glow at night, glow always, metalness, PATTERN). Glow multiplies the vertex colour.
 */
export function createDetailMaterial( { doubleSide = false, assets = null, name = 'detail', sway = false } = {} ) {

	const m = new MeshStandardNodeMaterial( { name } );
	if ( doubleSide ) m.side = DoubleSide;
	const roof = assets?.getTexture( 'tex_roof' );
	void sway;
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' ), tint = attribute( 'aColor', 'vec3' ), p = uv();
		const kind = floor( info.w.add( 0.5 ) );
		const is = ( k ) => band( k - 0.5, k + 0.5, kind, 0.01 );
		const q = positionWorld.xz.add( positionWorld.y.mul( 0.7 ) );
		const dirt = valueNoise( q.mul( 0.8 ) ).mul( 0.22 ).add( valueNoise( q.mul( 5 ) ).mul( 0.12 ) ).add( 0.8 );
		const albedo = tint.mul( dirt ).toVar();

		const fv = fwidth( p.y ), fu = fwidth( p.x );
		const course = fract( p.y.mul( 2.6 ) );
		const curve = sin( p.x.mul( 21 ) ).mul( 0.5 ).add( 0.5 );
		const tiles = mix( float( 0.8 ), course.mul( 0.4 ).add( 0.5 ).mul( curve.mul( 0.35 ).add( 0.8 ) ), smoothstep( 0.2, 0.05, fv ) );
		albedo.mulAssign( mix( float( 1 ), tiles, is( PATTERN.tiles ) ) );
		const rib = mix( float( 0.9 ), sin( p.x.mul( 22 ) ).mul( 0.22 ).add( 0.88 ), smoothstep( 0.14, 0.03, fu ) );
		albedo.mulAssign( mix( float( 1 ), rib, is( PATTERN.corrugated ) ) );
		albedo.assign( mix( albedo, mix( albedo, vec3( 0.62, 0.58, 0.5 ), step( 0.5, fract( p.x.mul( 1.6 ) ) ) ), is( PATTERN.stripes ) ) );
		const stain = smoothstep( 0.35, 0.75, valueNoise( positionWorld.xz.mul( 0.35 ) ) );
		albedo.mulAssign( mix( float( 1 ), stain.mul( 0.45 ).add( 0.62 ), is( PATTERN.flatroof ) ) );
		if ( roof ) albedo.assign( mix( albedo, texture( roof.texture, positionWorld.xz.div( vec2( roof.meters[ 0 ], roof.meters[ 1 ] ) ) ).rgb, is( PATTERN.flatroof ) ) );
		const leaf = valueNoise( q.mul( 3.1 ) ).mul( valueNoise( q.mul( 9 ) ).mul( 0.6 ).add( 0.6 ) );
		albedo.mulAssign( mix( float( 1 ), leaf.mul( 1.3 ).add( 0.35 ), is( PATTERN.foliage ) ) );

		albedo.mulAssign( U.wet.mul( - 0.3 ).add( 1 ) );
		const emit = tint.mul( info.x.mul( U.lamp ).add( info.y ) );
		return { albedo, rough: mix( float( 0.82 ), float( 0.38 ), info.z ).sub( U.wet.mul( 0.3 ) ), metal: info.z.mul( 0.5 ), emit };

	} );

}
