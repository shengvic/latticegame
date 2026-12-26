import { RenderPipeline } from 'three/webgpu';
import { pass, uniform, Fn, If, screenUV, screenSize, vec2, vec3, vec4, float, floor, fract, sin, abs, atan, max, min, mix, step, smoothstep, dot, luminance } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { rand3, valueNoise, TEAL, MAGENTA, GOLD, U } from '../world/tsl/common.js';
import { rng, rand } from './fx-core.js';
import { calmFlashes, follow } from './flash-guard.js';

const NAMES = [ 'glitch', 'overclock', 'hurt', 'flash' ];
/** Steady glitch amount per TRACE level; bursts come on top. */
const TRACE_BASE = [ 0, 0, 0.012, 0.03, 0.06, 0.1 ];
/** Seconds between bursts per TRACE level. */
const TRACE_PAUSE = [ 0, 0, 14, 9, 6, 4 ];
/** Decay of pulses, 1/s. */
const DECAY = { glitch: 3.2, overclock: 3, hurt: 2.4, flash: 5 };
/** Highest strength while flashes are reduced; 'flash' at 0.15 brightens the picture by less than a tenth. */
const CALM = { glitch: 0.4, overclock: 1, hurt: 0.5, flash: 0.15 };
/** New tear patterns per second: [ narrow bands and blocks, wide bands ], as designed and with reduced flashing. */
const TICKS = [ 13, 5 ], CALM_TICKS = [ 1, 1 ];

/**
 * Scene pass -> bloom -> tears and colour split -> grading -> vignette -> hurt / flash; tone mapping follows in RenderPipeline.
 *
 * Every driven effect is the maximum of three sources: what gameplay events cause (TRACE, health, Overclock), short pulses that decay by
 * themselves, and a value held by set() for scripted scenes. With `quality.postfx` off there is no pipeline and all of it is inert.
 */
export function createPostfx( game ) {

	const u = { glitch: uniform( 0 ), overclock: uniform( 0 ), hurt: uniform( 0 ), flash: uniform( 0 ), time: uniform( 0 ), tick: uniform( 0 ), slow: uniform( 0 ), tear: uniform( 1 ), dusk: uniform( 0 ), night: uniform( 0 ) };
	const held = { glitch: 0, overclock: 0, hurt: 0, flash: 0 }, pulse = { glitch: 0, overclock: 0, hurt: 0, flash: 0 };
	let bloomNode = null, over = 0, overTarget = 0, burstIn = 5, lost = 0;

	function build() {

		bloomNode = null;
		if ( ! game.quality.postfx ) { for ( const n of NAMES ) u[ n ].value = pulse[ n ] = 0; game.render.setPipeline( null ); return; }
		const pipeline = new RenderPipeline( game.render.renderer );
		const scenePass = pass( game.render.scene, game.render.camera, { samples: game.quality.antialias ? 4 : 0 } );
		const color = scenePass.getTextureNode( 'output' );
		const glow = bloomNode = bloom( color, 0.32, 0.5, 1.0 );
		pipeline.outputNode = createOutput( u, color, glow.getTextureNode() );
		game.render.setPipeline( {
			render() { pipeline.render(); },
			/** Scene shaders for the target of this pass, used behind the loading screen. */
			compileAsync() { return scenePass.compileAsync( game.render.renderer ); },
			dispose() { pipeline.dispose(); scenePass.dispose(); glow.dispose(); }
		} );

	}

	/** Steady part caused by the state of the game. */
	function driven( name ) {

		const c = game.player.character;
		if ( name === 'glitch' ) return Math.max( TRACE_BASE[ game.systems.trace.level ?? 0 ] ?? 0, lost > 0 ? 0.55 : 0 );
		if ( name === 'overclock' ) return over;
		if ( name === 'hurt' && c && ! c.dead ) { const h = c.health / c.maxHealth; return h < 0.35 ? ( 0.35 - h ) / 0.35 * ( 0.4 + 0.12 * Math.sin( u.time.value * 5 ) ) : 0; }
		return 0;

	}

	return {

		/**
		 * Holds a screen effect at 0..1 until it is set again: 'glitch' | 'overclock' | 'hurt' | 'flash'. Gameplay sources may still push it
		 * higher. Released by a new game. No-op without post-processing.
		 */
		set( name, value ) { if ( name in held && game.quality.postfx ) held[ name ] = Math.max( 0, Math.min( 1, value ) ); },

		/** One hit that fades by itself. */
		pulse( name, value ) { if ( name in pulse && game.quality.postfx ) pulse[ name ] = Math.max( pulse[ name ], Math.min( 1, value ) ); },

		/** Current strength of an effect as drawn. */
		get( name ) { return u[ name ]?.value ?? 0; },
		/** False when the preset renders without a pipeline. */
		get active() { return bloomNode !== null; },

		init() {

			const on = ( n, f ) => game.events.on( n, f ), self = this;
			build();
			on( 'quality:change', build );
			on( 'character:damage', ( e ) => { if ( e.character === game.player.character ) { self.pulse( 'hurt', 0.35 + e.amount / 60 ); self.pulse( 'glitch', Math.min( 0.35, e.amount / 90 ) ); } } );
			on( 'ability:start', ( e ) => { if ( e.id === 'overclock' ) { overTarget = 1; self.pulse( 'flash', 0.12 ); } else if ( e.id === 'dash' ) self.pulse( 'glitch', 0.24 ); } );
			on( 'ability:end', ( e ) => { if ( e.id === 'overclock' ) { overTarget = 0; self.pulse( 'glitch', 0.25 ); } } );
			on( 'trace:change', ( e ) => { if ( e.level > e.previous ) { self.pulse( 'glitch', 0.25 + e.level * 0.09 ); burstIn = rand( 3, 6 ); } } );
			on( 'player:wasted', () => { lost = 4; self.pulse( 'glitch', 1 ); } );
			on( 'player:caught', () => { self.pulse( 'glitch', 0.8 ); } );
			on( 'player:spawn', ( e ) => { lost = 0; if ( e.reason === 'wasted' || e.reason === 'caught' ) self.pulse( 'glitch', 0.7 ); } );

		},

		update( dt, rawDt = dt ) {

			if ( ! bloomNode ) return;
			const env = game.world.env, night = env.night, playing = game.state === 'playing';
			bloomNode.strength.value = 0.16 + 0.24 * night;
			u.night.value = night; u.dusk.value = 4 * night * ( 1 - night );
			// real time: screen effects do not slow down with Overclock
			if ( playing ) u.time.value = ( u.time.value + rawDt ) % 600;
			lost = Math.max( 0, lost - rawDt );
			over += ( overTarget - over ) * ( 1 - Math.exp( - 9 * rawDt ) );
			const level = game.systems.trace.level ?? 0;
			if ( playing && level >= 2 && ( burstIn -= rawDt ) < 0 ) { burstIn = TRACE_PAUSE[ level ] * rand( 0.6, 1.5 ); this.pulse( 'glitch', 0.12 + 0.07 * level * rng.next() ); }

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
			const time = u.time.value, [ quick, wide ] = soft ? CALM_TICKS : TICKS;
			u.tick.value = Math.floor( time * quick ) % 97; u.slow.value = Math.floor( time * wide ) % 89;
			u.tear.value = soft ? Math.sin( Math.PI * ( time * quick % 1 ) ) ** 2 : 1;
			U.glitch.value = u.glitch.value;

		},

		reset() { for ( const n of NAMES ) held[ n ] = pulse[ n ] = u[ n ].value = 0; over = overTarget = lost = 0; burstIn = 5; },
		dispose() { game.render.setPipeline( null ); }

	};

}

