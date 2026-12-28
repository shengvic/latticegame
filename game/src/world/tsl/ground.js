import { MeshStandardNodeMaterial, MeshBasicNodeMaterial, AdditiveBlending, DoubleSide, Vector3 } from 'three/webgpu';
import { attribute, uv, vec2, vec3, float, floor, fract, mix, max, min, abs, step, smoothstep, clamp, exp, sin, positionWorld, cameraPosition, texture, normalWorld, uniformArray, Fn, If, fwidth, normalize, reflect, dot, pow, Discard } from 'three/tsl';
import { U, ifDetail, rand3, valueNoise, band, footprint, aa, skyGradient, viewDirWorld, applyShade, envSample, getLightMap, mapUV, TEAL, MAGENTA, GOLD } from './common.js';
import { cityReflection } from './reflect.js';
import { WORLD } from '../../core/config.js';

/** Block interiors, stored in aInfo.x of the block material. */
export const SURFACE = { paved: 0, grass: 1, concrete: 2, plaza: 3, park: 4, dock: 5 };

/** Noise that only medium and up can afford; low gets its mean. */
const fineNoise = ( q ) => Fn( () => {

	const out = float( 0.5 ).toVar();
	ifDetail( 1, () => { out.assign( valueNoise( q ) ); } );
	return out;

} )();

/** Depth of standing water 0..1: the more water, the wider the puddles spread from the lowest spots. */
const puddles = ( xz, wet ) => Fn( () => {

	const out = float( 0 ).toVar();
	If( wet.greaterThan( 0.05 ), () => {

		const low = valueNoise( xz.mul( 0.35 ) ).mul( 0.85 ).add( 0.075 ).toVar();
		ifDetail( 1, () => { low.addAssign( valueNoise( xz.mul( 1.4 ) ).sub( 0.5 ).mul( 0.15 ) ); } );
		out.assign( smoothstep( wet.mul( - 0.24 ).add( 0.78 ), wet.mul( - 0.2 ).add( 0.93 ), low ).mul( smoothstep( 0.05, 0.4, wet ) ) );

	} );
	return out;

} )();

/** Rings of falling drops as a slope: one drop per cell and beat, in two layers. */
const rainRings = ( xz ) => {

	const layer = ( size, shift ) => {

		const q = xz.div( size ).add( shift ), id = floor( q ), f = fract( q ).sub( 0.5 );
		const r = rand3( id.x, id.y, float( shift ) );
		const beat = fract( U.time.mul( 1.15 ).add( r ) );
		const c = f.sub( vec2( r.sub( 0.5 ), fract( r.mul( 7.3 ) ).sub( 0.5 ) ).mul( 0.5 ) ), d = c.length().max( 0.01 );
		const w = d.sub( beat.mul( 0.42 ) ).mul( 34 );
		return c.div( d ).mul( sin( w ).mul( exp( w.mul( w ).mul( - 0.12 ) ) ) ).mul( beat.oneMinus() );

	};
	return layer( 0.5, 3 ).add( layer( 0.31, 11 ) );

};

/**
 * Water on the ground: a film that darkens the surface and mirrors the street as long streaks, and puddles that mirror it clearly.
 * @param film 0..1 how wet the surface is here  @param pud 0..1 standing water  @param grain noise 0..1 of the surface
 * @returns light to add to `emit`
 */
