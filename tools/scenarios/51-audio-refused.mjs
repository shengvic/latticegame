/** Audio refused by the browser, missing WebAudio, an empty manifest and broken files: the game never notices. */
export const options = { route: ( page ) => page.addInitScript( () => {

	window.__RealAudioContext = window.AudioContext;
	// the browser refuses: the context stays suspended and resume() rejects
	window.AudioContext = class extends window.__RealAudioContext {

		constructor( o ) { super( o ); super.suspend(); }
		get state() { return 'suspended'; }
		resume() { return Promise.reject( new DOMException( 'denied', 'NotAllowedError' ) ); }

	};

} ) };

export async function run( page, h ) {

	await page.click( '#btn-start' );
	await page.waitForFunction( () => window.__game.state === 'playing' );
	await h.debug( 'startNewGame', { hour: 22 } );
	await h.debug( 'enterNearestVehicle' );
	await h.debug( 'setInput', { throttle: 1, horn: true, radio: true } ); await h.step( 1 ); await h.debug( 'setInput', null );
	const s = await page.evaluate( () => { const g = window.__game, a = g.systems.audio; a.unlock(); a.play( 'sfx_pistol', { x: 0, y: 0, z: 0 } ); a.play( 'nonsense' ); a.nextStation(); g.setSetting( 'musicVolume', 0.5 ); g.events.emit( 'explosion', { x: g.player.x + 60, y: 1, z: g.player.z, radius: 5 } ); return g.debug.audioState(); } );
	h.assert( s.context === 'suspended' && s.voices.length === 0 && s.station === null && s.loops.player.length === 0, `refused: ${ JSON.stringify( s ) }` );

	// other failures on separate instances with a minimal game around them
	const r = await page.evaluate( async () => {

		const { createAudio } = await import( '/src/audio/audio.js' );
		const { EventBus } = await import( '/src/core/events.js' );
		const real = window.__game, out = {};
		const make = ( audio ) => {

			const events = new EventBus(), assets = { manifest: { audio }, audioEntry: ( kind, id ) => audio[ kind ]?.[ id ] ?? null };
			const px = real.render.camera.position.x, pz = real.render.camera.position.z + 3; // in earshot
			const vehicle = { x: px, z: pz, vx: 5, vz: 0, speed: 5, id: 1, def: real.entities.vehicles[ 0 ].def, controls: { throttle: 1 }, engineOn: true, driver: {}, controller: null, destroyed: false };
			const g = { events, assets, debug: {}, settings: { musicVolume: 0.6, sfxVolume: 0.8 }, state: 'playing', time: 1, qualityName: 'low', systems: { trace: { level: 3 } }, input: { pressed: () => false }, render: real.render, world: real.world, entities: { vehicles: [ vehicle ] }, player: { x: px, z: pz, vehicle, character: { x: px, z: pz }, inputEnabled: true } };
			g.audio = createAudio( g ); g.audio.init();
			return g;

		};
		const exercise = ( g ) => { const a = g.audio; a.unlock(); a.play( 'sfx_ui_click' ); a.nextStation(); a.fixedUpdate( 0.016 ); a.update( 0.016, 0.016 ); g.events.emit( 'weapon:fire', {} ); g.events.emit( 'vehicle:horn', { vehicle: g.player.vehicle, down: true } ); a.update( 0.016, 0.016 ); };
		const running = async ( g ) => { for ( let k = 0; k < 200; k ++ ) { const s = g.debug.audioState(); if ( s.context === 'running' && s.ready ) return; await new Promise( ( q ) => setTimeout( q, 20 ) ); } throw new Error( 'context did not start' ); };

		window.AudioContext = undefined; window.webkitAudioContext = undefined;
		let g = make( { sfx: {}, music: {} } ); exercise( g ); g.audio.reset(); out.missing = g.debug.audioState().context;
		window.AudioContext = class { constructor() { throw new Error( 'no device' ); } };
		g = make( { sfx: {}, music: {} } ); exercise( g ); g.audio.reset(); out.throwing = g.debug.audioState().context;

		window.AudioContext = window.__RealAudioContext;
		g = make( { sfx: {}, music: {} } ); exercise( g ); await running( g ); exercise( g );
		let s = g.debug.audioState(); out.empty = { dead: s.dead, last: s.last, player: s.loops.player.length, horns: s.loops.horns.length, station: s.station, city: s.loops.city };
		g.audio.reset(); g.audio.dispose();

		// garbage bytes and a failing download
		const junk = URL.createObjectURL( new Blob( [ new Uint8Array( 3000 ).fill( 7 ) ] ) ), fetch0 = window.fetch;
		window.fetch = ( u, o ) => String( u ).startsWith( 'fail:' ) ? Promise.reject( new TypeError( 'offline' ) ) : fetch0( u, o );
		g = make( { sfx: { sfx_pistol: { url: junk, volume: 1 }, sfx_engine_car_loop: { url: 'fail:x', loop: true, volume: 1 } }, music: { radio_1: { url: junk, station: 'A', title: 'a' }, radio_2: { url: 'fail:y', station: 'B', title: 'b' } } } );
		exercise( g ); await running( g ); exercise( g );
		for ( let k = 0; k < 40; k ++ ) { g.audio.update( 0.016, 0.016 ); await new Promise( ( q ) => setTimeout( q, 20 ) ); }
		s = g.debug.audioState(); out.broken = { dead: s.dead, failed: s.failed, last: s.last, station: s.station, playing: s.music.playing };
		window.fetch = fetch0; g.audio.dispose();
		return out;

	} );
	h.log( JSON.stringify( r ) );
	h.assert( r.missing === 'none' && r.throwing === 'none', 'missing and throwing AudioContext' );
	h.assert( ! r.empty.dead && r.empty.last.includes( 'sfx_pistol' ) && r.empty.player === 1 && r.empty.horns === 1 && r.empty.station === null, 'empty manifest uses the synth' );
	h.assert( ! r.broken.dead && r.broken.failed.length === 4 && r.broken.last.includes( 'sfx_pistol' ) && r.broken.station === null && r.broken.playing === null, 'broken files use the synth, broken stations are skipped' );

}
