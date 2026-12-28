/** Real files: unlock by click, decoding, event -> sound mapping, vehicle loops, radio, overclock, pause, limiter, clean-up. */
export async function run( page, h ) {

	const state = () => page.evaluate( () => window.__game.debug.audioState() );
	const wait = ( ms ) => page.waitForTimeout( ms );
	/** Lets the audio clock (not the wall clock) advance. */
	const clock = ( s ) => page.evaluate( async ( sec ) => { const st = window.__game.debug.audioState, end = st().time + sec; while ( st().time < end ) await new Promise( ( r ) => setTimeout( r, 15 ) ); }, s );
	const near = ( a, b, eps, what ) => h.assert( Math.abs( a - b ) <= eps, `${ what }: ${ a } instead of ${ b }` );

	// --- before the click: silent no-ops
	const before = await page.evaluate( () => { const a = window.__game.systems.audio; a.play( 'sfx_ui_click' ); a.nextStation(); a.play(); return { ...window.__game.debug.audioState(), st: a.station }; } );
	h.assert( before.context === 'none' && before.st === null, 'nothing exists before unlock' );

	// --- unlock through a real click that does not start the game, so the menu music can be checked
	await page.evaluate( () => { const b = document.createElement( 'button' ); b.id = 'audio-test'; b.style.cssText = 'position:fixed;left:0;top:0;width:60px;height:30px;z-index:99999;pointer-events:auto'; b.onclick = () => { window.__game.systems.audio.unlock(); window.__game.systems.audio.play( 'sfx_ui_click' ); }; document.body.append( b ); } );
	await page.click( '#audio-test' );
	await page.waitForFunction( () => { const s = window.__game.debug.audioState(); return s.context === 'running' && s.ready && s.music.playing === 'music_menu'; } );
	await page.evaluate( () => document.getElementById( 'audio-test' ).remove() );
	const manifest = await page.evaluate( () => { const a = window.__game.assets.manifest.audio; return { sfx: Object.keys( a.sfx ), music: a.music }; } );
	let s = await state();
	h.log( `decoded ${ s.decoded } / ${ manifest.sfx.length } sfx at ${ s.sampleRate } Hz, failed ${ JSON.stringify( s.failed ) }, first click played: ${ s.started.sfx_ui_click ?? 0 }` );
	h.assert( s.decoded === manifest.sfx.length && s.failed.length === 0, 'every sfx decodes' );

	// --- files: every track decodes, padding is gone, loops meet
	const files = await page.evaluate( async () => {

		const { Bank, seam } = await import( '/src/audio/bank.js' );
		const ctx = new OfflineAudioContext( 2, 1, 44100 ), b = new Bank( window.__game.assets ), out = [];
		await b.decodeAll( ctx );
		for ( const id of b.musicIds ) { const t = await b.loadMusic( id ); out.push( t ? { id, seconds: t.end - t.start, trimmed: Math.abs( t.buffer.duration - ( t.end - t.start ) ) < 0.001, inMemory: b.musicInMemory.length } : { id, broken: true } ); }
		const loops = [];
		for ( const id of b.sfxIds.filter( ( i ) => window.__game.assets.audioEntry( 'sfx', i ).loop || i.includes( 'horn' ) ) ) {

			const l = b.getLoop( id ), d = l.buffer.getChannelData( 0 ), a = Math.round( l.start * l.buffer.sampleRate ), z = Math.round( l.end * l.buffer.sampleRate ) - 1;
			loops.push( { id, across: Math.abs( d[ a ] - d[ z ] ), inside: seam( l.buffer ).inside } );

		}
		return { music: out, loops, failed: [ ...b.failed ] };

	} );
	h.log( files.music.map( ( m ) => `${ m.id } ${ m.seconds?.toFixed( 2 ) }s` ).join( ', ' ) );
	h.log( 'seam step / largest inner step: ' + files.loops.map( ( l ) => `${ l.id } ${ l.across.toFixed( 3 ) }/${ l.inside.toFixed( 3 ) }` ).join( ', ' ) );
	h.assert( files.music.length > 0 && files.music.every( ( m ) => ! m.broken && m.seconds > 5 && m.inMemory <= 3 ), 'every track decodes and the cache is bounded' );
	for ( const l of files.loops ) h.assert( l.across <= l.inside * 1.1, `${ l.id } loops without a click` );

	// --- game start fades the menu music out
	await h.debug( 'startNewGame', { hour: 13 } );
	await h.step( 0.1 );
	await clock( 3.5 );
	await page.waitForFunction( () => window.__game.debug.audioState().music.fading === 0, null, { timeout: 20000 } ).catch( () => {} );
	s = await state();
	h.assert( s.music.playing === null && s.music.fading === 0, 'menu music gone while on foot' );
	h.assert( s.loops.city > 0.3 && s.loops.rain === 0, `day ambience ${ s.loops.city }` );

	// --- every mapped event starts the right sound (and only that one)
	const cases = await page.evaluate( async () => {

		const g = window.__game, e = g.events, p = g.player, c = p.character, st = g.debug.audioState, bad = [], pos = { x: p.x + 2, y: 1.2, z: p.z };
		const v = g.entities.vehicles.find( ( q ) => q.def.kind === 'car' );
		const npc = g.entities.get( g.debug.spawnCharacter( 'char_ped_office', p.x + 3, p.z, 0 ) );
		const veh = { x: p.x + 3, z: p.z, def: v.def };
		const T = [
			[ 'weapon:fire', { shooter: c, weapon: 'pistol', from: pos, to: pos, hit: null }, 'sfx_pistol' ],
			[ 'weapon:fire', { shooter: c, weapon: 'smg', from: pos, to: pos, hit: null }, 'sfx_smg' ],
			[ 'weapon:fire', { shooter: c, weapon: 'shotgun', from: pos, to: pos, hit: null, pellet: 0 }, 'sfx_shotgun' ],
			[ 'weapon:fire', { shooter: c, weapon: 'shotgun', from: pos, to: pos, hit: null, pellet: 3 }, null ],
			[ 'weapon:fire', { shooter: c, weapon: 'fists', from: pos, to: pos, hit: { kind: 'character' } }, 'sfx_punch' ],
			[ 'weapon:fire', { shooter: c, weapon: 'pistol' }, 'sfx_pistol' ],
			[ 'seam:open', { x: pos.x + 8, y: 0, z: pos.z, heading: 0, seconds: 1.25, kind: 'weaver' }, 'syn_seam' ],
			[ 'player:style', { kind: 'nearmiss', amount: 1, x: pos.x, z: pos.z }, 'syn_whiz' ],
			[ 'weapon:reload', { shooter: c, weapon: 'pistol' }, 'sfx_reload' ],
			[ 'explosion', { ...pos, radius: 6 }, 'sfx_explosion' ],
			[ 'explosion', { x: pos.x + 2000, y: 1, z: pos.z, radius: 6 }, null ],
			[ 'character:derez', { character: npc, ...pos }, 'sfx_derez' ],
			[ 'character:damage', { character: c, amount: 12 }, 'sfx_hit' ],
			[ 'character:damage', { character: npc, amount: 12 }, null ],
			[ 'character:footstep', { character: c, x: c.x, z: c.z, running: true }, 'sfx_footstep' ],
			[ 'vehicle:collide', { vehicle: veh, x: pos.x, z: pos.z, impulse: 4 }, 'sfx_crash_light' ],
			[ 'vehicle:collide', { vehicle: veh, x: pos.x, z: pos.z, impulse: 14 }, 'sfx_crash_heavy' ],
			[ 'vehicle:collide', { vehicle: veh, x: pos.x, z: pos.z, impulse: 0.7 }, null ],
			[ 'vehicle:hitCharacter', { vehicle: veh, character: npc, speed: 9, x: pos.x, z: pos.z }, 'sfx_punch' ],
			[ 'prop:broken', { prop: { kind: 'prop_vending' }, x: pos.x, z: pos.z, speed: 10 }, 'sfx_glass' ],
			[ 'prop:broken', { prop: { kind: 'prop_bench' }, x: pos.x, z: pos.z, speed: 10 }, 'sfx_crash_light' ],
			[ 'vehicle:exit', { vehicle: veh, character: c, seat: 0 }, 'sfx_door' ],
			[ 'vehicle:enter', { vehicle: veh, character: c, seat: 0 }, 'sfx_door' ],
			[ 'vehicle:enter', { vehicle: veh, character: npc, seat: 0 }, null ],
			[ 'pickup:collect', { kind: 'ammo', amount: 1, ...pos }, 'sfx_pickup' ],
			[ 'pickup:collect', { kind: 'shard', amount: 1, ...pos }, 'sfx_glitch' ],
			[ 'cash:change', { cash: 100, delta: 100, reason: 'test' }, 'sfx_cash' ],
			[ 'cash:change', { cash: 100, delta: 0, reason: 'test' }, null ],
			[ 'mission:start', { id: 'x' }, 'sfx_mission_start' ],
			[ 'mission:end', { id: 'x', result: 'pass' }, 'sfx_mission_pass' ],
			[ 'mission:end', { id: 'x', result: 'fail' }, 'sfx_mission_fail' ],
			[ 'ability:start', { id: 'dash', ...pos }, 'sfx_dash' ],
			[ 'sfx', { id: 'sfx_empty', ...pos }, 'sfx_empty' ],
			[ 'sfx', { id: 'sfx_ui_open' }, 'sfx_ui_open' ],
			[ 'player:wasted', {}, 'sfx_glitch' ],
			[ 'weapon:reload', undefined, 'sfx_reload' ]
		];
		// only the audio module may react: the other systems would answer to made-up events with real consequences
		const mine = ( name, payload ) => { const probe = window.__audioOnly.get( name ) ?? []; for ( const f of probe ) f( payload ); };
		const handlers = e._handlers; window.__audioOnly = new Map();
		for ( const [ name, list ] of handlers ) window.__audioOnly.set( name, list.filter( ( f ) => String( f ).includes( 'live()' ) ) );
		for ( const [ name, payload, want ] of T ) {

			const a = st().started, t0 = st().time;
			mine( name, payload );
			const b = st().started, diff = Object.keys( b ).filter( ( k ) => ( b[ k ] ?? 0 ) !== ( a[ k ] ?? 0 ) );
			if ( diff.sort().join() !== ( want ?? '' ) ) bad.push( `${ name } ${ payload?.weapon ?? payload?.id ?? payload?.kind ?? '' } -> [${ diff }] instead of ${ want }` );
			while ( st().time < t0 + 0.14 ) await new Promise( ( r ) => setTimeout( r, 5 ) );

		}
		for ( const [ level, previous, want, escaped = false ] of [ [ 2, 1, 'sfx_trace_up,syn_level' ], [ 1, 2, null ], [ 0, 1, 'sfx_trace_clear' ], [ 0, 2, 'syn_escape', true ] /* (the plain sound was only just heard: its gap) */ ] ) { const n = st().started; mine( 'trace:change', { level, previous, escaped } ); const m = st().started, d = Object.keys( m ).filter( ( k ) => m[ k ] !== n[ k ] ).sort().join(); if ( d !== ( want ?? '' ) ) bad.push( `trace ${ previous }->${ level }: ${ d }` ); }
		g.entities.remove( npc );
		return { bad, n: T.length + 3 };

	} );
	h.assert( cases.bad.length === 0, cases.bad.join( '; ' ) );
	h.log( `${ cases.n } event cases ok` );

	// --- voice caps and rate limits
	await clock( 0.5 );
	const flood = await page.evaluate( async () => {

		const g = window.__game, a = g.systems.audio, st = g.debug.audioState, p = g.player, ids = g.assets.manifest.audio.sfx, before = st().started.sfx_footstep ?? 0;
		for ( let k = 0; k < 50; k ++ ) a.play( 'sfx_footstep', { x: p.x, y: 0, z: p.z } );
		const steps = ( st().started.sfx_footstep ?? 0 ) - before;
		let most = 0;
		for ( let r = 0; r < 12; r ++ ) { for ( const id in ids ) if ( ! ids[ id ].loop ) a.play( id, { x: p.x + 2, y: 1, z: p.z } ); most = Math.max( most, st().voices.length ); await new Promise( ( q ) => setTimeout( q, 60 ) ); }
		const count = {}; for ( const id of st().voices ) count[ id ] = ( count[ id ] ?? 0 ) + 1;
		return { steps, most, perId: Math.max( ...Object.values( count ) ), stolen: st().stolen };

	} );
	h.log( `flood ${ JSON.stringify( flood ) }` );
	h.assert( flood.steps === 1 && flood.most <= 28 && flood.perId <= 6, 'voices are capped and repeats limited' );
	await clock( 5 );
	s = await state();
	h.assert( s.voices.length === 0 && s.fading === 0, `all voices were released (${ s.voices } / ${ s.fading })` );

	// --- live level: SMG + shotguns + two explosions
	await h.debug( 'audioPeak' );
	const loud = await page.evaluate( async () => {

		const g = window.__game, a = g.systems.audio, p = g.player; let top = 0, duck = 1;
		for ( const d of [ 3, 6 ] ) g.debug.audioState && a.play( 'sfx_explosion', { x: p.x + d, y: 1, z: p.z } );
		for ( let k = 0; k < 25; k ++ ) { for ( const id of [ 'sfx_smg', 'sfx_pistol', 'sfx_shotgun', 'sfx_crash_heavy' ] ) a.play( id, { x: p.x + 1, y: 1, z: p.z + 1, volume: 1.5 } ); await new Promise( ( r ) => setTimeout( r, 50 ) ); top = Math.max( top, g.debug.audioPeak().peak ); }
		return top;

	} );
	h.log( `live peak ${ loud.toFixed( 3 ) }` );
	h.assert( loud > 0.3 && loud <= 0.981, `master peak ${ loud }` );

	// --- the same graph offline: unity for quiet signals, bounded for absurd ones, transparent when open
	const off = await page.evaluate( async () => {

		const { createMixer } = await import( '/src/audio/mixer.js' );
		const render = async ( amp, setup ) => {

			const ctx = new OfflineAudioContext( 2, 44100, 44100 ), m = createMixer( ctx ), o = ctx.createOscillator(), g = ctx.createGain();
			o.frequency.value = 3000; g.gain.value = amp; o.connect( g ); g.connect( m.world ); o.start(); setup?.( m );
			const d = ( await ctx.startRendering() ).getChannelData( 0 ); let top = 0; for ( let i = 22050; i < d.length; i ++ ) top = Math.max( top, Math.abs( d[ i ] ) );
			let all = 0; for ( const x of d ) all = Math.max( all, Math.abs( x ) );
			return { steady: top, all };

		};
		return { quiet: await render( 0.1 ), full: await render( 1 ), absurd: await render( 12 ), dark: await render( 0.1, ( m ) => m.setOverclock( true ) ), restored: await render( 0.1, ( m ) => { m.setOverclock( true ); m.setOverclock( false ); } ) };

	} );
	h.log( `offline ${ JSON.stringify( off ) }` );
	near( off.quiet.steady, 0.128, 0.006, 'quiet signals pass with the fixed 2 dB make-up gain' );
	h.assert( off.full.steady > 0.75, 'a full scale signal is not crushed' );
	h.assert( off.absurd.all <= 0.981, 'never above 0.98' );
	h.assert( off.dark.steady < off.quiet.steady * 0.3, 'overclock takes more than 10 dB off at 3 kHz' );
	near( off.restored.steady, off.quiet.steady, 0.0005, 'overclock leaves no trace' );

	// --- chase music on foot
	const onlyAudio = ( name, payload ) => page.evaluate( ( [ n, p ] ) => { for ( const f of window.__audioOnly.get( n ) ?? [] ) f( p ); }, [ name, payload ] );
	await page.evaluate( () => { const t = window.__game.systems.trace; window.__trace = Object.getOwnPropertyDescriptor( t, 'level' ); Object.defineProperty( t, 'level', { configurable: true, get: () => 3 } ); } );
	await h.step( 0.05 );
	await page.waitForFunction( () => window.__game.debug.audioState().music.playing === 'music_chase' );

	await page.evaluate( () => Object.defineProperty( window.__game.systems.trace, 'level', window.__trace ) );

	// --- radio: enter a car, cycle through all stations and off
	// from here on without ambient traffic: horns, engines and sirens of strangers would blur the counts
	await page.evaluate( () => { const g = window.__game; for ( const n of [ 'traffic', 'pedestrians', 'enforcers' ] ) g.systems[ n ].fixedUpdate = () => {}; for ( const v of [ ...g.entities.vehicles ] ) if ( v !== g.player.vehicle ) g.entities.remove( v ); for ( const c of [ ...g.entities.characters ] ) if ( c !== g.player.character ) g.entities.remove( c ); } );
	await page.evaluate( () => { window.__radio = []; window.__game.events.on( 'radio:change', ( p ) => window.__radio.push( { ...p } ) ); } );
	await page.evaluate( () => { const g = window.__game, q = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), v = g.entities.get( g.debug.spawnVehicle( 'veh_hatch', q.x, q.z, q.heading ) ); g.debug.teleport( q.x + 2, q.z ); g.player.character.enterVehicle( v, 0 ); g.debug.step( 0.1 ); } );
	await page.waitForFunction( () => window.__game.debug.audioState().music.playing === 'radio_1' );
	const heard = [], stations = Object.values( manifest.music ).filter( ( m ) => m.station ).length;
	for ( let k = 0; k < stations + 2; k ++ ) {

		heard.push( await page.evaluate( () => window.__game.systems.audio.station ) );
		await h.debug( 'setInput', { radio: true } ); await h.step( 0.05 ); await h.debug( 'setInput', null ); await h.step( 0.05 );
		await page.waitForFunction( () => { const m = window.__game.debug.audioState().music; return m.playing === m.wanted; } );

	}
	const events = await page.evaluate( () => window.__radio );
	h.log( `stations ${ JSON.stringify( heard ) }` );
	const names = Object.values( manifest.music ).filter( ( m ) => m.station ).map( ( m ) => m.station );
	h.assert( heard.slice( 0, stations ).join() === names.join() && heard[ stations ] === null && heard[ stations + 1 ] === names[ 0 ], 'T goes through every station and off' );
	h.assert( events.length === stations + 3 && events[ 0 ].station === names[ 0 ] && events[ 1 ].title && events[ stations ].station === null, `radio:change events ${ JSON.stringify( events ) }` );
	// the browser reports the end of a faded-out track through the main thread, which can be seconds late on a loaded machine: wait for it
	await page.waitForFunction( () => window.__game.debug.audioState().music.fading === 0, null, { timeout: 20000 } ).catch( () => {} );
	s = await state();
	h.assert( s.music.fading === 0 && s.music.inMemory.length <= 3, `old stations released ${ JSON.stringify( s.music ) }` );

	// --- engine follows the speed, horn holds, skid by event, siren of a pursuing car
	const idle = ( await state() ).loops.player[ 0 ];
	h.assert( idle?.id === 'sfx_engine_car_loop', 'engine idles' );
	await h.debug( 'setInput', { throttle: 1, horn: true } );
	for ( let k = 0; k < 20; k ++ ) { await h.step( 0.1 ); await wait( 15 ); }
	s = await state();
	h.log( `driving with radio and horn: ${ JSON.stringify( await h.debug( 'audioPeak' ) ) }` );
	h.log( `engine ${ idle.rate.toFixed( 2 ) } -> ${ s.loops.player[ 0 ].rate.toFixed( 2 ) }, horns ${ JSON.stringify( s.loops.horns ) }` );
	h.assert( s.loops.player[ 0 ].rate > idle.rate * 1.2 && s.loops.player[ 0 ].level > idle.level, 'engine revs' );
	h.assert( s.loops.horns.length === 1 && s.loops.horns[ 0 ].id === 'sfx_horn_car', 'horn holds for two seconds' );
	await h.debug( 'setInput', null ); await h.step( 0.05 );
	h.assert( ( await state() ).loops.horns.length === 0, 'horn released' );
	await page.evaluate( () => {

		const g = window.__game, v = g.player.vehicle, d = g.debug;
		const p = window.__patrol = g.entities.get( d.spawnVehicle( 'veh_patrol', v.x + v.sin * 30, v.z + v.cos * 30, v.heading + Math.PI ) );
		p.sirenOn = true; p.controller = { drive( w ) { w.controls.throttle = 0; w.controls.brake = 0; } }; p.vx = - v.sin * 20; p.vz = - v.cos * 20; p.wake();
		d.step( 0.25 );

	} );
	const come = ( await state() ).loops;
	h.assert( come.sirens.length === 1 && come.engines.some( ( e ) => e.vehicle === 'veh_patrol' ), `siren and engine of the patrol ${ JSON.stringify( come ) }` );
	h.assert( come.sirens[ 0 ].rate > 1.02, `approaching siren is higher (${ come.sirens[ 0 ].rate })` );
	await page.evaluate( () => { const g = window.__game, v = g.player.vehicle, p = window.__patrol; p.teleport( v.x - v.sin * 40, v.z - v.cos * 40, v.heading + Math.PI ); p.vx = - v.sin * 20; p.vz = - v.cos * 20; } );
	await wait( 40 ); await h.step( 0.05 ); await wait( 40 ); await h.step( 0.05 );
	const gone = ( await state() ).loops.sirens[ 0 ];
	h.assert( gone.rate < 0.98, `receding siren is lower (${ gone.rate })` );
	await page.evaluate( () => { const g = window.__game; g.entities.remove( window.__patrol ); for ( const f of window.__audioOnly.get( 'vehicle:skid' ) ) f( { vehicle: g.player.vehicle, intensity: 0.8 } ); g.debug.step( 0.02 ); } );
	s = await state();
	h.assert( s.loops.sirens.length === 0 && s.loops.skids.length === 1, 'siren ends with its car, skid sounds' );
	await h.step( 0.2 );
	h.assert( ( await state() ).loops.skids.length === 0, 'skid ends without events' );

	// --- scooter has its own engine
	await page.evaluate( () => { const g = window.__game, x = g.player.x, z = g.player.z, c = g.player.character; c.leaveVehicle(); const v = g.entities.get( g.debug.spawnVehicle( 'veh_scooter', x + 4, z, 0 ) ); c.enterVehicle( v, 0 ); g.debug.step( 0.1 ); } );
	h.assert( ( await state() ).loops.player[ 0 ].id === 'sfx_engine_scooter_loop', 'scooter engine' );

	// --- overclock and back, exactly
	await onlyAudio( 'ability:start', { id: 'overclock' } );
	await page.evaluate( () => { for ( const f of window.__game.events._handlers.get( 'ability:start' ) ) if ( String( f ).includes( 'setOverclock' ) ) f( { id: 'overclock' } ); } );
	await clock( 1.5 );
	s = await state();
	h.assert( s.detune < - 700 && s.tone < 1200 && s.last.includes( 'sfx_overclock_in' ), `slowed ${ s.detune } ${ s.tone }` );
	await onlyAudio( 'ability:end', { id: 'overclock' } );
	await page.evaluate( () => { for ( const f of window.__game.events._handlers.get( 'ability:end' ) ) if ( String( f ).includes( 'setOverclock' ) ) f( { id: 'overclock' } ); } );
	await clock( 1.5 );
	s = await state();
	h.assert( s.detune === 0 && s.tone === s.open, `restored exactly: ${ s.detune } ${ s.tone }` );

	// --- pause muffles, volume sliders work, UI still sounds
	await page.evaluate( () => window.__game.pause() );
	await clock( 1 );
	s = await state();
	h.assert( s.gains.world === 0 && s.gains.ambience === 0 && s.musicTone === 650 && s.music.playing, `paused ${ JSON.stringify( s.gains ) }` );
	await page.evaluate( () => { const g = window.__game; g.events.emit( 'settings:change', { key: 'musicVolume', value: 0 } ); g.events.emit( 'settings:change', { key: 'sfxVolume', value: 1 } ); g.systems.audio.play( 'sfx_ui_click' ); } );
	const clicked = ( await state() ).voices;
	await clock( 0.6 );
	s = await state();
	h.assert( s.gains.music === 0 && s.gains.sfx === 1 && clicked.includes( 'sfx_ui_click' ), 'sliders are live and the UI clicks' );
	await page.evaluate( () => { const g = window.__game; g.events.emit( 'settings:change', { key: 'musicVolume', value: g.settings.musicVolume } ); g.events.emit( 'settings:change', { key: 'sfxVolume', value: g.settings.sfxVolume } ); g.resume(); } );
	await clock( 1 );
	s = await state();
	h.assert( s.gains.world === 1 && s.musicTone === s.open, 'resumed' );

	// --- rain
	await h.debug( 'setWeather', 'rain', 0.1 ); await h.step( 0.5 ); await wait( 60 ); await h.step( 0.05 ); // a burst of steps is a single moment for the audio clock
	h.assert( ( await state() ).loops.rain > 0.5, 'rain bed' );

	// --- cost of update()
	const cost = await page.evaluate( () => { const g = window.__game, a = g.systems.audio, t = performance.now(); for ( let k = 0; k < 2000; k ++ ) a.update( 1 / 60, 1 / 60 ); return ( performance.now() - t ) / 2000; } );
	h.log( `update ${ cost.toFixed( 4 ) } ms` );

	// --- new game leaves nothing behind
	await h.debug( 'startNewGame', { hour: 3 } );
	await clock( 4 ); await h.step( 0.05 );
	s = await state();
	h.assert( s.loops.player.length + s.loops.horns.length + s.loops.sirens.length + s.loops.skids.length === 0 && s.music.playing === null && s.fading === 0, `clean reset ${ JSON.stringify( s ) }` );
	h.assert( s.loops.city < 0.5, 'quieter at night' );
	await page.evaluate( () => { window.__game.pause(); window.__game.quitToMenu(); window.__game.systems.audio.update( 0, 0.016 ); } );
	await page.waitForFunction( () => window.__game.debug.audioState().music.playing === 'music_menu' );

	// --- a hidden tab holds the audio clock, coming back continues
	const hide = ( on ) => page.evaluate( ( v ) => { Object.defineProperty( document, 'hidden', { configurable: true, get: () => v } ); document.dispatchEvent( new Event( 'visibilitychange' ) ); }, on );
	await hide( true );
	await page.waitForFunction( () => window.__game.debug.audioState().context === 'suspended' );
	await hide( false );
	await page.waitForFunction( () => window.__game.debug.audioState().context === 'running' );

}
