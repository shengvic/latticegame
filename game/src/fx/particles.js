import { Fn, attribute, uv, vec2, vec3, vec4, float, cos, sin, exp, max, min, mix, smoothstep, step, pow, abs, select, sqrt, cross, normalize, cameraPosition, cameraWorldMatrix, texture, varyingProperty } from 'three/tsl';
import { FX, InstanceRing, QUAD, CELL, PRISM, createInstancedMesh, createFxMaterial, fogAt, fxOutput, lampLight, getAtlas, atlasUV, toRGB, rng, rand, srand } from './fx-core.js';

/**
 * Pooled GPU particles. A particle is written once into an instanced ring buffer; the vertex shader evaluates its whole life in closed form
 * (drag, gravity, bounce, size, colour), so living particles cost no CPU time and emit() does not allocate.
 *
 * One buffer, one draw call, two ring segments: big soft sprites (smoke, fire, dust: they cost fill rate, so their number is small) are
 * drawn first, small bright ones (sparks, shards, threads...) on top. When a segment is full the oldest particle is replaced.
 */

/** Slots per quality preset: [ soft, small ]. */
const BUDGET = { low: [ 110, 420 ], medium: [ 220, 900 ], high: [ 380, 1700 ], ultra: [ 520, 2600 ] };
const DENSITY = { low: 0.5, medium: 0.75, high: 1, ultra: 1.2 };
/** Emissions beyond this distance from the camera are dropped. */
const RANGE = { low: 110, medium: 170, high: 240, ultra: 320 };

/**
 * count   particles for opts.count undefined
 * cells   atlas cells to pick from        soft   which ring segment (true = big soft sprites)
 * life    [min, max] s                    size   [min, max] m at birth, `grow` = factor at the end of life
 * speed   [min, max] m/s of the random part (multiplied by opts.spread), `up` added to the vertical velocity, `box` = random start offset m
 * gravity m/s2 (negative rises)           drag   1/s
 * stretch seconds of motion drawn as a streak (0 = camera facing sprite), tumble = flutters like a flat chip
 * bounce  lands on the ground and hops    fadeIn share of life
 * add     1 = additive, 0 = alpha blended lit    1 = coloured by the scene light, 0 = glows by itself
 * c0, c1  linear colour at birth / later (lists: one is picked), alpha
 */
