import { Vector3, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, BufferAttribute, Mesh } from 'three/webgpu';
import { Fn, attribute, uv, uniform, vec3, vec4, float, max, mix, smoothstep, step, select, cross, normalize, texture, abs, cameraPosition, varyingProperty } from 'three/tsl';
import { U } from '../world/tsl/common.js';
import { calmFlashes } from './flash-guard.js';
import { FX, InstanceRing, CELL, createInstancedMesh, showInstances, createFxMaterial, fogAt, fxOutput, lampLight, blastLight, getAtlas, atlasUV, rng, rand, srand } from './fx-core.js';

/** Streaks, share in the near layer, ground splashes per second. */
const RAIN = { low: { drops: 1350, splashes: 110 }, medium: { drops: 2200, splashes: 320 }, high: { drops: 5200, splashes: 620 }, ultra: { drops: 6500, splashes: 900 } };
const MAX_DROPS = 6500, SPLASHES = 420;
const FALL = 10.5;

/** Simulated seconds between changes: [ min, max ] for the state that is about to hold. */
const SPELL = { clear: [ 260, 560 ], rain: [ 120, 230 ] };

/**
 * Draws the weather of game.world.env (streaks wrapped around the camera, splashes, haze, distant lightning) and decides when it changes.
 * A change made by somebody else (mission, debug) simply restarts the timer.
 */