const wetMirror = ( film, pud, grain, fine ) => Fn( () => {

	const out = vec3( 0 ).toVar();
	If( film.greaterThan( 0.02 ), () => {

		const xz = positionWorld.xz, v = viewDirWorld().toVar();
		// the grain of the asphalt breaks the mirror up near the viewer; far away it only blurs it
		const near = smoothstep( 34, 5, positionWorld.sub( cameraPosition ).length() );
		const slope = vec2( grain.sub( 0.5 ), fine.sub( 0.5 ) ).mul( mix( float( 0.075 ), float( 0.004 ), pud ) ).mul( near ).toVar();
		ifDetail( 1, () => { slope.addAssign( rainRings( xz ).mul( pud.mul( 0.085 ).add( 0.012 ) ).mul( U.rain ).mul( near ) ); }, U.rain.greaterThan( 0.02 ) );
		const n = normalize( vec3( slope.x, 1, slope.y ) ).toVar();
		const r = reflect( v, n ).toVar();
		r.y.assign( max( r.y, 0.01 ) );
		const f = pow( float( 1 ).sub( clamp( dot( v.negate(), n ), 0, 1 ) ), 4 ).mul( 0.94 ).add( 0.035 );
		const rough = mix( float( 0.5 ), float( 0.05 ), pud );
		const seen = vec3( 0 ).toVar(), share = f.mul( mix( film.mul( 0.8 ), float( 1 ), pud ) ).toVar();
		// steep views and almost dry ground show next to nothing of the mirror
		const clear = smoothstep( U.marchFrom, U.marchFrom.mul( 1.6 ).add( 1e-4 ), share ).toVar();
		ifDetail( 1, () => { seen.assign( cityReflection( positionWorld, r, rough, mix( grain, float( 0.5 ), pud ), float( 1 ), U.march.xy ).rgb ); }, U.damp.greaterThan( 0.2 ).and( clear.greaterThan( 0 ) ) ).Else( () => { clear.assign( 0 ); } );
		If( clear.lessThan( 1 ), () => {

			// low, and the dull sheen of dry asphalt: the sky, and the pool of light a few metres on
			const ahead = texture( getLightMap(), mapUV( xz.add( r.xz.mul( 6 ) ) ) ).level( 1 );
			seen.assign( mix( envSample( r, rough ).mul( ahead.a ).mul( 0.65 ).add( ahead.rgb.mul( U.lamp ).mul( 0.5 ) ), seen, clear ) );

		} );
		out.assign( seen.mul( share ) );

	} );
	return out;

} )();

/**
 * Carriageways. uv = (metres across from the centre line, metres along from the start of the edge).
 * aInfo = (kind 0 street / 1 avenue / 2 intersection, half width, length, crosswalk bits: 1 start, 2 end)
 */