export const PRESETS = {
	smoke: { count: 5, soft: true, cells: [ 0, 1, 2, 3 ], life: [ 1.5, 2.8 ], size: [ 0.45, 0.8 ], grow: 3.4, speed: [ 0.2, 0.8 ], up: 0.7, box: 0.15, gravity: - 1.1, drag: 1.1, spin: 0.7, fadeIn: 0.1, add: 0, lit: 1, wind: 1, c0: [ [ 0.3, 0.3, 0.32 ] ], c1: [ [ 0.42, 0.42, 0.45 ] ], alpha: 0.5 },
	/** Rubber smoke: pale, low, spreads on the ground. */
	tyre: { count: 1, soft: true, cells: [ 0, 1, 2, 3 ], life: [ 0.8, 1.5 ], size: [ 0.35, 0.6 ], grow: 4.2, speed: [ 0.2, 0.9 ], up: 0.35, box: 0.12, gravity: - 0.35, drag: 1.8, spin: 0.9, fadeIn: 0.08, add: 0, lit: 1, wind: 0.8, c0: [ [ 0.62, 0.62, 0.64 ] ], c1: [ [ 0.7, 0.7, 0.72 ] ], alpha: 0.4 },
	/** Heavy black smoke of burning vehicles and explosions. */
	soot: { count: 4, soft: true, cells: [ 0, 1, 2, 3 ], life: [ 2.4, 4.2 ], size: [ 0.9, 1.5 ], grow: 3.6, speed: [ 0.3, 1.1 ], up: 1.4, box: 0.3, gravity: - 2.6, drag: 0.9, spin: 0.5, fadeIn: 0.12, add: 0, lit: 1, wind: 1.2, c0: [ [ 0.05, 0.045, 0.05 ] ], c1: [ [ 0.15, 0.145, 0.16 ] ], alpha: 0.92 },
	fire: { count: 6, soft: true, cells: [ 4, 5 ], life: [ 0.35, 0.75 ], size: [ 0.5, 0.9 ], grow: 1.5, speed: [ 0.2, 0.9 ], up: 1.6, box: 0.25, gravity: - 4, drag: 1.6, spin: 1.1, fadeIn: 0.1, add: 0.8, lit: 0, wind: 0.5, c0: [ [ 2.6, 0.95, 0.2 ] ], c1: [ [ 0.95, 0.17, 0.035 ] ], alpha: 0.85 },
	/** Explosion fireball: big, fast, brakes hard, cools to dark red. */
	fireball: { count: 14, soft: true, cells: [ 4, 5, 0, 2 ], life: [ 0.45, 0.95 ], size: [ 1, 1.7 ], grow: 2.5, speed: [ 2, 7.5 ], up: 2.5, box: 0.5, gravity: - 3.2, drag: 3.6, spin: 1.3, fadeIn: 0.03, add: 0.6, lit: 0, wind: 0.2, c0: [ [ 3, 1.05, 0.17 ], [ 2.5, 0.72, 0.1 ] ], c1: [ [ 0.62, 0.13, 0.035 ] ], alpha: 0.95 },
	dust: { count: 5, soft: true, cells: [ 0, 1, 2, 3 ], life: [ 0.6, 1.3 ], size: [ 0.16, 0.32 ], grow: 4, speed: [ 0.4, 1.7 ], up: 0.5, box: 0.06, gravity: 0.25, drag: 2.6, spin: 0.8, fadeIn: 0.05, add: 0, lit: 1, wind: 0.6, c0: [ [ 0.5, 0.44, 0.37 ] ], c1: [ [ 0.52, 0.47, 0.41 ] ], alpha: 0.45 },
	/** Rain haze drifting between the houses. */
	mist: { count: 1, soft: true, cells: [ 0, 1, 2, 3 ], life: [ 5, 8 ], size: [ 6, 9 ], grow: 1.35, speed: [ 0.1, 0.4 ], up: 0, box: 0.5, gravity: 0, drag: 0.1, spin: 0.05, fadeIn: 0.4, add: 0, lit: 1, wind: 1.4, c0: [ [ 0.55, 0.6, 0.66 ] ], c1: [ [ 0.55, 0.6, 0.66 ] ], alpha: 0.11 },

	spark: { count: 10, cells: [ 7 ], life: [ 0.25, 0.75 ], size: [ 0.018, 0.034 ], grow: 0.5, speed: [ 2, 8 ], up: 1.6, gravity: 11, drag: 0.7, stretch: 0.045, bounce: true, add: 1, lit: 0, c0: [ [ 7, 3.6, 1.1 ], [ 8, 5, 2.2 ] ], c1: [ [ 3, 0.6, 0.08 ] ], alpha: 1 },
	/** The glitch motif: flat prismatic chips that flutter upwards and dissolve. */
	shard: { count: 10, cells: [ 8, 9, 8, 9, 13 ], life: [ 0.7, 1.7 ], size: [ 0.05, 0.13 ], grow: 0.35, speed: [ 0.5, 2.6 ], up: 0.7, box: 0.12, gravity: - 1.1, drag: 1.5, spin: 5, tumble: true, fadeIn: 0.03, add: 0.75, lit: 0, prism: true, c0: PRISM, c1: PRISM, alpha: 0.95 },
	/** Loose glowing threads. */
	thread: { count: 6, cells: [ 10 ], life: [ 0.9, 2.1 ], size: [ 0.3, 0.7 ], grow: 1.5, speed: [ 0.2, 1 ], up: 0.8, box: 0.15, gravity: - 1.3, drag: 1.3, spin: 0.9, fadeIn: 0.12, add: 1, lit: 0, c0: PRISM, c1: PRISM, alpha: 0.85 },
	splash: { count: 6, cells: [ 6, 7 ], life: [ 0.25, 0.5 ], size: [ 0.03, 0.06 ], grow: 0.8, speed: [ 0.7, 2.2 ], up: 1.7, gravity: 9.8, drag: 0.4, stretch: 0.03, bounce: false, add: 0.15, lit: 1, c0: [ [ 0.75, 0.82, 0.9 ] ], c1: [ [ 0.75, 0.82, 0.9 ] ], alpha: 0.5 },
	debris: { count: 8, cells: [ 13, 8, 9 ], life: [ 1.2, 2.6 ], size: [ 0.06, 0.18 ], grow: 1, speed: [ 1.5, 6 ], up: 3, box: 0.15, gravity: 11, drag: 0.35, spin: 8, tumble: true, bounce: true, add: 0, lit: 1, c0: [ [ 0.12, 0.12, 0.13 ], [ 0.25, 0.23, 0.21 ] ], c1: [ [ 0.1, 0.1, 0.1 ] ], alpha: 1 },
	glass: { count: 10, cells: [ 8, 9 ], life: [ 0.7, 1.4 ], size: [ 0.02, 0.05 ], grow: 1, speed: [ 1, 4 ], up: 1.4, box: 0.1, gravity: 10, drag: 0.4, spin: 10, tumble: true, bounce: true, add: 0.4, lit: 1, c0: [ [ 0.7, 0.95, 1 ] ], c1: [ [ 0.6, 0.8, 0.9 ] ], alpha: 0.8 },
	muzzle: { count: 1, cells: [ 12 ], life: [ 0.045, 0.065 ], size: [ 0.3, 0.42 ], grow: 1.35, speed: [ 0, 0 ], up: 0, gravity: 0, drag: 0.1, spin: 0, add: 1, lit: 0, c0: [ [ 5, 3.4, 1.6 ] ], c1: [ [ 3, 1.4, 0.5 ] ], alpha: 1 },
	/** Soft point of light: hit flashes, embers. */
	glow: { count: 1, cells: [ 6 ], life: [ 0.1, 0.16 ], size: [ 0.4, 0.6 ], grow: 1.6, speed: [ 0, 0 ], up: 0, gravity: 0, drag: 0.1, spin: 0, add: 1, lit: 0, c0: [ [ 2.4, 2, 1.5 ] ], c1: [ [ 1.2, 0.8, 0.5 ] ], alpha: 0.9 },
	ember: { count: 4, cells: [ 6 ], life: [ 1, 2.4 ], size: [ 0.02, 0.05 ], grow: 0.4, speed: [ 0.3, 1.3 ], up: 1.4, box: 0.4, gravity: - 1.4, drag: 0.8, spin: 0, wind: 1.5, add: 1, lit: 0, c0: [ [ 6, 2.2, 0.4 ] ], c1: [ [ 3, 0.5, 0.06 ] ], alpha: 1 }
};

