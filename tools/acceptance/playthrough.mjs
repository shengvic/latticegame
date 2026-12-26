/**
 * Acceptance run across all gameplay modules, the way a player meets them: street life, driving and radio, a fight,
 * the pursuit and its cooldown, a mission from start to reward, services and the save game, the big map and pause.
 * Every stage logs what it saw and takes a screenshot (`shots/accept-<backend>-<stage>.png`).
 */
const small = process.env.ACCEPT_SMALL === '1';
export const options = { quality: small ? 'low' : 'medium', width: small ? 800 : 1280, height: small ? 450 : 720 };

export async function run( page, h ) {

	const g = ( fn, arg ) => page.evaluate( fn, arg );
	const shot = ( name ) => h.shot( `accept-${ h.backend }-${ name }` );
	const soft = [];
	const check = ( cond, message ) => { if ( ! cond ) { soft.push( message ); h.log( `  !! ${ message }` ); } };

	await shot( '00-title' );
	await page.mouse.click( options.width / 2, options.height / 2 ); // a real gesture: unlocks audio if the menu wires it
	await h.debug( 'startNewGame', { hour: 17.5 } );
	await h.step( 1 );

	// --- 1. street life ------------------------------------------------------------------------------------------
	await h.step( 20 );
	const life = await g( () => {

		const e = window.__game.entities, by = ( list ) => list.reduce( ( m, x ) => { const k = x.owner ?? 'none'; m[ k ] = ( m[ k ] ?? 0 ) + 1; return m; }, {} );
		const moving = e.vehicles.filter( ( v ) => v.owner === 'traffic' && Math.abs( v.velocity ) > 1 ).length;
		return { vehicles: by( e.vehicles ), characters: by( e.characters.filter( ( c ) => ! c.removed ) ), moving };

	} );
	h.log( 'life', JSON.stringify( life ) );
	check( ( life.vehicles.traffic ?? 0 ) >= 4, 'traffic vehicles present' );
	check( life.moving >= 2, 'traffic is moving' );
	check( ( life.characters.ped ?? 0 ) >= 4, 'pedestrians present' );
	await shot( '01-street' );

	// --- 2. HUD state ---------------------------------------------------------------------------------------------
	const hud = await g( () => {

		const s = window.__game.systems;
		return { cash: s.economy.cash, weapon: s.combat.weapon, trace: s.trace.level, missions: s.missions.list().map( ( m ) => `${ m.id }:${ m.state }` ), station: s.audio.station, text: document.body.innerText.replace( /\s+/g, ' ' ).slice( 0, 400 ) };

	} );
	h.log( 'hud', JSON.stringify( hud ) );
	check( hud.cash === 500, `new game cash is 500 (got ${ hud.cash })` );
	check( hud.missions.length >= 6, 'missions listed' );
	check( ! /undefined|NaN|\[object/.test( hud.text ), 'no undefined / NaN in the UI text' );

	// --- 3. combat ------------------------------------------------------------------------------------------------
	await g( () => { const G = window.__game; G.debug.giveAll(); G.systems.combat.equip( 'pistol' ); } );
	const target = await g( () => {

		const G = window.__game, p = G.player.character, f = { x: Math.sin( p.heading ), z: Math.cos( p.heading ) };
		const id = G.debug.spawnCharacter( 'char_ped_office', p.x + f.x * 7, p.z + f.z * 7, p.heading + Math.PI );
		return id;

	} );
	await h.step( 0.5 );
	const seen = await g( ( id ) => {

		const G = window.__game, log = ( window.__accept = { fire: 0, derez: 0, crime: 0, trace: [], sfx: 0 } );
		G.events.on( 'weapon:fire', () => log.fire ++ ); G.events.on( 'character:derez', () => log.derez ++ );
		G.events.on( 'crime', () => log.crime ++ ); G.events.on( 'trace:change', ( e ) => log.trace.push( e.level ) );
		const t = G.entities.get( id ), p = G.player.character;
		// Ambient passers-by walk here and one in the line of fire takes the shots, so whoever stands in it is removed. The step
		// afterwards matters: until then the physics still finds the removed ones.
		const aim = () => { const d = { x: t.x - p.x, y: 0, z: t.z - p.z }; return { d, n: Math.hypot( d.x, d.z ) }; };
		let { d, n } = aim();
		const inLine = G.entities.characters.filter( ( c ) => { const a = ( ( c.x - p.x ) * d.x + ( c.z - p.z ) * d.z ) / n, b = ( ( c.x - p.x ) * d.z - ( c.z - p.z ) * d.x ) / n; return c !== p && c !== t && ! c.vehicle && a > - 1 && a < n + 1 && Math.abs( b ) < 1.2; } );
		for ( const c of inLine ) G.entities.remove( c );
		G.debug.step( 1 / 60 ); ( { d, n } = aim() );
		const from = { x: p.x, y: p.y + 1.4, z: p.z };
		for ( let i = 0; i < 6; i ++ ) G.systems.combat.fire( p, 'pistol', from, { x: d.x / n, y: - 0.02, z: d.z / n } );
		return { health: t.health, dead: t.dead ?? t.health <= 0 };

	}, target );
	await shot( '02-shot' );
	await h.step( 4 );
	const after = await g( () => ( { ...window.__accept, level: window.__game.systems.trace.level, ammo: window.__game.systems.combat.ammo } ) );
	h.log( 'combat', JSON.stringify( seen ), JSON.stringify( after ) );
	check( after.fire >= 6, 'weapon:fire events' );
	check( seen.dead, 'six pistol hits kill a civilian' );
	check( after.derez >= 1, 'the body derezzes' );

	// --- 4. pursuit -----------------------------------------------------------------------------------------------
	// A player who stands still at level 3 is shot or arrested within half a minute, and either one clears TRACE:
	// the check is the largest number of units seen on the way, with the player kept alive.
	await g( () => { window.__game.player.character.invulnerable = true; } );
	await h.debug( 'setTrace', 3 );
	const chase = { most: 0, levels: [] };
	for ( let t = 0; t < 12 && chase.most < 2; t ++ ) {

		await h.step( 2.5 );
		const now = await g( () => { const s = window.__game.systems; return { level: s.trace.level, count: s.enforcers.count }; } );
		chase.most = Math.max( chase.most, now.count ); chase.levels.push( now.level ); chase.seconds = ( t + 1 ) * 2.5;

	}
	h.log( 'chase', JSON.stringify( chase ) );
	check( chase.most >= 2, 'enforcers arrive at level 3' );
	await shot( '03-chase' );
	await g( () => { const s = window.__game.systems; window.__game.player.character.invulnerable = false; s.trace.clear(); s.enforcers.clear(); } );
	await h.step( 2 );
	check( await g( () => window.__game.systems.trace.level ) === 0, 'trace cleared' );

	// --- 5. driving + radio ---------------------------------------------------------------------------------------
	await g( () => { const G = window.__game, p = G.world.city.nearestLane( 76, 330, { heading: Math.PI } ); G.debug.teleport( p.x, p.z, p.heading ); G.debug.spawnVehicle( 'veh_scooter', p.x, p.z, p.heading ); } );
	await h.step( 0.5 );
	await h.debug( 'enterNearestVehicle', 6 );
	await h.step( 2 );
	await h.debug( 'setInput', { throttle: 1 } ); await h.step( 5 );
	await h.debug( 'setInput', { throttle: 1, radio: true } ); await h.step( 0.1 );
	await h.debug( 'setInput', { throttle: 1 } ); await h.step( 1 );
	const drive = await g( () => { const G = window.__game; return { ...G.debug.player(), station: G.systems.audio.station, audio: G.debug.audioState?.() ?? null }; } );
	h.log( 'drive', JSON.stringify( drive ).slice( 0, 600 ) );
	check( drive.mode === 'driving' && drive.speed > 6, 'driving a scooter' );
	await shot( '04-drive' );
	await h.debug( 'setInput', null );

	// --- 6. mission 1 from start to reward ------------------------------------------------------------------------
	const cash0 = await g( () => window.__game.systems.economy.cash );
	await h.debug( 'mission', 'm1_last_order' );
	await h.step( 2 );
	const m = await g( () => { const a = window.__game.systems.missions.active; return a && { id: a.id, title: a.title, objective: a.objective, target: a.target, timeLeft: a.timeLeft }; } );
	h.log( 'mission', JSON.stringify( m ) );
	check( m && m.objective, 'mission 1 active with an objective' );
	await shot( '05-mission' );
	for ( let i = 0; i < 12 && await g( () => !! window.__game.systems.missions.active ); i ++ ) { await h.debug( 'missionSkip' ); await h.step( 1.5 ); }
	await h.step( 3 );
	const done = await g( () => { const s = window.__game.systems; return { active: !! s.missions.active, cash: s.economy.cash, list: s.missions.list().map( ( x ) => `${ x.id }:${ x.state }` ), owned: s.combat.owned }; } );
	h.log( 'mission end', JSON.stringify( done ) );
	check( ! done.active && done.cash >= cash0 + 1200, 'mission 1 pays its reward' );
	check( done.list.some( ( s ) => s === 'm2_tail:available' ), 'mission 2 unlocked' );
	await shot( '06-passed' );

	// --- 7. save / load -------------------------------------------------------------------------------------------
	const saved = await g( () => { const e = window.__game.systems.economy; e.saveGame(); return e.hasSave(); } );
	check( saved, 'save game written' );

	// --- 8. effects, weather, night -------------------------------------------------------------------------------
	await h.debug( 'setTimeOfDay', 21 );
	await h.debug( 'setWeather', 'rain', 1 );
	await g( () => { const G = window.__game, p = G.player.character ?? G.player.vehicle, f = G.player.vehicle ?? p; G.systems.combat.explode( f.x + 9, 0.5, f.z + 9, 6, 0, null ); G.systems.effects.glitchBurst?.( f.x, 1, f.z + 5, 1 ); } );
	await h.step( 0.35 );
	await shot( '07-night-rain-fx' );
	await h.step( 10 );

	// --- 9. big map and pause -------------------------------------------------------------------------------------
	await g( () => window.__game.systems.bigmap.toggle() );
	await h.debug( 'frames', 3 );
	check( await g( () => window.__game.systems.bigmap.open ), 'big map opens' );
	await shot( '08-bigmap' );
	await g( () => window.__game.systems.bigmap.toggle() );
	await g( () => window.__game.pause() );
	await shot( '09-pause' );
	await g( () => window.__game.resume() );

	// --- 10. soak -------------------------------------------------------------------------------------------------
	await h.debug( 'setInput', { throttle: 1 } ); await h.step( 20 ); await h.debug( 'setInput', null ); await h.step( 20 );
	const end = await h.stats();
	h.log( 'stats', JSON.stringify( end ) );
	const finite = await g( () => { const G = window.__game; return G.entities.vehicles.every( ( v ) => Number.isFinite( v.x + v.z + v.heading ) ) && G.entities.characters.every( ( c ) => c.removed || Number.isFinite( c.x + c.z ) ); } );
	check( finite, 'all entity positions finite' );
	h.assert( soft.length === 0, `${ soft.length } check(s) failed: ${ soft.join( ' | ' ) }` );

}
