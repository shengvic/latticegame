import { Color, Vector2, Vector3, Vector4, DataTexture, RGBAFormat, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RenderTarget, Node, MeshStandardNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, renderGroup, Fn, If, vec2, vec3, vec4, float, fract, sin, dot, mix, smoothstep, clamp, max, min, pow, exp, abs, normalize, cameraPosition, positionWorld, normalWorld, texture, fwidth, hash, reflect, floor, select, property, output, luminance, nodeObject, diffuseColor, materialColor, materialEmissive, materialAO } from 'three/tsl';

/** Uniform in the buffer all materials share: written once per render, not once per drawn object. */
const shared = ( value ) => uniform( value ).setGroup( renderGroup );

/**
 * Uniforms shared by every material in the game. world/environment.js drives them.
 * Follow-up shaders should read these instead of adding their own copies.
 */
export const U = {
	/** Seconds of simulation time (follows timeScale). */
	time: shared( 0 ),
	/** 0 by day .. 1 at night. */
	night: shared( 0 ),
	/** Share of windows that are lit. */
	lit: shared( 0.3 ),
	/** Street lamp / neon brightness 0..1. */
	lamp: shared( 0 ),
	/** 0 dry .. 1 soaked, set by the weather. */
	wet: shared( 0 ),
	sunDir: shared( new Vector3( 0.3, 0.8, 0.2 ) ),
	moonDir: shared( new Vector3( - 0.3, 0.6, - 0.2 ) ),
	sunColor: shared( new Color( 1, 1, 1 ) ),
	zenith: shared( new Color( 0.2, 0.4, 0.8 ) ),
	horizon: shared( new Color( 0.7, 0.8, 0.9 ) ),
	/** Glow colour around the sun at dusk/dawn. */
	glow: shared( new Color( 1, 0.5, 0.2 ) ),
	clouds: shared( 0.4 ),
	fogDensity: shared( 0.0011 ),
	/** Glitch amount 0..1 for world shaders (FX may drive it). */
	glitch: shared( 0 ),
	/** 0..1: how much of the weave shows in the world. Follows the TRACE level (eased, with a slow breath). Driven by world/environment.js only. */
	weave: shared( 0 ),
	/** 0..1: how far time is stretched (Overclock). Driven by world/environment.js only. */
	stretch: shared( 0 ),
	/** 1 = broken neon signs glow steadily (reduced flashing). */
	steady: shared( 0 ),
	resolution: shared( new Vector2( 1, 1 ) ),
	/** Steps of the march through the city map and growth of a step, for what wet ground (xy) and water (zw) mirror. See tsl/reflect.js. */
	march: shared( new Vector4() ),
	/** Wet ground that shows less than this share of its mirror gets the plain reflection instead of the march. */
	marchFrom: shared( 0 ),
	/** Shading detail of the preset: 0 low, 1 medium, 2 high and ultra. Shaders branch on it, so a preset change needs no new shader. */
	detail: shared( 1 ),
	/** Distance at which the preset stops drawing the city. */
	far: shared( 900 ),
	/** Density of the ground haze (medium and up). */
	haze: shared( 0.001 ),
	/** Rain falling right now 0..1 (`wet` is what it leaves behind). */
	rain: shared( 0 ),
	/** Wetness of the ground 0..1: `wet`, and at night never less than a damp film. */
	damp: shared( 0 ),
	/** Light sent up by the ground and by far buildings, for reflections. */
	ground: shared( new Color( 0.1, 0.1, 0.1 ) ),
	/** Strength of the light from the sky map. */
	envGain: shared( 1 ),
	/** Tip of the Core Tower, where the lattice in the sky starts. */
	tower: shared( new Vector3( 0, 236, 0 ) ),
	/** The loom's pulse: a ring of light around the Core Tower, radius in metres and strength 0..1. */
	pulse: shared( 0 ),
	pulseGain: shared( 0 )
};

let lite = false;
/**
 * The shaders for low are built without the dear parts: a branch on a uniform is free on a GPU, but not in software rendering, which works
 * through both sides. Both builds come from the same nodes and can exist side by side, core/render.js changes between them while playing.
 * So `lite` counts at the moment a shader is written: ask for it inside a Fn, never while a material is put together.
 */
export function setLite( on ) { lite = on; }
export const isLite = () => lite;
/** `If( U.detail >= level and cond )`; nothing at all in the shaders of low. Returns the statement, so `.Else()` works on it. */
export const ifDetail = ( level, body, cond = null ) => {

	if ( lite ) return { Else: ( other ) => other() };
	const enough = U.detail.greaterThan( level - 0.5 );
	return If( cond ? enough.and( cond ) : enough, body );

};