export function createRoadMaterial( assets ) {

	const m = new MeshStandardNodeMaterial( { name: 'road' } );
	const tile = assets.getTexture( 'tex_road_asphalt' );
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' ), p = uv();
		const xz = positionWorld.xz;
		const x = p.x, t = p.y, len = info.z, half = info.y;
		const fx = footprint( x, 0.5 ), ft = footprint( t, 1.5 );
		const kind = floor( info.x.add( 0.5 ) );
		const isAvenue = band( 0.5, 1.5, kind, 0.01 ), isCross = step( 1.5, kind );

		const big = valueNoise( xz.mul( 0.09 ) ), fine = fineNoise( xz.mul( 7 ) ).toVar(), grain = fineNoise( xz.mul( 31 ) ).toVar();
		const detail = smoothstep( 0.12, 0.02, fx );
		const albedo = vec3( 0.062, 0.062, 0.068 ).toVar();
		if ( ! tile ) albedo.mulAssign( big.mul( 0.5 ).add( 0.75 ).mul( fine.mul( 0.25 ).add( grain.mul( 0.3 ).mul( detail ) ).add( 0.72 ) ) );
		else albedo.assign( texture( tile.texture, xz.div( vec2( tile.meters[ 0 ], tile.meters[ 1 ] ) ) ).rgb.mul( big.mul( 0.4 ).add( 0.8 ) ).mul( 0.75 ) );

		// repair patches and tyre tracks
		const patch = step( 0.86, rand3( floor( xz.x.div( 5 ) ), floor( xz.y.div( 7 ) ), float( 3 ) ) );
		albedo.mulAssign( mix( float( 1 ), float( 0.78 ), patch.mul( band( 0.08, 0.9, fract( xz.x.div( 5 ) ), 0.02 ) ).mul( band( 0.1, 0.8, fract( xz.y.div( 7 ) ), 0.02 ) ) ) );

		const wear = fineNoise( xz.mul( 1.7 ) ).mul( 0.5 ).add( 0.5 );
		const c1 = step( 0.5, info.w.mod( 2 ) ), c2 = step( 1.5, info.w );
		const d1 = mix( float( 99 ), t, c1 ), d2 = mix( float( 99 ), len.sub( t ), c2 );
		const dEnd = min( d1, d2 );
		const open = step( 4.4, t ).mul( step( 4.4, len.sub( t ) ) ); // lane lines stop at the stop line

		// zebra
		const zebra = band( 0.45, 3.1, dEnd, ft ).mul( band( 0.28, 0.72, fract( x.div( 1.05 ) ), clamp( fx, 0.01, 0.3 ) ) ).mul( step( abs( x ), half.sub( 0.5 ) ) );
		// stop lines sit on the side that arrives at the intersection: +t drives on -x for our uv layout
		const arriving = mix( step( x, 0 ), step( 0, x ), step( d1, d2 ) );
		const stop = band( 3.75, 4.15, dEnd, ft ).mul( arriving ).mul( step( abs( x ), half.sub( 0.6 ) ) );
		const dash = band( 0, 0.45, fract( t.div( 6 ) ), clamp( ft.div( 6 ), 0.002, 0.4 ) );
		const laneDash = band( 3.6, 3.72, abs( x ), fx ).mul( dash ).mul( isAvenue );
		const edgeLine = band( half.sub( 0.75 ), half.sub( 0.62 ), abs( x ), fx ).mul( isAvenue );
		const parkLine = band( 3.58, 3.68, abs( x ), fx ).mul( band( 0, 0.3, fract( t.div( 3.3 ) ), clamp( ft.div( 3.3 ), 0.002, 0.4 ) ) ).mul( float( 1 ).sub( isAvenue ) );
		const white = max( max( zebra, stop ), max( max( laneDash, edgeLine ), parkLine ).mul( open ) ).mul( float( 1 ).sub( isCross ) );
		const yellow = mix( band( - 0.06, 0.06, x, fx ).mul( dash ), max( band( 0.1, 0.22, abs( x ), fx ), 0 ), isAvenue ).mul( open ).mul( float( 1 ).sub( isCross ) );
		albedo.assign( mix( albedo, vec3( 0.5, 0.5, 0.48 ), white.mul( wear ).mul( 0.85 ) ) );
		albedo.assign( mix( albedo, vec3( 0.52, 0.33, 0.05 ), yellow.mul( wear ).mul( 0.85 ) ) );

		// gutter dirt
		albedo.mulAssign( mix( float( 1 ), smoothstep( 0, 0.7, half.sub( abs( x ) ) ).mul( 0.35 ).add( 0.65 ), float( 1 ).sub( isCross ) ) );

		// tyres keep two lanes a little drier
		const film = U.damp.mul( mix( float( 1 ), float( 0.72 ), smoothstep( 0.45, 0.1, abs( abs( x ).sub( 2 ) ).sub( 0.75 ).abs() ).mul( isCross.oneMinus() ) ) ).toVar();
		const pud = puddles( xz, U.damp ).toVar();
		albedo.mulAssign( mix( float( 1 ), float( 0.5 ), film ) );
		const rough = mix( fine.mul( 0.12 ).add( 0.82 ), mix( float( 0.58 ), float( 0.2 ), pud ), film );
		// far away the kerbs are gold threads
		const px = fwidth( x ).max( 0.02 ), w = max( float( 0.05 ), px );
		const thread = smoothstep( w, w.mul( 0.2 ), abs( abs( x ).sub( half.sub( 0.2 ) ) ) ).mul( clamp( float( 0.3 ).div( w ), 0.15, 1 ) ).mul( isCross.oneMinus() );
		const run = exp( fract( t.div( 120 ).sub( U.time.mul( 0.09 ) ).add( rand3( floor( xz.x.div( 200 ) ), floor( xz.y.div( 200 ) ), float( 5 ) ) ) ).mul( - 6 ) );
		return { albedo, rough, emit: wetMirror( film, pud, grain, fine ), mirror: film, thread: GOLD.mul( thread ).mul( run.mul( 1.8 ).add( 0.35 ) ) };

	} );

}

/**
 * Block tops: kerb, sidewalk tiles and the interior surface.
 * uv = metres from the block centre, aInfo = (SURFACE, half width, half depth, seed)
 * @param lake [[x, z, r], ...] circles cut out of park surfaces
 * @param basin {x0,x1,z0,z1} rectangle cut out of dock surfaces
 */
