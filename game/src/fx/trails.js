import { Fn, attribute, uv, vec3, vec4, float, max, mix, smoothstep, step, abs, select, sin, cross, normalize, cameraPosition, varyingProperty } from 'three/tsl';
import { FX, PRISM, InstanceRing, createInstancedMesh, createFxMaterial, fogAt, rng } from './fx-core.js';

/**
 * Threads that moving things pull out of the air while time is stretched, and behind a drifting or dashing player. A thread is a chain
 * of short strips; each piece is written once with the moments at which its two ends were passed, the shader does the rest.
 */
const SLOTS = { low: 0, medium: 280, high: 560, ultra: 760 }, FOLLOWED = 12, STRANDS = 4;
const RANGE = 55;

export function createTrails( game ) {

	// tA = older end + moment, tB = newer end + moment, tC = colour + width, tD = life, seed, -, -
	const ring = new InstanceRing( [ SLOTS.ultra ], [ 'tA', 'tB', 'tC', 'tD' ], [ 3, 7 ] );
	const position = [], uvs = [], index = [], N = 4;
	for ( let i = 0; i <= N; i ++ ) { position.push( - 0.5, i / N, 0, 0.5, i / N, 0 ); uvs.push( 0, i / N, 1, i / N ); if ( i ) { const k = i * 2; index.push( k - 2, k - 1, k + 1, k - 2, k + 1, k ); } }
	const mesh = createInstancedMesh( 'fx_trails', { position, uv: uvs, index }, ring, createMaterial(), 5 );
	const track = Array.from( { length: FOLLOWED }, () => ( { e: null, seen: 0, extra: 0, tone: - 1, seed: 0, has: false, t: 0, p: new Float32Array( STRANDS * 3 ) } ) );
	const at = { x: 0, z: 0 };
	let stamp = 0;

	function piece( x0, y0, z0, t0, x1, y1, z1, t1, rgb, k, width, life, seed ) {

		const o = ring.alloc(), a = ring.array;
		a[ o ] = x0; a[ o + 1 ] = y0; a[ o + 2 ] = z0; a[ o + 3 ] = t0;
		a[ o + 4 ] = x1; a[ o + 5 ] = y1; a[ o + 6 ] = z1; a[ o + 7 ] = t1;
		a[ o + 8 ] = rgb[ 0 ] * k; a[ o + 9 ] = rgb[ 1 ] * k; a[ o + 10 ] = rgb[ 2 ] * k; a[ o + 11 ] = width;
		a[ o + 12 ] = life; a[ o + 13 ] = seed; a[ o + 14 ] = 0; a[ o + 15 ] = 0;
		ring.keep( life );

	}

	/** The record of an entity, or a free one. */
	function follow( e ) {

		let free = null;
		for ( let i = 0; i < FOLLOWED; i ++ ) { const r = track[ i ]; if ( r.e === e ) return r; if ( r.e === null ) free ??= r; }
		if ( free ) { free.e = e; free.has = false; free.extra = 0; free.tone = - 1; free.seed = rng.next() * 30; }
		return free;

	}

	/** Moves the ends of the threads of one entity; pieces are laid down every half metre. */
	function pull( r, now, k ) {

		const e = r.e, car = e.type === 'vehicle', s = Math.sin( e.render.heading ), c = Math.cos( e.render.heading ), p = r.p;
		const x = e.render.x, y = e.render.y, z = e.render.z;
		const w = car ? e.def.size[ 1 ] * 0.44 : 0.2, back = car ? - e.def.size[ 0 ] * 0.48 : - 0.12, h = car ? e.def.size[ 2 ] : 1.8;
		// first strand decides when a new piece is due
		const lx = - w, ex = x + c * lx + s * back, ez = z - s * lx + c * back, dx = ex - p[ 0 ], dz = ez - p[ 2 ], d2 = dx * dx + dz * dz;
		if ( r.has && d2 < 0.2 ) return;
		const lay = r.has && d2 < 36;
		for ( let i = 0; i < STRANDS; i ++ ) {

			const side = i & 1 ? 1 : - 1, o = i * 3, q = side * w * ( i > 1 && car ? 0.72 : 1 );
			const nx = x + c * q + s * back, nz = z - s * q + c * back, ny = y + ( car ? ( i > 1 ? h * 0.93 : 0.55 ) : ( i === 0 ? 0.45 : i === 1 ? 0.95 : i === 2 ? 1.35 : 1.62 ) );
			if ( lay ) piece( p[ o ], p[ o + 1 ], p[ o + 2 ], r.t, nx, ny, nz, now, PRISM[ r.tone >= 0 ? r.tone : ( i + ( r.seed | 0 ) ) % 3 ], k, car ? 0.02 : 0.013, car ? 0.62 : 0.8, r.seed + i );
			p[ o ] = nx; p[ o + 1 ] = ny; p[ o + 2 ] = nz;

		}

		r.has = true; r.t = now;

	}

	return {

		mesh, ring, piece,
		/** Threads behind one entity for `seconds`, whatever the time does. tone: index into PRISM or -1 for all three. */
		trace( e, seconds, tone = - 1 ) { if ( game.qualityName === 'low' ) return; const r = follow( e ); if ( r ) { r.extra = Math.max( r.extra, seconds ); r.tone = tone; } },
		get following() { let n = 0; for ( let i = 0; i < FOLLOWED; i ++ ) if ( track[ i ].e ) n ++; return n; },

		update( dt, stretch ) {

			if ( game.qualityName === 'low' ) return;
			const now = FX.time.value, cam = game.render.camera.position;
			stamp ++;
			if ( stretch > 0.25 ) for ( let k = 0; k < 2; k ++ ) {

				const list = k ? game.entities.characters : game.entities.vehicles;
				for ( let i = 0; i < list.length; i ++ ) {

					const e = list[ i ];
					if ( e.removed || e.hidden || e.vehicle || e.dead ) continue;
					const v = e.vx * e.vx + e.vz * e.vz, dx = e.x - cam.x, dz = e.z - cam.z;
					if ( v < ( k ? 2.5 : 9 ) || dx * dx + dz * dz > RANGE * RANGE ) continue;
					const r = follow( e );
					if ( r ) r.seen = stamp;

				}

			}

			for ( let i = 0; i < FOLLOWED; i ++ ) {

				const r = track[ i ];
				if ( r.e === null ) continue;
				if ( r.extra > 0 ) { r.extra -= dt; r.seen = stamp; }
				if ( r.seen !== stamp || r.e.removed ) { r.e = null; continue; }
				pull( r, now, 1 );

			}

		},

		setQuality( name ) { ring.setLimit( 0, SLOTS[ name ] ?? SLOTS.high ); },
		shiftTime( d ) { ring.shiftTime( d ); for ( let i = 0; i < FOLLOWED; i ++ ) track[ i ].t -= d; },
		reset() { ring.clear(); for ( let i = 0; i < FOLLOWED; i ++ ) track[ i ].e = null; }

	};

}

