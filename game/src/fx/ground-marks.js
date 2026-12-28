import { Fn, attribute, uv, vec2, vec3, vec4, float, floor, fract, max, mix, smoothstep, step, abs, select, sin, atan, exp, cross, normalize, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, QUAD, createInstancedMesh, createFxMaterial, fogAt, fxOutput, rng } from './fx-core.js';
import { valueNoise, rand3, TEAL, MAGENTA, GOLD } from '../world/tsl/common.js';

/** Flat things in one draw call: skid marks, scorch marks, shockwaves, glitch rings and ripples on the ground, bullet marks on any surface. */
const TYPE = { skid: 0, scorch: 1, shock: 2, glitch: 3, hole: 4 };
const SKIDS = 900, SPOTS = 40, HOLES = 60;
const LIMIT = { low: 260, medium: 500, high: 900, ultra: 900 };

export function createGroundMarks( game ) {

	// mA = two points (x0 z0 x1 z1) or centre + radius, mB = half width vectors at both ends (bullet marks: mA = point + radius, mB = normal), mC = y, birth, life, type, mD = alpha0, alpha1, seed, -
	const ring = new InstanceRing( [ SPOTS, SKIDS, HOLES ], [ 'mA', 'mB', 'mC', 'mD' ], [ 9 ] );
	const mesh = createInstancedMesh( 'fx_ground', QUAD, ring, createMaterial(), 1 );
	const put = ( o, a, b, c, d, e, f, g, h, y, life, type, a0, a1 ) => {

		const q = ring.array;
		q[ o ] = a; q[ o + 1 ] = b; q[ o + 2 ] = c; q[ o + 3 ] = d; q[ o + 4 ] = e; q[ o + 5 ] = f; q[ o + 6 ] = g; q[ o + 7 ] = h;
		q[ o + 8 ] = y; q[ o + 9 ] = FX.time.value; q[ o + 10 ] = life; q[ o + 11 ] = type; q[ o + 12 ] = a0; q[ o + 13 ] = a1; q[ o + 14 ] = rng.next() * 50; q[ o + 15 ] = 0;
		ring.keep( life );

	};
	const spot = ( type, x, z, r, life, alpha ) => put( ring.alloc( 0 ), x, z, r, 0, 0, 0, 0, 0, game.world.city.groundHeight( x, z ), life, type, alpha, alpha );

	return {

		mesh, ring,
		/** One piece of tyre track; w0 / w1 are half-width vectors so that neighbouring pieces join without gaps. */
		skid( x0, z0, x1, z1, wx0, wz0, wx1, wz1, y, a0, a1 ) { put( ring.alloc( 1 ), x0, z0, x1, z1, wx0, wz0, wx1, wz1, y, 28, TYPE.skid, a0, a1 ); },
		scorch( x, z, r ) { spot( TYPE.scorch, x, z, r, 90, 1 ); },
		shock( x, z, r, life = 0.55 ) { spot( TYPE.shock, x, z, r, life, 1 ); },
		glitch( x, z, r, life = 0.8, alpha = 1 ) { spot( TYPE.glitch, x, z, r, life, alpha ); },
		/** Bullet mark on a wall or the road; threads of light draw it shut again. */
		hole( x, y, z, nx, ny, nz, r ) { put( ring.alloc( 2 ), x, y, z, r, nx, ny, nz, 0, 0, 9 + rng.next() * 4, TYPE.hole, 1, 1 ); },
		setQuality( name ) { ring.setLimit( 1, LIMIT[ name ] ?? SKIDS ); }

	};

}

