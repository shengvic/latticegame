import { Fn, attribute, uv, vec2, vec3, vec4, float, floor, fract, max, min, mix, smoothstep, step, abs, select, sin, cos, exp, normalize, texture, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, CELL, createInstancedMesh, createFxMaterial, fogAt, fxOutput, getAtlas, atlasUV, rng } from './fx-core.js';
import { rand3, TEAL, MAGENTA, GOLD } from '../world/tsl/common.js';

/**
 * The "seams of the world": flickering wireframe boxes, scan-sliced afterimages and the big weave wave of the finale.
 * All are instances of one mesh; a vertex belongs to one part (0 box, 1 figure billboard, 2 cylinder) and collapses for the other kinds.
 */
const COUNT = 28, WAVE_SEGMENTS = 72;
const KIND = { box: 0, figure: 1, wave: 2 };

export function createHolo() {

	// hA = position (bottom centre) + birth, hB = size + life, hC = colour + heading, hD = kind, seed, strength, -
	const ring = new InstanceRing( [ COUNT ], [ 'hA', 'hB', 'hC', 'hD' ] );
	const mesh = createInstancedMesh( 'fx_holo', buildGeometry(), ring, createMaterial(), 5 );
	const put = ( kind, x, y, z, sx, sy, sz, life, rgb, heading, strength ) => {

		const o = ring.alloc(), a = ring.array;
		a[ o ] = x; a[ o + 1 ] = y; a[ o + 2 ] = z; a[ o + 3 ] = FX.time.value;
		a[ o + 4 ] = sx; a[ o + 5 ] = sy; a[ o + 6 ] = sz; a[ o + 7 ] = life;
		a[ o + 8 ] = rgb[ 0 ]; a[ o + 9 ] = rgb[ 1 ]; a[ o + 10 ] = rgb[ 2 ]; a[ o + 11 ] = heading;
		a[ o + 12 ] = kind; a[ o + 13 ] = Math.floor( rng.next() * 60 ); a[ o + 14 ] = strength; a[ o + 15 ] = 0;
		ring.keep( life );

	};

	return {

		mesh, ring,
		/** Wireframe box that flickers for `life` seconds. */
		box( x, y, z, sx, sy, sz, rgb, life = 0.4, heading = 0, strength = 1 ) { put( KIND.box, x, y, z, sx, sy, sz, life, rgb, heading, strength ); },
		/** Afterimage of a running figure. */
		figure( x, y, z, rgb, life = 0.45, height = 1.85, strength = 1 ) { put( KIND.figure, x, y, z, height, height, 0, life, rgb, 0, strength ); },
		/** Curtain of threads that runs outwards to `radius`. */
		wave( x, y, z, radius, height, rgb, life = 3 ) { put( KIND.wave, x, y, z, radius, height, radius, life, rgb, 0, 1 ); }

	};

}

function buildGeometry() {

	const position = [], uvs = [], part = [], index = [];
	const quad = ( pts, k, s = [ 0, 0, 1, 0, 1, 1, 0, 1 ] ) => { const b = position.length / 3; for ( let i = 0; i < 4; i ++ ) { position.push( ...pts[ i ] ); uvs.push( s[ i * 2 ], s[ i * 2 + 1 ] ); part.push( k ); } index.push( b, b + 1, b + 2, b, b + 2, b + 3 ); };
	const h = 0.5;
	quad( [ [ - h, 0, h ], [ h, 0, h ], [ h, 1, h ], [ - h, 1, h ] ], 0 );
	quad( [ [ h, 0, - h ], [ - h, 0, - h ], [ - h, 1, - h ], [ h, 1, - h ] ], 0 );
	quad( [ [ h, 0, h ], [ h, 0, - h ], [ h, 1, - h ], [ h, 1, h ] ], 0 );
	quad( [ [ - h, 0, - h ], [ - h, 0, h ], [ - h, 1, h ], [ - h, 1, - h ] ], 0 );
	quad( [ [ - h, 1, h ], [ h, 1, h ], [ h, 1, - h ], [ - h, 1, - h ] ], 0 );
	quad( [ [ - h, 0, 0 ], [ h, 0, 0 ], [ h, 1, 0 ], [ - h, 1, 0 ] ], 1 );
	for ( let i = 0; i < WAVE_SEGMENTS; i ++ ) {

		const a = i / WAVE_SEGMENTS * Math.PI * 2, b = ( i + 1 ) / WAVE_SEGMENTS * Math.PI * 2;
		quad( [ [ Math.sin( a ), 0, Math.cos( a ) ], [ Math.sin( b ), 0, Math.cos( b ) ], [ Math.sin( b ), 1, Math.cos( b ) ], [ Math.sin( a ), 1, Math.cos( a ) ] ], 2, [ i, 0, i + 1, 0, i + 1, 1, i, 1 ] );

	}

	return { position, uv: uvs, part, index };

}