export function createWeather( game ) {

	const offset = [ uniform( new Vector3() ), uniform( new Vector3() ) ]; // travelled distance of the near / far layer, wrapped to the box size
	const fall = uniform( new Vector3( 0, - FALL, 0 ) ), amount = uniform( 0 );
	const boxes = [ [ 16, 11, 16 ], [ 52, 26, 52 ] ];
	const cam = { x0: 0, y0: 0, z0: 0, vx: 0, vy: 0, vz: 0, ready: false }, roof = { x: 0, z: 0 };
	let drops = null, ripples = null, ring = null;
	let timer = 0, splashAcc = 0, mistAcc = 0;
	/** Lightning: countdown to the next strike, then a few flickers. */
	const bolt = { wait: 12, t: 9, seed: 0, power: 0 };

	const schedule = ( type ) => { const s = SPELL[ type ]; timer = s[ 0 ] + rng.next() * ( s[ 1 ] - s[ 0 ] ); };

	function buildDrops() {

		const g = new InstancedBufferGeometry(), seeds = new Float32Array( MAX_DROPS * 4 );
		for ( let i = 0; i < MAX_DROPS; i ++ ) { seeds[ i * 4 ] = rng.next(); seeds[ i * 4 + 1 ] = rng.next(); seeds[ i * 4 + 2 ] = rng.next(); seeds[ i * 4 + 3 ] = ( i % 5 < 2 ? 0 : 1 ) + rng.next() * 0.99; }
		g.setAttribute( 'position', new BufferAttribute( new Float32Array( [ - 0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, - 0.5, 1, 0 ] ), 3 ) );
		g.setAttribute( 'uv', new BufferAttribute( new Float32Array( [ 0, 0, 1, 0, 1, 1, 0, 1 ] ), 2 ) );
		g.setIndex( [ 0, 1, 2, 0, 2, 3 ] );
		g.setAttribute( 'rSeed', new InterleavedBufferAttribute( new InstancedInterleavedBuffer( seeds, 4 ), 4, 0 ) );
		g.instanceCount = 1;
		const mesh = new Mesh( g, createRainMaterial( offset, boxes, fall, amount ) );
		mesh.name = 'fx_rain'; mesh.frustumCulled = false; mesh.renderOrder = 6; mesh.matrixAutoUpdate = false;
		return mesh;

	}

	/** Drops hitting the ground, sampled around a point ahead of the camera; some land on car roofs. */
	function splash( dt, rain, cfg ) {

		splashAcc += cfg.splashes * rain * dt;
		const c = game.render.camera, e = c.matrixWorld.elements, city = game.world.city, a = ring.array, vehicles = game.entities.vehicles;
		if ( c.position.y > 40 ) { splashAcc = 0; return; }
		let n = Math.min( 60, Math.floor( splashAcc ) );
		splashAcc -= Math.floor( splashAcc );
		const fl = Math.hypot( e[ 8 ], e[ 10 ] ) || 1, fx = - e[ 8 ] / fl, fz = - e[ 10 ] / fl;
		while ( n -- > 0 ) {

			const r = 1 + 19 * Math.sqrt( rng.next() ), an = Math.atan2( fx, fz ) + srand() * 1.15;
			let x = c.position.x + Math.sin( an ) * r, z = c.position.z + Math.cos( an ) * r, y = city.groundHeight( x, z );
			if ( vehicles.length && rng.next() < 0.22 ) {

				const v = vehicles[ Math.floor( rng.next() * vehicles.length ) ];
				if ( v.def.kind !== 'scooter' && Math.abs( v.x - c.position.x ) + Math.abs( v.z - c.position.z ) < 26 ) { v.localToWorld( srand() * v.def.size[ 1 ] * 0.36, srand() * v.def.size[ 0 ] * 0.2 - 0.2, roof ); x = roof.x; z = roof.z; y = v.def.size[ 2 ] - 0.02; }

			}

			const o = ring.alloc();
			a[ o ] = x; a[ o + 1 ] = y; a[ o + 2 ] = z; a[ o + 3 ] = FX.time.value;
			a[ o + 4 ] = rand( 0.6, 1.25 ); a[ o + 5 ] = rand( 0.22, 0.34 ); a[ o + 6 ] = rng.next(); a[ o + 7 ] = 0;
			ring.keep( 0.4 );

		}

	}

	/** Cloud light without a visible bolt: raises the ambient light and the sky colours for a few frames. */
	function lightning( dt, rain ) {

		const soft = calmFlashes( game );
		if ( rain > 0.7 && dt > 0 && ( bolt.wait -= dt ) < 0 && ( ! soft || game.systems.effects.flashes.allow() ) ) { bolt.wait = rand( 14, 38 ); bolt.t = 0; bolt.seed = rng.next() * 10; bolt.power = rand( 0.35, 1 ); }
		if ( bolt.t > 0.75 ) return;
		bolt.t += dt;
		// reduced flashing: one soft swell instead of the flicker
		if ( soft ) { strike( Math.sin( Math.PI * Math.min( 1, bolt.t / 0.75 ) ) ** 2 * bolt.power * 0.15 ); return; }
		const f = Math.max( 0, 1 - bolt.t / 0.75 ) ** 1.5 * Math.max( 0, Math.sin( bolt.t * 34 + bolt.seed ) * 0.6 + 0.4 ) * bolt.power;
		strike( f * 0.6 );

	}

	/** Environment.update() rewrites these values every frame, so adding to them never accumulates. */
	function strike( f ) {

		const env = game.world.env;
		env.hemi.intensity += f * 2.4;
		env.hemi.color.r += f * 0.25; env.hemi.color.g += f * 0.3; env.hemi.color.b += f * 0.4;
		const z = U.zenith.value, h = U.horizon.value;
		z.r += f * 0.16; z.g += f * 0.18; z.b += f * 0.26; h.r += f * 0.2; h.g += f * 0.22; h.b += f * 0.3;

	}

	return {

		/** Seconds until the next change (tests, debug). */
		get nextChange() { return timer; },
		set nextChange( s ) { timer = s; },
		/** Flash now, 0..1. */
		strike( power = 1 ) { bolt.t = 0; bolt.seed = 1.2; bolt.power = power; },

		init() {

			const { scene } = game.render;
			drops = buildDrops();
			ring = new InstanceRing( [ SPLASHES ], [ 'sA', 'sB' ] );
			ripples = createInstancedMesh( 'fx_ripples', rippleGeometry(), ring, createRippleMaterial(), 2 );
			scene.add( drops, ripples );
			schedule( 'clear' );
			game.events.on( 'weather:change', ( e ) => schedule( e.to ) );

		},

		fixedUpdate( dt ) {

			if ( ( timer -= dt ) > 0 ) return;
			const env = game.world.env, next = env.weather.target === 'rain' ? 'clear' : 'rain';
			schedule( next );
			env.setWeather( next, 18 );

		},

		update( dt, rawDt ) {

			const env = game.world.env, w = env.weather, c = game.render.camera, p = c.position;
			const cfg = RAIN[ game.qualityName ] ?? RAIN.high, warm = game.systems.effects.warming;
			const rain = w.rain;
			amount.value = rain;
			showInstances( drops, Math.round( cfg.drops * Math.min( 1, rain * 1.4 ) ) || ( warm ? 1 : 0 ) );

			// dry: nothing to move
			if ( rain <= 0.001 && ! warm ) { cam.ready = false; lightning( dt, 0 ); if ( ripples.visible ) { ring.flush(); ring.show( ripples, false ); } return; }

			// apparent direction: rain falls slanted towards a moving camera
			if ( rawDt > 0 ) {

				const s = 1 / Math.max( rawDt, 0.008 ), jump = ! cam.ready || Math.hypot( p.x - cam.x0, p.z - cam.z0 ) > 6;
				const k = 1 - Math.exp( - 8 * rawDt );
				if ( ! jump ) { cam.vx += ( ( p.x - cam.x0 ) * s - cam.vx ) * k; cam.vy += ( ( p.y - cam.y0 ) * s - cam.vy ) * k; cam.vz += ( ( p.z - cam.z0 ) * s - cam.vz ) * k; } else cam.vx = cam.vy = cam.vz = 0;
				cam.x0 = p.x; cam.y0 = p.y; cam.z0 = p.z; cam.ready = true;

			}

			// simulated time is slow already in Overclock; on top of that the drops all but stop and hang in the air
			const hang = 1 - 0.86 * U.stretch.value, step = dt * hang;
			const wx = FX.wind.value.x * 2.4, wz = FX.wind.value.y * 2.4;
			fall.value.set( wx - cam.vx * 0.5 * hang, - FALL - cam.vy * 0.3 * hang, wz - cam.vz * 0.5 * hang );
			for ( let i = 0; i < 2; i ++ ) {

				const o = offset[ i ].value, b = boxes[ i ], sp = i === 0 ? 1 : 0.9;
				o.x = ( o.x + wx * step * sp ) % b[ 0 ]; o.y = ( o.y - FALL * step * sp ) % b[ 1 ]; o.z = ( o.z + wz * step * sp ) % b[ 2 ];

			}

			if ( dt > 0 && rain > 0.05 ) {

				splash( step, rain, cfg );
				if ( game.qualityName !== 'low' && ( mistAcc += dt * rain * 1.6 ) > 1 && p.y < 40 ) {

					mistAcc = 0;
					const an = rng.next() * 6.283, r = rand( 14, 42 );
					game.systems.particles.emit( 'mist', p.x + Math.sin( an ) * r, 1.6, p.z + Math.cos( an ) * r );

				}

			}

			lightning( dt, rain );
			ring.flush(); ring.show( ripples, warm );

		},

		shiftTime( d ) { ring.shiftTime( d ); },
		reset() { schedule( 'clear' ); ring.clear(); bolt.wait = 12; bolt.t = 9; splashAcc = mistAcc = 0; cam.ready = false; },
		dispose() { for ( const m of [ drops, ripples ] ) { m?.removeFromParent(); m?.geometry.dispose(); m?.material.dispose(); } }

	};

}

