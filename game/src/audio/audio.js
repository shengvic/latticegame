import { createMixer } from './mixer.js';
import { Bank } from './bank.js';
import { Voices, Loop, Listener } from './voices.js';
import { VehicleSounds } from './vehicle-sounds.js';
import { Music } from './music.js';
import { clamp } from '../core/math.js';

const WEAPONS = { pistol: 'sfx_pistol', smg: 'sfx_smg', shotgun: 'sfx_shotgun', fists: 'sfx_punch' };
/** Props that break with glass; the rest is metal, wood or plastic. */
const GLASS = new Set( [ 'prop_vending', 'prop_busstop', 'prop_lamp', 'prop_trafficlight', 'prop_stall' ] );
const LIGHT_PROPS = new Set( [ 'prop_cone', 'prop_bin' ] );

/**
 * WebAudio mixer: turns gameplay events into sound (GAMEPLAY.md §8). Graph in mixer.js, files in bank.js, one-shots and
 * loops in voices.js, engines / sirens / skids / horns in vehicle-sounds.js, radio and score in music.js.
 * Nothing exists before unlock(), and everything is a silent no-op while the context does not run.
 */
export function createAudio( game ) {

	const bank = new Bank( game.assets ), listener = new Listener();
	let ctx = null, mixer = null, voices = null, vehicles = null, music = null, city = null, rain = null;
	let dead = false, overclock = false, meter = null, meterData = null, beatAt = 0;

	const live = () => ! dead && ctx !== null && ctx.state === 'running';
	const place = { x: 0, y: 0, z: 0, volume: 1, rate: 1 };
	/** Shared options object for a sound in the world. */
	const at = ( x, y, z, volume = 1, rate = 1 ) => { place.x = x; place.y = y; place.z = z; place.volume = volume; place.rate = rate; return place; };
	const flat = ( volume = 1, rate = 1 ) => at( undefined, undefined, undefined, volume, rate );
	const isPlayer = ( c ) => !! c && c === game.player?.character;
	const playing = () => game.state === 'playing';
	/** Stings and UI: ignore pause and overclock. */
	const ui = ( id, volume, rate ) => { if ( live() ) voices.play( id, flat( volume, rate ), true ); };
	const inWorld = ( id, x, y, z, volume, rate ) => { if ( live() && playing() ) return voices.play( id, at( x, y, z, volume, rate ) ); return null; };

	function build() {

		const C = window.AudioContext ?? window.webkitAudioContext;
		if ( ! C ) return false;
		ctx = new C( { latencyHint: 'interactive' } );
		mixer = createMixer( ctx, game.settings );
		voices = new Voices( mixer, bank, listener );
		vehicles = new VehicleSounds( game, mixer, bank, listener );
		music = new Music( game, mixer, bank );
		city = new Loop( mixer, bank, mixer.ambience, { placed: false } );
		rain = new Loop( mixer, bank, mixer.ambience, { placed: false } );
		mixer.setPaused( game.state === 'paused' );
		// browsers may interrupt the context later (calls, device changes): any click or key brings it back
		window.addEventListener( 'click', wake );
		window.addEventListener( 'keydown', wake );
		document.addEventListener( 'visibilitychange', onVisibility );
		ctx.addEventListener( 'statechange', () => { if ( live() ) voices.flush(); } );
		bank.decodeAll( ctx, ( id ) => { if ( live() ) voices.loaded( id ); } );
		return true;

	}

	/** A refused start rejects or stays pending; both leave the game silent. */
	function wake() { if ( ctx && ctx.state !== 'running' && ctx.state !== 'closed' && ! document.hidden ) ctx.resume().catch( () => {} ); }

	/** No frames are drawn in a hidden tab, so nothing would update the loops: hold the whole clock instead. */
	function onVisibility() { if ( document.hidden ) ctx.suspend().catch( () => {} ); else wake(); }

	function setOverclock( on ) {

		if ( on === overclock ) return;
		overclock = on;
		if ( mixer ) mixer.setOverclock( on );

	}

	function stopWorld() {

		setOverclock( false );
		if ( ! mixer ) return;
		voices.stopAll( ( v ) => ! v.id.startsWith( 'sfx_ui' ) );
		vehicles.reset();
		mixer.unduck();

	}

	function ambience() {

		const env = game.world.env, shown = game.state === 'menu' ? 0.45 : 1;
		const v = game.player.vehicle, inside = v && ! v.def.open ? 0.5 : 1;
		// busiest around noon and early evening, a hush between one and five
		const h = env.hour, busy = 0.42 + 0.58 * clamp( Math.min( ( h - 4.5 ) / 3, ( 25.5 - h ) / 3 ), 0, 1 );
		const away = game.player.district === 'void' ? 0.35 : game.player.district === 'lakeside' ? 0.7 : 1;
		bed( city, 'sfx_city_loop', busy * away * inside * shown );
		bed( rain, 'sfx_rain_loop', clamp( env.weather.rain, 0, 1 ) * 1.15 * ( inside < 1 ? 0.7 : 1 ) * shown );

	}

	function bed( loop, id, gain ) {

		if ( gain < 0.01 ) { if ( loop.playing ) loop.stop( 0.3 ); return; }
		if ( loop.playing ) loop.set( gain, 0, 1 ); else loop.start( id, gain, 0, 1, 0.5 );

	}

	function subscribe() {

		const on = ( name, fn ) => game.events.on( name, ( p ) => { if ( live() ) fn( p ?? {} ); } );

		// must also be seen while the context is not running yet
		game.events.on( 'settings:change', ( { key, value } ) => {

			if ( ! mixer ) return;
			if ( key === 'musicVolume' ) mixer.setMusicVolume( value );
			if ( key === 'sfxVolume' ) mixer.setSfxVolume( value );

		} );
		game.events.on( 'state:change', ( { from, to } ) => {

			if ( ! mixer ) return;
			mixer.setPaused( to === 'paused' );
			if ( to === 'menu' && from !== 'loading' ) stopWorld();

		} );
		game.events.on( 'ability:start', ( { id } = {} ) => { if ( id === 'overclock' ) setOverclock( true ); } );
		game.events.on( 'ability:end', ( { id } = {} ) => { if ( id === 'overclock' ) setOverclock( false ); } );

		// --- combat
		on( 'weapon:fire', ( { shooter, weapon, from, to, hit, pellet, head } ) => {

			// a tick for every shot that finds somebody, a brighter one for the head
			if ( weapon !== 'fists' && isPlayer( shooter ) && hit?.kind === 'character' && playing() ) ui( head ? 'syn_head' : 'syn_hit', hit.entity?.dead ? 0.4 : 1 );
			if ( pellet > 0 ) return;
			const id = WEAPONS[ weapon ] ?? 'sfx_pistol', mine = isPlayer( shooter );
			const x = from?.x ?? shooter?.x ?? game.player.x, z = from?.z ?? shooter?.z ?? game.player.z, y = from?.y ?? 1.3;
			if ( id === 'sfx_punch' && ! hit ) { inWorld( id, x, y, z, 0.3, 1.5 ); return; } // only air
			inWorld( id, x, y, z, mine ? 1 : 0.85 );
			if ( id === 'sfx_punch' ) return;
			// guns come through the music: the player's own clearly, those close by a little
			if ( mine ) mixer.duck( 0.55, 0.15, 0.45 );
			else { passing( from, to, hit ); if ( Math.abs( x - game.player.x ) + Math.abs( z - game.player.z ) < 50 ) mixer.duck( 0.75, 0.12, 0.4 ); }

		} );
		on( 'weapon:reload', ( { shooter } ) => inWorld( 'sfx_reload', shooter?.x ?? game.player.x, 1.2, shooter?.z ?? game.player.z ) );
		on( 'explosion', ( { x, y, z, radius } ) => {

			const size = clamp( ( radius ?? 6 ) / 6, 0.5, 1.5 ), v = inWorld( 'sfx_explosion', x, y ?? 1, z, 0.75 + size * 0.25, 1.12 - size * 0.12 );
			if ( v ) mixer.duck( 1 - 0.75 * Math.min( 1, v.loud * 1.4 ), 0.5, 1.4 );

		} );
		on( 'character:derez', ( { character, x, y, z } ) => inWorld( 'sfx_derez', x ?? character?.x, y ?? 1, z ?? character?.z, 1, character?.kind === 'char_weaver' ? 0.8 : 1 ) );
		on( 'character:damage', ( { character, amount } ) => { if ( isPlayer( character ) && playing() ) { voices.play( 'sfx_hit', flat( clamp( 0.5 + ( amount ?? 10 ) / 40, 0.5, 1.1 ) ) ); } } );
		on( 'character:die', ( { character, source } ) => { if ( isPlayer( source ) && ! isPlayer( character ) && playing() ) ui( 'syn_kill', character.owner === 'enforcer' || character.missionGuard ? 1 : 0.5, character.kind === 'char_weaver' ? 0.75 : 1 ); } );
		on( 'seam:open', ( { x, y, z, seconds } ) => { if ( inWorld( 'syn_seam', x, ( y ?? 0 ) + 1.2, z, 1, 1.25 / Math.max( 0.5, seconds ?? 1.25 ) ) ) mixer.duck( 0.5, 1.2, 0.8 ); } );
		on( 'player:style', ( { kind, x, z } ) => { if ( kind === 'nearmiss' ) inWorld( 'syn_whiz', x, 1, z, 1.4, 0.5 ); } );
		on( 'player:wasted', () => ui( 'sfx_glitch', 1, 0.55 ) );
		on( 'player:caught', () => ui( 'sfx_glitch', 1, 0.7 ) );

		// --- movement and vehicles
		on( 'character:footstep', ( { character, x, z, running } ) => inWorld( 'sfx_footstep', x ?? character?.x, character?.y ?? 0, z ?? character?.z, ( isPlayer( character ) ? 1 : 0.6 ) * ( running ? 1.25 : 0.8 ), running ? 1.06 : 0.94 ) );
		on( 'vehicle:enter', ( { vehicle, character } ) => {

			if ( ! isPlayer( character ) ) return; // drivers are put into traffic with the same event
			door( vehicle );
			if ( playing() && music.stations().length ) music.announce();

		} );
		on( 'vehicle:exit', ( { vehicle, character } ) => { if ( vehicle && ! vehicle.removed && character ) door( vehicle ); } );
		on( 'vehicle:horn', ( { vehicle, down } ) => { if ( vehicle && ( playing() || ! down ) ) vehicles.horn( vehicle, !! down ); } );
		on( 'vehicle:skid', ( { vehicle, intensity } ) => { if ( vehicle ) vehicles.skid( vehicle, intensity ?? 0.5 ); } );
		on( 'vehicle:collide', ( { vehicle, x, z, impulse } ) => {

			const i = impulse ?? 3;
			if ( i < 1.2 ) return;
			const heavy = i >= 7;
			inWorld( heavy ? 'sfx_crash_heavy' : 'sfx_crash_light', x ?? vehicle?.x, 0.7, z ?? vehicle?.z, heavy ? clamp( 0.6 + i * 0.03, 0.7, 1.1 ) : clamp( i / 6, 0.2, 1 ), vehicle?.def?.kind === 'scooter' ? 1.2 : 1 );

		} );
		on( 'vehicle:hitCharacter', ( { character, speed, x, z } ) => inWorld( 'sfx_punch', x ?? character?.x, 0.8, z ?? character?.z, clamp( ( speed ?? 8 ) / 12, 0.4, 1.1 ), 0.65 ) );
		on( 'prop:broken', ( { prop, x, z, speed } ) => {

			const kind = prop?.kind ?? '', v = clamp( 0.45 + ( speed ?? 6 ) / 22, 0.45, 1 );
			if ( GLASS.has( kind ) ) inWorld( 'sfx_glass', x ?? prop?.x, 1.5, z ?? prop?.z, v );
			else inWorld( 'sfx_crash_light', x ?? prop?.x, 0.5, z ?? prop?.z, LIGHT_PROPS.has( kind ) ? v * 0.5 : v * 0.8, LIGHT_PROPS.has( kind ) ? 1.5 : 1.1 );

		} );
		on( 'entity:remove', ( { entity } ) => { if ( entity?.type === 'vehicle' ) vehicles.forget( entity ); } );

		// --- progress. Silent while a game is being set up or loaded.
		on( 'pickup:collect', ( { kind } ) => { if ( playing() ) ui( kind === 'shard' ? 'sfx_glitch' : 'sfx_pickup' ); } );
		on( 'cash:change', ( { delta } ) => { if ( playing() && delta !== 0 ) ui( 'sfx_cash', delta < 0 ? 0.7 : 1, delta < 0 ? 0.9 : 1 ); } );
		on( 'trace:change', ( { level, previous, escaped } ) => {

			if ( ! playing() ) return;
			if ( level > ( previous ?? 0 ) ) { ui( 'sfx_trace_up', 0.75 + level * 0.05, 0.94 + level * 0.03 ); ui( 'syn_level', 0.45 + level * 0.12, 1.12 - level * 0.05 ); mixer.duck( 0.45, 0.6, 0.8 ); }
			else if ( level === 0 && previous > 0 ) { ui( 'sfx_trace_clear', escaped ? 0.7 : 1 ); if ( escaped ) ui( 'syn_escape' ); }

		} );
		on( 'mission:start', () => { ui( 'sfx_mission_start' ); mixer.duck( 0.4, 1.4, 1 ); } );
		on( 'mission:end', ( { result } ) => { ui( result === 'pass' ? 'sfx_mission_pass' : 'sfx_mission_fail' ); mixer.duck( 0.3, 2, 1.4 ); } );
		on( 'ability:start', ( { id, x, y, z } ) => {

			if ( id === 'overclock' ) ui( 'sfx_overclock_in' );
			else if ( id === 'dash' ) inWorld( 'sfx_dash', x ?? game.player.x, y ?? 1, z ?? game.player.z );

		} );
		on( 'ability:end', ( { id } ) => { if ( id === 'overclock' ) ui( 'sfx_overclock_out' ); } );
		on( 'sfx', ( p ) => { if ( p.id ) api.play( p.id, p ); } );

	}

	/** A shot that misses the player's head by less than two metres is heard going past. */
	function passing( from, to, hit ) {

		const c = game.player.character;
		if ( ! from || ! to || ! c || c.dead || hit?.entity === c || ( c.vehicle && ! c.vehicle.def.open ) ) return;
		const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, l2 = dx * dx + dy * dy + dz * dz;
		if ( l2 < 1 ) return;
		const t = ( ( c.x - from.x ) * dx + ( c.y + 1.5 - from.y ) * dy + ( c.z - from.z ) * dz ) / l2;
		if ( t < 0.05 || t > 1 ) return;
		const x = from.x + dx * t, y = from.y + dy * t, z = from.z + dz * t, d = Math.sqrt( ( x - c.x ) ** 2 + ( y - c.y - 1.5 ) ** 2 + ( z - c.z ) ** 2 );
		if ( d < 2 ) inWorld( 'syn_whiz', x, y, z, 1.25 - d * 0.35 );

	}

	/** The heart is heard while health is low, faster the less there is. */
	function heartbeat() {

		const c = game.player?.character;
		if ( ! c || c.dead || c.health <= 0 || c.health / c.maxHealth > 0.3 ) { beatAt = 0; return; }
		const now = ctx.currentTime;
		if ( now < beatAt ) return;
		const k = c.health / c.maxHealth / 0.3;
		beatAt = now + 0.62 + 0.4 * k;
		ui( 'syn_heart', 1 - 0.4 * k );

	}

	function door( vehicle ) {

		if ( vehicle ) inWorld( 'sfx_door', vehicle.x, 1, vehicle.z, vehicle.def?.open ? 0.4 : 1, vehicle.def?.open ? 1.35 : 1 );

	}

	const api = {

		/** Called from the first click (and harmless on any later one). Never throws. */
		unlock() {

			if ( dead ) return;
			try { if ( ctx || build() ) wake(); else dead = true; } catch { dead = true; ctx = null; mixer = null; }

		},

		/** opts: { x, y, z, volume, rate }; without a position it plays flat and also while paused (UI). */
		play( id, opts ) {

			if ( ! id || dead || ! ctx ) return;
			const placed = Number.isFinite( opts?.x ) && Number.isFinite( opts?.z );
			// the click that unlocks the context usually wants to be heard itself
			if ( ! live() ) { if ( ! placed ) voices.want( id, opts, true ); return; }
			if ( placed && ! playing() ) return;
			voices.play( id, opts, ! placed );

		},

		/** Same as the T key: next station, then "off". Only does something inside a vehicle. */
		nextStation() { if ( live() ) music.next(); },

		/** Name of the station that is on, or null (on foot, radio off, no audio). */
		get station() { return live() ? music.tuned?.station ?? null : null; },
		/** Title of its track, or null. */
		get track() { return live() ? music.tuned?.title ?? null : null; },

		init() {

			subscribe();
			game.debug.audioState = state;
			game.debug.audioPeak = peak;
			setTimeout( () => bank.prefetch(), 0 );

		},

		fixedUpdate() { if ( game.input.pressed( 'radio' ) && game.player.vehicle && game.player.inputEnabled ) api.nextStation(); },

		update( dt, rawDt ) {

			if ( ! live() ) return;
			try {

				listener.update( game.render.camera, game.player.vehicle ?? game.player.character );
				voices.update();
				if ( playing() ) { vehicles.update( dt ); heartbeat(); }
				ambience();
				music.update();

			} catch ( err ) { dead = true; console.warn( '[audio] switched off after an error', err ); ctx.close().catch( () => {} ); }

		},

		reset() { stopWorld(); },

		dispose() {

			if ( ! ctx ) return;
			window.removeEventListener( 'click', wake );
			window.removeEventListener( 'keydown', wake );
			document.removeEventListener( 'visibilitychange', onVisibility );
			dead = true;
			ctx.close().catch( () => {} );

		}

	};

	/** Snapshot for tests. */
	function state() {

		const loops = ( list ) => list.filter( ( s ) => s.loop.playing ).map( ( s ) => ( { id: s.loop.id, vehicle: s.vehicle?.def?.id ?? null, level: s.loop.level, rate: s.loop.rate } ) );
		const base = { context: ctx?.state ?? 'none', dead, ready: bank.ready, decoded: bank.decoded, failed: [ ...bank.failed ], station: api.station, track: api.track };
		if ( ! mixer ) return { ...base, voices: [], last: [], started: {}, gains: null, loops: null, music: null };
		return {
			...base, time: ctx.currentTime, sampleRate: ctx.sampleRate,
			voices: voices.list.map( ( v ) => v.id ), fading: voices.fading, stolen: voices.stolen, last: [ ...voices.recent ], started: { ...voices.started },
			gains: { master: mixer.master.gain.value, music: mixer.music.gain.value, sfx: mixer.sfx.gain.value, ui: mixer.ui.gain.value, world: mixer.world.gain.value, ambience: mixer.ambience.gain.value, duck: mixer.duckGain.gain.value },
			overclock, detune: mixer.slow.offset.value, tone: mixer.tone.frequency.value, open: mixer.OPEN, musicTone: mixer.musicTone.frequency.value,
			loops: { player: loops( [ vehicles.player ] ), engines: loops( vehicles.engines ), sirens: loops( vehicles.sirens ), skids: loops( vehicles.skids ), horns: loops( vehicles.horns ), city: city.level, rain: rain.level },
			music: { wanted: music.wanted, playing: music.playing?.id ?? null, fading: music.fading, inMemory: bank.musicInMemory }
		};

	}

	/** Highest and RMS output level over the last 0.7 s. The analyser is only connected once a test asks. */
	function peak() {

		if ( ! mixer ) return null;
		if ( ! meter ) { meter = ctx.createAnalyser(); meter.fftSize = 32768; meterData = new Float32Array( 32768 ); mixer.master.connect( meter ); }
		meter.getFloatTimeDomainData( meterData );
		let top = 0, sum = 0;
		for ( let i = 0; i < meterData.length; i ++ ) { const v = Math.abs( meterData[ i ] ); if ( v > top ) top = v; sum += v * v; }
		return { peak: top, rms: Math.sqrt( sum / meterData.length ) };

	}

	return api;

}