/** Identity colours of the glitch motif. */
export const TEAL = vec3( 0.05, 0.85, 0.8 ), MAGENTA = vec3( 0.95, 0.12, 0.55 ), GOLD = vec3( 1, 0.62, 0.16 );

const pixel = () => { const t = new DataTexture( new Uint8Array( 4 ), 1, 1, RGBAFormat ); t.needsUpdate = true; return t; };
/**
 * Two maps of the city seen from above, see world/city-light.js. Replaced before the materials are built.
 * light: rgb lamp and neon light on the ground, a = how open the place is to the sky (canyon and contact occlusion).
 * city:  rgb the light sources themselves, small and sharp, a = height of the buildings / CITY_TOP.
 */
let lightMap = pixel(), cityMap = pixel();
export const LIGHT_MAP_HALF = 640, CITY_TOP = 160;
export function setLightMap( tex, city = null ) { lightMap = tex; if ( city ) cityMap = city; }
/** The baked map itself, for shaders that sample it in the vertex stage (fx/). */
export const getLightMap = () => lightMap;
export const getCityMap = () => cityMap;
export const mapUV = ( xz ) => xz.div( LIGHT_MAP_HALF * 2 ).add( 0.5 );

/** Pseudo random 0..1 from three floats that hold integers. */
export const rand3 = ( a, b, c ) => hash( a.add( 512 ).toUint().mul( 1597 ).add( b.add( 512 ).toUint().mul( 51749 ) ).add( c.add( 0.5 ).toUint().mul( 244944 ) ) );

/** Value noise, 2D, cheap: the hashes of the four corners at once, without sine (slow, and banded where its precision is low). */
export const valueNoise = Fn( ( [ p ] ) => {

	const i = floor( p ).toVar(), f = fract( p ).toVar();
	const x = fract( vec4( i.x, i.x.add( 1 ), i.x, i.x.add( 1 ) ).mul( 0.1031 ) ).toVar(), y = fract( vec4( i.y, i.y, i.y.add( 1 ), i.y.add( 1 ) ).mul( 0.1031 ) ).toVar();
	const d = x.mul( y.add( 33.33 ) ).add( y.mul( x.add( 33.33 ) ) ).add( x.mul( x.add( 33.33 ) ) ).toVar(), a = x.add( d ).toVar();
	const h = fract( a.add( y ).add( d ).mul( a ) ).toVar();
	const w = f.mul( f ).mul( float( 3 ).sub( f.mul( 2 ) ) ).toVar();
	const r = mix( h.xz, h.yw, w.x ).toVar();
	return mix( r.x, r.y, w.y );

}, { p: 'vec2', return: 'float' } );

/** Anti-aliased "x > edge". fw is the pixel footprint of x. */
export const aa = ( edge, x, fw ) => smoothstep( float( edge ).sub( fw ), float( edge ).add( fw ), x );
/** Anti-aliased "lo < x < hi". */
export const band = ( lo, hi, x, fw ) => aa( lo, x, fw ).mul( float( 1 ).sub( aa( hi, x, fw ) ) );
/** Pixel footprint of a coordinate, clamped so far surfaces fade to an average instead of shimmering. */
export const footprint = ( x, limit = 0.6 ) => clamp( fwidth( x ).mul( 0.75 ), 0.0005, limit );

/** x^5 without a logarithm. */
const pow5 = Fn( ( [ x ] ) => { const q = x.mul( x ).toVar(); return q.mul( q ).mul( x ); }, { x: 'float', return: 'float' } );

/** Sky colour without clouds or discs for a direction. Used by the dome, fog and fake reflections. */
export const skyGradient = Fn( ( [ dir ] ) => {

	const y = clamp( dir.y, 0, 1 );
	const base = mix( U.horizon, U.zenith, lite ? y.sqrt() : pow( y, 0.55 ) ).toVar();
	const s = max( dot( dir, U.sunDir ), 0 ).toVar();
	const low = exp( y.mul( - 5.5 ) );
	base.addAssign( U.glow.mul( pow5( s ).mul( 0.75 ).add( 0.16 ) ).mul( low ) );
	return base;

}, { dir: 'vec3', return: 'vec3' } );

export const viewDirWorld = () => normalize( positionWorld.sub( cameraPosition ) );