/** Streaks live in a box that wraps around the camera: no simulation, no uploads. */
function createRainMaterial( offset, boxes, fall, amount ) {

	const m = createFxMaterial( 'fx_rain' );
	const S = attribute( 'rSeed', 'vec4' );
	const vA = varyingProperty( 'vec4', 'vRainA' ), vCol = varyingProperty( 'vec3', 'vRainCol' ), vFog = varyingProperty( 'vec4', 'vRainFog' );

	m.positionNode = Fn( () => {

		const far = step( 1, S.w ), rnd = S.w.fract();
		const box = mix( vec3( ...boxes[ 0 ] ), vec3( ...boxes[ 1 ] ), far ).toVar();
		const moved = mix( offset[ 0 ], offset[ 1 ], far );
		// position in the box relative to the camera, centred
		const rel = S.xyz.mul( box ).add( moved ).sub( cameraPosition ).div( box ).fract().sub( 0.5 ).mul( box ).toVar();
		const p = cameraPosition.add( rel ).toVar();
		const dist = max( rel.length(), 0.01 ).toVar();
		const dir = normalize( fall );
		// a drop that hangs is a bead of light, not a streak
		const still = U.stretch.toVar();
		const len = mix( mix( float( 0.42 ), float( 0.95 ), far ).mul( rnd.mul( 0.6 ).add( 0.7 ) ).mul( fall.length().mul( 0.06 ).add( 0.4 ).min( 2.4 ) ), mix( float( 0.045 ), float( 0.13 ), far ), still );
		const side = normalize( cross( dir, rel ).add( vec3( 0.00001, 0, 0 ) ) );
		const w = max( mix( float( 0.0045 ), float( 0.0075 ), still ), dist.mul( mix( float( 0.00135 ), float( 0.0015 ), still ) ) );
		const world = p.add( side.mul( uv().x.sub( 0.5 ).mul( w ).mul( 2 ) ) ).sub( dir.mul( uv().y.mul( len ) ) ).toVar();
		// thin out at the borders of the box and right at the lens
		const edge = smoothstep( 0.5, 0.36, max( abs( rel.x ).div( box.x ), abs( rel.z ).div( box.z ) ) ).mul( smoothstep( 1.1, 3.2, dist ) );
		// lamps and neon light the drops around them
		vCol.assign( FX.ambient.mul( 0.75 ).add( vec3( 0.1, 0.12, 0.14 ) ).add( lampLight( p ).mul( 1.9 ) ).add( blastLight( p ).mul( 0.5 ) ).mul( still.mul( 0.5 ).add( 1 ) ) );
		vA.assign( vec4( uv(), edge.mul( mix( float( 0.5 ), float( 0.6 ), far ) ).mul( rnd.mul( 0.6 ).add( 0.55 ) ).mul( smoothstep( 0, 0.5, amount ) ), 0 ) );
		vFog.assign( fogAt( p ) );
		return world;

	} )();

	m.colorNode = Fn( () => {

		const a = smoothstep( 1, 0.1, abs( vA.x.sub( 0.5 ).mul( 2 ) ) ).mul( smoothstep( 0, 0.15, vA.y ) ).mul( smoothstep( 1, 0.45, vA.y ) ).mul( vA.z );
		return fxOutput( vCol, a, float( 0.45 ), vFog );

	} )();
	return m;

}