function createMaterial() {

	const m = createFxMaterial( 'fx_ground', { polygonOffset: true, polygonOffsetFactor: - 3, polygonOffsetUnits: - 6 } );
	const A = attribute( 'mA', 'vec4' ), B = attribute( 'mB', 'vec4' ), C = attribute( 'mC', 'vec4' ), D = attribute( 'mD', 'vec4' );
	const vA = varyingProperty( 'vec4', 'vMarkA' ), vB = varyingProperty( 'vec4', 'vMarkB' ), vFog = varyingProperty( 'vec4', 'vMarkFog' );

	m.positionNode = Fn( () => {

		const raw = FX.time.sub( C.y ), life = max( C.z, 0.001 );
		const alive = raw.greaterThanEqual( 0 ).and( raw.lessThan( C.z ) );
		const t = raw.div( life ).clamp( 0, 1 ).toVar(), type = C.w;
		const u = uv().x.sub( 0.5 ).mul( 2 ), v = uv().y;
		const strip = mix( A.xy, A.zw, v ).add( mix( B.xy, B.zw, v ).mul( u ) );
		// rings run outwards and slow down
		const grow = mix( float( 1 ), float( 1 ).sub( exp( t.mul( - 4 ) ) ).mul( 1.02 ), step( 1.5, type ) );
		const disc = A.xy.add( vec2( u, v.sub( 0.5 ).mul( 2 ) ).mul( A.z ).mul( grow ) );
		const xz = mix( strip, disc, step( 0.5, type ) );
		const p = vec3( xz.x, C.x.add( 0.018 ), xz.y ).toVar();
		const isHole = step( 3.5, type ), n = B.xyz, e1 = normalize( cross( n, vec3( 0.013, 0.99, 0.021 ).add( vec3( 1, - 0.9, 0 ).mul( step( 0.9, abs( n.y ) ) ) ) ).add( vec3( 0.00001, 0, 0 ) ) ), e2 = cross( n, e1 );
		// lift with distance: the depth buffer gets coarse far away
		p.y.addAssign( cameraPosition.sub( p ).length().mul( 0.0007 ) );
		const wall = A.xyz.add( e1.mul( u ).add( e2.mul( v.sub( 0.5 ).mul( 2 ) ) ).mul( A.w ) ).add( n.mul( cameraPosition.sub( A.xyz ).length().mul( 0.0009 ).add( 0.006 ) ) );
		p.assign( mix( p, wall, isHole ) );
		vA.assign( vec4( u, v, t, type ) );
		vB.assign( vec4( mix( D.x, D.y, v ), D.z, A.z, raw ) );
		vFog.assign( fogAt( p ) );
		return select( alive, p, vec3( 0, - 3000, 0 ) );

	} )();

	m.colorNode = Fn( () => {

		const u = vA.x, v = vA.y, t = vA.z, type = vA.w, seed = vB.y;
		const is = ( k ) => step( abs( type.sub( k ) ), 0.5 );
		const p = vec2( u, v.sub( 0.5 ).mul( 2 ) ).toVar(), r = p.length().toVar(), an = atan( p.y, p.x ).toVar();

		// --- skid: two darker shoulders, broken up lengthwise
		const n = valueNoise( vec2( u.mul( 3 ).add( seed ), v.mul( 2 ).add( seed.mul( 7 ) ) ) );
		const tread = smoothstep( 1, 0.72, abs( u ) ).mul( mix( float( 0.62 ), float( 1 ), smoothstep( 0.15, 0.6, abs( u ) ) ) );
		const skid = tread.mul( n.mul( 0.35 ).add( 0.65 ) ).mul( vB.x ).mul( smoothstep( 1, 0.6, t ) ).mul( 0.72 );

		// --- scorch: ragged soot with glowing cracks that cool down in a few seconds
		const rag = valueNoise( p.mul( 3.2 ).add( seed ) ).mul( 0.5 ).add( valueNoise( p.mul( 9 ).add( seed ) ).mul( 0.25 ) );
		const soot = smoothstep( 1, 0.25, r.add( rag.mul( 0.55 ) ) ).mul( 0.82 ).mul( smoothstep( 1, 0.8, t ) );
		const crack = smoothstep( 0.05, 0.0, abs( valueNoise( p.mul( 5 ).add( seed ) ).sub( 0.5 ) ) ).mul( smoothstep( 0.35, 0.8, valueNoise( p.mul( 11 ).add( seed.mul( 3 ) ) ) ) ).mul( smoothstep( 0.7, 0.05, r ) ).mul( exp( vB.w.mul( - 0.8 ) ) );

		// --- shockwave: thin bright front, faint trailing skirt
		const front = smoothstep( 0.024, 0, abs( r.sub( 0.96 ) ) ).mul( 0.7 ).add( smoothstep( 0.55, 0.95, r ).mul( step( r, 0.95 ) ).mul( 0.12 ) ).mul( float( 1 ).sub( t ).pow( 1.6 ) );

		// --- glitch ring: blocky segments that drop out, prismatic
		const k = floor( vB.z.div( 6 ) ).clamp( 1, 5 ).toVar(), au = an.mul( k ).mul( 9.5493 ).toVar(), ru = r.mul( k ).mul( 14 ).toVar();
		const sect = floor( au ), band = floor( ru ), tick = floor( FX.time.mul( 16 ) );
		const h = rand3( sect.add( 200 ), band, tick.mod( 64 ) );
		const cell = step( 0.12, fract( au ) ).mul( step( 0.18, fract( ru ) ) );
		const body = smoothstep( 0.42, 0.95, r ).mul( step( r, 0.985 ) );
		const glitch = body.mul( cell ).mul( step( 0.45, h ) ).add( smoothstep( 0.035, 0, abs( r.sub( 0.96 ) ) ) ).mul( float( 1 ).sub( t ) );
		const hue = rand3( sect.add( 200 ), band, seed.floor() );
		const prism = mix( mix( TEAL, MAGENTA, step( 0.42, hue ) ), GOLD, step( 0.78, hue ) );

		// --- bullet mark: dark pit with a pale chipped rim; in its last third three threads close it
		const chip = r.add( rag.sub( 0.35 ).mul( 0.5 ) ), heal = smoothstep( 0.62, 0.95, t );
		const pit = smoothstep( 0.42, 0.2, chip.add( heal.mul( 0.5 ) ) ).mul( 0.9 ).add( smoothstep( 0.85, 0.4, chip.add( heal.mul( 0.6 ) ) ).mul( 0.3 ) );
		const sew = smoothstep( 0.1, 0.03, abs( fract( p.y.mul( 1.6 ).add( p.x.mul( 0.7 ) ).add( 0.5 ) ).sub( 0.5 ).div( 1.6 ) ) ).mul( smoothstep( 0.7, 0.45, r ) ).mul( smoothstep( 0.55, 0.7, t ) ).mul( smoothstep( 1, 0.86, t ) );
		const glowing = exp( vB.w.mul( - 5 ) ).mul( smoothstep( 0.4, 0, chip ) );

		const dark = is( 0 ).mul( skid ).add( is( 1 ).mul( soot ) ).add( is( 4 ).mul( pit ) ).clamp( 0, 1 );
		const light = vec3( 2.2, 1.7, 1.25 ).mul( front ).mul( is( 2 ) ).add( prism.mul( glitch ).mul( 2.2 ).mul( vB.x ).mul( is( 3 ) ) ).add( vec3( 5, 1.1, 0.14 ).mul( crack ).mul( is( 1 ) ) ).add( TEAL.mul( sew ).mul( 1.5 ).add( vec3( 3, 0.9, 0.2 ).mul( glowing ) ).mul( is( 4 ) ) );
		const edge = step( max( abs( p.x ), abs( p.y ) ), 1 );
		const base = fxOutput( vec3( 0.012, 0.012, 0.014 ), dark, float( 0 ), vFog );
		return base.add( vec4( light.mul( edge ).mul( float( 1 ).sub( vFog.w ) ), 0 ) );

	} )();
	return m;

}
