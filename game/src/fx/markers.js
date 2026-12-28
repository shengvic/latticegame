import { Fn, attribute, uv, vec3, vec4, float, fract, max, mix, smoothstep, step, abs, select, sin, cos, exp, dot, normalize, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, createInstancedMesh, createFxMaterial, fogAt, toRGB } from './fx-core.js';
import { U } from '../world/tsl/common.js';

/**
 * World markers for objectives and services, drawn as one instanced mesh.
 *   ring  = woven band on the ground plus a short light column        beam = ring plus a tall column, for objectives
 *   arrow = slowly turning spindle above the target plus a small ring
 * Vertices belong to a part: 0 band (cylinder), 1 ground disc, 2 column (camera facing), 3 spindle.
 */
const MAX = 48, SEG = 40;
const KIND = { ring: 0, beam: 1, arrow: 2 };
const FADE = 0.35;

export function createMarkers( game ) {

	// kA = position + radius, kB = colour + kind, kC = birth, end, seed, -
	const ring = new InstanceRing( [ MAX ], [ 'kA', 'kB', 'kC' ], [ 8, 9 ] );
	const mesh = createInstancedMesh( 'fx_markers', buildGeometry(), ring, createMaterial(), 3 );
	const slots = Array.from( { length: MAX }, () => ( { key: null, freeAt: 0, fresh: false, x: 0, y: undefined, z: 0, color: null, kind: null, radius: undefined } ) );
	const byKey = new Map();

	function remove( key ) {

		const i = byKey.get( key );
		if ( i === undefined ) return;
		byKey.delete( key );
		slots[ i ].key = null; slots[ i ].freeAt = FX.time.value + FADE;
		ring.array[ i * ring.stride + 9 ] = FX.time.value + FADE;
		ring.hold( i, FX.time.value + FADE );

	}

	return {

		mesh, ring,
		get count() { return byKey.size; },

		/** Same key = move / recolour; null removes. A full pool ignores new markers. */
		set( key, spec ) {

			if ( ! spec ) { remove( key ); return; }
			const now = FX.time.value;
			let i = byKey.get( key );
			const fresh = i === undefined;
			if ( fresh ) {

				i = - 1;
				for ( let k = 0; k < MAX; k ++ ) if ( slots[ k ].key === null ) { if ( slots[ k ].freeAt <= now ) { i = k; break; } if ( i < 0 || slots[ k ].freeAt < slots[ i ].freeAt ) i = k; }
				if ( i < 0 ) return;
				slots[ i ].key = key; byKey.set( key, i );

			}

			const o = i * ring.stride, a = ring.array, slot = slots[ i ];
			slot.fresh = game.time === 0; // set while a new game is being prepared (others reset before us): must survive our own reset
			// callers may repeat themselves every frame
			if ( ! fresh && slot.x === spec.x && slot.z === spec.z && slot.y === spec.y && slot.color === spec.color && slot.kind === spec.kind && slot.radius === spec.radius ) return;
			slot.x = spec.x; slot.y = spec.y; slot.z = spec.z; slot.color = spec.color; slot.kind = spec.kind; slot.radius = spec.radius;
			const c = toRGB( spec.color ?? '#ffd24a' );
			a[ o ] = spec.x; a[ o + 1 ] = spec.y ?? game.world.city.groundHeight( spec.x, spec.z ); a[ o + 2 ] = spec.z; a[ o + 3 ] = spec.radius ?? 2.5;
			a[ o + 4 ] = c[ 0 ]; a[ o + 5 ] = c[ 1 ]; a[ o + 6 ] = c[ 2 ]; a[ o + 7 ] = KIND[ spec.kind ] ?? 0;
			if ( fresh ) { a[ o + 8 ] = now; a[ o + 10 ] = ( i * 7 ) % 13; a[ o + 11 ] = 0; }
			a[ o + 9 ] = 1e9;
			ring.hold( i, Infinity );

		},

		reset() { for ( let i = 0; i < MAX; i ++ ) { const s = slots[ i ]; if ( s.key !== null && ! s.fresh ) remove( s.key ); s.fresh = false; } },
		update() { if ( game.time > 0 && byKey.size > 0 ) for ( let i = 0; i < MAX; i ++ ) if ( slots[ i ].fresh ) slots[ i ].fresh = false; },
		/** Slot times live outside the buffer too. */
		shiftTime( d ) { ring.shiftTime( d ); for ( const s of slots ) s.freeAt -= d; }

	};

}