export function createBlockMaterial( assets, lake, basin ) {

	const m = new MeshStandardNodeMaterial( { name: 'block' } );
	const walk = assets.getTexture( 'tex_sidewalk' ), park = assets.getTexture( 'tex_park_ground' );
	const circles = uniformArray( ( lake ?? [ [ 9999, 0, 1 ] ] ).map( ( c ) => new Vector3( c[ 0 ], c[ 1 ], c[ 2 ] ) ), 'vec3' );
	const count = lake?.length ?? 1;
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' ), p = uv(), xz = positionWorld.xz;
		const kind = floor( info.x.add( 0.5 ) );
		const is = ( k ) => band( k - 0.5, k + 0.5, kind, 0.01 );
		const d = min( info.y.sub( abs( p.x ) ), info.z.sub( abs( p.y ) ) ).toVar();
		const fd = footprint( d, 0.3 ), fw = footprint( xz.x.add( xz.y ), 0.5 );
		const big = valueNoise( xz.mul( 0.11 ) ), mid = fineNoise( xz.mul( 1.3 ) ).toVar(), fine = fineNoise( xz.mul( 9 ) ).toVar();
		const near = smoothstep( 0.2, 0.03, fw );

		const slabs = ( size ) => {
			const g = abs( fract( xz.div( size ) ).sub( 0.5 ) );
			return max( aa( 0.5 - 0.022 / size, g.x, fw.div( size ).max( 0.004 ) ), aa( 0.5 - 0.022 / size, g.y, fw.div( size ).max( 0.004 ) ) );
		};
		const tone = ( size ) => rand3( floor( xz.x.div( size ) ), floor( xz.y.div( size ) ), float( 1 ) ).mul( near ).mul( 0.18 );

		const sidewalk = vec3( 0.29, 0.265, 0.235 ).mul( tone( 0.6 ).add( 0.82 ).add( mid.mul( 0.12 ) ) ).mul( float( 1 ).sub( slabs( 0.6 ).mul( 0.35 ).mul( near ) ) ).toVar();
		if ( walk ) sidewalk.assign( texture( walk.texture, xz.div( vec2( walk.meters[ 0 ], walk.meters[ 1 ] ) ) ).rgb.mul( big.mul( 0.3 ).add( 0.8 ) ) );
		const kerb = vec3( 0.42, 0.41, 0.38 ).mul( mid.mul( 0.25 ).add( 0.8 ) );

		const grass = mix( vec3( 0.045, 0.1, 0.028 ), vec3( 0.12, 0.17, 0.045 ), mid.mul( 0.5 ).add( fine.mul( 0.4 ) ) ).mul( big.mul( 0.5 ).add( 0.75 ) ).toVar();
		if ( park ) grass.assign( texture( park.texture, xz.div( vec2( park.meters[ 0 ], park.meters[ 1 ] ) ) ).rgb.mul( big.mul( 0.4 ).add( 0.8 ) ) );
		const concrete = vec3( 0.21, 0.205, 0.195 ).mul( big.mul( 0.35 ).add( mid.mul( 0.2 ) ).add( 0.62 ) ).mul( float( 1 ).sub( slabs( 4 ).mul( 0.3 ) ) );
		const plaza = mix( vec3( 0.34, 0.31, 0.27 ), vec3( 0.2, 0.2, 0.21 ), step( 0.5, fract( floor( xz.x.div( 1.6 ) ).add( floor( xz.y.div( 1.6 ) ) ).mul( 0.5 ) ) ).mul( near.mul( 0.5 ).add( 0.5 ) ).mul( 0.5 ) ).mul( mid.mul( 0.2 ).add( 0.85 ) ).mul( float( 1 ).sub( slabs( 1.6 ).mul( 0.3 ).mul( near ) ) );
		const paved = vec3( 0.2, 0.18, 0.16 ).mul( mid.mul( 0.4 ).add( 0.7 ) ).mul( float( 1 ).sub( slabs( 0.35 ).mul( 0.25 ).mul( near ) ) );

		const inner = mix( paved, grass, max( is( SURFACE.grass ), is( SURFACE.park ) ) ).toVar();
		inner.assign( mix( inner, concrete, max( is( SURFACE.concrete ), is( SURFACE.dock ) ) ) );
		inner.assign( mix( inner, plaza, is( SURFACE.plaza ) ) );

		// Lake: signed distance to the union of circles; stone promenade along the shore, hole where the water shows.
		let sd = float( 1e4 );
		for ( let k = 0; k < count; k ++ ) { const c = circles.element( k ); sd = min( sd, xz.sub( c.xy ).length().sub( c.z ) ); }
		const isPark = is( SURFACE.park ).toVar();
		const shore = sd.toVar();
		inner.assign( mix( inner, vec3( 0.36, 0.33, 0.29 ).mul( tone( 0.8 ).add( 0.8 ) ).mul( float( 1 ).sub( slabs( 0.8 ).mul( 0.3 ).mul( near ) ) ), band( - 1, 3.2, shore, fd ).mul( isPark ) ) );
		inner.assign( mix( inner, vec3( 0.5, 0.48, 0.43 ), band( - 1, 0.45, shore, fd ).mul( isPark ) ) );
		Discard( isPark.greaterThan( 0.5 ).and( shore.lessThan( 0 ) ) );

		if ( basin ) {

			const inX = min( xz.x.sub( basin.x0 ), float( basin.x1 ).sub( xz.x ) ), inZ = min( xz.y.sub( basin.z0 ), float( basin.z1 ).sub( xz.y ) );
			const bd = min( inX, inZ );
			const isDock = is( SURFACE.dock );
			const hazard = step( 0.5, fract( xz.x.add( xz.y ).mul( 0.7 ) ) );
			inner.assign( mix( inner, mix( vec3( 0.5, 0.36, 0.05 ), vec3( 0.05 ), hazard ), band( - 0.7, 0.2, bd, fd ).mul( isDock ) ) );
			Discard( isDock.greaterThan( 0.5 ).and( bd.greaterThan( 0 ) ) );

		}

		const albedo = mix( inner, sidewalk, float( 1 ).sub( aa( WORLD.sidewalk, d, fd ) ) ).toVar();
		albedo.assign( mix( albedo, kerb, float( 1 ).sub( aa( 0.26, d, fd ) ) ) );
		albedo.mulAssign( band( 0.24, 0.29, d, fd ).mul( - 0.4 ).add( 1 ) );
		const soft = max( is( SURFACE.grass ), isPark ).mul( aa( WORLD.sidewalk, d, fd ) );
		const w = U.damp.mul( float( 1 ).sub( soft.mul( 0.85 ) ) ).mul( smoothstep( 0.4, 0.8, normalWorld.y ) ).toVar();
		const pud = puddles( xz.add( 40 ), U.damp ).mul( smoothstep( 0.1, 0.5, w ) ).toVar();
		albedo.mulAssign( mix( float( 1 ), float( 0.6 ), w ) );
		return { albedo, rough: mix( float( 0.88 ), mix( float( 0.6 ), float( 0.2 ), pud ), w ), emit: wetMirror( w.mul( 0.7 ), pud, fine, mid ), mirror: w };

	} );

}

