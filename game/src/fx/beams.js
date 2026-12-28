import { Fn, attribute, uv, vec3, vec4, float, cos, sin, exp, max, mix, smoothstep, step, abs, select, cross, normalize, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, createInstancedMesh, createFxMaterial, fogAt, fxOutput, rng } from './fx-core.js';

/** Lines through the air: bullet tracers and the braided gold threads of the Weavers, and the threads that a broken being is drawn up into the sky by. Thin camera-facing strips, one draw call. */
const COUNT = 72, RISING = 64, SEGMENTS = 28;

export function createBeams() {

	// bA = from + birth, bB = to + life, bC = colour + width, bD = style (0 tracer, 1 thread, 2 rising), phase, amplitude m, speed m/s
	const ring = new InstanceRing( [ COUNT, RISING ], [ 'bA', 'bB', 'bC', 'bD' ] );
	const position = [], uvs = [], index = [];
	for ( let i = 0; i <= SEGMENTS; i ++ ) {

		position.push( - 0.5, i / SEGMENTS, 0, 0.5, i / SEGMENTS, 0 ); uvs.push( 0, i / SEGMENTS, 1, i / SEGMENTS );
		if ( i ) { const k = i * 2; index.push( k - 2, k - 1, k + 1, k - 2, k + 1, k ); }

	}

	const mesh = createInstancedMesh( 'fx_beams', { position, uv: uvs, index }, ring, createMaterial(), 5 );
	const put = ( x0, y0, z0, x1, y1, z1, rgb, k, life, width, style, phase, amp, speed ) => {

		const o = ring.alloc( style === 2 ? 1 : 0 ), a = ring.array;
		a[ o ] = x0; a[ o + 1 ] = y0; a[ o + 2 ] = z0; a[ o + 3 ] = FX.time.value;
		a[ o + 4 ] = x1; a[ o + 5 ] = y1; a[ o + 6 ] = z1; a[ o + 7 ] = life;
		a[ o + 8 ] = rgb[ 0 ] * k; a[ o + 9 ] = rgb[ 1 ] * k; a[ o + 10 ] = rgb[ 2 ] * k; a[ o + 11 ] = width;
		a[ o + 12 ] = style; a[ o + 13 ] = phase; a[ o + 14 ] = amp; a[ o + 15 ] = speed;
		ring.keep( life );

	};

	return {

		mesh, ring,
		/** A travelling streak with a faint, short-lived trail. */
		tracer( x0, y0, z0, x1, y1, z1, rgb, strength = 1 ) {

			const l = Math.hypot( x1 - x0, y1 - y0, z1 - z0 ), speed = 230;
			if ( l < 0.8 ) return;
			put( x0, y0, z0, x1, y1, z1, rgb, 4.5 * strength, l / speed + 0.09, 0.03, 0, 0, 0, speed );

		},
		/** Braided thread: two strands wound around each other that unravel. */
		thread( x0, y0, z0, x1, y1, z1, rgb, strength = 1, life = 0.42 ) {

			const ph = rng.next() * 6.28;
			put( x0, y0, z0, x1, y1, z1, rgb, 3.2 * strength, life, 0.032, 1, ph, 0.07, 0 );
			put( x0, y0, z0, x1, y1, z1, rgb, 2.2 * strength, life, 0.022, 1, ph + 3.1416, 0.1, 0 );

		},
		/** Loose thread that is pulled upwards, faster and faster, until its end leaves the ground. */
		rise( x, y, z, height, rgb, life = 1.8, strength = 1 ) {

			const a = rng.next() * 6.28, r = height * 0.1 * rng.next();
			put( x, y, z, x + Math.sin( a ) * r, y + height, z + Math.cos( a ) * r, rgb, 0.8 * strength, life, 0.008, 2, a, 0.16 + 0.2 * rng.next(), 0 );

		}

	};

}