function buildGeometry() {

	const position = [], uvs = [], normal = [], part = [], index = [];
	const quad = ( pts, st, n, k ) => { const b = position.length / 3; for ( let i = 0; i < 4; i ++ ) { position.push( ...pts[ i ] ); uvs.push( ...st[ i ] ); normal.push( ...n ); part.push( k ); } index.push( b, b + 1, b + 2, b, b + 2, b + 3 ); };
	for ( let i = 0; i < SEG; i ++ ) {

		const a = i / SEG * Math.PI * 2, b = ( i + 1 ) / SEG * Math.PI * 2, u0 = i / SEG, u1 = ( i + 1 ) / SEG;
		quad( [ [ Math.sin( a ), 0, Math.cos( a ) ], [ Math.sin( b ), 0, Math.cos( b ) ], [ Math.sin( b ), 1, Math.cos( b ) ], [ Math.sin( a ), 1, Math.cos( a ) ] ], [ [ u0, 0 ], [ u1, 0 ], [ u1, 1 ], [ u0, 1 ] ], [ 0, 1, 0 ], 0 );

	}

	quad( [ [ - 1, 0, - 1 ], [ 1, 0, - 1 ], [ 1, 0, 1 ], [ - 1, 0, 1 ] ], [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 1 ] ], [ 0, 1, 0 ], 1 );
	quad( [ [ - 1, 0, 0 ], [ 1, 0, 0 ], [ 1, 1, 0 ], [ - 1, 1, 0 ] ], [ [ 0, 0 ], [ 1, 0 ], [ 1, 1 ], [ 0, 1 ] ], [ 0, 0, 1 ], 2 );
	// spindle: long tip down, short cap up
	for ( let i = 0; i < 6; i ++ ) {

		const a = i / 6 * Math.PI * 2, b = ( i + 1 ) / 6 * Math.PI * 2, r = 0.34, m = ( a + b ) / 2;
		const p = [ Math.sin( a ) * r, 0.72, Math.cos( a ) * r ], q = [ Math.sin( b ) * r, 0.72, Math.cos( b ) * r ];
		quad( [ [ 0, 0, 0 ], q, p, [ 0, 0, 0 ] ], [ [ 0.5, 0 ], [ 1, 0.72 ], [ 0, 0.72 ], [ 0.5, 0 ] ], [ Math.sin( m ) * 0.9, - 0.42, Math.cos( m ) * 0.9 ], 3 );
		quad( [ p, q, [ 0, 1, 0 ], [ 0, 1, 0 ] ], [ [ 0, 0.72 ], [ 1, 0.72 ], [ 0.5, 1 ], [ 0.5, 1 ] ], [ Math.sin( m ) * 0.6, 0.8, Math.cos( m ) * 0.6 ], 3 );

	}

	return { position, uv: uvs, normal, part, index };

}

