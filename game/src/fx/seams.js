import { Fn, If, attribute, uv, vec2, vec3, vec4, float, floor, fract, max, min, mix, smoothstep, step, abs, select, sin, cos, exp, dot, cross, normalize, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, createInstancedMesh, createFxMaterial, fogAt, rng } from './fx-core.js';
import { valueNoise, rand3, TEAL, MAGENTA, GOLD } from '../world/tsl/common.js';

/**
 * Seams: the world tears open along a thin upright line (event 'seam:open'). A hair of light grows from the middle, stitches still hold
 * it; then they snap one after the other and the cloth of the picture parts, with the loom behind it in depth. Threads from the street
 * run into the gap, light spills over the ground. After a moment the stitches come back and pull it shut.
 *
 * One instanced mesh, one draw call for all seams, everything evaluated in the shader from one write per seam. Parts of a seam:
 * 0 the tear itself, 1 light on the ground, 2 threads that are pulled in, 3 glow in the air.
 */
export const SEAMS = 5;
const HOLD = 1.15, CLOSE = 0.6, STRIPS = 22, STEPS = 12;
/** Height of the middle and half the height, metres. */
const MIDDLE = 1.3, HALF = 1.28;

const ss = ( a, b, v ) => { const t = Math.min( 1, Math.max( 0, ( v - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

export function createSeams( game ) {

	// sA = foot + birth, sB = heading, seconds to open, life, seed; sC = tint 0 gold .. 1 teal, calm, size, -
	const ring = new InstanceRing( [ SEAMS ], [ 'sA', 'sB', 'sC' ] );
	const mesh = createInstancedMesh( 'fx_seams', buildGeometry(), ring, createMaterial(), 5 );
	/** The same seams for the parts that live outside the shader: light, sparks, the bend of the picture. */
	const live = Array.from( { length: SEAMS }, () => ( { on: false, x: 0, y: 0, z: 0, heading: 0, birth: 0, seconds: 1, gold: true, burst: false, shut: false, k: 0 } ) );

	return {

		mesh, ring, live, MIDDLE,
		get count() { let n = 0; for ( let i = 0; i < SEAMS; i ++ ) if ( live[ i ].on ) n ++; return n; },

		open( x, y, z, heading, seconds, tint, calm ) {

			const o = ring.alloc(), s = live[ ring.last ], a = ring.array, life = seconds + HOLD + CLOSE;
			a[ o ] = x; a[ o + 1 ] = y; a[ o + 2 ] = z; a[ o + 3 ] = FX.time.value;
			a[ o + 4 ] = heading; a[ o + 5 ] = seconds; a[ o + 6 ] = life; a[ o + 7 ] = Math.floor( rng.next() * 40 );
			a[ o + 8 ] = tint; a[ o + 9 ] = calm ? 1 : 0; a[ o + 10 ] = 1; a[ o + 11 ] = 0;
			ring.keep( life );
			s.on = true; s.x = x; s.y = y; s.z = z; s.heading = heading; s.birth = FX.time.value; s.seconds = seconds; s.burst = s.shut = false; s.k = 0;
			return s;

		},

		/** Updates `k` = how wide a seam is open, 0..1, the same curve as in the shader; `step( seam, phase )` is told about 'burst' and 'shut'. */
		update( tell ) {

			const now = FX.time.value;
			for ( let i = 0; i < SEAMS; i ++ ) {

				const s = live[ i ];
				if ( ! s.on ) continue;
				const age = now - s.birth, close = s.seconds + HOLD;
				s.k = ( 0.12 * ss( 0, s.seconds * 0.4, age ) + 0.88 * ss( s.seconds * 0.3, s.seconds, age ) ) * ( 1 - ss( close, close + CLOSE, age ) );
				if ( ! s.burst && age >= s.seconds ) { s.burst = true; tell( s, 'burst' ); }
				if ( ! s.shut && age >= close + CLOSE * 0.8 ) { s.shut = true; tell( s, 'shut' ); }
				if ( age >= close + CLOSE ) { s.on = false; s.k = 0; }

			}

		},

		shiftTime( d ) { ring.shiftTime( d ); for ( let i = 0; i < SEAMS; i ++ ) live[ i ].birth -= d; },
		reset() { ring.clear(); for ( let i = 0; i < SEAMS; i ++ ) { live[ i ].on = false; live[ i ].k = 0; } }

	};

}

function buildGeometry() {

	const position = [], uvs = [], part = [], index = [];
	const quad = ( k ) => { const b = position.length / 3; position.push( - 0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, - 0.5, 1, 0 ); uvs.push( 0, 0, 1, 0, 1, 1, 0, 1 ); part.push( k, k, k, k ); index.push( b, b + 1, b + 2, b, b + 2, b + 3 ); };
	quad( 3 ); quad( 1 ); quad( 0 );
	for ( let i = 0; i < STRIPS; i ++ ) for ( let j = 0; j <= STEPS; j ++ ) {

		const b = position.length / 3, t = j / STEPS;
		position.push( - 0.5, t, i, 0.5, t, i ); uvs.push( 0, t, 1, t ); part.push( 2, 2 );
		if ( j < STEPS ) index.push( b, b + 1, b + 3, b, b + 3, b + 2 );

	}

	return { position, uv: uvs, part, index };

}

function createMaterial() {

	const m = createFxMaterial( 'fx_seams' );
	const A = attribute( 'sA', 'vec4' ), B = attribute( 'sB', 'vec4' ), C = attribute( 'sC', 'vec4' ), P = attribute( 'aPart', 'float' ), pos = attribute( 'position', 'vec3' );
	const vA = varyingProperty( 'vec4', 'vSeamA' ), vB = varyingProperty( 'vec4', 'vSeamB' ), vC = varyingProperty( 'vec4', 'vSeamC' ), vFog = varyingProperty( 'vec4', 'vSeamFog' );
	const part = ( k ) => step( abs( P.sub( k ) ), 0.5 );
	const h1 = ( n ) => rand3( n, B.w, float( 3 ) );

	m.positionNode = Fn( () => {

		const age = FX.time.sub( A.w ).toVar(), T = max( B.y, 0.05 ), close = T.add( HOLD );
		const alive = age.greaterThanEqual( 0 ).and( age.lessThan( B.z ) );
		const shut = smoothstep( close, close.add( CLOSE ), age ).toVar();
		const width = smoothstep( T.mul( 0.3 ), T, age ).mul( float( 1 ).sub( shut ) ).toVar();
		const tall = smoothstep( 0, T.mul( 0.42 ), age ).mul( float( 1 ).sub( shut.mul( shut ).mul( shut ) ) ).toVar();

		// faces where it was told to, but leans towards the camera so that it never shows its edge
		const toCam = cameraPosition.sub( A.xyz ).toVar(), flat = normalize( vec3( toCam.x, 0.00001, toCam.z ) );
		const own = vec3( sin( B.x ), 0, cos( B.x ) ).toVar(), side = mix( float( - 1 ), float( 1 ), step( 0, dot( own, flat ) ) );
		const face = normalize( mix( own.mul( side ), flat, 0.55 ) ).toVar(), right = vec3( face.z, 0, face.x.negate() ).toVar();

		const card = right.mul( pos.x.mul( 3 ) ).add( vec3( 0, pos.y.mul( 3 ).sub( 0.2 ), 0 ) );
		const ground = right.mul( pos.x.mul( 9 ) ).add( face.mul( pos.y.sub( 0.5 ).mul( 9 ) ) ).add( vec3( 0, toCam.length().mul( 0.0012 ).add( 0.035 ), 0 ) );
		const halo = right.mul( pos.x.mul( 6.5 ) ).add( vec3( 0, pos.y.mul( 6.5 ).add( MIDDLE - 3.25 ), 0 ) ).add( face.mul( 0.15 ) );

		// threads: from the street and the air around into the gap; when the seam shuts they are sucked in after it
		const i = pos.z, a = h1( i ).mul( 6.2832 ), reach = h1( i.add( 31 ) ).mul( 3 ).add( 1.3 );
		const low = step( h1( i.add( 57 ) ), 0.55 );
		const from = vec3( sin( a ).mul( reach ), mix( h1( i.add( 11 ) ).mul( 3.6 ).add( 0.2 ), float( 0.04 ), low ), cos( a ).mul( reach ) );
		const to = vec3( 0, mix( float( MIDDLE ), h1( i.add( 5 ) ).mul( 1.9 ).add( 0.35 ), tall ), 0 ).add( right.mul( h1( i.add( 5 ) ).sub( 0.5 ).mul( 0.5 ).mul( width ) ) );
		const t = mix( shut, float( 1 ), pos.y ).toVar();
		const along = to.sub( from ).toVar(), bow = sin( t.mul( 3.1416 ) );
		const sway = sin( FX.time.mul( mix( float( 3.1 ), float( 1.4 ), C.y ) ).add( i.mul( 2.4 ) ).add( t.mul( 5 ) ) ).mul( 0.13 );
		const line = from.add( along.mul( t ) ).add( vec3( cos( a ).mul( sway ), h1( i.add( 77 ) ).mul( 0.6 ).add( sway ), sin( a ).mul( sway.negate() ) ).mul( bow ) ).toVar();
		const lineCam = cameraPosition.sub( A.xyz.add( line ) ).toVar(), dist = max( lineCam.length(), 0.01 );
		const thick = max( float( 0.007 ), dist.mul( 0.0011 ) ).mul( 2 );
		const strip = line.add( normalize( cross( along, lineCam ).add( vec3( 0.00001, 0, 0 ) ) ).mul( pos.x.mul( thick ) ) );

		const p = A.xyz.add( card.mul( part( 0 ) ) ).add( ground.mul( part( 1 ) ) ).add( strip.mul( part( 2 ) ) ).add( halo.mul( part( 3 ) ) ).toVar();
		vA.assign( vec4( uv(), P, width ) );
		vB.assign( vec4( tall, shut, B.w, mix( pos.z, C.y, float( 1 ).sub( part( 2 ) ) ) ) );
		// direction to the camera in the frame of the seam: x sideways, y up, z towards us; gives the inside its depth
		vC.assign( vec4( dot( toCam, right ), toCam.y.sub( MIDDLE ), max( dot( toCam, face ), 0.4 ), C.x ) );
		vFog.assign( fogAt( p ) );
		return select( alive, p, vec3( 0, - 3000, 0 ) );

	} )();

	m.colorNode = Fn( () => {

		const u = vA.x, v = vA.y, width = vA.w, tall = vB.x, shut = vB.y, seed = vB.z, now = FX.time;
		const number = floor( seed.add( 0.5 ) ); // interpolated: not exactly whole any more
		const rgb = vec3( 0 ).toVar(), hide = float( 0 ).toVar();
		const kind = vA.z, base = mix( GOLD, TEAL, vC.w );

		If( kind.lessThan( 0.5 ), () => { // --- the tear

			const calm = vB.w, x = u.sub( 0.5 ).mul( 3 ).toVar(), y = v.mul( 3 ).sub( 0.2 ).toVar();
			const beat = now.mul( mix( float( 2.3 ), float( 0.9 ), calm ) );
			const s = y.sub( MIDDLE ).div( float( HALF ).mul( tall ).max( 0.02 ) ).toVar(), inY = max( float( 1 ).sub( s.mul( s ) ), 0 ).toVar();
			// a crooked line, not a drawn lens; both lips flutter on their own
			const crook = valueNoise( vec2( y.mul( 2.1 ).add( seed ), 3 ) ).sub( 0.5 ).mul( 0.3 ).add( valueNoise( vec2( y.mul( 7 ).add( seed ), 9 ) ).sub( 0.5 ).mul( 0.07 ) );
			const lip = mix( float( 0 ), float( 40 ), step( crook, x ) );
			const flutter = valueNoise( vec2( y.mul( 3.4 ).add( lip ).add( seed ), beat ) ).mul( 0.55 ).add( 0.62 );
			const half = inY.pow( 0.75 ).mul( flutter ).mul( width ).mul( 0.46 ).toVar();
			const d = abs( x.sub( crook ) ).sub( half ).toVar(), ends = smoothstep( 0, 0.05, inY ).toVar();

			// behind it: the loom, sheets of warp and weft one behind the other
			const inner = smoothstep( 0.012, - 0.012, d ).mul( ends ).mul( smoothstep( 0.02, 0.1, width ) ).toVar();
			If( inner.greaterThan( 0.001 ), () => {

				const look = vC.xy.div( vC.z ).toVar();
				const deep = mix( vec3( 0.012, 0.006, 0.03 ), vec3( 0.05, 0.012, 0.07 ), v ).toVar();
				for ( let k = 1; k <= 4; k ++ ) {

					const q = vec2( x, y ).sub( look.mul( k * 0.42 ) ).mul( 2.6 + k * 1.5 ).toVar();
					const warp = smoothstep( 0.44, 0.5, abs( fract( q.x.add( valueNoise( vec2( q.y.mul( 0.4 ), k * 3 ) ).mul( 0.6 ) ) ).sub( 0.5 ) ) );
					const weft = smoothstep( 0.45, 0.5, abs( fract( q.y.mul( 0.7 ) ).sub( 0.5 ) ) ).mul( 0.4 );
					const run = fract( q.y.mul( 0.16 ).sub( beat.mul( 0.34 ) ).add( floor( q.x.add( 0.5 ) ).mul( 0.37 ) ) );
					const tone = [ GOLD, TEAL, MAGENTA, TEAL ][ k - 1 ];
					deep.addAssign( tone.mul( warp.mul( run.mul( run ).mul( 2.6 ).add( 0.3 ) ).add( weft ) ).mul( 0.7 / k ) );

				}

				// a warm depth: the light the Weaver steps out of
				const heart = exp( x.sub( crook ).mul( 4.4 ).pow( 2 ).add( s.mul( s ).mul( 1.5 ) ).negate() );
				rgb.assign( deep.add( base.mul( heart ).mul( 0.3 ) ).mul( inner ) );
				hide.assign( inner );

			} );

			// the lips: white-hot at the cut, colour outside
			const out = max( d, 0 ), cut = exp( abs( d ).mul( - 95 ) ).mul( ends );
			const drift = valueNoise( vec2( y.mul( 1.7 ).sub( beat.mul( 0.3 ) ), seed.add( lip ) ) );
			const side = mix( mix( TEAL, MAGENTA, smoothstep( 0.35, 0.65, drift ) ), base, 0.45 );
			rgb.addAssign( mix( vec3( 1, 0.95, 0.86 ), base, 0.35 ).mul( cut ).mul( 1.7 ) );
			rgb.addAssign( side.mul( exp( out.mul( - 9 ) ).mul( ends ) ).mul( step( 0, d ) ).mul( width.mul( 0.35 ).add( 0.4 ) ) );

			// frayed cloth: cut warp threads stand off from the lips
			const row = y.mul( 30 ).add( valueNoise( vec2( x.mul( 3 ), y.mul( 4 ) ) ).mul( 2 ) ), id = floor( row );
			const len = rand3( id, number, lip.add( 5 ) ).mul( 0.42 ).mul( width.mul( 0.8 ).add( 0.2 ) );
			const strand = smoothstep( 0.34, 0.1, abs( fract( row ).sub( 0.5 ) ) ).mul( smoothstep( len, len.mul( 0.2 ), out ) ).mul( step( 0, d ) ).mul( smoothstep( 0, 0.3, inY ) );
			rgb.addAssign( side.mul( strand ).mul( 0.9 ) );

			// stitches: short threads across the gap; each has its own moment to snap, from the middle outwards
			const st = y.mul( 5.2 ), sid = floor( st ), luck = rand3( sid, number, float( 9 ) );
			const hold = float( 0.92 ).sub( inY.mul( 0.68 ) ).add( luck.mul( 0.26 ) ), whole = smoothstep( hold, hold.sub( 0.05 ), width );
			const slant = fract( st ).sub( 0.5 ).sub( x.sub( crook ).mul( select( sid.mod( 2 ).lessThan( 0.5 ), float( 1.5 ), float( - 1.5 ) ) ) );
			const over = smoothstep( 0.105, 0.07, d );
			const thread = smoothstep( 0.085, 0.03, abs( slant ) ).mul( over ).mul( whole ).mul( ends );
			// strained threads glow before they give
			const strain = smoothstep( hold.sub( 0.3 ), hold, width );
			rgb.addAssign( mix( vec3( 1, 0.72, 0.3 ), vec3( 1, 0.95, 0.85 ), strain ).mul( thread ).mul( strain.mul( 0.9 ).add( 1 ) ) );
			// the two holes of every stitch
			const holes = exp( abs( d.sub( 0.085 ) ).mul( - 90 ) ).mul( smoothstep( 0.2, 0.05, abs( slant ) ) ).mul( ends );
			rgb.addAssign( base.mul( holes ).mul( 0.9 ) );

		} ).ElseIf( kind.lessThan( 1.5 ), () => { // --- light on the ground: a fan on both sides of the line

			const x = u.sub( 0.5 ).mul( 9 ), z = v.sub( 0.5 ).mul( 9 ), far = abs( z );
			const w = far.mul( 0.62 ).add( 0.22 ).add( width.mul( 0.3 ) ), q = x.div( w );
			const fan = exp( q.mul( q ).negate() ).mul( exp( far.mul( - 0.62 ) ) );
			const rim = smoothstep( 4.4, 2.6, vec2( x, z ).length() );
			// the fan shows the threads it passed through
			const rays = valueNoise( vec2( x.div( far.add( 0.35 ) ).mul( 7 ).add( seed ), now.mul( 0.5 ) ) ).mul( 0.7 ).add( 0.6 );
			rgb.assign( mix( base, vec3( 1, 0.62, 0.36 ), 0.2 ).mul( fan ).mul( rays ).mul( rim ).mul( width.mul( 0.62 ).add( tall.mul( 0.1 ) ) ) );

		} ).ElseIf( kind.lessThan( 2.5 ), () => { // --- threads that run in

			const id = vB.w, run = fract( v.mul( 0.8 ).sub( now.mul( 0.75 ) ).add( id.mul( 0.29 ) ) );
			const show = smoothstep( 0, 0.35, v ).mul( smoothstep( 1, 0.96, v ) ).mul( smoothstep( id.mul( 0.02 ), id.mul( 0.02 ).add( 0.4 ), width.add( tall.mul( 0.25 ) ) ) ).mul( float( 1 ).sub( shut.mul( shut ) ) );
			const tone = select( id.mod( 3 ).lessThan( 0.5 ), TEAL, select( id.mod( 3 ).lessThan( 1.5 ), MAGENTA, GOLD ) );
			rgb.assign( tone.mul( smoothstep( 1, 0.3, abs( u.sub( 0.5 ).mul( 2 ) ) ) ).mul( show ).mul( run.mul( run ).mul( run ).mul( 2.4 ).add( 0.38 ) ) );

		} ).Else( () => { // --- glow in the air

			const q = vec2( u.sub( 0.5 ).mul( 2.5 ), v.sub( 0.5 ).mul( 1.75 ) ), r = dot( q, q );
			rgb.assign( mix( base, MAGENTA, 0.22 ).mul( exp( r.mul( - 4.6 ) ).sub( 0.012 ).max( 0 ) ).mul( width.mul( 0.2 ).add( tall.mul( 0.05 ) ) ) );

		} );

		const clear = float( 1 ).sub( vFog.w );
		return vec4( rgb.mul( clear ), hide.mul( clear ) );

	} )();
	return m;

}