/** Lake and harbour water: animated ripples that mirror the sky, the shore and its lights. */
export function createWaterMaterial() {

	const m = new MeshBasicNodeMaterial( { name: 'water' } );
	m.colorNode = Fn( () => {

		const xz = positionWorld.xz, t = U.time;
		const dist = positionWorld.sub( cameraPosition ).length();
		// ripples smaller than a pixel cannot be drawn: they go into the blur of the mirror instead of glittering
		const px = max( fwidth( xz.x ), fwidth( xz.y ) ).toVar(), fade = smoothstep( 1.1, 0.15, px ).toVar(), small = smoothstep( 0.35, 0.06, px ).mul( 0.45 ).toVar();
		const h = ( q ) => valueNoise( q.mul( 0.55 ).add( vec2( t.mul( 0.35 ), t.mul( 0.22 ) ) ) ).add( fineNoise( q.mul( 1.7 ).sub( vec2( t.mul( 0.5 ), t.mul( - 0.3 ) ) ) ).mul( small ) );
		const e = 0.35, c = h( xz ).toVar();
		const slope = vec2( c.sub( h( xz.add( vec2( e, 0 ) ) ) ), c.sub( h( xz.add( vec2( 0, e ) ) ) ) ).mul( fade ).mul( 0.26 ).toVar();
		ifDetail( 1, () => { slope.addAssign( rainRings( xz ).mul( 0.07 ).mul( U.rain ).mul( smoothstep( 40, 8, dist ) ) ); }, U.rain.greaterThan( 0.02 ) );
		const n = normalize( vec3( slope.x, 1, slope.y ) ).toVar();
		const v = viewDirWorld().toVar(), r = reflect( v, n ).toVar();
		r.y.assign( max( r.y, 0.015 ) );
		const f = pow( float( 1 ).sub( clamp( dot( v.negate(), n ), 0, 1 ) ), 4 ).mul( 0.92 ).add( 0.06 );
		const seen = vec3( 0 ).toVar();
		ifDetail( 1, () => { seen.assign( cityReflection( positionWorld, r, mix( float( 0.24 ), float( 0.16 ), fade ), float( 0.5 ), float( 3.4 ), U.march.zw ).rgb ); } ).Else( () => { seen.assign( envSample( r, float( 0.15 ) ) ); } );
		// sun and moon are narrow paths; the standard lighting would whiten the whole lake at a grazing angle, hence a basic material
		const glint = exp( max( dot( r, U.sunDir ), 0 ).sub( 1 ).mul( 220 ) ).mul( U.sunColor ).mul( 1.6 )
			.add( exp( max( dot( r, U.moonDir ), 0 ).sub( 1 ).mul( mix( float( 40 ), float( 140 ), fade ) ) ).mul( U.night ).mul( U.rain.oneMinus() ).mul( vec3( 0.34, 0.36, 0.5 ) ) );
		const body = vec3( 0.012, 0.045, 0.05 ).mul( envSample( vec3( 0, 1, 0 ), float( 1 ) ).add( U.sunColor.mul( max( U.sunDir.y, 0 ) ).mul( 0.9 ) ) );
		// by day the sun lights the water from within (teal, brighter on the ripples that lean to it) and sparkles on the near ones; nothing of
		// this at dusk, by night and in rain
		const day = smoothstep( 0.12, 0.5, U.sunDir.y ).mul( U.rain.oneMinus() ).toVar();
		const lean = dot( slope, U.sunDir.xz ).toVar();
		const spark = smoothstep( 0.95, 0.995, dot( normalize( vec3( slope.x.mul( 8 ), 1, slope.y.mul( 8 ) ) ), normalize( U.sunDir.sub( v ) ) ) ).mul( small.mul( 2.2 ) );
		const teal = vec3( 0.06, 0.195, 0.275 ).mul( clamp( lean.mul( 5 ).add( 1 ), 0.6, 1.5 ) ).add( U.sunColor.mul( spark ).mul( 0.9 ) );
		return body.add( seen.mul( f ) ).add( glint ).add( teal.mul( day ) );

	} )();
	return m;

}