const EMPTY = {};
const SOFT = 0, SMALL = 1;

export function createParticles( game ) {

	const ring = new InstanceRing( [ BUDGET.ultra[ 0 ], BUDGET.ultra[ 1 ] ], [ 'pA', 'pB', 'pC', 'pD', 'pE', 'pF', 'pG' ] );
	let mesh = null, density = 1, range2 = 1e4, frameBudget = 0, frameLimit = 500;
	const stats = { emitted: 0, dropped: 0 };

	function applyQuality() {

		const q = game.qualityName, b = BUDGET[ q ] ?? BUDGET.high;
		ring.setLimit( SOFT, b[ 0 ] ); ring.setLimit( SMALL, b[ 1 ] );
		density = DENSITY[ q ] ?? 1; range2 = ( RANGE[ q ] ?? 200 ) ** 2;
		frameLimit = frameBudget = Math.round( ( b[ 0 ] + b[ 1 ] ) * 0.4 );

	}

	/**
	 * Spawns particles of a preset (see PRESETS). opts, all optional:
	 *   count    number before the quality scaling (at least 1 is drawn)
	 *   dx dy dz base velocity m/s        spread  multiplies the random velocity (default 1)
	 *   color    '#hex' | 0xhex | Color | [r,g,b] linear (HDR allowed); replaces both preset colours
	 *   scale    size factor              life    life factor        alpha  opacity factor
	 *   floor    ground height; default is the pavement / road under the point
	 */
	function emit( preset, x, y, z, opts = EMPTY ) {

		const p = PRESETS[ preset ];
		if ( ! p || mesh === null ) return 0;
		const cam = game.render.camera.position;
		const d2 = ( x - cam.x ) ** 2 + ( y - cam.y ) ** 2 + ( z - cam.z ) ** 2;
		if ( d2 > range2 ) return 0;
		// far bursts need fewer sprites
		let n = ( opts.count ?? p.count ) * density * ( d2 > 4900 ? 0.5 : 1 );
		n = Math.floor( n ) + ( rng.next() < n % 1 ? 1 : 0 );
		if ( n < 1 ) { if ( ( opts.count ?? p.count ) >= 1 ) n = 1; else return 0; }
		if ( n > frameBudget ) { stats.dropped += n - frameBudget; n = frameBudget; if ( n <= 0 ) return 0; }
		frameBudget -= n;
		stats.emitted += n;

		const a = ring.array, seg = p.soft ? SOFT : SMALL, now = FX.time.value;
		const bx = opts.dx ?? 0, by = opts.dy ?? 0, bz = opts.dz ?? 0, spread = opts.spread ?? 1, scale = opts.scale ?? 1, lifeK = opts.life ?? 1;
		const floor = opts.floor ?? game.world.city.groundHeight( x, z );
		const tint = opts.color !== undefined && opts.color !== null ? toRGB( opts.color ) : null;
		const box = ( p.box ?? 0 ) * scale;
		for ( let i = 0; i < n; i ++ ) {

			const o = ring.alloc( seg );
			// uniform direction on the sphere
			const cy = srand(), an = rng.next() * 6.2832, sy = Math.sqrt( 1 - cy * cy ), sp = rand( p.speed[ 0 ], p.speed[ 1 ] ) * spread;
			const vy = by + cy * sp + p.up * ( 0.6 + rng.next() * 0.8 ) * Math.min( 1, spread );
			const py = Math.max( floor + 0.01, y + srand() * box );
			const life = rand( p.life[ 0 ], p.life[ 1 ] ) * lifeK;
			ring.keep( life );
			const size = rand( p.size[ 0 ], p.size[ 1 ] ) * scale;
			a[ o ] = x + srand() * box; a[ o + 1 ] = py; a[ o + 2 ] = z + srand() * box; a[ o + 3 ] = now;
			a[ o + 4 ] = bx + sy * Math.cos( an ) * sp; a[ o + 5 ] = vy; a[ o + 6 ] = bz + sy * Math.sin( an ) * sp; a[ o + 7 ] = life;
			a[ o + 8 ] = size; a[ o + 9 ] = size * p.grow; a[ o + 10 ] = p.cells[ 0 ] === CELL.muzzle || p.cells[ 0 ] > 3 && ! p.tumble && ! p.soft ? srand() * 0.5 : rng.next() * 6.2832; a[ o + 11 ] = ( p.spin ?? 0 ) * srand();
			a[ o + 12 ] = p.gravity; a[ o + 13 ] = p.drag; a[ o + 14 ] = floor; a[ o + 15 ] = p.stretch ?? 0;
			const v = 0.82 + rng.next() * 0.36;
			const k0 = p.c0.length === 1 ? 0 : Math.floor( rng.next() * p.c0.length );
			const c0 = tint ?? p.c0[ k0 ], c1 = tint ?? p.c1[ Math.min( k0, p.c1.length - 1 ) ];
			// a tint on a fading preset still cools down
			const k1 = tint && ! p.lit && ! p.prism ? 0.45 : 1;
			a[ o + 16 ] = c0[ 0 ] * v; a[ o + 17 ] = c0[ 1 ] * v; a[ o + 18 ] = c0[ 2 ] * v; a[ o + 19 ] = p.alpha * ( opts.alpha ?? 1 );
			a[ o + 20 ] = c1[ 0 ] * v * k1; a[ o + 21 ] = c1[ 1 ] * v * k1; a[ o + 22 ] = c1[ 2 ] * v * k1; a[ o + 23 ] = p.cells[ Math.floor( rng.next() * p.cells.length ) ];
			let land = 0;
			if ( p.bounce ) land = Math.max( 0.001, ( vy + Math.sqrt( vy * vy + 2 * p.gravity * Math.max( 0, py - floor ) ) ) / p.gravity );
			a[ o + 24 ] = p.add; a[ o + 25 ] = p.lit; a[ o + 26 ] = land;
			// packed: whole part 0 sprite, 1 tumbling chip, 2 prismatic chip; fraction = fade-in share. Wind sits in the sign-free tens.
			a[ o + 27 ] = ( p.prism ? 2 : p.tumble ? 1 : 0 ) + Math.min( 0.99, p.fadeIn ?? 0 ) + 10 * Math.round( ( p.wind ?? 0 ) * 10 );

		}

		return n;

	}

	return {

		emit,
		stats,
		presets: Object.keys( PRESETS ),
		/** Upper bound of living particles for the active preset. */
		get capacity() { return ring.segments[ SOFT ].limit + ring.segments[ SMALL ].limit; },

		init() {

			mesh = createInstancedMesh( 'fx_particles', QUAD, ring, createParticleMaterial(), 4 );
			game.render.scene.add( mesh );
			applyQuality();
			game.events.on( 'quality:change', applyQuality );

		},

		mesh: () => mesh,
		ring,
		update() { frameBudget = frameLimit; ring.flush(); ring.show( mesh, game.systems.effects.warming ); },

		reset() { ring.clear(); stats.emitted = stats.dropped = 0; },
		/** The FX clock moved back by d seconds (see effects.js). */
		shiftTime( d ) { ring.shiftTime( d ); },
		dispose() { mesh?.removeFromParent(); mesh?.geometry.dispose(); mesh?.material.dispose(); mesh = null; }

	};

}