/** Part 0: upright crown (camera facing), part 1: flat ripple. */
function rippleGeometry() {

	return {
		position: [ - 0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, - 0.5, 1, 0, - 0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, - 0.5, - 0.5, 0, - 0.5 ],
		uv: [ 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1 ], part: [ 0, 0, 0, 0, 1, 1, 1, 1 ], index: [ 0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7 ]
	};

}

function createRippleMaterial() {

	const m = createFxMaterial( 'fx_ripples', { polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 4 } );
	const A = attribute( 'sA', 'vec4' ), B = attribute( 'sB', 'vec4' ), P = attribute( 'aPart', 'float' ), pos = attribute( 'position', 'vec3' );
	const vA = varyingProperty( 'vec4', 'vRipA' ), vCol = varyingProperty( 'vec3', 'vRipCol' ), vFog = varyingProperty( 'vec4', 'vRipFog' );
	m.positionNode = Fn( () => {

		const age = FX.time.sub( A.w ), life = max( B.y, 0.01 );
		const alive = age.greaterThanEqual( 0 ).and( age.lessThan( B.y ) );
		const t = age.div( life ).clamp( 0, 1 ).toVar();
		const toCam = cameraPosition.sub( A.xyz ), right = normalize( vec3( toCam.z, 0.0001, toCam.x.negate() ) );
		const crown = right.mul( pos.x.mul( 0.11 ).mul( B.x ).mul( t.mul( 0.8 ).add( 0.6 ) ) ).add( vec3( 0, pos.y.mul( 0.1 ).mul( B.x ).mul( t.mul( float( 1 ).sub( t ) ).mul( 3.4 ).add( 0.15 ) ), 0 ) );
		const flat = vec3( pos.x, 0.012, pos.z ).mul( vec3( B.x.mul( t.mul( 0.22 ).add( 0.05 ) ), 1, B.x.mul( t.mul( 0.22 ).add( 0.05 ) ) ) );
		const p = A.xyz.add( mix( crown, flat, P ) ).toVar();
		const cell = mix( float( CELL.splash ), float( CELL.ring ), P );
		vA.assign( vec4( atlasUV( cell, uv() ), float( 1 ).sub( t ).mul( mix( float( 0.6 ), float( 0.45 ), P ) ), 0 ) );
		vCol.assign( FX.ambient.mul( 0.85 ).add( 0.04 ).add( lampLight( p ).mul( 1.3 ) ) );
		vFog.assign( fogAt( p ) );
		return select( alive, p, vec3( 0, - 3000, 0 ) );

	} )();
	const map = getAtlas();
	m.colorNode = Fn( () => fxOutput( vCol, texture( map, vA.xy ).r.mul( vA.z ), float( 0.35 ), vFog ) )();
	return m;

}