/**
 * The sky map: the sky, its clouds and a rough skyline, drawn into a small texture by world/sky-light.js. Stereographic
 * projection from the nadir, which keeps shapes, so the ordinary mip levels serve as blur for rough surfaces, without
 * trigonometry and without seams. It covers directions down to 12 degrees below the horizon.
 */
export const ENV_SIZE = 256, ENV_SCALE = 0.4;
export const ENV = new RenderTarget( ENV_SIZE, ENV_SIZE, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter } );
ENV.texture.name = 'sky_map';
const skyUV = ( d ) => d.xz.div( max( d.y, - 0.2 ).add( 1 ) ).mul( ENV_SCALE ).add( 0.5 );

/** Light arriving from direction `dir` (unit, world), blurred for a roughness. One texture read. */
export const envSample = ( dir, rough ) => {

	const r = float( rough );
	const sky = texture( ENV.texture, skyUV( dir ) ).level( r.mul( float( 1.7 ).sub( r.mul( 0.7 ) ) ).mul( 6 ) ).rgb;
	return mix( sky, U.ground, smoothstep( - 0.06, - 0.3, dir.y ) );

};

/** Neon and lamps around the shaded point as a glossy surface sees them: the light map a few metres along the reflection. */
const neonAround = ( r, reach = 7 ) => texture( lightMap, mapUV( positionWorld.xz.add( r.xz.mul( reach ) ) ) ).level( 1 ).rgb.mul( smoothstep( 0.75, 0.05, abs( r.y.sub( 0.12 ) ) ) ).mul( smoothstep( 16, 4, positionWorld.y ) ).mul( U.lamp );

/**
 * Coat over a surface (paint, glass): reflected sky, street and neon; strength follows a Schlick fresnel from f0 to 1.
 */
export const skyReflection = ( normal, f0 = 0.05 ) => Fn( () => {

	const v = viewDirWorld().toVar();
	const r = reflect( v, normal ).toVar();
	const f = float( f0 ).add( float( f0 ).oneMinus().mul( pow5( float( 1 ).sub( clamp( dot( v.negate(), normal ), 0, 1 ) ) ) ) );
	// low: the plain gradient, and the dark street below the horizon
	if ( lite ) return mix( skyGradient( normalize( vec3( r.x, r.y.abs(), r.z ) ) ), U.horizon.mul( 0.35 ), smoothstep( 0.02, - 0.25, r.y ) ).mul( f );
	// high above the street a surface sees over the roofs
	const up = clamp( positionWorld.y.mul( 0.003 ), 0, 0.3 );
	const col = envSample( vec3( r.x, r.y.add( up ), r.z ), 0.12 ).toVar();
	ifDetail( 1, () => { col.addAssign( neonAround( r ).mul( 0.9 ) ); } );
	return col.mul( f );

} )();

/** Share of the reflection of the sky map that a material draws by itself (0 in materials that never set it). */
const pCut = property( 'float', 'pShadeCut' );

/** Mean colour of the sky without a texture read. */
const plainSky = () => mix( U.horizon, U.zenith, 0.55 );

/** Image-based light for every standard material (`scene.environmentNode`): the sky map as reflection and as coloured ambient. */
export class SkyEnvironmentNode extends Node {

	static get type() { return 'SkyEnvironmentNode'; }

	constructor() { super( 'vec3' ); }

	setup( builder ) {

		const { getUV, getTextureLevel } = builder.context;
		const dir = nodeObject( getUV( this, builder ) ), rough = nodeObject( getTextureLevel( this, builder ) );
		if ( rough.isConstNode ) { // irradiance: the half of the sky around the normal

			return Fn( () => {

				const up = clamp( dir.y.mul( 0.5 ).add( 0.5 ), 0, 1 ), sky = plainSky().toVar();
				If( U.detail.greaterThan( 0.5 ), () => { sky.assign( texture( ENV.texture, skyUV( normalize( dir.add( vec3( 0, 0.45, 0 ) ) ) ) ).level( 5.4 ).rgb ); } );
				return mix( U.ground, sky, up ).mul( U.envGain );

			} )();

		}

		return Fn( () => {

			// low reads the map only for surfaces smooth enough to show it
			const col = mix( U.ground, plainSky(), smoothstep( - 0.3, 0.3, dir.y ) ).toVar();
			If( U.detail.greaterThan( 0.5 ).or( rough.lessThan( 0.6 ) ), () => { col.assign( envSample( dir, rough ) ); } );
			col.mulAssign( U.envGain );
			If( U.detail.greaterThan( 0.5 ).and( rough.lessThan( 0.65 ) ), () => { col.addAssign( neonAround( dir ).mul( 0.6 ) ); } );
			return col.mul( pCut.oneMinus() );

		} )();

	}

}

