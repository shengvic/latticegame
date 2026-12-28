import { RenderPipeline, Vector2, Vector3, UnsignedByteType, ACESFilmicToneMapping, SRGBColorSpace } from 'three/webgpu';
import { uniform, texture, Fn, If, screenUV, screenSize, renderOutput, vec2, vec3, vec4, float, floor, fract, sin, abs, atan, exp, max, min, mix, step, smoothstep, dot, luminance, interleavedGradientNoise, screenCoordinate } from 'three/tsl';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { rand3, valueNoise, TEAL, MAGENTA, GOLD, U } from '../world/tsl/common.js';
import { createSceneTarget, createOcclusion, createBloom, createShafts, ScreenPass, updateView, metres, depthAt, grainAt } from './post-passes.js';
import { calmFlashes, follow } from './flash-guard.js';

const NAMES = [ 'glitch', 'overclock', 'hurt', 'flash' ];
/** Decay of pulses, 1/s. */
const DECAY = { glitch: 3.2, overclock: 3, hurt: 2.4, flash: 5 };
/** Highest strength while flashes are reduced; 'flash' at 0.15 brightens the picture by less than a tenth. */
const CALM = { glitch: 0.4, overclock: 1, hurt: 0.5, flash: 0.15 };
/** New tear patterns per second: [ narrow bands and blocks, wide bands ], as designed and with reduced flashing. */
const TICKS = [ 13, 5 ], CALM_TICKS = [ 1, 1 ];

/**
 * What each preset pays for. ao / shafts / blur: samples of ambient occlusion, sun shafts and depth of field; levels and fine: see
 * createBloom(); sharpen: strength, 0 leaves the four extra reads out of the shader.
 */
const POST = {
	medium: { ao: 6, shafts: 10, levels: 5, fine: false, blur: 10, sharpen: 0 },
	high: { ao: 10, shafts: 16, levels: 6, fine: true, blur: 18, sharpen: 0.22 },
	ultra: { ao: 16, shafts: 22, levels: 6, fine: true, blur: 24, sharpen: 0.22 }
};

/**
 * Scene (HDR + depth) -> occlusion -> bloom -> sun shafts -> one final pass that does everything else: tears, colour split, streaks,
 * depth of field, occlusion, glow, thread outlines, grading, lens; tone mapping follows. The passes are in post-passes.js.
 *
 * Every driven effect is the maximum of three sources: what the state of the game causes, short pulses that decay by themselves, and a
 * value held by set() for scripted scenes. With `quality.postfx` off there is no pipeline and all of it is inert.
 *
 * `features` are the switches for the dear parts; toggle( name, on ) flips one while the game runs. In the order in which a slow machine
 * should lose them: shafts, sharpen, ao, msaa (falls back to FXAA). Only `msaa` rebuilds the pipeline; the others act in the next frame.
 */