function createMaterial() {

	const m = createFxMaterial( 'fx_holo' );
	const A = attribute( 'hA', 'vec4' ), B = attribute( 'hB', 'vec4' ), C = attribute( 'hC', 'vec4' ), D = attribute( 'hD', 'vec4' ), P = attribute( 'aPart', 'float' );
	const pos = attribute( 'position', 'vec3' );
	const vA = varyingProperty( 'vec4', 'vHoloA' ), vB = varyingProperty( 'vec4', 'vHoloB' ), vC = varyingProperty( 'vec4', 'vHoloC' ), vFog = varyingProperty( 'vec4', 'vHoloFog' );

	m.positionNode = Fn( () => {

		const raw = FX.time.sub( A.w ), life = max( B.w, 0.001 ), kind = D.x;
		const alive = raw.greaterThanEqual( 0 ).and( raw.lessThan( B.w ) ).and( abs( P.sub( kind ) ).lessThan( 0.5 ) );
		const t = raw.div( life ).clamp( 0, 1 ).toVar();
		const s = sin( C.w ), c = cos( C.w );
		const isBox = step( kind, 0.5 ), isFig = step( abs( kind.sub( 1 ) ), 0.5 ), isWave = step( 1.5, kind );
		// the box swells a little while it falls apart
		const l = vec3( pos.x.mul( B.x ), pos.y.mul( B.y ), pos.z.mul( B.z ) ).mul( t.mul( 0.25 ).add( 1 ) );
		const box = vec3( l.x.mul( c ).add( l.z.mul( s ) ), l.y, l.z.mul( c ).sub( l.x.mul( s ) ) );
		const toCam = cameraPosition.sub( A.xyz );
		const right = normalize( vec3( toCam.z, 0.0001, toCam.x.negate() ) );
		const fig = right.mul( pos.x.mul( B.x ) ).add( vec3( 0, pos.y.mul( B.y ), 0 ) );
		const grow = float( 1 ).sub( float( 1 ).sub( t ).mul( float( 1 ).sub( t ) ) );
		const wave = vec3( pos.x.mul( B.x ).mul( grow ), pos.y.mul( B.y ), pos.z.mul( B.z ).mul( grow ) );
		const p = A.xyz.add( box.mul( isBox ) ).add( fig.mul( isFig ) ).add( wave.mul( isWave ) ).toVar();
		vA.assign( vec4( uv(), t, kind ) );
		vB.assign( vec4( C.xyz, D.z ) );
		vC.assign( vec4( D.y, p.y.sub( A.y ), B.x, B.y ) );
		vFog.assign( fogAt( p ) );
		return select( alive, p, vec3( 0, - 3000, 0 ) );

	} )();

	const map = getAtlas();
	m.colorNode = Fn( () => {

		const q = vA.xy, t = vA.z, seed = vC.x, height = vC.y;
		const is = ( k ) => step( abs( vA.w.sub( k ) ), 0.5 );
		const tick = floor( FX.time.mul( 18 ) ).mod( 64 );
		const fade = float( 1 ).sub( t );

		// horizontal slices drop out at random: the scanline part of the glitch
		const row = floor( height.mul( 11 ) );
		const slice = step( t.mul( 0.75 ).add( 0.12 ), rand3( row, seed, tick ) );
		const scan = fract( height.mul( 34 ) ).sub( 0.5 ).abs().mul( 1.2 ).add( 0.4 );

		// --- box: bright edges, fine mesh inside
		const edge = min( min( q.x, float( 1 ).sub( q.x ) ).mul( vC.z ), min( q.y, float( 1 ).sub( q.y ) ).mul( vC.w ) );
		const cell = max( smoothstep( 0.44, 0.5, abs( fract( q.x.mul( 4 ) ).sub( 0.5 ) ) ), smoothstep( 0.44, 0.5, abs( fract( q.y.mul( 6 ) ).sub( 0.5 ) ) ) );
		const box = smoothstep( 0.035, 0.008, edge ).mul( 1.5 ).add( cell.mul( 0.4 ) ).mul( slice ).mul( fade );

		// --- figure: slices are shoved sideways
		const shove = rand3( row, seed.add( 7 ), tick ).sub( 0.5 ).mul( t.mul( 0.5 ).add( 0.06 ) );
		const f = texture( map, atlasUV( float( CELL.figure ), vec2( q.x.add( shove ).clamp( 0, 1 ), q.y ) ) );
		const figure = f.r.mul( f.g.mul( 1.4 ).add( 0.35 ) ).mul( scan ).mul( slice.mul( 0.8 ).add( 0.2 ) ).mul( fade.mul( fade ) );

		// --- wave: vertical threads with running lights, brightest at the foot
		const line = smoothstep( 0.36, 0.5, abs( fract( q.x.mul( 3 ) ).sub( 0.5 ) ) );
		const lane = floor( q.x.mul( 3 ).add( 0.5 ) );
		const run = fract( q.y.mul( 2 ).sub( FX.time.mul( 0.9 ) ).add( rand3( lane, seed, float( 3 ) ) ) );
		const mesh = smoothstep( 0.42, 0.5, abs( fract( height.mul( 0.25 ) ).sub( 0.5 ) ) ).mul( 0.35 );
		const wave = line.mul( run.pow( 3 ).add( 0.15 ) ).add( mesh ).mul( exp( q.y.mul( - 2.6 ) ) ).add( exp( q.y.mul( - 40 ) ) ).mul( smoothstep( 1, 0.7, t ) );

		const a = box.mul( is( 0 ) ).add( figure.mul( is( 1 ) ) ).add( wave.mul( is( 2 ) ) ).mul( vB.w );
		// slices differ in hue around the tint
		const hue = rand3( row, seed.add( 3 ), floor( tick.div( 3 ) ) );
		const prism = mix( mix( TEAL, MAGENTA, step( 0.5, hue ) ), GOLD, step( 0.82, hue ) );
		const rgb = mix( vB.xyz, prism.mul( 1.4 ), 0.45 );
		return fxOutput( rgb.mul( 1.5 ), a, float( 1 ), vFog );

	} )();
	return m;

}