const gridLine = ( x, size, width ) => {

	const f = fwidth( x ).div( size ).max( 1e-4 );
	const g = abs( fract( x.div( size ).sub( 0.5 ) ).sub( 0.5 ) );
	const w = max( float( width / size ), f );
	return smoothstep( w, w.mul( 0.2 ), g ).mul( clamp( float( width / size ).div( f ), 0, 1 ) );

};

/** Distance outside the square of half size `half`. */
const outside = ( xz, half ) => max( abs( xz.x ), abs( xz.y ) ).sub( half );

/** The simulation edge: endless glowing weave under and around the city. */
export function createVoidMaterial() {

	const m = new MeshBasicNodeMaterial( { name: 'void', fog: false } );
	m.colorNode = Fn( () => {

		const xz = positionWorld.xz;
		const dist = positionWorld.sub( cameraPosition ).length();
		const o = outside( xz, WORLD.edge );
		const lines = max( gridLine( xz.x, 8, 0.09 ), gridLine( xz.y, 8, 0.09 ) );
		const major = max( gridLine( xz.x, 64, 0.35 ), gridLine( xz.y, 64, 0.35 ) );
		// shuttles of light running along the threads
		const lane = floor( xz.y.div( 8 ).add( 0.5 ) ), lane2 = floor( xz.x.div( 8 ).add( 0.5 ) );
		const run = ( a, l, axis ) => exp( fract( a.div( 180 ).sub( U.time.mul( rand3( l.add( 300 ), float( 1 ), float( axis ) ).mul( 0.12 ).add( 0.05 ) ) ).add( rand3( l.add( 300 ), float( 4 ), float( axis ) ) ) ).mul( - 14 ) );
		const pulse = gridLine( xz.y, 8, 0.12 ).mul( run( xz.x, lane, 1 ) ).add( gridLine( xz.x, 8, 0.12 ).mul( run( xz.y, lane2, 2 ) ) );
		const hue = valueNoise( xz.mul( 0.006 ).add( U.time.mul( 0.02 ) ) );
		const tint = mix( TEAL, MAGENTA, smoothstep( 0.4, 0.75, hue ) );
		const base = mix( vec3( 0.012, 0.008, 0.03 ), vec3( 0.03, 0.02, 0.06 ), hue );
		const near = exp( o.max( 0 ).mul( - 0.006 ) );
		const col = base.add( tint.mul( lines.mul( 0.4 ).add( major.mul( 0.9 ) ) ).mul( near.mul( 0.8 ).add( 0.2 ) ) ).add( GOLD.mul( pulse ).mul( 2.4 ) );
		const v = normalize( positionWorld.sub( cameraPosition ) );
		return mix( col, skyGradient( normalize( vec3( v.x, 0.01, v.z ) ) ), smoothstep( 350, 1900, dist ) );

	} )();
	return m;

}