export function createPostfx( game ) {

	const u = {
		glitch: uniform( 0 ), overclock: uniform( 0 ), hurt: uniform( 0 ), flash: uniform( 0 ), time: uniform( 0 ), tick: uniform( 0 ), slow: uniform( 0 ), tear: uniform( 1 ),
		day: uniform( 1 ), dusk: uniform( 0 ), night: uniform( 0 ), rain: uniform( 0 ), glow: uniform( 0.3 ), ao: uniform( 1 ), shafts: uniform( 0 ), sharpen: uniform( 0 ), grain: uniform( 0 ),
		/** Speed streaks: strength, vanishing point, the vehicle on screen (centre, radii) and its far end in metres. */
		speed: uniform( 0 ), vanish: uniform( new Vector2( 0.5, 0.5 ) ), car: uniform( new Vector2( 0.5, 0.6 ) ), carSize: uniform( new Vector2( 0.1, 0.1 ) ), carFar: uniform( 8 ),
		/** Depth of field: strength 0..1, distance that is sharp, least blur everywhere. */
		blur: uniform( 0 ), focus: uniform( 10 ), soft: uniform( 0 ),
		/** The open seam nearest to the view bends the picture around itself: centre, height on screen, strength. */
		seam: uniform( new Vector2( 0.5, 0.5 ) ), seamSize: uniform( 0.2 ), seamPull: uniform( 0 )
	};
	const held = { glitch: 0, overclock: 0, hurt: 0, flash: 0 }, pulse = { glitch: 0, overclock: 0, hurt: 0, flash: 0 };
	const features = { ao: true, shafts: true, sharpen: true, msaa: true };
	const moment = { t: 0, dur: 0, amount: 0 }, seam = { x: 0, y: 0, z: 0, k: 0 };
	let chain = null, over = 0, overTarget = 0, lost = 0, speed = 0;

	function build() {

		chain = null;
		if ( ! game.quality.postfx ) { for ( const n of NAMES ) u[ n ].value = pulse[ n ] = 0; game.render.setPipeline( null ); return; }
		const { renderer, scene, camera } = game.render, cfg = POST[ game.qualityName ] ?? POST.high;
		const msaa = game.quality.antialias && features.msaa;
		const target = createSceneTarget( msaa ? 4 : 0 ), color = texture( target.texture ), depth = texture( target.depthTexture );
		const ao = createOcclusion( depth, cfg.ao ), bloom = createBloom( color, cfg.levels, cfg.fine ), shafts = createShafts( depth, cfg.shafts );
		const output = createOutput( u, { color, depth, ao: texture( ao.texture ), aoTexel: ao.texel, glow: texture( bloom.texture ), shafts: texture( shafts.texture ) }, cfg );

		const pipeline = new RenderPipeline( renderer );
		let ldr = null;
		if ( msaa ) pipeline.outputNode = output; else {

			// no multisampling: finish the picture into 8 bits first, then smooth its edges
			ldr = new ScreenPass( 'post_final', 1, renderOutput( output, ACESFilmicToneMapping, SRGBColorSpace ), { type: UnsignedByteType } );
			pipeline.outputColorTransform = false;
			pipeline.outputNode = fxaa( texture( ldr.texture ) );

		}

		const size = new Vector2();
		let w = 0, h = 0;
		const fit = () => {

			renderer.getDrawingBufferSize( size );
			if ( size.x === w && size.y === h ) return;
			w = size.x; h = size.y;
			target.setSize( w, h );
			ao.setSize( w, h ); bloom.setSize( w, h ); shafts.setSize( w, h ); ldr?.setSize( w, h );

		};
		chain = { ao, bloom, shafts, msaa };
		game.render.setPipeline( {

			render() {

				fit();
				updateView( camera );
				renderer.setRenderTarget( target );
				renderer.render( scene, camera );
				if ( u.ao.value > 0 ) ao.render( renderer );
				bloom.render( renderer );
				if ( u.shafts.value > 0 ) shafts.render( renderer );
				ldr?.render( renderer );
				renderer.setRenderTarget( null );
				pipeline.render();

			},
			/** Scene shaders for the target of this pass, used behind the loading screen. */
			async compileAsync() {

				fit();
				renderer.setRenderTarget( target );
				const done = renderer.compileAsync( scene, camera );
				renderer.setRenderTarget( null );
				await done;
				// the passes that are off right now must not compile in the middle of a chase
				updateView( camera );
				ao.render( renderer ); shafts.render( renderer );
				renderer.setRenderTarget( null );

			},
			dispose() { pipeline.dispose(); target.dispose(); target.depthTexture.dispose(); ao.dispose(); bloom.dispose(); shafts.dispose(); ldr?.dispose(); }

		} );

	}

	/** Steady part caused by the state of the game. */
	function driven( name ) {

		const c = game.player.character;
		if ( name === 'glitch' ) return lost > 0 ? 0.55 : 0;
		if ( name === 'overclock' ) return over;
		if ( name === 'hurt' && c && ! c.dead ) { const h = c.health / c.maxHealth; return h < 0.35 ? ( 0.35 - h ) / 0.35 * ( 0.4 + 0.12 * Math.sin( u.time.value * 5 ) ) : 0; }
		return 0;

	}

	/** Sun shafts: where the sun stands on the picture and how much of it gets through. */
	function driveShafts( env, camera ) {

		const sun = U.sunDir.value;
		let k = 0;
		if ( features.shafts && sun.y > - 0.06 ) {

			_v.copy( camera.position ).addScaledVector( sun, 1000 ).project( camera );
			camera.getWorldDirection( _d );
			const ahead = _d.dot( sun );
			if ( ahead > 0.15 ) {

				chain.shafts.sun.value.set( _v.x * 0.5 + 0.5, 0.5 - _v.y * 0.5 );
				// strongest while the sun is low; gone when it stands high, behind clouds or behind the camera
				const low = 1 - Math.min( 1, Math.max( 0, ( sun.y - 0.22 ) / 0.4 ) );
				k = Math.min( 1, ( ahead - 0.15 ) / 0.35 ) * ( 0.18 + 0.82 * low ) * Math.min( 1, ( sun.y + 0.06 ) / 0.08 ) * Math.max( 0, 1 - env.weather.rain * 1.4 );

			}

		}

		u.shafts.value = k < 0.02 ? 0 : k;

	}

	/** Speed: how fast, where the road flows from, and where the vehicle is on the picture (it stays sharp). */
	function driveSpeed( camera, rawDt ) {

		const v = game.player.vehicle;
		let want = 0;
		if ( v && game.state === 'playing' && ! game.camera.override ) {

			const s = v.velocity;
			want = Math.min( 1, Math.max( 0, ( s - 16 ) / 30 ) );
			if ( want > 0 || speed > 0.01 ) {

				const r = v.render, size = v.def.size, inv = 1 / Math.max( s, 1 );
				_v.set( camera.position.x + v.vx * inv * 200, camera.position.y, camera.position.z + v.vz * inv * 200 );
				_v.project( camera );
				// looking sideways or back there is no point ahead to stream from
				camera.getWorldDirection( _d );
				if ( ( _d.x * v.vx + _d.z * v.vz ) * inv < 0.35 ) want = 0; else u.vanish.value.set( _v.x * 0.5 + 0.5, 0.5 - _v.y * 0.5 );
				_v.set( r.x, r.y + size[ 2 ] * 0.5, r.z );
				const d = Math.max( 1.5, _v.distanceTo( camera.position ) ), t = Math.tan( camera.fov * Math.PI / 360 ) * d * 2;
				_v.project( camera );
				u.car.value.set( _v.x * 0.5 + 0.5, 0.5 - _v.y * 0.5 );
				u.carSize.value.set( ( size[ 1 ] * 0.62 + 0.25 ) / t / camera.aspect, ( size[ 2 ] * 0.62 + 0.3 ) / t );
				u.carFar.value = d + size[ 0 ] * 0.6;

			}

		}

		speed += ( want - speed ) * ( 1 - Math.exp( - 4 * rawDt ) );
		u.speed.value = speed < 0.01 ? 0 : speed * ( game.settings.cameraShake > 0 ? 1 : 0.5 );

	}

	/** Depth of field: only while nobody is playing, and for a moment when a mission ends. */
	function driveBlur( camera, rawDt ) {

		let want = 0, soft = 0, focus = u.focus.value;
		if ( game.state === 'menu' ) { want = 0.55; focus = camera.position.length(); } // the tower stands at the origin
		else if ( game.state === 'paused' ) { want = 1; soft = 0.55; } else if ( moment.t < moment.dur ) {

			moment.t += rawDt;
			const p = game.player;
			_v.set( p.x, p.y + 1, p.z );
			focus = _v.distanceTo( camera.position );
			want = moment.amount * Math.min( 1, moment.t / 0.4, Math.max( 0, moment.dur - moment.t ) / 0.7 );

		}

		const k = 1 - Math.exp( - 7 * rawDt );
		u.blur.value += ( want - u.blur.value ) * k; u.soft.value += ( soft - u.soft.value ) * k;
		if ( want === 0 && u.blur.value < 0.01 ) u.blur.value = 0;
		u.focus.value = focus;

	}

	/** The picture bends towards the seam that effects.js names, if it is in view. */
	function driveSeam( camera ) {

		let k = 0;
		if ( seam.k > 0 ) {

			_v.set( seam.x, seam.y, seam.z );
			const d = _v.distanceTo( camera.position );
			camera.getWorldDirection( _d );
			_v.sub( camera.position );
			if ( _d.dot( _v ) > 0.5 && d < 70 ) {

				_v.add( camera.position ).project( camera );
				u.seam.value.set( _v.x * 0.5 + 0.5, 0.5 - _v.y * 0.5 );
				u.seamSize.value = Math.min( 0.6, 1.5 / ( d * Math.tan( camera.fov * Math.PI / 360 ) ) );
				k = seam.k * Math.min( 1, ( 70 - d ) / 25 );

			}

		}

		u.seamPull.value = k;

	}

	return {

		features,
		/** Switches one of `features` while the game runs. */
		toggle( name, on ) { if ( ! ( name in features ) || features[ name ] === on ) return; features[ name ] = on; if ( name === 'msaa' && chain && game.quality.antialias ) { build(); game.systems.effects.rewarm(); } },

		/**
		 * Holds a screen effect at 0..1 until it is set again: 'glitch' | 'overclock' | 'hurt' | 'flash'. Gameplay sources may still push it
		 * higher. Released by a new game. No-op without post-processing.
		 */
		set( name, value ) { if ( name in held && game.quality.postfx ) held[ name ] = Math.max( 0, Math.min( 1, value ) ); },

		/** One hit that fades by itself. */
		pulse( name, value ) { if ( name in pulse && game.quality.postfx ) pulse[ name ] = Math.max( pulse[ name ], Math.min( 1, value ) ); },

		/** Current strength of an effect as drawn; also 'speed', 'blur', 'shafts', 'ao' and 'seamPull'. */
		get( name ) { return typeof u[ name ]?.value === 'number' ? u[ name ].value : 0; },
		/** False when the preset renders without a pipeline. */
		get active() { return chain !== null; },
		/** Softens everything but the player for a moment. */
		dwell( seconds = 2.4, amount = 0.6 ) { moment.t = 0; moment.dur = seconds; moment.amount = amount; },
		/** Bends the picture around a point of the world, strength 0..1 (called every frame by effects.js while a seam is open). */
		bend( x, y, z, k ) { seam.x = x; seam.y = y; seam.z = z; seam.k = k; },

		init() {

			const on = ( n, f ) => game.events.on( n, f ), self = this;
			build();
			on( 'quality:change', build );
			on( 'character:damage', ( e ) => { if ( e.character === game.player.character ) { self.pulse( 'hurt', 0.35 + e.amount / 60 ); self.pulse( 'glitch', Math.min( 0.3, e.amount / 110 ) ); } } );
			on( 'ability:start', ( e ) => { if ( e.id === 'overclock' ) { overTarget = 1; self.pulse( 'flash', 0.12 ); } else if ( e.id === 'dash' ) self.pulse( 'glitch', 0.2 ); } );
			on( 'ability:end', ( e ) => { if ( e.id === 'overclock' ) { overTarget = 0; self.pulse( 'glitch', 0.16 ); } } );
			// one clear tear when the level rises; between the steps the weave itself shows (U.weave), nothing tears at random
			on( 'trace:change', ( e ) => { if ( e.level > e.previous ) self.pulse( 'glitch', 0.25 + e.level * 0.09 ); } );
			on( 'player:wasted', () => { lost = 4; self.pulse( 'glitch', 1 ); self.dwell( 4, 0.9 ); } );
			on( 'player:caught', () => { self.pulse( 'glitch', 0.8 ); self.dwell( 3, 0.9 ); } );
			on( 'mission:end', () => self.dwell() );
			on( 'player:spawn', ( e ) => { lost = 0; if ( e.reason === 'wasted' || e.reason === 'caught' ) { moment.dur = 0; self.pulse( 'glitch', 0.7 ); } } );

		},

		update( dt, rawDt = dt ) {

			if ( ! chain ) return;
			const env = game.world.env, night = env.night, playing = game.state === 'playing', camera = game.render.camera, rain = env.weather.rain, wet = env.weather.wet;
			// dark streets and moist air carry the glow, daylight keeps only what is really bright
			u.glow.value = 0.05 + 0.18 * night + 0.05 * rain;
			chain.bloom.threshold.value = 1.15 - 0.45 * night; chain.bloom.knee.value = 0.35 + 0.1 * night;
			chain.bloom.spread.value = 0.72 + 0.2 * Math.min( 1, night * 0.6 + rain * 0.4 );
			u.night.value = night; u.dusk.value = 4 * night * ( 1 - night ) * ( 1 - rain ); u.day.value = 1 - night; u.rain.value = Math.max( rain, wet * 0.4 );
			u.ao.value = features.ao ? 1 : 0;
			u.sharpen.value = features.sharpen ? 1 : 0;
			u.grain.value = 0.024 + 0.018 * night;
			// real time: screen effects do not slow down with Overclock
			if ( playing ) u.time.value = ( u.time.value + rawDt ) % 600;
			lost = Math.max( 0, lost - rawDt );
			over += ( overTarget - over ) * ( 1 - Math.exp( - 9 * rawDt ) );

			// players who switched the camera shake off get calmer tears as well
			const calm = game.settings.cameraShake > 0 ? 1 : 0.4, soft = calmFlashes( game );
			for ( let i = 0; i < NAMES.length; i ++ ) {

				const n = NAMES[ i ];
				if ( playing ) pulse[ n ] = pulse[ n ] < 0.004 ? 0 : pulse[ n ] * Math.exp( - DECAY[ n ] * rawDt );
				const v = Math.max( held[ n ], pulse[ n ], driven( n ) );
				const want = n === 'glitch' ? v * calm : v;
				u[ n ].value = ! playing ? 0 : ! soft ? want : n === 'overclock' ? follow( u[ n ].value, want, rawDt, 1.5, 1.5 ) : follow( u[ n ].value, Math.min( want, CALM[ n ] ), rawDt ); // menus stay readable

			}

			// tears jump to new places; with reduced flashing they swell and fade once per second instead
			const time = u.time.value, ticks = soft ? CALM_TICKS : TICKS;
			u.tick.value = Math.floor( time * ticks[ 0 ] ) % 97; u.slow.value = Math.floor( time * ticks[ 1 ] ) % 89;
			u.tear.value = soft ? Math.sin( Math.PI * ( time * ticks[ 0 ] % 1 ) ) ** 2 : 1;
			U.glitch.value = u.glitch.value;

			driveShafts( env, camera ); driveSpeed( camera, rawDt ); driveBlur( camera, rawDt ); driveSeam( camera );

		},

		reset() { for ( const n of NAMES ) held[ n ] = pulse[ n ] = u[ n ].value = 0; over = overTarget = lost = speed = 0; u.speed.value = u.blur.value = u.soft.value = u.seamPull.value = 0; moment.dur = 0; seam.k = 0; },
		dispose() { game.render.setPipeline( null ); chain = null; }

	};

}