function createOutput( u, scene, glow ) {

	return Fn( () => {

		const q = screenUV.toVar(), g = u.glitch, torn = g.mul( u.tear ), over = u.overclock, hurt = u.hurt;
		const c0 = q.sub( 0.5 ).toVar(), r2 = dot( c0, c0 ).toVar(); // 0 centre .. 0.5 corner

		// --- tears: wide and narrow bands jump sideways for a few frames; thresholds move with the strength
		const tick = u.tick, slow = u.slow;
		const wide = floor( q.y.mul( 15 ).add( rand3( slow, float( 1 ), float( 1 ) ).mul( 5 ) ) ), fine = floor( q.y.mul( 84 ) );
		const tearA = step( float( 1 ).sub( torn.mul( 0.42 ) ), rand3( wide, slow, tick ) ), tearB = step( float( 1 ).sub( torn.mul( 0.22 ) ), rand3( fine, tick, float( 5 ) ) );
		const jump = tearA.mul( rand3( wide, tick, float( 9 ) ).sub( 0.5 ) ).mul( 0.11 ).add( tearB.mul( rand3( fine, tick, float( 11 ) ).sub( 0.5 ) ).mul( 0.05 ) ).mul( torn.mul( 0.8 ).add( 0.2 ) ).mul( step( 0.001, torn ) ).toVar();
		q.x.assign( q.x.add( jump ).clamp( 0.001, 0.999 ) );

		// --- colour split into the motif pair magenta / teal: sideways in a glitch, radial while time is stretched or the player is hurt
		const radial = c0.mul( r2 ).mul( over.mul( 0.034 ).add( hurt.mul( 0.02 ) ) );
		const off = vec2( g.mul( 0.0042 ).add( abs( jump ).mul( 0.22 ) ), 0 ).add( radial ).toVar();
		const a = scene.sample( q.add( off ).clamp( 0.001, 0.999 ) ).rgb.toVar(), b = scene.sample( q.sub( off ).clamp( 0.001, 0.999 ) ).rgb.toVar();
		const col = vec3( a.r, b.g, a.b.add( b.b ).mul( 0.5 ) ).toVar();

		// --- time dilation: the rim streams towards the centre
		If( over.greaterThan( 0.01 ), () => {

			const sum = col.toVar();
			for ( let i = 1; i <= 5; i ++ ) sum.addAssign( min( scene.sample( q.sub( c0.mul( r2 ).mul( over ).mul( 0.05 * i ) ) ).level( 0 ).rgb, vec3( 4 ) ) );
			col.assign( mix( col, sum.div( 6 ), over.mul( smoothstep( 0.03, 0.22, r2 ) ) ) );

		} );

		col.addAssign( glow.sample( q ).rgb );

		// --- grading: a little contrast around mid grey, warm light against cool shade, stronger at dusk
		const lum = luminance( col ).toVar();
		const shade = smoothstep( 0.35, 0.0, lum ), light = smoothstep( 0.25, 1.2, lum );
		const warm = u.dusk.mul( 0.09 ).add( 0.03 ), cool = u.night.mul( 0.08 ).add( 0.03 );
		col.mulAssign( mix( vec3( 1 ), vec3( 0.93, 0.97, 1.12 ), shade.mul( cool.mul( 8 ) ) ) );
		col.mulAssign( mix( vec3( 1 ), vec3( 1.1, 1.0, 0.86 ), light.mul( warm.mul( 7 ) ) ) );
		col.assign( mix( vec3( luminance( col ) ), col, float( 1.07 ).sub( over.mul( 0.32 ) ).sub( hurt.mul( 0.3 ) ) ).max( 0 ) );
		col.assign( col.div( 0.2 ).max( 0.00001 ).pow( vec3( 1.055 ) ).mul( 0.2 ) );

		// Overclock: teal shade, gold light, fine concentric threads at the rim
		const an = atan( c0.y, c0.x ), rad = r2.sqrt();
		const rings = smoothstep( 0.35, 0.5, abs( fract( rad.mul( 46 ).sub( u.time.mul( 1.6 ) ).add( sin( an.mul( 9 ) ).mul( 0.22 ) ) ).sub( 0.5 ) ) );
		col.mulAssign( mix( vec3( 1 ), mix( vec3( 0.72, 1.06, 1.08 ), vec3( 1.2, 1.06, 0.8 ), smoothstep( 0.05, 0.9, lum ) ), over.mul( 0.75 ) ) );
		col.addAssign( mix( TEAL, GOLD, smoothstep( 0.4, 0.7, rad ) ).mul( rings ).mul( smoothstep( 0.36, 0.68, rad ) ).mul( over ).mul( 0.075 ) );

		// vignette
		col.mulAssign( float( 1 ).sub( smoothstep( 0.08, 0.62, r2 ).mul( float( 0.42 ).add( over.mul( 0.45 ) ) ) ) );

		// --- glitch dressing: scanlines, torn bands take on a motif colour, single dropped blocks
		const py = q.y.mul( screenSize.y );
		col.mulAssign( float( 1 ).sub( step( 0.5, fract( py.div( 4 ) ) ).mul( g ).mul( 0.16 ) ) );
		const hue = rand3( wide, slow, float( 2 ) );
		const motif = mix( mix( TEAL, MAGENTA, step( 0.45, hue ) ), GOLD, step( 0.82, hue ) ).toVar();
		col.assign( mix( col, col.mul( 0.72 ).add( motif.mul( lum.mul( 0.5 ).add( 0.05 ) ) ), tearA.mul( 0.28 ).mul( step( 0.001, torn ) ) ) );
		const bx = floor( q.x.mul( 58 ) ), by = floor( q.y.mul( 72 ) );
		const block = step( float( 1 ).sub( max( torn.sub( 0.2 ), 0 ).mul( torn ).mul( 0.03 ) ), rand3( bx, by, tick ) ).mul( step( 0.001, torn ) );
		col.addAssign( motif.mul( block ).mul( 0.28 ) );

		// --- hurt: the rim frays into hot threads, never a red splatter
		const fray = valueNoise( vec2( an.mul( 14 ), rad.mul( 5 ).sub( u.time.mul( 0.8 ) ) ) );
		const rim = smoothstep( float( 0.68 ).sub( hurt.mul( 0.2 ) ), 0.95, rad.add( fray.mul( 0.2 ) ) ).mul( hurt );
		const strands = smoothstep( 0.62, 0.95, valueNoise( vec2( an.mul( 60 ), rad.mul( 3 ).sub( u.time.mul( 1.4 ) ) ) ) );
		col.assign( mix( col, col.mul( vec3( 0.75, 0.16, 0.2 ) ).add( vec3( 0.2, 0.014, 0.03 ) ), rim.mul( 0.8 ).clamp( 0, 1 ) ) );
		col.addAssign( mix( MAGENTA, vec3( 1, 0.24, 0.1 ), fray ).mul( strands ).mul( rim ).mul( 0.5 ) );

		// --- flash
		const f = u.flash;
		col.assign( mix( col, max( col, vec3( 1.7, 1.55, 1.35 ) ), f.mul( f ).mul( 0.7 ) ).mul( f.mul( 0.45 ).add( 1 ) ) );
		return vec4( col, 1 );

	} )();

}