/** Outer promenade that breaks up into glowing tiles towards the edge. */
export function createEdgeMaterial() {

	const m = new MeshStandardNodeMaterial( { name: 'edge' } );
	return applyShade( m, () => {

		const xz = positionWorld.xz;
		const o = outside( xz, WORLD.edge - 2 );
		const cell = floor( xz.div( 1.5 ) );
		const r = rand3( cell.x.add( 900 ), cell.y.add( 900 ), float( 2 ) );
		const keep = smoothstep( 22, 0, o );
		const flick = sin( U.time.mul( r.mul( 3 ).add( 0.6 ) ).add( r.mul( 40 ) ) ).mul( 0.06 );
		Discard( r.add( flick ).greaterThan( keep ) );
		const g = abs( fract( xz.div( 1.5 ) ).sub( 0.5 ) );
		const rim = smoothstep( 0.4, 0.49, max( g.x, g.y ) );
		const danger = smoothstep( 0.35, 0, keep.sub( r ) ).mul( step( 0.5, o ) );
		const tint = mix( TEAL, MAGENTA, step( 0.6, rand3( cell.x.add( 900 ), cell.y.add( 900 ), float( 5 ) ) ) );
		const albedo = vec3( 0.26, 0.24, 0.215 ).mul( valueNoise( xz.mul( 1.3 ) ).mul( 0.3 ).add( 0.75 ) ).mul( float( 1 ).sub( rim.mul( 0.3 ) ) );
		return { albedo, rough: float( 0.85 ), emit: tint.mul( rim.mul( 1.6 ).add( 0.12 ) ).mul( danger ) };

	} );

}

/** Vertical threads of light standing along the edge. uv.x metres along, uv.y metres up. */
export function createCurtainMaterial() {

	const m = new MeshBasicNodeMaterial( { name: 'curtain', transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false } );
	m.colorNode = Fn( () => {

		const p = uv();
		const k = floor( p.x.div( 1.25 ) );
		const r = rand3( k, float( 2 ), float( 1 ) ), r2 = rand3( k, float( 3 ), float( 5 ) );
		const x = fract( p.x.div( 1.25 ) ).sub( 0.5 ).mul( 1.25 );
		const f = fwidth( p.x ).max( 0.015 );
		const line = smoothstep( f.mul( 1.6 ), 0, abs( x ) ).mul( clamp( float( 0.03 ).div( f ), 0.12, 1 ) );
		const top = r.mul( r ).mul( 46 ).add( 4 );
		const fade = smoothstep( top, 0, p.y );
		const run = exp( fract( p.y.div( 30 ).sub( U.time.mul( r2.mul( 0.25 ).add( 0.08 ) ) ).add( r ) ).mul( - 9 ) );
		const tint = mix( mix( TEAL, MAGENTA, step( 0.55, r2 ) ), GOLD, step( 0.88, r2 ) );
		return tint.mul( line ).mul( fade ).mul( run.mul( 2.2 ).add( 0.35 ) );

	} )();
	return m;

}

