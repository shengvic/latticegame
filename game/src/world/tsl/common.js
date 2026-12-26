import { Color, Vector2, Vector3, DataTexture, RGBAFormat, MeshStandardNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, Fn, vec2, vec3, vec4, float, fract, sin, dot, mix, smoothstep, clamp, max, pow, exp, normalize, cameraPosition, positionWorld, normalWorld, texture, fwidth, hash, reflect, floor, property, diffuseColor, materialColor, materialEmissive } from 'three/tsl';

/**
 * Uniforms shared by every material in the game. world/environment.js drives them.
 * Follow-up shaders should read these instead of adding their own copies.
 */
export const U = {
	/** Seconds of simulation time (follows timeScale). */
	time: uniform( 0 ),
	/** 0 by day .. 1 at night. */
	night: uniform( 0 ),
	/** Share of windows that are lit. */
	lit: uniform( 0.3 ),
	/** Street lamp / neon brightness 0..1. */
	lamp: uniform( 0 ),
	/** 0 dry .. 1 soaked, set by the weather. */
	wet: uniform( 0 ),
	sunDir: uniform( new Vector3( 0.3, 0.8, 0.2 ) ),
	moonDir: uniform( new Vector3( - 0.3, 0.6, - 0.2 ) ),
	sunColor: uniform( new Color( 1, 1, 1 ) ),
	zenith: uniform( new Color( 0.2, 0.4, 0.8 ) ),
	horizon: uniform( new Color( 0.7, 0.8, 0.9 ) ),
	/** Glow colour around the sun at dusk/dawn. */
	glow: uniform( new Color( 1, 0.5, 0.2 ) ),
	clouds: uniform( 0.4 ),
	fogDensity: uniform( 0.0011 ),
	/** Glitch amount 0..1 for world shaders (FX may drive it). */
	glitch: uniform( 0 ),
	/** 1 = broken neon signs glow steadily (reduced flashing). */
	steady: uniform( 0 ),
	resolution: uniform( new Vector2( 1, 1 ) )
};

/** Identity colours of the glitch motif. */
export const TEAL = vec3( 0.05, 0.85, 0.8 ), MAGENTA = vec3( 0.95, 0.12, 0.55 ), GOLD = vec3( 1, 0.62, 0.16 );

/** Baked lamp + neon light on the ground, see world/city-light.js. Replaced before the materials are built. */
let lightMap = new DataTexture( new Uint8Array( 4 ), 1, 1, RGBAFormat );
lightMap.needsUpdate = true;
export const LIGHT_MAP_HALF = 640;
export function setLightMap( tex ) { lightMap = tex; }
/** The baked map itself, for shaders that sample it in the vertex stage (fx/). */
export const getLightMap = () => lightMap;

/** Pseudo random 0..1 from three floats that hold integers. */
export const rand3 = ( a, b, c ) => hash( a.add( 512 ).toUint().mul( 1597 ).add( b.add( 512 ).toUint().mul( 51749 ) ).add( c.add( 0.5 ).toUint().mul( 244944 ) ) );

/** Value noise, 2D, cheap (4 hashes). */
export const valueNoise = Fn( ( [ p ] ) => {

	const i = floor( p ).toVar(), f = fract( p ).toVar();
	const h = ( ox, oy ) => fract( sin( dot( i.add( vec2( ox, oy ) ), vec2( 127.1, 311.7 ) ) ).mul( 43758.5453 ) );
	const w = f.mul( f ).mul( float( 3 ).sub( f.mul( 2 ) ) );
	return mix( mix( h( 0, 0 ), h( 1, 0 ), w.x ), mix( h( 0, 1 ), h( 1, 1 ), w.x ), w.y );

}, { p: 'vec2', return: 'float' } );

/** Anti-aliased "x > edge". fw is the pixel footprint of x. */
export const aa = ( edge, x, fw ) => smoothstep( float( edge ).sub( fw ), float( edge ).add( fw ), x );
/** Anti-aliased "lo < x < hi". */
export const band = ( lo, hi, x, fw ) => aa( lo, x, fw ).mul( float( 1 ).sub( aa( hi, x, fw ) ) );
/** Pixel footprint of a coordinate, clamped so far surfaces fade to an average instead of shimmering. */
export const footprint = ( x, limit = 0.6 ) => clamp( fwidth( x ).mul( 0.75 ), 0.0005, limit );