/**
 * The two city maps at the shaded point. Walls look a step out into the street, so they take the light in front of them
 * and not what lies under the building.
 */
const cityTexel = () => texture( lightMap, mapUV( positionWorld.xz.add( normalWorld.xz.mul( 1.3 ) ) ) ).level( 0 );

/** Night light from lamps and neon signs at the shaded point, to be multiplied by albedo and added to emissive. */
export const cityLight = ( texel = cityTexel() ) => {

	const l = texel.rgb;
	const fall = smoothstep( 13, 1.5, positionWorld.y );
	const facing = normalWorld.y.mul( 0.4 ).add( 0.6 );
	const lit = l.mul( fall ).mul( facing ).mul( 2.6 );
	// Many overlapping shop lights (alleys) must not blow out: at night the exposure is 1.6 times that of noon, so anything
	// above about 0.35 turns a lane of signs into flat daylight. Nearly linear up to 0.15, flat from 0.7 on.
	const m = max( lit.r, max( lit.g, lit.b ) );
	return lit.div( m.mul( m ).mul( 12 ).add( 1 ).sqrt() ).mul( U.lamp ).mul( 1.15 );

};

/** Share of the sky that reaches the shaded point: the street canyon closes it, height opens it again. */
const openness = ( texel ) => mix( texel.a, float( 1 ), smoothstep( 0, 55, positionWorld.y ) );

/** Per-fragment values computed together with the colour and read later by roughness / emissive / fog. */
const pRough = property( 'float', 'pShadeRough' ), pMetal = property( 'float', 'pShadeMetal' ), pEmit = property( 'vec3', 'pShadeEmit' );
/** Outline of the surface as luminous thread (colour x coverage); the air shows it where it swallows the surface. */
const pThread = property( 'vec3', 'pShadeThread' );

/** Condition: are there outlines to draw? On low only while the weave shows. */
export const threadsShow = () => lite ? U.weave.greaterThan( 0.02 ) : U.detail.greaterThan( 0.5 ).or( U.weave.greaterThan( 0.02 ) );

/** The loom's pulse at the shaded point: a soft ring, 0..1. */
export const loomPulse = () => { const d = positionWorld.xz.sub( U.tower.xz ).length().sub( U.pulse ).div( 26 ); return exp( d.mul( d ).negate() ).mul( U.pulseGain ); };

/**
 * Wires a shading function to a MeshStandardNodeMaterial. `shade()` runs once per fragment inside a TSL Fn and returns
 * { albedo: vec3, rough: float, metal?: float, emit?: vec3, thread?: vec3, mirror?: float }; `mirror` = share of
 * the reflection the function already put into `emit`. City light (lamps, neon), the openness to the
 * sky and the loom's pulse are added automatically.
 */
export function applyShade( material, shade ) {

	const texel = cityTexel();
	material.colorNode = Fn( () => {

		const s = shade();
		pRough.assign( s.rough ?? 0.85 );
		pMetal.assign( s.metal ?? 0 );
		pEmit.assign( s.emit ?? vec3( 0 ) );
		pThread.assign( s.thread ?? vec3( 0 ) );
		pCut.assign( s.mirror ?? 0 );
		// low takes the contact shade into the colour, which costs nothing: the texel is read anyway
		return vec4( lite ? s.albedo.mul( openness( texel ) ) : s.albedo, s.alpha ?? 1 );

	} )();
	material.roughnessNode = pRough;
	material.metalnessNode = pMetal;
	material.aoNode = Fn( () => lite ? float( 1 ) : openness( texel ) )();
	material.emissiveNode = Fn( () => {

		const out = pEmit.add( diffuseColor.rgb.mul( cityLight( texel ) ) ).toVar();
		if ( ! lite ) If( U.pulseGain.greaterThan( 0 ), () => {

			const pulse = loomPulse().toVar();
			out.assign( out.mul( pulse.mul( 1.6 ).add( 1 ) ).add( mix( TEAL, GOLD, pulse ).mul( diffuseColor.rgb.add( 0.02 ) ).mul( pulse ).mul( 0.35 ) ) );

		} );
		return out;

	} )();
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
	if ( ! source.isMeshBasicMaterial ) {

		const texel = cityTexel(), ao = source.aoMap ? materialAO : float( 1 );
		m.aoNode = Fn( () => lite ? ao : ao.mul( openness( texel ) ) )();
		// a rim of the light around it lifts a figure or a car off the dark street behind it
		m.emissiveNode = Fn( () => {

			const light = cityLight( texel ).toVar(), out = materialEmissive.add( diffuseColor.rgb.mul( light ) );
			if ( lite ) return out;
			return out.add( light.mul( pow( float( 1 ).sub( clamp( dot( viewDirWorld().negate(), normalWorld ), 0, 1 ) ), 3 ) ).mul( 0.22 ) );

		} )();

	}

	_upgraded.set( source, m );
	return m;

}