function createMaterial() {

	const m = createFxMaterial( 'fx_beams' );
	const A = attribute( 'bA', 'vec4' ), B = attribute( 'bB', 'vec4' ), C = attribute( 'bC', 'vec4' ), D = attribute( 'bD', 'vec4' );
	const vA = varyingProperty( 'vec4', 'vBeamA' ), vB = varyingProperty( 'vec4', 'vBeamB' ), vFog = varyingProperty( 'vec4', 'vBeamFog' );

	m.positionNode = Fn( () => {

		const age = FX.time.sub( A.w ).toVar(), life = max( B.w, 0.001 );
		const alive = age.greaterThanEqual( 0 ).and( age.lessThan( B.w ) );
		const t = age.div( life ).clamp( 0, 1 );
		const v = uv().y, d = B.xyz.sub( A.xyz ).toVar(), len = max( d.length(), 0.01 ).toVar();
		const axis = d.div( len ).toVar();
		const p = mix( A.xyz, B.xyz, v ).toVar();
		const n1 = normalize( cross( axis, vec3( 0.02, 1, 0.03 ) ) ).toVar(), n2 = cross( axis, n1 );
		// both ends stay tied, the middle loosens while the thread fades
		const env = smoothstep( 0, 0.12, v ).mul( smoothstep( 1, 0.88, v ) ).mul( D.z ).mul( t.mul( 3.5 ).add( 1 ) );
		const ph = v.mul( len ).mul( 2.1 ).add( D.y ).sub( FX.time.mul( 26 ) );
		const rising = step( 1.5, D.x ).toVar();
		p.addAssign( n1.mul( cos( ph ) ).add( n2.mul( sin( ph.mul( 1.13 ) ) ) ).mul( env ).mul( float( 1 ).sub( rising ) ) );
		// rising: slow wide waves that are pulled straight towards the top
		const slow = v.mul( len ).mul( 0.5 ).add( D.y ).add( FX.time.mul( 1.1 ) );
		p.addAssign( vec3( sin( slow ), 0, cos( slow.mul( 0.8 ).add( 1.7 ) ) ).mul( D.z.mul( smoothstep( 0, 0.25, v ).mul( 1.4 ).add( 0.3 ) ).mul( float( 1.2 ).sub( v ) ).mul( rising ) ) );
		const toCam = cameraPosition.sub( p ).toVar(), dist = max( toCam.length(), 0.001 );
		const side = normalize( cross( axis, toCam ).add( vec3( 0.00001, 0, 0 ) ) );
		const w = max( C.w, dist.mul( mix( float( 0.0019 ), float( 0.0011 ), rising ) ) );
		p.addAssign( side.mul( uv().x.sub( 0.5 ).mul( w ).mul( 2 ) ) );
		vA.assign( vec4( uv().x.sub( 0.5 ).mul( 2 ), v.mul( len ), t, D.x ) );
		vB.assign( vec4( C.xyz, mix( age.mul( D.w ), v, rising ) ) );
		vFog.assign( fogAt( p ) );
		return select( alive, p, vec3( 0, - 3000, 0 ) );

	} )();

	m.colorNode = Fn( () => {

		const across = smoothstep( 1, 0, abs( vA.x ) ), core = smoothstep( 0.45, 0, abs( vA.x ) );
		const behind = vB.w.sub( vA.y ); // metres behind the travelling head
		const streak = exp( max( behind, 0 ).mul( - 0.3 ) ).mul( step( 0, behind ) );
		const trail = step( 0, behind ).mul( 0.07 ).mul( float( 1 ).sub( vA.z ) );
		const tracer = streak.add( trail );
		const thread = float( 1 ).sub( vA.z ).pow( 1.5 ).mul( sin( vA.y.mul( 9 ).sub( FX.time.mul( 60 ) ) ).mul( 0.25 ).add( 0.85 ) );
		// rising: a window that runs up the thread, its foot follows the head faster and faster
		const t = vA.z, run = vB.w, foot = t.mul( t ).mul( 1.15 ).sub( 0.12 ), head = t.mul( 1.9 );
		const lift = smoothstep( foot, foot.add( 0.14 ), run ).mul( smoothstep( head, head.sub( 0.12 ), run ) ).mul( smoothstep( 1, 0.55, run ) ).mul( exp( head.sub( run ).max( 0 ).mul( - 2.2 ) ).mul( 0.9 ).add( 0.35 ) );
		const a = across.mul( mix( mix( tracer, thread, step( 0.5, vA.w ) ), lift, step( 1.5, vA.w ) ) );
		const rgb = vB.xyz.add( vec3( max( vB.x, max( vB.y, vB.z ) ) ).mul( core ).mul( 0.45 ) );
		return fxOutput( rgb, a, float( 1 ), vFog );

	} )();
	return m;

}