/** Sky colour without clouds or discs for a direction. Used by the dome, fog and fake reflections. */
export const skyGradient = Fn( ( [ dir ] ) => {

	const y = clamp( dir.y, 0, 1 );
	const base = mix( U.horizon, U.zenith, pow( y, 0.55 ) ).toVar();
	const s = max( dot( dir, U.sunDir ), 0 );
	const low = exp( y.mul( - 5.5 ) );
	base.addAssign( U.glow.mul( pow( s, 5 ).mul( 0.75 ).add( 0.16 ) ).mul( low ) );
	return base;

}, { dir: 'vec3', return: 'vec3' } );

export const viewDirWorld = () => normalize( positionWorld.sub( cameraPosition ) );

/** Reflected sky for glossy surfaces; strength follows a Schlick fresnel from f0 to 1. */
export const skyReflection = ( normal, f0 = 0.05 ) => Fn( () => {

	const v = viewDirWorld().toVar();
	const r = reflect( v, normal ).toVar();
	const f = float( f0 ).add( float( 1 - f0 ).mul( pow( float( 1 ).sub( clamp( dot( v.negate(), normal ), 0, 1 ) ), 5 ) ) );
	// below the horizon the reflection shows the street: darker, warmer at night
	const down = smoothstep( 0.02, - 0.25, r.y );
	const col = mix( skyGradient( normalize( vec3( r.x, r.y.abs(), r.z ) ) ), U.horizon.mul( 0.35 ), down );
	return col.mul( f );

} )();

/** Night light from lamps and neon signs at the shaded point, to be multiplied by albedo and added to emissive. */
export const cityLight = () => {

	const uv = positionWorld.xz.div( LIGHT_MAP_HALF * 2 ).add( 0.5 );
	const l = texture( lightMap, uv ).rgb;
	const fall = smoothstep( 13, 1.5, positionWorld.y );
	const facing = normalWorld.y.mul( 0.4 ).add( 0.6 );
	const lit = l.mul( fall ).mul( facing ).mul( 2.6 );
	// Many overlapping shop lights (alleys) must not blow out: at night the exposure is 1.6 times that of noon, so anything
	// above about 0.35 turns a lane of signs into flat daylight. Nearly linear up to 0.15, flat from 0.7 on.
	const m = max( lit.r, max( lit.g, lit.b ) );
	return lit.div( m.mul( m ).mul( 12 ).add( 1 ).sqrt() ).mul( U.lamp ).mul( 1.15 );

};

/** Per-fragment values computed together with the colour and read later by roughness / emissive. */
const pRough = property( 'float', 'pShadeRough' ), pMetal = property( 'float', 'pShadeMetal' ), pEmit = property( 'vec3', 'pShadeEmit' );

/**
 * Wires a shading function to a MeshStandardNodeMaterial. `shade()` runs once per fragment inside a TSL Fn and returns
 * { albedo: vec3, rough: float, metal?: float, emit?: vec3 }. City light (lamps, neon) is added automatically.
 */
export function applyShade( material, shade ) {

	material.colorNode = Fn( () => {

		const s = shade();
		pRough.assign( s.rough ?? 0.85 );
		pMetal.assign( s.metal ?? 0 );
		pEmit.assign( s.emit ?? vec3( 0 ) );
		return vec4( s.albedo, s.alpha ?? 1 );

	} )();
	material.roughnessNode = pRough;
	material.metalnessNode = pMetal;
	material.emissiveNode = pEmit.add( diffuseColor.rgb.mul( cityLight() ) );
	return material;

}

/**
 * Adds city light to a material loaded from a GLB (keeps its maps and factors) and returns the node material to use.
 * Call it once per source material and share the result between clones.
 */
export function upgradeMaterial( source, { tint = null } = {} ) {

	if ( _upgraded.has( source ) ) return _upgraded.get( source );
	const m = source.isMeshBasicMaterial ? new MeshBasicNodeMaterial() : new MeshStandardNodeMaterial();
	m.name = source.name;
	for ( const k of [ 'color', 'map', 'roughness', 'metalness', 'normalMap', 'normalScale', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissive', 'emissiveMap', 'emissiveIntensity', 'alphaMap', 'alphaTest', 'transparent', 'opacity', 'side', 'vertexColors', 'depthWrite' ] ) {

		if ( source[ k ] !== undefined && source[ k ] !== null ) m[ k ] = source[ k ]?.isColor || source[ k ]?.isVector2 ? source[ k ].clone() : source[ k ];

	}

	if ( tint ) m.colorNode = materialColor.mul( tint );
	if ( ! source.isMeshBasicMaterial ) m.emissiveNode = materialEmissive.add( diffuseColor.rgb.mul( cityLight() ) );
	_upgraded.set( source, m );
	return m;

}

const _upgraded = new WeakMap();
