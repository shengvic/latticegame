import { Vector3 } from 'three/webgpu';
import { FX, PRISM, rand, srand, rng, toRGB, updateFxLight, OPT, OPT_LIFE, opt } from './fx-core.js';
import { createGroundMarks } from './ground-marks.js';
import { createBeams } from './beams.js';
import { createHolo } from './holo.js';
import { createMarkers } from './markers.js';
import { createVehicleFx } from './vehicle-fx.js';
import { createSeams } from './seams.js';
import { createTrails } from './trails.js';
import { createAirLights } from './air-lights.js';
import { calmFlashes, createFlashGuard } from './flash-guard.js';
import { U } from '../world/tsl/common.js';

/** Shot colour by the shooter's faction: tracer and muzzle. */
const SHOT = {
	player: [ 0.12, 1, 0.86 ], guard: [ 1, 0.5, 0.12 ], weaver: [ 1, 0.68, 0.2 ], other: [ 1, 0.82, 0.6 ]
};
/** What flies off a broken prop: chips colour + extra presets. */
const PROP_FX = {
	prop_lamp: { color: 0x3a3f45, spark: 14, glass: 8, y: 5 }, prop_trafficlight: { color: 0x3a3f45, spark: 12, glass: 8, y: 4 },
	prop_bench: { color: 0x7a4f2c, n: 9 }, prop_bin: { color: 0x2f5d50, n: 7 }, prop_stall: { color: 0x9a6a3a, n: 16, spark: 5, steam: true }, prop_hydrant: { color: 0xb8342a, n: 4, water: true },
	prop_cone: { color: 0xe0662a, n: 3 }, prop_crate: { color: 0x8a6236, n: 14 }, prop_vending: { color: 0xb03040, n: 8, spark: 16, glass: 14 }, prop_busstop: { color: 0x5a6a72, n: 6, glass: 22 }, prop_planter: { color: 0x3f6b34, n: 12, dust: 6 }
};
const BODY = [ 'head', 'neck', 'chest', 'forearm_L', 'forearm_R', 'spine', 'hand_L', 'hand_R', 'hips', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R' ];
const EMITTERS = 20, REBASE = 1800;
/** Falloff of the pooled lights, as core/render.js makes them. */
const DECAY = 1.8;

const _v = new Vector3(), _w = new Vector3();

/**
 * One-off effects and the reactions to gameplay events. Everything is pooled: ring buffers for the visuals, a fixed set of `emitters`
 * for things that go on for a while, and the fxLights of the renderer (their number never changes).
 */
export function createEffects( game ) {

	let marks = null, beams = null, holo = null, markers = null, cars = null, seams = null, trails = null, air = null;
	let draws = 0; // frames in which everything was drawn since the last (re)build of the pipelines
	/** Long-running sources: { type, t, dur, x, y, z, k, ch } */
	const emitters = Array.from( { length: EMITTERS }, () => ( { type: null, t: 0, dur: 0, x: 0, y: 0, z: 0, k: 1, acc: 0, ch: null, gold: false, vx: 0, vy: 0, vz: 0 } ) );
	const lamps = []; // state of render.fxLights
	const rings = []; // everything that lives in an InstanceRing
	const dash = { t: 0, x: 0, y: 0, z: 0 };
	const last = { boom: - 9, x: 0, z: 0, spark: - 9 };
	const flashes = createFlashGuard( game );
	/** The flash that lights smoke and dust (FX.blast), and the light that a seam or a siren holds on a free lamp. */
	const blast = { t: 1, life: 0, peak: 0, r: 1, g: 1, b: 1 }, hold = { k: 0, x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, range: 12 };

	const P = ( preset, x, y, z, o ) => game.systems.particles.emit( preset, x, y, z, o );
	const camDist = ( x, y, z ) => { const c = game.render.camera.position; return Math.hypot( x - c.x, y - c.y, z - c.z ); };
	const ground = ( x, z ) => game.world.city.groundHeight( x, z );

	// ---- lights ------------------------------------------------------------------------------------------------------------------------

	/**
	 * Flash on a pooled light; a weaker request never steals a light from a stronger one that still burns. `touching`: the light sits on a
	 * body. A real falloff has no upper bound there and paints a white disc, so this one is even as far as it reaches.
	 */
	function light( x, y, z, rgb, intensity, life, range, priority = 1, touching = false ) {

		if ( camDist( x, y, z ) > 120 ) return;
		if ( blast.t >= blast.life || intensity >= blast.peak * ( 1 - blast.t / blast.life ) ) {

			blast.t = 0; blast.life = Math.max( life, 0.12 ); blast.peak = intensity; blast.r = rgb[ 0 ]; blast.g = rgb[ 1 ]; blast.b = rgb[ 2 ];
			FX.blastAt.value.set( x, y, z, range * 0.6 );

		}

		if ( ! lamps.length ) return;
		if ( touching ) intensity *= 0.25;
		if ( calmFlashes( game ) ) { softLight( x, y, z, rgb, intensity, life, range, priority, touching ); return; }
		let best = null, score = Infinity;
		for ( const l of lamps ) { const s = l.t >= l.life ? - 1 : l.priority * 1000 + l.peak * ( 1 - l.t / l.life ); if ( s < score ) { score = s; best = l; } }
		if ( best.t < best.life && best.priority > priority ) return;
		best.t = 0; best.life = life; best.peak = intensity; best.priority = priority;
		best.light.position.set( x, y, z ); best.light.distance = range; best.light.color.setRGB( rgb[ 0 ], rgb[ 1 ], rgb[ 2 ] );
		best.light.intensity = intensity; best.light.decay = touching ? 0 : DECAY;
		best.soft = false;

	}

	/** Reduced flashing: a weaker light that fades slowly. Asking again at the same place keeps it steady instead of flashing again. */
	function softLight( x, y, z, rgb, intensity, life, range, priority, touching ) {

		let free = null;
		for ( const l of lamps ) {

			if ( l.t >= l.life ) { free ??= l; continue; }
			const p = l.light.position;
			if ( Math.hypot( p.x - x, p.y - y, p.z - z ) < 2.5 ) { if ( l.t > 0.15 ) l.peak = l.light.intensity; l.t = 0; return; }

		}

		if ( ! free || ! flashes.allow() ) return;
		free.t = 0; free.life = Math.max( 0.6, life ); free.peak = Math.min( 110, intensity * 0.35 ); free.priority = priority; free.soft = true;
		free.light.position.set( x, y, z ); free.light.distance = range; free.light.color.setRGB( rgb[ 0 ], rgb[ 1 ], rgb[ 2 ] );
		free.light.intensity = free.peak; free.light.decay = touching ? 0 : DECAY;

	}

	function updateLights( dt ) {

		for ( const l of lamps ) {

			if ( l.t >= l.life ) { l.light.intensity = 0; continue; }
			l.light.intensity = l.soft ? l.peak * ( 1 - Math.max( 0, l.t - 0.15 ) / ( l.life - 0.15 ) ) ** 1.6 : l.peak * ( 1 - l.t / l.life ) ** 1.6;
			l.t += dt;

		}

		// what glows for longer borrows a lamp that no flash needs right now
		if ( hold.k > 0.01 ) for ( let i = lamps.length - 1; i >= 0; i -- ) {

			const l = lamps[ i ];
			if ( l.t < l.life ) continue;
			l.light.position.set( hold.x, hold.y, hold.z ); l.light.color.setRGB( hold.r, hold.g, hold.b ); l.light.distance = hold.range; l.light.intensity = hold.k; l.light.decay = DECAY;
			break;

		}

		let b = 0;
		if ( blast.t < blast.life ) { b = Math.min( 2.4, blast.peak * 0.011 ) * ( 1 - blast.t / blast.life ) ** 1.6 * ( calmFlashes( game ) ? 0.35 : 1 ); blast.t += dt; }
		FX.blast.value.setRGB( blast.r * b, blast.g * b, blast.b * b );

	}

	// ---- seams ---------------------------------------------------------------------------------------------------------------------------

	const GOLDEN = [ 1, 0.72, 0.3 ], COLD = [ 0.3, 1, 0.92 ];

	/** The way into a seam or out of it: `kind` 'weaver' glows gold, anything else in teal. */
	function openSeam( e ) {

		const y = Number.isFinite( e.y ) ? e.y : ground( e.x, e.z ), gold = ( e.kind ?? 'weaver' ) === 'weaver';
		const s = seams.open( e.x, y, e.z, e.heading ?? 0, Math.max( 0.3, e.seconds ?? 1.25 ), gold ? 0 : 1, calmFlashes( game ) );
		s.gold = gold;

	}

	function seamStep( s, phase ) {

		const rgb = s.gold ? PRISM[ 2 ] : PRISM[ 0 ], y = s.y + seams.MIDDLE;
		if ( phase === 'burst' ) {

			// the last stitches give way
			P( 'thread', s.x, y, s.z, opt( 9, 0, 0.3, 0, 2.2, 0.9 ) );
			P( 'shard', s.x, y, s.z, opt( 12, Math.sin( s.heading ) * 1.2, 0.2, Math.cos( s.heading ) * 1.2, 1, 0.8 ) );
			P( 'ember', s.x, y, s.z, opt( 8, 0, 0.2, 0, 1.4, 1, rgb ) );

		} else {

			P( 'thread', s.x, y, s.z, opt( 5, 0, 0.6, 0, 0.6, 0.6, rgb ) );
			P( 'shard', s.x, y, s.z, opt( 5, 0, 0.3, 0, 0.5, 0.6 ) );

		}

	}

	/** Light, loose threads and the bent picture around the open seams; a siren gets the lamp when no seam needs it. */
	function runSeams( dt ) {

		if ( dt > 0 ) seams.update( seamStep );
		hold.k = 0;
		let best = 0, at = null;
		for ( let i = 0; i < seams.live.length; i ++ ) {

			const s = seams.live[ i ];
			if ( ! s.on ) continue;
			const near = s.k * Math.max( 0, 1 - camDist( s.x, s.y + 1.3, s.z ) / 90 );
			if ( near > best ) { best = near; at = s; }
			if ( dt > 0 && s.k > 0.05 && rng.next() < dt * 14 * s.k ) { const a = rng.next() * 6.283, r = rand( 0.7, 2.6 ), dx = Math.sin( a ), dz = Math.cos( a ); P( rng.next() < 0.4 ? 'thread' : 'shard', s.x + dx * r, s.y + rand( 0.1, 2.2 ), s.z + dz * r, opt( 1, - dx * r * 1.3, 0.1, - dz * r * 1.3, 0.25, 0.7 ) ); }

		}

		if ( at ) {

			const c = at.gold ? GOLDEN : COLD;
			hold.k = 26 * at.k; hold.x = at.x + Math.sin( at.heading ) * 0.5; hold.y = at.y + 1.4; hold.z = at.z + Math.cos( at.heading ) * 0.5; hold.r = c[ 0 ]; hold.g = c[ 1 ]; hold.b = c[ 2 ]; hold.range = 14;
			game.systems.postfx.bend( at.x, at.y + 1.3, at.z, at.k );

		} else {

			const q = air.siren;
			hold.k = 34 * q.k; hold.x = q.x; hold.y = q.y; hold.z = q.z; hold.r = q.r; hold.g = q.g; hold.b = q.b; hold.range = 18;
			game.systems.postfx.bend( 0, 0, 0, 0 );

		}

	}

	// ---- emitters ------------------------------------------------------------------------------------------------------------------------

	function start( type, dur, x, y, z, k = 1, ch = null ) {

		let e = null;
		for ( const q of emitters ) { if ( q.type === null ) { e = q; break; } if ( ! e || q.dur - q.t < e.dur - e.t ) e = q; }
		e.type = type; e.t = 0; e.dur = dur; e.x = x; e.y = y; e.z = z; e.k = k; e.ch = ch; e.acc = 0; e.gold = ch?.faction === 'weaver';
		return e;

	}

	/** Whole number of emissions for `rate` per second. */
	const ticks = ( e, rate, dt ) => { e.acc += rate * dt; const n = Math.floor( e.acc ); e.acc -= n; return n; };

	function runEmitter( e, dt ) {

		e.t += dt;
		const f = e.t / e.dur;
		switch ( e.type ) {

			case 'column': { // smoke column after an explosion

				for ( let n = ticks( e, 12 * ( 1 - f * 0.75 ), dt ); n > 0; n -- ) P( 'soot', e.x + srand() * 0.8 * e.k, e.y + 0.4, e.z + srand() * 0.8 * e.k, opt( 1, 0, 1.7 * ( 1 - f * 0.6 ), 0, 0.8, 0.95 * e.k * ( 1 - f * 0.4 ) ) );
				if ( f < 0.45 && rng.next() < dt * 16 ) P( 'fire', e.x + srand() * e.k, e.y + 0.1, e.z + srand() * e.k, opt( 1, 0, 0, 0, 1, 1.1 * e.k * ( 1 - f ) ) );
				if ( f < 0.6 && rng.next() < dt * 10 ) P( 'ember', e.x, e.y + 1, e.z, opt( 1, 0, 1, 0, 2, 1 ) );
				break;

			}

			case 'chunk': { // burning piece that is thrown out of a blast and drags smoke behind it

				e.vy -= 11 * dt; e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
				const g = ground( e.x, e.z );
				if ( e.y < g + 0.1 ) { e.y = g + 0.1; e.vy *= - 0.3; e.vx *= 0.45; e.vz *= 0.45; }
				for ( let n = ticks( e, 34 * ( 1 - f ), dt ); n > 0; n -- ) { P( 'fire', e.x, e.y, e.z, opt( 1, 0, - 0.8, 0, 0.3, 0.42 * ( 1 - f * 0.7 ) ) ); if ( n & 1 ) P( 'soot', e.x, e.y, e.z, opt( 1, 0, - 0.6, 0, 0.3, 0.3 ) ); }
				break;

			}

			case 'derez': {

				const c = e.ch;
				if ( c.removed || ! c._derezzing ) { e.t = e.dur; break; }
				// and the threads it was made of are drawn up into the sky
				if ( rng.next() < dt * 24 && f < 0.92 ) {

					c.bonePosition( BODY[ Math.min( BODY.length - 1, Math.floor( rng.next() * ( f * 1.1 + 0.1 ) * BODY.length ) ) ], _v );
					beams.rise( _v.x, _v.y, _v.z, rand( 9, 26 ), PRISM[ e.gold ? ( rng.next() < 0.75 ? 2 : 0 ) : Math.floor( rng.next() * 3 ) ], rand( 1.3, 2.1 ), 1 );

				}

				const n = ticks( e, 125, dt );
				for ( let i = 0; i < n; i ++ ) {

					// follow the dissolve line of the character shader: from the head down to the feet
					const b = BODY[ Math.min( BODY.length - 1, Math.max( 0, Math.floor( ( f * 1.05 + srand() * 0.09 ) * BODY.length ) ) ) ];
					c.bonePosition( b, _v );
					const col = e.gold ? ( rng.next() < 0.75 ? PRISM[ 2 ] : PRISM[ 0 ] ) : null;
					if ( i % 4 === 3 ) P( 'thread', _v.x, _v.y, _v.z, opt( 1, 0, 0.5, 0, 0.7, 0.9, col ) );
					else P( 'shard', _v.x, _v.y, _v.z, opt( 1, 0, 0.45, 0, 0.42, 1.15, col ) );

				}

				break;

			}

			case 'water': {

				for ( let n = ticks( e, 46 * ( 1 - f * f ), dt ); n > 0; n -- ) {

					const o = opt( 2, srand() * 0.8, 6.8 * ( 1 - f * 0.5 ), srand() * 0.8, 0.6, 3.6 );
					OPT[ OPT_LIFE ] = 1.8;
					P( 'splash', e.x, e.y + 0.1, e.z, o );

				}

				if ( rng.next() < dt * 5 ) P( 'dust', e.x, e.y + 1.6, e.z, opt( 1, 0, 1, 0, 1, 2.2, 0xb8c8d4 ) );
				break;

			}

		}

		if ( e.t >= e.dur ) { e.type = null; e.ch = null; }

	}

	// ---- public effects --------------------------------------------------------------------------------------------------------------------

	/** Fireball, smoke column, debris, shockwave, light flash and scorch mark. */
	function explosion( x, y, z, radius = 5, shake = true ) {

		// Combat may call this and emit 'explosion' as well: the same blast is drawn once
		if ( FX.time.value - last.boom < 0.12 && Math.hypot( x - last.x, z - last.z ) < 1.5 ) return;
		last.boom = FX.time.value; last.x = x; last.z = z;
		const g = ground( x, z ), k = Math.max( 0.35, radius / 5 ), low = y - g < 2.5;
		y = Math.max( y, g + 0.5 );
		// reduced flashing: a dim glow, and blasts in quick succession get no glow and a smaller fire
		const soft = calmFlashes( game ), first = ! soft || camDist( x, y, z ) > 60 || flashes.allow();
		if ( first ) P( 'glow', x, y + 0.4, z, opt( 1, 0, 0, 0, 1, 11 * k, soft ? [ 0.45, 0.21, 0.07 ] : [ 1.5, 0.7, 0.24 ] ) );
		P( 'fireball', x, y + 0.3, z, first ? opt( 20 * Math.min( 1.5, k ), 0, 1.6, 0, 1.15 * k, 1.75 * k ) : opt( 10, 0, 1.6, 0, k, 0.9 * k ) );
		P( 'ring', x, y + 0.6, z, opt( 1, 0, 0, 0, 1, k, soft ? [ 0.5, 0.34, 0.24 ] : null ) );
		P( 'soot', x, y + 0.8, z, opt( 9, 0, 2.4, 0, 2.6 * k, 1.35 * k ) );
		P( 'spark', x, y + 0.3, z, opt( 44, 0, 3.2, 0, 1.9 * k, 1.7 ) );
		P( 'debris', x, y + 0.2, z, opt( 18, 0, 2.6, 0, 1.4 * k, 1.35 ) );
		P( 'ember', x, y + 1, z, opt( 14, 0, 1.4, 0, 3 * k, 1.3 ) );
		// the simulation tears a little: a few shards and threads in every blast
		P( 'shard', x, y + 0.6, z, opt( 12, 0, 2, 0, 2.4 * k, 1.5 ) );
		P( 'thread', x, y + 0.8, z, opt( 5, 0, 1, 0, 2.2, 1.2 ) );
		if ( low ) {

			marks.shock( x, z, radius * 1.7 ); marks.scorch( x, z, radius * 0.62 );
			const n = game.qualityName === 'low' ? 6 : 12;
			for ( let i = 0; i < n; i ++ ) { const a = i / n * 6.283 + rand( 0, 0.4 ), s = Math.sin( a ), c = Math.cos( a ); P( 'dust', x + s * k, g + 0.25, z + c * k, opt( 1, s * 9 * k, 0.3, c * 9 * k, 0.4, 2.4 * k ) ); }
			start( 'column', 11, x, g, z, k );
			for ( let i = game.qualityName === 'low' ? 1 : 4; i > 0; i -- ) { const a = rng.next() * 6.283, s = rand( 4, 9 ) * Math.min( 1.3, k ), c = start( 'chunk', rand( 0.9, 1.5 ), x, y + 0.5, z ); c.vx = Math.sin( a ) * s; c.vz = Math.cos( a ) * s; c.vy = rand( 5, 9.5 ); }

		}

		light( x, y + 1.6, z, [ 1, 0.5, 0.17 ], 420 * k, 0.7, 45, 3 );
		const d = camDist( x, y, z );
		if ( shake ) game.camera.shake( Math.max( 0, 0.85 - d / 55 ) * Math.min( 1.2, k ) );
		game.systems.postfx.pulse?.( 'flash', Math.max( 0, 0.34 - d / 70 ) );

	}

	function tracer( from, to, color = null ) {

		const c = color === null ? SHOT.other : toRGB( color );
		beams.tracer( from.x, from.y, from.z, to.x, to.y, to.z, c );

	}

	/**
	 * Tear in the weave: shards, threads, a flickering wireframe and a segmented ring. strength 0.3 = pickup, 1 = dash or blink;
	 * from 3 upwards the tear runs through the whole district (finale).
	 */
	function glitchBurst( x, y, z, strength = 1 ) {

		const s = Math.max( 0.15, Math.min( strength, 3 ) ), g = ground( x, z );
		y = Number.isFinite( y ) ? y : g + 1;
		const near = Math.max( 0, 1 - camDist( x, y, z ) / ( 14 + s * 12 ) );
		P( 'shard', x, y, z, opt( 16 * s, 0, 0.3, 0, 0.8 + s * 0.35, 0.8 + s * 0.25 ) );
		P( 'thread', x, y, z, opt( 7 * s, 0, 0.2, 0, 1 + s * 0.4, 0.8 + s * 0.3 ) );
		if ( ! calmFlashes( game ) || camDist( x, y, z ) > 30 || flashes.allow() ) P( 'glow', x, y, z, opt( 1, 0, 0, 0, 1, 2 * s, [ 0.35, 1.3, 1.25 ] ) );
		const w = 0.55 + 0.45 * s;
		holo.box( x, Math.max( g, y - w ), z, w * 1.3, w * 2.1, w * 1.3, PRISM[ Math.floor( rng.next() * 3 ) ], 0.32 + 0.1 * s, rng.next() * 3, Math.min( 1, 0.5 + s * 0.4 ) );
		if ( y - g < 3 ) marks.glitch( x, z, 1.1 + 1.3 * s, 0.55 + 0.15 * s, Math.min( 1, 0.4 + 0.5 * s ) );
		light( x, y + 0.4, z, [ 0.2, 1, 0.9 ], 38 * s, 0.35, 14, 1 );
		game.systems.postfx.pulse?.( 'glitch', near * ( strength >= 3 ? 1 : 0.06 + 0.14 * s ) );
		if ( strength >= 3 ) {

			holo.wave( x, g, z, 420, 90, PRISM[ 2 ], 5 ); holo.wave( x, g, z, 300, 55, PRISM[ 0 ], 5.4 ); holo.wave( x, g, z, 190, 34, PRISM[ 1 ], 5.8 );
			marks.glitch( x, z, 38, 2.6, 1 );
			for ( let i = 0; i < 14; i ++ ) { const a = i * 0.449, r = rand( 4, 26 ), px = x + Math.sin( a ) * r, pz = z + Math.cos( a ) * r; P( 'shard', px, ground( px, pz ) + rand( 0.3, 3 ), pz, opt( 12, 0, 1.5, 0, 1.4, 2 ) ); P( 'thread', px, 1.2, pz, opt( 4, 0, 1.6, 0, 1, 2.2 ) ); holo.box( px, ground( px, pz ), pz, rand( 1, 3 ), rand( 1.5, 5 ), rand( 1, 3 ), PRISM[ i % 3 ], rand( 0.7, 1.8 ), a, 0.9 ); }

		}

	}

	// ---- reactions -------------------------------------------------------------------------------------------------------------------------

	function onFire( e ) {

		const id = typeof e.weapon === 'string' ? e.weapon : e.weapon?.id ?? 'pistol';
		const who = e.shooter?.faction ?? 'other', rgb = SHOT[ who ] ?? SHOT.other;
		const { from, to, hit } = e, pellet = e.pellet ?? 0;
		if ( ! from || ! to ) return;
		if ( id === 'fists' ) {

			if ( hit?.kind === 'character' ) { P( 'shard', hit.x, hit.y, hit.z, opt( 5, 0, 0.4, 0, 0.7, 0.75 ) ); P( 'glow', hit.x, hit.y, hit.z, opt( 1, 0, 0, 0, 1, 0.6, [ 1.6, 1.5, 1.3 ] ) ); }
			return;

		}

		_v.set( to.x - from.x, to.y - from.y, to.z - from.z );
		const len = Math.max( 0.001, _v.length() ); _v.divideScalar( len );
		if ( who === 'weaver' ) {

			beams.thread( from.x, from.y, from.z, to.x, to.y, to.z, rgb );
			if ( pellet === 0 ) { P( 'glow', from.x, from.y, from.z, opt( 1, 0, 0, 0, 1, 1.3, [ 3, 2, 0.6 ] ) ); P( 'thread', from.x, from.y, from.z, opt( 2, 0, 0, 0, 0.5, 0.5, PRISM[ 2 ] ) ); light( from.x, from.y, from.z, rgb, 22, 0.22, 12, 1 ); }

		} else {

			// pellets share one flash and get thinner tracers
			beams.tracer( from.x, from.y, from.z, to.x, to.y, to.z, rgb, id === 'shotgun' ? 0.5 : 1 );
			if ( pellet === 0 ) {

				const k = id === 'shotgun' ? 1.7 : id === 'smg' ? 0.8 : 1, mx = from.x + _v.x * 0.12, my = from.y + _v.y * 0.12, mz = from.z + _v.z * 0.12;
				const m = calmFlashes( game ) ? 0.5 : 1; // small on screen, so dimming is enough
				P( 'muzzle', mx, my, mz, opt( 1, 0, 0, 0, 1, k * ( m < 1 ? 0.7 : 1 ), [ ( 1.5 + rgb[ 0 ] * 4 ) * m, ( 1.5 + rgb[ 1 ] * 3.4 ) * m, ( 1.5 + rgb[ 2 ] * 3 ) * m ] ) );
				P( 'spark', mx, my, mz, opt( id === 'shotgun' ? 7 : 2, _v.x * 9, _v.y * 9, _v.z * 9, 0.35, 0.7 ) );
				if ( rng.next() < 0.6 || id === 'shotgun' ) P( 'dust', mx, my, mz, opt( 1, _v.x * 1.5, 0.3, _v.z * 1.5, 0.3, 0.55 * k, 0x9aa0a6 ) );
				light( mx, my + 0.1, mz, rgb, 12 * k, 0.07, 10, 1 );

			}

		}

		if ( hit ) impact( hit, _v, id === 'shotgun' ? 0.4 : 1, who );

	}

	/** Surface response; `dir` = shot direction, k = amount. */
	function impact( h, dir, k, who ) {

		const nx = h.nx ?? - dir.x, ny = h.ny ?? - dir.y, nz = h.nz ?? - dir.z;
		const x = h.x + nx * 0.03, y = h.y + ny * 0.03, z = h.z + nz * 0.03;
		// leaves along the mirrored direction
		const d = 2 * ( dir.x * nx + dir.y * ny + dir.z * nz ), rx = ( dir.x - d * nx ) * 2.5 + nx * 2, ry = ( dir.y - d * ny ) * 2.5 + ny * 2, rz = ( dir.z - d * nz ) * 2.5 + nz * 2;
		if ( h.kind === 'character' ) {

			P( 'shard', h.x, h.y, h.z, opt( 9 * k, - dir.x * 0.9, 0.3, - dir.z * 0.9, 0.75, 0.75, h.entity?.faction === 'weaver' ? PRISM[ 2 ] : null ) );
			P( 'thread', h.x, h.y, h.z, opt( 2 * k, - dir.x * 0.4, 0, - dir.z * 0.4, 0.6, 0.55 ) );

		} else if ( h.kind === 'vehicle' ) {

			P( 'spark', x, y, z, opt( 11 * k, rx, ry, rz, 0.45, 0.9 ) );
			P( 'glow', x, y, z, opt( 1, 0, 0, 0, 1, 0.55 * ( 0.5 + k * 0.5 ), [ 2.6, 1.9, 1 ] ) );

		} else {

			P( 'dust', x, y, z, opt( 3 * k, nx * 1.3, ny * 1.3, nz * 1.3, 0.5, 0.75 ) );
			P( 'spark', x, y, z, opt( 4 * k, rx, ry, rz, 0.35, 0.7 ) );
			P( 'debris', x, y, z, opt( 2 * k, nx * 1.6, ny * 1.6 + 0.4, nz * 1.6, 0.3, 0.3 ) );
			P( 'glow', x, y, z, opt( 1, 0, 0, 0, 1, 0.4 * ( 0.5 + k * 0.5 ), who === 'player' ? [ 0.5, 1.8, 1.6 ] : [ 2, 1.3, 0.6 ] ) );
			if ( Number.isFinite( h.nx ) && camDist( x, y, z ) < 60 ) marks.hole( h.x, h.y, h.z, nx, ny, nz, rand( 0.05, 0.075 ) * ( k < 1 ? 0.8 : 1 ) );
			// the road and the river answer differently from a wall
			if ( ny > 0.7 && game.world.env.weather.wet > 0.4 ) P( 'splash', x, y, z, opt( 6 * k, 0, 1.2, 0, 0.9, 1 ) );

		}

	}

	function onDerez( e ) {

		const c = e.character;
		if ( ! c ) return;
		start( 'derez', 1.3, e.x, e.y, e.z, 1, c );
		// the seams show for a moment: wireframe hull around the lying body, ring on the ground
		c.bonePosition( 'head', _v ); c.bonePosition( 'foot_L', _w );
		const cx = ( _v.x + _w.x ) / 2, cz = ( _v.z + _w.z ) / 2, flat = Math.hypot( _v.x - _w.x, _v.z - _w.z ), tall = Math.abs( _v.y - _w.y );
		const rgb = c.faction === 'weaver' ? PRISM[ 2 ] : PRISM[ 0 ];
		holo.box( cx, e.y + 0.02, cz, 0.75, tall + 0.35, flat + 0.45, rgb, 0.75, Math.atan2( _v.x - _w.x, _v.z - _w.z ), 0.85 );
		marks.glitch( cx, cz, 1.15, 0.8, 0.32 );
		light( cx, e.y + 0.8, cz, rgb, 14, 0.9, 9, 1 );

	}

	function ghost( x, y, z, k ) { holo.figure( x, y, z, PRISM[ Math.floor( rng.next() * 3 ) ], 0.35 + 0.2 * k, 1.85, 0.9 ); }

	/** Afterimages and threads between two points of the dash. */
	function trail( x0, z0, x1, z1, y ) {

		const d = Math.hypot( x1 - x0, z1 - z0 ), n = Math.min( 6, Math.max( 1, Math.round( d / 1.15 ) ) );
		const vx = ( x1 - x0 ) / d, vz = ( z1 - z0 ) / d;
		for ( let i = 0; i < n; i ++ ) {

			const t = i / n, x = x0 + ( x1 - x0 ) * t, z = z0 + ( z1 - z0 ) * t;
			ghost( x, y, z, t );
			P( 'thread', x, y + rand( 0.3, 1.5 ), z, opt( 2, vx * 2.2, 0, vz * 2.2, 0.5, 0.8 ) );
			P( 'shard', x, y + rand( 0.3, 1.5 ), z, opt( 4, vx * 1.6, 0, vz * 1.6, 0.6, 0.8 ) );

		}

		// the strands of the body, from the feet to the head, stay stretched along the way
		for ( let i = 0; i < 3; i ++ ) { const h = y + 0.45 + i * 0.5; beams.thread( x0, h, z0, x1, h, z1, PRISM[ i ], 0.7, 0.38 ); }
		if ( game.qualityName !== 'low' ) for ( let i = 0; i < 11; i ++ ) {

			const h = y + 0.12 + i * 0.16, w = ( i < 5 ? 0.13 : i < 9 ? 0.24 : 0.07 ) * ( i & 1 ? 1 : - 1 ), ox = vz * w, oz = - vx * w, now = FX.time.value;
			trails.piece( x0 + ox, h, z0 + oz, now, x1 + ox, h, z1 + oz, now + 0.12, PRISM[ i % 3 ], 0.95, 0.011, 0.75, i * 2.3 );

		}

	}

	function onAbility( e ) {

		const p = game.player;
		if ( e.id === 'dash' ) {

			// dash.x/z hold the last place before the blink; the way is drawn once the body has moved (see fixedUpdate)
			dash.t = 0.25; // the tear at the start is the glitchBurst() of the abilities module

		} else if ( e.id === 'overclock' ) {

			marks.glitch( p.x, p.z, p.vehicle ? 5 : 3, 0.8, 0.8 );
			P( 'thread', p.x, p.y + 1, p.z, opt( 8, 0, 0.3, 0, 1.6, 0.9, PRISM[ 0 ] ) );

		}

	}

	/** Something daring that worked: a short thread of light where it happened, never more than a blink. */
	function onStyle( e ) {

		const p = game.player, v = p.vehicle, k = 0.4 + 0.6 * Math.min( 1, e.amount ?? 1 ), y = ground( e.x, e.z );
		if ( ! v ) return;
		if ( e.kind === 'drift' ) trails.trace( v, 0.5 + 0.5 * k, 2 );
		else if ( e.kind === 'nearmiss' ) {

			trails.trace( v, 0.3 + 0.2 * k, 0 );
			const l = Math.max( 1, v.velocity ), dx = v.vx / l, dz = v.vz / l;
			for ( let i = 0; i < 2; i ++ ) beams.tracer( e.x - dx * 3, y + 0.5 + i * 0.45, e.z - dz * 3, e.x + dx * 7, y + 0.6 + i * 0.45, e.z + dz * 7, PRISM[ i ], 0.35 * k );
			P( 'shard', e.x, y + 0.8, e.z, opt( 5 * k, v.vx * 0.35, 0.2, v.vz * 0.35, 0.6, 0.7 ) );

		} else if ( e.kind === 'air' ) {

			trails.trace( v, 0.6 * k, 1 );
			marks.glitch( e.x, e.z, 3 + 2 * k, 0.6, 0.45 );
			P( 'thread', e.x, y + 0.3, e.z, opt( 6 * k, 0, 0.4, 0, 1.8, 0.9 ) );

		}

	}

	function onProp( e ) {

		const f = PROP_FX[ e.prop?.kind ];
		if ( ! f ) return;
		const by = e.by, vx = ( by?.vx ?? 0 ) * 0.35, vz = ( by?.vz ?? 0 ) * 0.35, y = ground( e.x, e.z );
		P( 'dust', e.x, y + 0.2, e.z, opt( f.dust ?? 3, vx, 0.3, vz, 1, 1.4 ) );
		P( 'debris', e.x, y + 0.6, e.z, opt( f.n ?? 5, vx, 0.6, vz, 0.7, 0.9, f.color ) );
		if ( f.spark ) P( 'spark', e.x, y + ( f.y ?? 1 ), e.z, opt( f.spark, vx * 0.5, 0, vz * 0.5, 0.6, 1.1 ) );
		if ( f.glass ) P( 'glass', e.x, y + ( f.y ?? 1.3 ), e.z, opt( f.glass, vx * 0.6, 0, vz * 0.6, 0.7, 1.2 ) );
		if ( f.steam ) P( 'smoke', e.x, y + 0.9, e.z, opt( 5, 0, 0.6, 0, 1, 1, 0xd8dce0 ) );
		if ( f.water ) start( 'water', 9, e.x, y, e.z );

	}

	function onPickup( e ) {

		const y = ground( e.x, e.z ) + 0.8;
		const c = { cash: [ 0.5, 1.5, 0.6 ], health: [ 1.5, 0.4, 0.4 ], armor: [ 0.4, 0.8, 1.6 ], ammo: [ 1.5, 1, 0.35 ] }[ e.kind ];
		if ( ! c ) return; // glitch shards get a glitchBurst() from the pickups module
		P( 'glow', e.x, y, e.z, opt( 1, 0, 0, 0, 1, 1.8, c ) );
		P( 'ember', e.x, y, e.z, opt( 10, 0, 0.8, 0, 1.2, 1.1, c ) );

	}

	function onFootstep( e ) {

		if ( game.world.env.weather.wet < 0.5 || camDist( e.x, 1, e.z ) > 25 ) return;
		P( 'splash', e.x, ground( e.x, e.z ) + 0.03, e.z, opt( e.running ? 4 : 1, 0, 0, 0, 0.55, 0.7 ) );

	}

	return {

		explosion, tracer, glitchBurst,
		/** Tears a seam open, see seams.js; the same as the event 'seam:open'. */
		openSeam,
		get seams() { return seams; }, get trails() { return trails; }, get air() { return air; },
		/** World marker, see markers.js: spec = { x, z, y?, radius = 2.5, color = '#ffd24a', kind: 'ring' | 'beam' | 'arrow' } or null. */
		setMarker( key, spec ) { markers?.set( key, spec ); },
		/** Impact response for scripted use: hit as in 'weapon:fire'. */
		impact( hit, dx = 0, dy = 0, dz = 1 ) { impact( hit, _v.set( dx, dy, dz ), 1, 'other' ); },
		scorch( x, z, radius ) { marks.scorch( x, z, radius ); },
		light,
		/** Thin warning thread between a Weaver that takes aim and its target; stays for `life` seconds. */
		aimThread( x0, y0, z0, x1, y1, z1, strength = 0.4, life = 0.2 ) { beams.thread( x0, y0, z0, x1, y1, z1, SHOT.weaver, strength, life ); },
		/** Rate limit for large flashes, see flash-guard.js. */
		flashes,
		get markerCount() { return markers.count; },
		/** True until everything was drawn once after start-up or a quality change (one instance each), so that no shader compiles during play. */
		get warming() { return draws < 2; },
		/** The render target changed its format: draw everything once more. */
		rewarm() { draws = 0; },

		init() {

			const { scene, fxLights } = game.render, on = ( n, f ) => game.events.on( n, f );
			marks = createGroundMarks( game ); beams = createBeams(); holo = createHolo(); markers = createMarkers( game );
			seams = createSeams( game ); trails = createTrails( game ); air = createAirLights( game );
			air.init();
			scene.add( marks.mesh, beams.mesh, holo.mesh, markers.mesh, seams.mesh, trails.mesh );
			marks.setQuality( game.qualityName ); trails.setQuality( game.qualityName );
			marks.mesh.onAfterRender = () => { draws ++; };
			for ( const l of fxLights ) lamps.push( { light: l, t: 1, life: 0, peak: 0, priority: 0 } );
			rings.push( marks, beams, holo, markers, seams, trails );
			cars = createVehicleFx( game, { P, opt, marks, light, camDist, ground } );

			on( 'weapon:fire', onFire );
			// Combat shakes the camera itself for its blasts
			on( 'explosion', ( e ) => { explosion( e.x, e.y ?? 0.5, e.z, e.radius, false ); cars.blast( e ); } );
			on( 'character:derez', onDerez );
			on( 'ability:start', onAbility );
			on( 'ability:end', ( e ) => { if ( e.id !== 'dash' || e.x === undefined ) return; P( 'shard', e.x, e.y, e.z, opt( 9, 0, 0.2, 0, 0.8, 0.8 ) ); marks.glitch( e.x, e.z, 1.2, 0.5, 0.6 ); } );
			on( 'prop:broken', onProp );
			on( 'seam:open', openSeam );
			on( 'player:style', onStyle );
			on( 'pickup:collect', onPickup );
			on( 'character:footstep', onFootstep );
			on( 'vehicle:hitCharacter', ( e ) => { if ( e.speed > 3 ) P( 'shard', e.x, 0.9, e.z, opt( Math.min( 14, 3 + e.speed ), e.vehicle.vx * 0.3, 0.6, e.vehicle.vz * 0.3, 0.8, 0.9 ) ); } );
			on( 'mission:end', ( e ) => { if ( e.result === 'pass' ) { const p = game.player; P( 'thread', p.x, p.y + 1.2, p.z, opt( 14, 0, 0.8, 0, 2, 1.1, PRISM[ 2 ] ) ); marks.glitch( p.x, p.z, 4, 1.1, 0.7 ); } } );
			on( 'quality:change', ( e ) => { marks.setQuality( e.name ); trails.setQuality( e.name ); draws = 0; } );

		},

		fixedUpdate( dt ) {

			const p = game.player;
			if ( ! p.character ) return;
			if ( dash.t > 0 && ! p.vehicle ) {

				// covers both an instant blink and a dash that takes a few steps
				const d = Math.hypot( p.x - dash.x, p.z - dash.z );
				dash.t -= dt;
				if ( d > 1.1 && d < 14 ) { trail( dash.x, dash.z, p.x, p.z, p.y ); dash.x = p.x; dash.z = p.z; }

			}

			if ( dash.t <= 0 ) { dash.x = p.x; dash.y = p.y; dash.z = p.z; }

		},

		update( dt ) {

			const { env } = game.world;
			FX.time.value += dt;
			if ( FX.time.value > REBASE ) {

				FX.time.value -= REBASE; last.boom -= REBASE;
				blast.t = 1;
				for ( const s of [ marks.ring, beams.ring, holo.ring, seams, trails, markers, game.systems.particles, game.systems.weather ] ) s.shiftTime( REBASE );

			}

			updateFxLight( env );
			U.steady.value = calmFlashes( game ) ? 1 : 0;
			if ( dt > 0 ) {

				for ( const e of emitters ) if ( e.type !== null ) runEmitter( e, dt );
				cars.update( dt );
				trails.update( dt, U.stretch.value );

			}

			const warm = draws < 2;
			air.update( dt, warm );
			runSeams( dt );
			updateLights( dt );
			markers.update();
			for ( let i = 0; i < rings.length; i ++ ) { const s = rings[ i ]; s.ring.flush(); s.ring.show( s.mesh, warm ); }

		},

		reset() {

			for ( const e of emitters ) { e.type = null; e.ch = null; }
			for ( const l of lamps ) { l.t = 1; l.life = 0; l.light.intensity = 0; }
			marks.ring.clear(); beams.ring.clear(); holo.ring.clear(); markers.reset(); cars.reset(); seams.reset(); trails.reset(); air.reset();
			hold.k = 0; blast.t = 1; blast.life = 0;
			dash.t = 0; last.boom = - 9;

		},

		dispose() { for ( const s of rings ) { s.mesh.removeFromParent(); s.mesh.geometry.dispose(); s.mesh.material.dispose(); } air?.dispose(); }

	};

}
