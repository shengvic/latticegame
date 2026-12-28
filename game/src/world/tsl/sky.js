import { Fn, If, vec2, vec3, vec4, float, floor, fract, mix, max, min, dot, smoothstep, pow, exp, sin, clamp, step, atan, length, fwidth, positionWorld, cameraPosition, normalize, uv, select } from 'three/tsl';
import { U, ifDetail, threadsShow, skyGradient, valueNoise, rand3, stretchGrade, ENV_SCALE, TEAL, MAGENTA, GOLD } from './common.js';

/** Sky for a direction: gradient, halo of the sun, clouds. rgb + a = cover of the clouds. No discs and no stars, so it also feeds the sky map. */
const skyBody = Fn( ( [ dir ] ) => {

	const col = skyGradient( dir ).toVar();
	const s = max( dot( dir, U.sunDir ), 0 ).toVar();
	col.addAssign( U.sunColor.mul( pow( s, 40 ).mul( 0.16 ).add( pow( s, 7 ).mul( 0.07 ) ) ).mul( smoothstep( - 0.01, 0.02, dir.y ) ) );

	// clouds on a plane above the city, lit from the sun side and by the city below at night
	const p = dir.xz.div( dir.y.max( 0 ).add( 0.12 ) ).mul( 1.35 ).add( vec2( U.time.mul( 0.004 ), U.time.mul( 0.002 ) ) ).toVar();
	const n = valueNoise( p ).mul( 0.5 ).add( valueNoise( p.mul( 2.1 ).add( 7 ) ).mul( 0.27 ) ).toVar();
	// the fine wisps are the dear half of the clouds: low goes without them
	ifDetail( 1, () => { n.addAssign( valueNoise( p.mul( 4.7 ).add( 3 ) ).mul( 0.15 ).add( valueNoise( p.mul( 10.3 ) ).mul( 0.08 ) ) ); } ).Else( () => { n.addAssign( 0.115 ); } );
	const cover = float( 0.82 ).sub( U.clouds.mul( 0.6 ) );
	const dens = smoothstep( cover, cover.add( 0.28 ), n ).mul( smoothstep( 0.015, 0.2, dir.y ) ).toVar();
	const lit = pow( s, 3 ).mul( 0.6 ).add( 0.25 );
	const cloud = mix( U.horizon.mul( 0.75 ), U.sunColor.mul( 0.75 ).add( U.horizon.mul( 0.45 ) ), clamp( lit.add( n.sub( 0.5 ).mul( - 0.8 ) ), 0, 1 ) ).add( U.glow.mul( lit ).mul( 0.45 ) );
	return vec4( mix( col, cloud, dens.mul( 0.8 ) ), dens );

} );

const THREADS = 64;

/**
 * The lattice: threads that run from the tip of the Core Tower out over the city to the horizon, a tent around the player. The view
 * ray is cut with that cone; angle and distance around the tower there give the thread and the place along it.
 */
const lattice = Fn( ( [ dir ] ) => {

	const out = vec3( 0 ).toVar();
	const o = cameraPosition.sub( U.tower ).toVar(), k2 = 0.15 * 0.15;
	const A = dir.y.mul( dir.y ).sub( dot( dir.xz, dir.xz ).mul( k2 ) ), B = o.y.mul( dir.y ).sub( dot( o.xz, dir.xz ).mul( k2 ) ).mul( 2 ), C = o.y.mul( o.y ).sub( dot( o.xz, o.xz ).mul( k2 ) );
	const D = B.mul( B ).sub( A.mul( C ).mul( 4 ) ).max( 0 ).sqrt().sub( B ).toVar();
	const t = C.mul( 2 ).div( max( D, 1e-4 ) );
	const q = o.xz.add( dir.xz.mul( t ) ).toVar(), rho = length( q ).toVar();
	const px = fwidth( q.x ).add( fwidth( q.y ) ).mul( 0.55 ).toVar(); // size of a pixel over there, metres
	const a = atan( q.y, q.x ).div( Math.PI * 2 ).add( 0.5 ).mul( THREADS );
	const id = floor( a ), gap = rho.mul( Math.PI * 2 / THREADS ).toVar();
	px.assign( min( px, fwidth( a ).mul( gap ) ) ); // across the thread; the plain footprint only hides the seam of atan
	const d = fract( a ).sub( 0.5 ).abs().mul( gap );
	const w = max( float( 0.22 ), px.mul( 0.8 ) );
	const line = smoothstep( w.mul( 1.7 ), w.mul( 0.2 ), d ).mul( clamp( float( 0.55 ).div( w ), 0.25, 1 ) ).mul( smoothstep( w.mul( 1.2 ), w.mul( 3.2 ), gap ) );
	const r = rand3( id, float( 7 ), float( 2 ) ), r2 = rand3( id, float( 3 ), float( 9 ) );
	const tint = mix( mix( TEAL, MAGENTA, step( 0.62, r ) ), GOLD, step( 0.86, r ) );
	const run = exp( fract( rho.div( 640 ).sub( U.time.mul( r2.mul( 0.035 ).add( 0.022 ) ) ).add( r2 ) ).oneMinus().mul( - 11 ) );
	// thread by thread the lattice comes out: a few by default, all of them at the highest TRACE
	const awake = smoothstep( r2.sub( 0.12 ), r2.add( 0.12 ), U.weave.mul( 0.95 ).add( 0.42 ) );
	const inside = step( 0.0001, D ).mul( step( 0, C ) ).mul( step( o.y, - 1 ) ).mul( step( o.y.add( dir.y.mul( t ) ), 0 ) );
	const far = smoothstep( 1500, 260, rho );
	const dusk = U.night.mul( 0.75 ).add( 0.1 ).add( smoothstep( 0.35, 0.05, U.sunDir.y.abs() ).mul( 0.25 ) );
	const strength = mix( float( 0.3 ), float( 1.5 ), U.weave );
	out.addAssign( tint.mul( line ).mul( run.mul( 2 ).add( 0.6 ) ).mul( awake ).mul( strength ).mul( dusk ).mul( far ).mul( inside ).mul( smoothstep( 0.01, 0.09, dir.y ) ) );
	// the loom's pulse runs along the threads as well
	ifDetail( 1, () => {

		const ring = rho.sub( U.pulse ).div( 40 );
		out.addAssign( mix( tint, GOLD, 0.5 ).mul( line.mul( 1.6 ).add( 0.03 ) ).mul( exp( ring.mul( ring ).negate() ) ).mul( U.pulseGain ).mul( inside ) );

	}, U.pulseGain.greaterThan( 0 ) );
	return out;

} );