function createMaterial() {

	const m = createFxMaterial( 'fx_trails' );
	const A = attribute( 'tA', 'vec4' ), B = attribute( 'tB', 'vec4' ), C = attribute( 'tC', 'vec4' ), D = attribute( 'tD', 'vec4' );
	const vA = varyingProperty( 'vec4', 'vTrailA' ), vCol = varyingProperty( 'vec4', 'vTrailCol' );
	m.positionNode = Fn( () => {

		const v = uv().y, age = FX.time.sub( mix( A.w, B.w, v ) ).toVar(), t = age.div( max( D.x, 0.01 ) ).clamp( 0, 1 ).toVar();
		const p = mix( A.xyz, B.xyz, v ).toVar();
		// the thread loosens and sinks into slow waves while it fades; world position as phase keeps the pieces joined
		const ph = p.x.add( p.z ).mul( 1.7 ).add( D.y );
		p.addAssign( vec3( sin( ph ), sin( ph.mul( 1.37 ).add( 2 ) ).mul( 0.8 ).add( 0.35 ), sin( ph.mul( 0.83 ).add( 4 ) ) ).mul( t.mul( t ).mul( 0.3 ) ) );
		const toCam = cameraPosition.sub( p ).toVar(), dist = max( toCam.length(), 0.01 );
		const side = normalize( cross( B.xyz.sub( A.xyz ), toCam ).add( vec3( 0.00001, 0, 0 ) ) );
		p.addAssign( side.mul( uv().x.sub( 0.5 ).mul( 2 ).mul( max( C.w, dist.mul( 0.0013 ) ) ) ) );
		vA.assign( vec4( uv().x.sub( 0.5 ).mul( 2 ), t, ph, 0 ) );
		vCol.assign( vec4( C.xyz.mul( float( 1 ).sub( fogAt( p ).w ) ), smoothstep( 1.2, 3, dist ) ) );
		return select( age.lessThan( D.x ).and( D.x.greaterThan( 0 ) ), p, vec3( 0, - 3000, 0 ) );

	} )();
	m.colorNode = Fn( () => {

		const body = smoothstep( 1, 0.2, abs( vA.x ) ), t = vA.y, fade = float( 1 ).sub( t );
		const twist = sin( vA.z.mul( 7 ) ).mul( 0.3 ).add( 0.8 );
		return vec4( vCol.xyz.mul( body ).mul( fade.mul( fade ) ).mul( twist ).mul( vCol.w ).mul( step( 0, t ) ).mul( 1.25 ), 0 );

	} )();
	return m;

}