function createMaterial() {

	const m = createFxMaterial( 'fx_markers' );
	const A = attribute( 'kA', 'vec4' ), B = attribute( 'kB', 'vec4' ), C = attribute( 'kC', 'vec4' ), P = attribute( 'aPart', 'float' );
	const pos = attribute( 'position', 'vec3' ), nor = attribute( 'normal', 'vec3' );
	const vA = varyingProperty( 'vec4', 'vMkA' ), vB = varyingProperty( 'vec4', 'vMkB' ), vC = varyingProperty( 'vec4', 'vMkC' ), vFog = varyingProperty( 'vec4', 'vMkFog' );
	const part = ( k ) => step( abs( P.sub( k ) ), 0.5 );

	m.positionNode = Fn( () => {

		const now = FX.time, alive = now.greaterThanEqual( C.x ).and( now.lessThan( C.y ) );
		const show = smoothstep( 0, FADE, now.sub( C.x ) ).mul( smoothstep( 0, FADE, C.y.sub( now ) ) ).toVar();
		const kind = B.w, isBeam = step( abs( kind.sub( 1 ) ), 0.5 ), isArrow = step( 1.5, kind );
		const toCam = cameraPosition.sub( A.xyz ).toVar(), dist = max( toCam.length(), 0.01 ).toVar();
		const pulse = sin( now.mul( 2.2 ).add( C.z ) ).mul( 0.03 ).add( 1 );
		const radius = A.w.mul( mix( float( 1 ), float( 0.55 ), isArrow ) ).mul( pulse ).mul( show.mul( 0.4 ).add( 0.6 ) ).toVar();

		const band = vec3( pos.x.mul( radius ), pos.y.mul( float( 0.75 ).add( radius.mul( 0.12 ) ) ).add( 0.02 ), pos.z.mul( radius ) );
		const lift = dist.mul( 0.0008 ).add( 0.03 );
		const disc = vec3( pos.x.mul( radius ).mul( 1.08 ), lift, pos.z.mul( radius ).mul( 1.08 ) );
		// the column keeps a readable width on screen however far away it is
		const right = normalize( vec3( toCam.z, 0.0001, toCam.x.negate() ) );
		const colW = max( radius.mul( 0.42 ), dist.mul( 0.0075 ) );
		const colH = mix( float( 7 ), float( 60 ), isBeam ).add( dist.mul( mix( float( 0.03 ), float( 0.1 ), isBeam ) ) );
		const column = right.mul( pos.x.mul( colW ) ).add( vec3( 0, pos.y.mul( colH ), 0 ) );
		const yaw = now.mul( 1.4 ).add( C.z ), s = sin( yaw ), c = cos( yaw );
		const big = max( float( 1 ), dist.mul( 0.032 ) );
		const bob = sin( now.mul( 2.6 ) ).mul( 0.12 ).add( 2.35 );
		const spindle = vec3( pos.x.mul( c ).add( pos.z.mul( s ) ).mul( big ), pos.y.mul( big ).add( bob ), pos.z.mul( c ).sub( pos.x.mul( s ) ).mul( big ) );
		const used = part( 0 ).add( part( 1 ) ).add( part( 2 ).mul( float( 1 ).sub( isArrow ) ) ).add( part( 3 ).mul( isArrow ) );
		const local = band.mul( part( 0 ) ).add( disc.mul( part( 1 ) ) ).add( column.mul( part( 2 ) ) ).add( spindle.mul( part( 3 ) ) );
		const p = A.xyz.add( local ).toVar();
		const n = vec3( nor.x.mul( c ).add( nor.z.mul( s ) ), nor.y, nor.z.mul( c ).sub( nor.x.mul( s ) ) );
		const facet = dot( normalize( n ), normalize( vec3( 0.35, 0.75, 0.5 ) ) ).mul( 0.35 ).add( 0.75 );
		vA.assign( vec4( uv(), P, show ) );
		vB.assign( vec4( B.xyz, dist ) );
		// surfaces right in front of the camera must not veil the view while the player stands inside
		const near = smoothstep( 0.7, 2.6, cameraPosition.sub( p ).length() );
		vC.assign( vec4( facet, C.z, isBeam, near ) );
		vFog.assign( fogAt( p ) );
		return select( alive.and( used.greaterThan( 0.5 ) ), p, vec3( 0, - 3000, 0 ) );

	} )();

	m.colorNode = Fn( () => {

		const u = vA.x, v = vA.y, seed = vC.y, now = FX.time;
		const is = ( k ) => step( abs( vA.z.sub( k ) ), 0.5 );

		// band: two waves of thread crossing each other, fading upwards
		const w = u.mul( 6.2832 );
		const y1 = sin( w.mul( 6 ).add( now.mul( 1.3 ) ).add( seed ) ).mul( 0.16 ).add( 0.3 ), y2 = sin( w.mul( - 6 ).add( now.mul( 1.3 ) ).add( seed ) ).mul( 0.16 ).add( 0.3 );
		const strand = ( y ) => smoothstep( 0.055, 0.015, abs( v.sub( y ) ) );
		const veil = exp( v.mul( - 3.2 ) ).mul( 0.34 ).add( smoothstep( 0.06, 0, v ) );
		const band = max( strand( y1 ), strand( y2 ) ).mul( 0.85 ).add( veil ).mul( smoothstep( 1, 0.75, v ) );

		// disc: rim and slow ticks
		const p = vec3( u.sub( 0.5 ).mul( 2.16 ), 0, v.sub( 0.5 ).mul( 2.16 ) ), r = p.length();
		const rim = smoothstep( 0.07, 0, abs( r.sub( 1 ) ) ), fill = smoothstep( 0.2, 1, r ).mul( step( r, 1 ) ).mul( 0.2 );
		const wave = smoothstep( 0.05, 0, abs( r.sub( fract( now.mul( 0.4 ) ) ) ) ).mul( 0.35 ).mul( step( r, 1 ) );
		const disc = rim.add( fill ).add( wave );

		// column: soft core plus fine vertical threads and light running up
		const x = u.sub( 0.5 ).mul( 2 );
		const soft = exp( x.mul( x ).mul( - 5 ) );
		const lines = smoothstep( 0.3, 0.5, abs( fract( x.mul( 3 ).add( sin( v.mul( 7 ).add( now ) ).mul( 0.15 ) ) ).sub( 0.5 ) ) );
		const run = fract( v.mul( 2.2 ).sub( now.mul( 0.45 ) ) ).pow( 5 );
		const column = soft.mul( lines.mul( 0.35 ).add( 0.55 ).add( run.mul( 0.5 ) ) ).mul( exp( v.mul( - 2.4 ) ) ).mul( smoothstep( 1, 0.6, v ) ).mul( mix( float( 0.38 ), mix( float( 0.5 ), float( 0.85 ), smoothstep( 12, 70, vB.w ) ), vC.z ) );

		// spindle: solid facets wrapped by a thread
		const wrap = smoothstep( 0.32, 0.5, abs( fract( v.mul( 7 ).add( u.mul( 0.5 ) ) ).sub( 0.5 ) ) ).mul( 0.35 );
		const solid = is( 3 );

		const a = band.mul( is( 0 ) ).mul( 0.8 ).add( disc.mul( is( 1 ) ).mul( 0.85 ) ).add( column.mul( is( 2 ) ) ).add( solid.mul( 0.92 ) ).mul( vA.w ).mul( vC.w ).clamp( 0, 1 ).toVar();
		const shade = mix( float( 1 ), vC.x.add( wrap ), solid );
		// day: an opaque-ish saturated colour that holds against bright walls; night: a light that only just blooms
		const rgb = vB.xyz.mul( shade ).mul( mix( float( 1.5 ), float( 1.15 ), U.night ) );
		const hide = a.mul( mix( float( 0.85 ), float( 0.45 ), U.night ) );
		// markers are navigation aids: they give way to the fog only partly
		const f = vFog.w.mul( 0.45 );
		return vec4( rgb.mul( a ).mul( float( 1 ).sub( f ) ).add( vFog.xyz.mul( f ).mul( hide ) ), hide );

	} )();
	return m;

}