/** Colour of the sky dome. */
export const skyDome = () => Fn( () => {

	const dir = normalize( positionWorld.sub( cameraPosition ) ).toVar();
	const body = skyBody( dir ).toVar(), col = body.rgb.toVar(), clear = body.a.mul( 0.85 ).oneMinus();
	const up = smoothstep( 0, 0.12, dir.y );

	If( U.night.greaterThan( 0.05 ), () => {

		// stars, in cells on a cube-ish projection
		const q = dir.mul( 90 ), c = floor( q ), f = fract( q ).sub( 0.5 );
		const h = fract( c.mul( 0.1031 ) ).toVar();
		h.addAssign( dot( h, h.zyx.add( 31.32 ) ) );
		const r = fract( h.x.add( h.y ).mul( h.z ) );
		const star = smoothstep( 0.24, 0, f.length() ).mul( step( 0.972, r ) ).mul( sin( U.time.mul( 1.5 ).add( r.mul( 900 ) ) ).mul( 0.25 ).add( 0.75 ) );
		col.addAssign( vec3( 0.85, 0.9, 1 ).mul( star ).mul( U.night.mul( U.night ) ).mul( up ).mul( 1.3 ).mul( clear ) );
		const mo = max( dot( dir, U.moonDir ), 0 );
		const face = valueNoise( dir.xy.mul( 160 ) ).mul( 0.35 ).add( 0.65 );
		col.addAssign( vec3( 0.95, 0.93, 0.85 ).mul( smoothstep( 0.99955, 0.9997, mo ).mul( face ).add( pow( mo, 900 ).mul( 0.18 ) ) ).mul( U.night ).mul( clear ) );

	} );

	const s = max( dot( dir, U.sunDir ), 0 );
	col.addAssign( U.sunColor.mul( smoothstep( 0.99965, 0.9999, s ).mul( 14 ).add( pow( s, 700 ).mul( 1.4 ) ) ).mul( smoothstep( - 0.01, 0.02, dir.y ) ).mul( clear ) );
	If( threadsShow(), () => { col.addAssign( lattice( dir ).mul( clear ) ); } );
	If( U.stretch.greaterThan( 0.002 ), () => { col.assign( stretchGrade( col ) ); } );
	return col;

} )();

/** Contents of the sky map: the sky, and around the horizon a rough skyline with lit windows for reflections to catch. */
export const skyMap = () => Fn( () => {

	const q = uv().sub( 0.5 ).div( ENV_SCALE ).toVar(), r2 = dot( q, q );
	const dir = vec3( q.x.mul( 2 ), float( 1 ).sub( r2 ), q.y.mul( 2 ) ).div( r2.add( 1 ) ).toVar();
	const col = skyBody( normalize( vec3( dir.x, dir.y.max( 0 ), dir.z ) ) ).rgb.toVar();
	const a = atan( q.y, q.x ).div( Math.PI * 2 ).add( 0.5 ).mul( 46 ), id = floor( a );
	const top = rand3( id, float( 1 ), float( 5 ) ).mul( rand3( id, float( 2 ), float( 8 ) ) ).mul( 0.42 ).add( 0.09 );
	const wall = step( dir.y, top ).mul( step( 0, dir.y ) );
	const cell = rand3( floor( fract( a ).mul( 3 ) ).add( id.mul( 3 ) ), floor( dir.y.mul( 32 ) ), float( 4 ) );
	const tone = U.horizon.mul( 0.3 ).add( U.ground.mul( rand3( id, float( 6 ), float( 1 ) ).mul( 0.7 ).add( 0.5 ) ) );
	const glow = mix( vec3( 1, 0.62, 0.3 ), vec3( 0.65, 0.85, 1 ), step( 0.75, fract( cell.mul( 17 ) ) ) ).mul( step( cell, U.lit.mul( 0.8 ) ) ).mul( U.night ).mul( 0.55 );
	col.assign( mix( col, tone.add( glow ), wall ) );
	return vec4( select( dir.y.lessThan( 0 ), U.ground, col ).min( 40 ), 1 );

} )();