const _upgraded = new WeakMap();

// ---- air

/**
 * vec4( colour of the air, share of it in front of the point ) for a world position. Beyond the exponential fog that closes at the
 * draw distance, medium and up add a layer of haze that lies on the ground, light scattered around a low sun, and the glow of
 * the lamps below. Used by every material through `scene.fogNode`.
 */
export const airAt = Fn( ( [ p ] ) => {

	const to = p.sub( cameraPosition ).toVar(), dist = max( to.length(), 0.01 ).toVar();
	const dir = to.div( dist ).toVar();
	const col = skyGradient( normalize( vec3( dir.x, max( dir.y, 0.015 ), dir.z ) ) ).toVar();
	const d = dist.mul( U.fogDensity ).mul( smoothstep( 400, 0, p.y ).mul( 0.55 ).add( 0.45 ) );
	const tau = d.mul( d ).toVar();
	ifDetail( 1, () => {

		// layer with a scale height of 34 m, integrated along the ray
		const dy = to.y.div( 34 ).toVar();
		const slab = select( abs( dy ).lessThan( 0.02 ), float( 1 ), float( 1 ).sub( exp( dy.negate() ) ).div( dy ) );
		tau.addAssign( exp( max( cameraPosition.y, 0 ).div( - 34 ) ).mul( slab ).mul( dist ).mul( U.haze ) );
		const s = max( dot( dir, U.sunDir ), 0 ), low = float( 1 ).sub( clamp( U.sunDir.y, 0, 1 ) );
		col.addAssign( U.sunColor.mul( pow( s, 9 ).mul( low.mul( low ) ).mul( 0.2 ) ) );
		col.addAssign( texture( lightMap, mapUV( p.xz ) ).level( 5 ).rgb.mul( U.lamp ).mul( exp( max( p.y, 0 ).div( - 38 ) ) ).mul( 0.16 ) );

	} );
	return vec4( col, float( 1 ).sub( exp( tau.negate() ) ) );

} );

/** Time stretches: the world cools and drains, only bright saturated light (the motif) keeps its colour. */
export const stretchGrade = ( c ) => {

	const hi = max( c.r, max( c.g, c.b ) ), lo = min( c.r, min( c.g, c.b ) );
	const motif = smoothstep( 0.55, 0.85, hi.sub( lo ).div( max( hi, 0.001 ) ) ).mul( smoothstep( 0.2, 0.7, hi ) );
	return mix( c, vec3( 0.66, 0.9, 1.12 ).mul( luminance( c ) ), U.stretch.mul( 0.75 ).mul( motif.oneMinus() ) );

};

/**
 * Last step of every material with fog: air, then the weave. Where the air closes (earlier when `U.weave` is high) a surface
 * dissolves and only its threads stay; they fade out before the draw distance, so the city has no visible end.
 */
export const createAirNode = () => Fn( () => {

	const c = output.rgb.toVar();
	const air = airAt( positionWorld ).toVar();
	const cover = air.a.toVar(), show = float( 0 ).toVar();
	If( threadsShow(), () => {

		const gone = smoothstep( mix( float( 0.55 ), float( 0.16 ), U.weave ), mix( float( 1 ), float( 0.75 ), U.weave ), air.a ).toVar();
		const end = smoothstep( 0.98, 0.8, positionWorld.sub( cameraPosition ).length().div( U.far ) );
		cover.assign( max( air.a, gone.mul( U.weave ).mul( 0.8 ) ) );
		show.assign( gone.mul( mix( float( 0.12 ), float( 1.1 ), U.weave ) ).add( U.weave.mul( U.weave ).mul( 0.35 ) ).mul( end ).mul( U.night.mul( - 0.35 ).add( 1.1 ) ) );

	} );
	c.assign( mix( c, air.rgb, cover ).add( pThread.mul( show ) ) );
	If( U.stretch.greaterThan( 0.002 ), () => { c.assign( stretchGrade( c ) ); } );
	return vec4( c, output.a );

} )();