const _v = new Vector3(), _d = new Vector3();

/**
 * The final pass. Reads per pixel: 3 of the scene, 1 depth, 4 occlusion, 1 glow, plus 4 with sharpening. Only while they are on:
 * streaks 14, depth of field 1 per sample, shafts 4, thread outlines 8.
 */
function createOutput( u, src, cfg ) {

	const picture = ( q ) => src.color.sample( q ).level( 0 ).rgb;
	const distance = ( q ) => metres( depthAt( src.depth, q ) );
	const inside = ( q ) => q.clamp( 0.001, 0.999 );

	return Fn( () => {

		const q = screenUV.toVar(), px = vec2( 1 ).div( screenSize ).toVar(), aspect = screenSize.x.div( screenSize.y );
		const g = u.glitch, torn = g.mul( u.tear ).toVar(), over = u.overclock, hurt = u.hurt;
		const c0 = q.sub( 0.5 ).toVar(), r2 = dot( c0, c0 ).toVar(); // 0 centre .. 0.5 corner
		const tick = u.tick, slow = u.slow;

		// --- an open seam pulls the picture towards itself, strongest at its rim
		If( u.seamPull.greaterThan( 0.005 ), () => {

			const d = q.sub( u.seam ).div( vec2( u.seamSize.mul( 0.55 ).div( aspect ), u.seamSize ) ).toVar(), r = d.length().toVar();
			const swirl = sin( r.mul( 9 ).sub( u.time.mul( 3 ) ) ).mul( 0.25 ).add( 1 );
			q.addAssign( q.sub( u.seam ).mul( exp( r.mul( r ).mul( - 1.1 ) ) ).mul( r.min( 1 ) ).mul( swirl ).mul( u.seamPull ).mul( 0.34 ) );

		} );

		// --- tears: wide and narrow bands jump sideways for a few frames; thresholds move with the strength
		const jump = float( 0 ).toVar(), tearA = float( 0 ).toVar(), wide = float( 0 ).toVar();
		If( torn.greaterThan( 0.001 ), () => {

			wide.assign( floor( q.y.mul( 15 ).add( rand3( slow, float( 1 ), float( 1 ) ).mul( 5 ) ) ) );
			const fine = floor( q.y.mul( 84 ) );
			tearA.assign( step( float( 1 ).sub( torn.mul( 0.42 ) ), rand3( wide, slow, tick ) ) );
			const tearB = step( float( 1 ).sub( torn.mul( 0.22 ) ), rand3( fine, tick, float( 5 ) ) );
			jump.assign( tearA.mul( rand3( wide, tick, float( 9 ) ).sub( 0.5 ) ).mul( 0.11 ).add( tearB.mul( rand3( fine, tick, float( 11 ) ).sub( 0.5 ) ).mul( 0.05 ) ).mul( torn.mul( 0.8 ).add( 0.2 ) ) );
			q.x.assign( q.x.add( jump ).clamp( 0.001, 0.999 ) );

		} );

		// --- colour split into the motif pair magenta / teal: a trace of it at the borders of the lens, more while time is stretched,
		// sideways in a glitch
		const radial = c0.mul( r2 ).mul( over.mul( 0.02 ).add( hurt.mul( 0.016 ) ).add( 0.0045 ) );
		const off = vec2( g.mul( 0.0042 ).add( abs( jump ).mul( 0.22 ) ), 0 ).add( radial ).toVar();
		const mid = picture( q ).toVar(), a = picture( inside( q.add( off ) ) ).toVar(), b = picture( inside( q.sub( off ) ) ).toVar();
		const col = vec3( a.r, mid.g, b.b ).toVar();

		if ( cfg.sharpen > 0 ) If( u.sharpen.greaterThan( 0 ), () => {

			const n = picture( q.sub( vec2( 0, px.y ) ) ).toVar(), s = picture( q.add( vec2( 0, px.y ) ) ).toVar(), w = picture( q.sub( vec2( px.x, 0 ) ) ).toVar(), e = picture( q.add( vec2( px.x, 0 ) ) ).toVar();
			const lo = min( mid, min( min( n, s ), min( w, e ) ) ), hi = max( mid, max( max( n, s ), max( w, e ) ) );
			// limited to what is there already: no halos around lamps and signs
			const more = mid.mul( 4 ).sub( n ).sub( s ).sub( w ).sub( e ).mul( over.mul( 0.3 ).add( cfg.sharpen ) );
			col.addAssign( mid.add( more ).clamp( lo, hi ).sub( mid ).mul( 0.8 ).add( more.clamp( - 0.06, 0.06 ).mul( 0.35 ) ) );
			col.assign( max( col, 0 ) );

		} );

		const far = distance( q ).toVar();

		// --- streaks: the road flows out of the vanishing point; the vehicle itself is left out, both as pixel and as sample
		If( u.speed.greaterThan( 0 ).or( over.greaterThan( 0.01 ) ), () => {

			const flow = q.sub( u.vanish ).toVar(), reach = flow.length();
			const keep = ( p, d ) => max( smoothstep( u.carFar, u.carFar.mul( 1.35 ).add( 2 ), d ), smoothstep( 0.9, 1.25, p.sub( u.car ).div( u.carSize ).length() ) );
			const speed = u.speed.mul( keep( q, far ) ).mul( smoothstep( 0.1, 0.6, reach ) );
			const amount = flow.mul( speed ).mul( 0.085 ).add( c0.mul( r2 ).mul( over ).mul( 0.05 ) ).toVar();
			const sum = col.toVar(), weight = float( 1 ).toVar(), jitter = interleavedGradientNoise( screenCoordinate ).sub( 0.5 );
			for ( let i = 1; i <= 7; i ++ ) {

				const p = inside( q.sub( amount.mul( jitter.add( i ).div( 7 ) ) ) ).toVar();
				const w = mix( float( 1 ), keep( p, distance( p ) ), step( 0.001, u.speed ) ).toVar();
				sum.addAssign( min( picture( p ), vec3( 6 ) ).mul( w ) ); weight.addAssign( w );

			}

			col.assign( mix( col, sum.div( weight ), smoothstep( 0, 0.004, amount.length() ) ) );

		} );

		// --- depth of field
		If( u.blur.greaterThan( 0.01 ), () => {

			const spin = interleavedGradientNoise( screenCoordinate ).mul( 6.2832 );
			const coc = max( abs( float( 1 ).sub( u.focus.div( far ) ) ).mul( 0.9 ).min( 1 ), u.soft ).mul( u.blur ).toVar();
			const sum = col.toVar(), weight = float( 1 ).toVar();
			for ( let i = 0; i < cfg.blur; i ++ ) {

				const r = Math.sqrt( ( i + 0.5 ) / cfg.blur ), t = spin.add( i * 2.39996 );
				const s = min( picture( inside( q.add( vec2( t.cos().div( aspect ), t.sin() ).mul( r * 0.0135 ).mul( coc ) ) ) ), vec3( 5 ) ).toVar();
				// bright points open into small discs
				const w = luminance( s ).mul( 0.5 ).add( 0.6 ).min( 2.4 ).toVar();
				sum.addAssign( s.mul( w ) ); weight.addAssign( w );

			}

			col.assign( mix( col, sum.div( weight ), smoothstep( 0.02, 0.2, coc ) ) );

		} );

		// --- occlusion: joint upsampling of the half-size result; lamps and signs keep their light, haze covers it
		If( u.ao.greaterThan( 0 ), () => {

			const size = src.aoTexel, s = q.div( size ).sub( 0.5 ).toVar(), f = fract( s ).toVar(), base = floor( s ).add( 0.5 ).mul( size ).toVar();
			const sum = float( 0 ).toVar(), weight = float( 0 ).toVar(), tol = far.mul( 0.04 ).add( 0.05 );
			for ( let k = 0; k < 4; k ++ ) {

				const x = k & 1, y = k >> 1, t = src.ao.sample( base.add( size.mul( vec2( x, y ) ) ) ).level( 0 ).toVar();
				const w = ( x ? f.x : float( 1 ).sub( f.x ) ).mul( y ? f.y : float( 1 ).sub( f.y ) ).add( 0.02 ).mul( exp( abs( t.y.sub( far ) ).div( tol ).negate() ).add( 0.0005 ) ).toVar();
				sum.addAssign( t.x.mul( w ) ); weight.addAssign( w );

			}

			const lit = max( col.r, max( col.g, col.b ) );
			const haze = far.mul( U.fogDensity ), clear = exp( haze.mul( haze ).mul( - 1.6 ) );
			const open = mix( float( 1 ), sum.div( weight ), smoothstep( 1.1, 0.35, lit ).mul( clear ).mul( 0.92 ) ).toVar();
			// light that finds its way into a corner is warm by day and violet at night, never grey
			col.mulAssign( mix( mix( vec3( 0.12, 0.1, 0.13 ), vec3( 0.1, 0.07, 0.17 ), u.night ), vec3( 1 ), open ) );

		} );

		// --- glow of lamps, signs and sky
		const glow = src.glow.sample( q ).level( 0 ).rgb.toVar();
		col.addAssign( glow.mul( u.glow ) );

		// --- shafts of the low sun
		If( u.shafts.greaterThan( 0 ), () => {

			const o = px.mul( 3 ), t = ( x, y ) => src.shafts.sample( q.add( o.mul( vec2( x, y ) ) ) ).level( 0 ).r;
			const s = t( - 1, - 0.4 ).add( t( 0.4, - 1 ) ).add( t( 1, 0.4 ) ).add( t( - 0.4, 1 ) ).mul( 0.25 );
			col.addAssign( U.glow.mul( 0.55 ).add( U.sunColor.mul( 0.4 ) ).mul( s.mul( s ) ).mul( u.shafts ).mul( 0.85 ) );

		} );

		// --- the weave: threads run along the edges of things. 1 / distance is linear on every flat surface, so its second difference is
		// zero there and stands out exactly where a surface ends or folds
		If( U.weave.greaterThan( 0.05 ), () => {

			const inv = ( x, y ) => float( 1 ).div( distance( inside( q.add( px.mul( vec2( x, y ) ) ) ) ) );
			const w = U.weave, m = float( 4 ).div( far );
			const line = max( abs( inv( - 1.3, 0 ).add( inv( 1.3, 0 ) ).add( inv( 0, - 1.3 ) ).add( inv( 0, 1.3 ) ).sub( m ) ), abs( inv( - 1, - 1 ).add( inv( 1, 1 ) ).add( inv( - 1, 1 ) ).add( inv( 1, - 1 ) ).sub( m ) ) ).mul( far );
			const edge = smoothstep( 0.05, 0.3, line ).mul( smoothstep( 1.2, 5, far ) ).mul( smoothstep( 520, 160, far ) );
			// light travels outwards along the threads, slowly
			const run = fract( far.mul( 0.018 ).sub( u.time.mul( 0.22 ) ) ), beat = run.mul( run ).mul( run );
			const hue = valueNoise( vec2( far.mul( 0.06 ), q.x.mul( 5 ).add( q.y.mul( 3 ) ) ) );
			const thread = mix( mix( TEAL, MAGENTA, smoothstep( 0.42, 0.58, hue ) ), GOLD, smoothstep( 0.68, 0.8, hue ) );
			const k = w.mul( w ).mul( beat.mul( 1.5 ).add( 0.35 ) ).mul( edge );
			col.addAssign( thread.mul( k ).mul( mix( float( 0.95 ), float( 0.6 ), u.night ) ) );

		} );

		// --- grading. Shade and light get their own colour for the hour: neutral at noon, gold over violet at dusk, cool rich blacks at
		// night, drained in rain
		const lum = luminance( col ).toVar();
		const shade = smoothstep( 0.32, 0.0, lum ).toVar(), light = smoothstep( 0.2, 1.1, lum ).toVar();
		const cool = mix( mix( vec3( 0.97, 0.99, 1.04 ), vec3( 0.97, 0.965, 1.05 ), u.dusk ), vec3( 0.84, 0.95, 1.16 ), u.night.mul( u.dusk.oneMinus() ) );
		const warm = mix( mix( vec3( 1.035, 1.0, 0.95 ), vec3( 1.2, 1.03, 0.76 ), u.dusk ), vec3( 1.06, 1.0, 0.92 ), u.night.mul( u.dusk.oneMinus() ) );
		col.mulAssign( mix( vec3( 1 ), cool, shade ).mul( mix( vec3( 1 ), warm, light ) ) );
		const top = max( col.r, max( col.g, col.b ) ).toVar(), sat = top.sub( min( col.r, min( col.g, col.b ) ) ).div( top.max( 0.0001 ) ).toVar();
		// colours that carry the motif survive the stretch of time
		const drain = u.rain.mul( 0.14 ).add( hurt.mul( 0.3 ) ).add( over.mul( 0.34 ).mul( smoothstep( 0.6, 0.25, sat ) ) );
		col.assign( mix( vec3( luminance( col ) ), col, float( 1.08 ).sub( u.dusk.mul( 0.13 ) ).sub( drain ) ).max( 0 ) );
		const contrast = u.night.mul( 0.09 ).add( over.mul( 0.04 ) ).add( 1.01 ).sub( u.rain.mul( 0.02 ) );
		col.assign( col.div( 0.2 ).max( 0.00001 ).pow( vec3( contrast ) ).mul( 0.2 ) );

		// Overclock: cold clear light, and at the rim fine threads pulled tight towards the player
		const rad = r2.sqrt().toVar();
		If( over.greaterThan( 0.01 ), () => {

			col.mulAssign( mix( vec3( 1 ), mix( vec3( 1.02, 1.42, 1.66 ), vec3( 1.02, 1.12, 1.18 ), light ), over.mul( 0.85 ) ) );
			const d = c0.div( rad.max( 0.001 ) );
			const strand = valueNoise( d.mul( 38 ).add( vec2( rad.mul( 1.6 ).sub( u.time.mul( 0.16 ) ), 7 ) ) );
			const fine = smoothstep( 0.8, 0.97, strand ).mul( smoothstep( 0.4, 0.72, rad.add( strand.mul( 0.08 ) ) ) );
			col.addAssign( mix( TEAL, GOLD, smoothstep( 0.35, 0.65, valueNoise( d.mul( 5 ) ) ) ).mul( fine ).mul( over ).mul( 0.3 ) );

		} );

		// vignette
		col.mulAssign( float( 1 ).sub( smoothstep( 0.1, 0.62, r2 ).mul( float( 0.2 ).add( u.night.mul( 0.2 ) ).add( over.mul( 0.16 ) ) ) ) );

		// --- glitch dressing: scanlines, torn bands take on a motif colour, single dropped blocks
		If( g.greaterThan( 0.001 ), () => {

			const py = q.y.mul( screenSize.y );
			col.mulAssign( float( 1 ).sub( step( 0.5, fract( py.div( 4 ) ) ).mul( g ).mul( 0.16 ) ) );
			const hue = rand3( wide, slow, float( 2 ) );
			const motif = mix( mix( TEAL, MAGENTA, step( 0.45, hue ) ), GOLD, step( 0.82, hue ) ).toVar();
			col.assign( mix( col, col.mul( 0.72 ).add( motif.mul( lum.mul( 0.5 ).add( 0.05 ) ) ), tearA.mul( 0.28 ) ) );
			const bx = floor( q.x.mul( 58 ) ), by = floor( q.y.mul( 72 ) );
			const block = step( float( 1 ).sub( max( torn.sub( 0.2 ), 0 ).mul( torn ).mul( 0.03 ) ), rand3( bx, by, tick ) ).mul( step( 0.001, torn ) );
			col.addAssign( motif.mul( block ).mul( 0.28 ) );

		} );

		// --- hurt: the picture closes in from the rim and frays into hot threads; the middle, where one aims, stays clear
		If( hurt.greaterThan( 0.004 ), () => {

			const d = c0.div( rad.max( 0.001 ) ), an = atan( c0.y, c0.x );
			const fray = valueNoise( d.mul( 3.4 ).add( vec2( rad.mul( 5 ).sub( u.time.mul( 0.8 ) ), 3 ) ) );
			const rim = smoothstep( float( 0.5 ).sub( hurt.mul( 0.2 ) ), 0.8, rad.add( fray.mul( 0.16 ) ) ).mul( hurt.mul( 1.5 ).min( 1 ) ).toVar();
			const strands = smoothstep( 0.66, 0.95, valueNoise( d.mul( 24 ).add( vec2( rad.mul( 2.4 ).sub( u.time.mul( 1.1 ) ), sin( an.mul( 3 ) ) ) ) ) );
			col.assign( mix( col, col.mul( vec3( 0.8, 0.2, 0.26 ) ).add( vec3( 0.16, 0.008, 0.026 ) ), rim.mul( 0.85 ) ) );
			col.addAssign( mix( MAGENTA, vec3( 1, 0.24, 0.1 ), fray ).mul( strands ).mul( rim ).mul( 0.7 ) );

		} );

		// --- film grain, strongest in the shade; it also hides the steps of dark skies
		col.mulAssign( grainAt( floor( u.time.mul( 24 ) ).mod( 61 ) ).sub( 0.5 ).mul( u.grain ).mul( shade.mul( 1.6 ).add( 1 ) ).add( 1 ) );

		// --- flash
		const f = u.flash;
		col.assign( mix( col, max( col, vec3( 1.7, 1.55, 1.35 ) ), f.mul( f ).mul( 0.7 ) ).mul( f.mul( 0.45 ).add( 1 ) ) );
		return vec4( col, 1 );

	} )();

}