function createParticleMaterial() {

	const m = createFxMaterial( 'fx_particles' );
	const A = attribute( 'pA', 'vec4' ), B = attribute( 'pB', 'vec4' ), C = attribute( 'pC', 'vec4' ), D = attribute( 'pD', 'vec4' );
	const E = attribute( 'pE', 'vec4' ), F = attribute( 'pF', 'vec4' ), G = attribute( 'pG', 'vec4' );

	const vUv = varyingProperty( 'vec4', 'vFxUv' ); // atlas uv, height above ground / fade size, additive
	const vCol = varyingProperty( 'vec4', 'vFxCol' ), vFog = varyingProperty( 'vec4', 'vFxFog' );
	const vMisc = varyingProperty( 'vec4', 'vFxMisc' ); // erosion, prism, lit, glint

	m.positionNode = Fn( () => {

		const life = max( B.w, 0.001 );
		const raw = FX.time.sub( A.w );
		const alive = raw.greaterThanEqual( 0 ).and( raw.lessThan( B.w ) );
		const age = raw.clamp( 0, life ).toVar(), t = age.div( life ).toVar();
		const g = D.x, k = D.y.clamp( 0.02, 20 ), floorY = D.z;
		const windMode = G.w.div( 10 ).floor().toVar(), mode = G.w.sub( windMode.mul( 10 ) ).toVar();
		const chip = step( 1, mode ), prism = step( 2, mode ), fadeIn = mode.fract();

		// closed form of dv/dt = -k v - g
		const ek = exp( k.mul( age ).negate() ).toVar(), e = float( 1 ).sub( ek ).div( k ).toVar();
		const p = A.xyz.add( B.xyz.mul( e ) ).toVar();
		p.y.subAssign( g.mul( age.sub( e ) ).div( k ) );
		p.xz.addAssign( FX.wind.mul( windMode.mul( 0.1 ) ).mul( age ).mul( smoothstep( 0, 1.5, age ) ) );
		const vel = vec3( B.x.mul( ek ), B.y.mul( ek ).sub( g.mul( e ) ), B.z.mul( ek ) ).toVar();

		// chips and sparks land once and hop; vertical motion ignores drag so that the landing time is exact
		const land = G.z, bounce = step( 0.0005, land ), t2 = max( age.sub( land ), 0 );
		const vb = g.mul( land ).sub( B.y ).mul( 0.33 );
		const after = step( land, age );
		const yFall = A.y.add( B.y.mul( age ) ).sub( g.mul( age ).mul( age ).mul( 0.5 ) );
		const yHop = floorY.add( max( vb.mul( t2 ).sub( g.mul( t2 ).mul( t2 ).mul( 0.5 ) ), 0 ) ).add( 0.015 );
		p.y.assign( mix( p.y, mix( yFall, yHop, after ), bounce ) );
		const vyHop = vb.sub( g.mul( t2 ) ).mul( step( g.mul( t2 ), vb.mul( 2 ) ) );
		vel.y.assign( mix( vel.y, mix( B.y.sub( g.mul( age ) ), vyHop, after ), bounce ) );

		const size = mix( C.x, C.y, float( 1 ).sub( float( 1 ).sub( t ).mul( float( 1 ).sub( t ) ) ) ).toVar();
		const soft = step( F.w, 5.5 );
		// big sprites stay above the ground instead of cutting into it
		p.y.assign( mix( p.y, max( p.y, floorY.add( size.mul( 0.3 ) ) ), soft ) );
		const toCam = cameraPosition.sub( p ).toVar(), dist = max( toCam.length(), 0.001 ).toVar();
		// tiny things never get thinner than about a pixel
		size.assign( mix( max( size, dist.mul( 0.0013 ) ), size, soft ) );

		const q = uv().sub( 0.5 ).toVar();
		const spinAge = mix( age, min( age, land.add( 0.35 ) ), bounce );
		const an = C.z.add( C.w.mul( spinAge ) ).toVar(), ca = cos( an ), sa = sin( an );
		const flip = mix( float( 1 ), cos( C.w.mul( spinAge ).mul( 0.83 ).add( C.z.mul( 3 ) ) ), chip ).toVar();
		const flat = vec2( q.x.mul( flip ), q.y );
		const r = vec2( flat.x.mul( ca ).sub( flat.y.mul( sa ) ), flat.x.mul( sa ).add( flat.y.mul( ca ) ) ).mul( size );
		const billboard = p.add( cameraWorldMatrix.mul( vec4( r, 0, 0 ) ).xyz );

		// streaks: head at the particle, tail along the path, never longer than the path itself
		const speed = max( vel.length(), 0.001 );
		const axis = normalize( vel.add( vec3( 0, 0.0005, 0 ) ) );
		const side = normalize( cross( axis, toCam ).add( vec3( 0.00001, 0, 0 ) ) );
		const len = min( speed.mul( D.w ), speed.mul( age ) ).add( size );
		const streak = p.add( side.mul( q.x.mul( size ) ) ).add( axis.mul( uv().y.sub( 1 ).mul( len ) ) );
		const world = mix( billboard, streak, step( 0.0001, D.w ) ).toVar();

		const glint = pow( abs( flip ), 6 ).mul( chip );
		const fade = smoothstep( 0, max( fadeIn, 0.0001 ), t ).mul( float( 1 ).sub( mix( t.mul( t ).mul( t ), t.mul( t ), soft ) ) );
		// sprites that would fill the screen fade out in front of the camera
		const near = mix( float( 1 ), smoothstep( 0.25, 1.1, dist.div( size ) ), soft );
		const col = mix( E.xyz, F.xyz, smoothstep( 0, 0.55, t ) );
		const light = mix( vec3( 1 ), FX.ambient.add( lampLight( p ) ), G.y );
		vCol.assign( vec4( col.mul( light ), E.w.mul( fade ).mul( near ) ) );
		vUv.assign( vec4( atlasUV( F.w, uv() ), world.y.sub( floorY ).div( max( size.mul( 0.45 ), 0.02 ) ).add( float( 1 ).sub( soft ).mul( 9 ) ), G.x ) );
		vMisc.assign( vec4( t.mul( soft ), prism, max( G.y, chip.mul( float( 1 ).sub( prism ) ) ), glint ) );
		vFog.assign( fogAt( p ) );
		return select( alive, world, vec3( 0, - 3000, 0 ) );

	} )();

	const map = getAtlas();
	m.colorNode = Fn( () => {

		const tex = texture( map, vUv.xy );
		// soft sprites dissolve from their thin parts instead of only getting transparent
		const er = vMisc.x.mul( 0.75 );
		const shape = mix( tex.r, tex.r.mul( smoothstep( er.sub( 0.25 ), er.add( 0.35 ), tex.b.mul( 0.7 ).add( tex.r.mul( 0.5 ) ) ) ), step( 0.0001, vMisc.x ) );
		const a = shape.mul( vCol.w ).mul( smoothstep( 0, 1, vUv.z ) ).clamp( 0, 1 ).toVar();
		const body = tex.g.mul( 0.85 ).add( 0.45 ); // relief of lit sprites
		const hot = tex.g.mul( 1.3 ).add( 0.35 );    // core of glowing ones
		const rgb = vCol.xyz.mul( mix( hot, body, vMisc.z ) ).toVar();
		// prismatic facets: one side shifts towards the neighbouring motif colour, white glint when the chip faces us
		rgb.assign( mix( rgb, mix( rgb, vCol.zxy.mul( 0.9 ), float( 1 ).sub( tex.g ).mul( 0.6 ) ), vMisc.y ) );
		rgb.addAssign( vec3( 0.9, 1, 1 ).mul( vMisc.w ).mul( vMisc.y ).mul( tex.g ).mul( 0.8 ) );
		return fxOutput( rgb, a, vUv.w, vFog );

	} )();
	return m;

}
