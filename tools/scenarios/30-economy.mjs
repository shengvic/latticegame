/** Services with prices and refusals, pickups, the 20 shards, the save game (round trip, broken data). */
export const options = { quality: 'low', width: 960, height: 540 };

export async function run( page, h ) {

	const ev = ( fn, arg ) => page.evaluate( fn, arg );
	const cash = () => ev( () => window.__game.profile.cash );
	const press = async ( action, hold = 0.05 ) => { await h.debug( 'setInput', { [ action ]: true } ); await h.step( hold ); await h.debug( 'setInput', null ); await h.step( 0.05 ); };
	const place = ( x, z ) => ev( ( [ x, z ] ) => { const g = window.__game; if ( g.player.vehicle ) g.player.exit(); g.player.spawn( x, z, g.player.heading, 'teleport' ); }, [ x, z ] );
	const toast = () => ev( () => window.__toasts[ window.__toasts.length - 1 ]?.text );

	await ev( () => { window.__game.save.remove( 'slot1' ); } );
	h.assert( await ev( () => window.__game.systems.economy.hasSave() ) === false && await ev( () => window.__game.systems.economy.loadGame() ) === false, 'no save to begin with' );
	await h.debug( 'startNewGame', { hour: 17.5 } );
	await ev( () => {

		const g = window.__game;
		window.__toasts = []; window.__prompts = new Map(); window.__got = [];
		g.events.on( 'toast', ( t ) => window.__toasts.push( { ...t } ) );
		g.events.on( 'prompt:set', ( p ) => window.__prompts.set( p.id, p.text ) );
		g.events.on( 'prompt:clear', ( p ) => window.__prompts.delete( p.id ) );
		g.events.on( 'pickup:collect', ( p ) => window.__got.push( { ...p } ) );
		window.__poi = ( kind, k = 0 ) => { const p = g.world.city.poisOf( kind )[ k ]; return { x: p.x, z: p.z, heading: p.heading, id: p.id }; };
		window.__writes = 0;
		g.events.on( 'save:written', () => window.__writes ++ );

	} );
	h.assert( await cash() === 500, 'a new game starts with 500' );

	// ---- phở ---------------------------------------------------------------------------------------------------------

	const stalls = await ev( () => { const g = window.__game; return g.world.city.props.list.filter( ( p ) => p.kind === 'prop_stall' && ! p.removed ).map( ( p ) => ( { x: p.x + Math.sin( p.yaw ) * 1.4, z: p.z + Math.cos( p.yaw ) * 1.4 } ) ).filter( ( p ) => g.physics.isFree( p.x, p.z, 0.36 ) ).length; } );
	const clinic = await ev( () => window.__poi( 'clinic' ) );
	await place( clinic.x, clinic.z ); await h.step( 0.3 );
	h.assert( ( await ev( () => window.__prompts.get( 'interact' ) ) )?.includes( '₫60' ), `phở prompt with price (${ await ev( () => window.__prompts.get( 'interact' ) ) })` );
	await press( 'interact' );
	h.assert( await cash() === 500, 'nothing charged at full health' );
	await ev( () => { window.__game.player.character.health = 30; } );
	await press( 'interact' );
	h.assert( await cash() === 440 && ( await h.player() ).health === 100, 'phở heals for 60' );
	await ev( () => { window.__game.player.character.health = 30; } );
	await h.debug( 'cash', - 400 ); await press( 'interact' );
	h.assert( await cash() === 40 && ( await h.player() ).health === 30 && /60/.test( await toast() ), `refused without money: ${ await toast() }` );
	h.log( `${ stalls } stalls with free standing room` );
	await h.step( 0.2 );

	// ---- vendor --------------------------------------------------------------------------------------------------------

	await h.debug( 'cash', 5000 );
	const vendor = await ev( () => window.__poi( 'vendor' ) );
	await place( vendor.x, vendor.z ); await h.step( 1.2 );
	await press( 'interact' );
	h.assert( await ev( () => window.__game.systems.interactions.menu.isOpen ), 'vendor list opens' );
	await h.shot( `30-${ h.backend }-vendor` );
	let before = await cash();
	await press( 'weapon1' );
	h.assert( await cash() === before - 600, `pistol costs 600 (${ before } -> ${ await cash() })` );
	const armed = await ev( () => window.__game.systems.combat.owned ?? null );
	if ( armed ) {

		h.assert( armed.includes( 'pistol' ), 'pistol owned' );
		await press( 'weapon1' );
		h.assert( await cash() === before - 680, 'then the row sells ammo for 80' );
		h.assert( await ev( () => window.__game.systems.combat.weapon ) !== undefined, 'combat still fine' );

	}

	// the same keys and the wheel choose rows here: the gun in the hand must not change with them
	const weapon = () => ev( () => window.__game.systems.combat.weapon );
	if ( armed ) {

		await ev( () => { window.__game.systems.combat.equip( 'pistol' ); } );
		for ( const key of [ 'weapon1', 'weaponNext', 'weaponPrev', 'weaponPrev', 'weapon3' ] ) {

			await press( key );
			h.assert( await weapon() === 'pistol' && await ev( () => window.__game.systems.interactions.menu.isOpen ), `${ key } in an open shop list leaves the weapon alone (${ await weapon() })` );

		}

	}

	before = await cash();
	await press( 'weapon2' );
	h.assert( await cash() === before, 'SMG is locked before the story opens it' );
	await press( 'weapon4' );
	h.assert( await cash() === before - 400 && await ev( () => window.__game.player.character.armor ) === 100, 'armor vest' );
	await ev( () => { const p = window.__game.player.character; p.teleport( p.x + 6, p.z ); } ); await h.step( 0.2 );
	h.assert( ! await ev( () => window.__game.systems.interactions.menu.isOpen ), 'walking away closes the list' );
	if ( armed ) {

		await press( 'weaponNext' ); h.assert( await weapon() === 'fists', 'the wheel switches weapons again once the list is closed' );
		await press( 'weapon2' ); h.assert( await weapon() === 'pistol', 'and so do the number keys' );

	}

	// ---- scrub booth ----------------------------------------------------------------------------------------------------

	const booth = await ev( () => window.__poi( 'scrub' ) );
	await place( booth.x, booth.z );
	await ev( () => { window.__game.systems.trace.setLevel( 2 ); } );
	await h.step( 0.15 );
	before = await cash();
	await press( 'interact' );
	h.assert( await cash() === before - 500 && await ev( () => window.__game.systems.trace.level ) === 0, `scrubbed level 2 for 500 (${ before } -> ${ await cash() }, ${ await toast() })` );

	// ---- garage -----------------------------------------------------------------------------------------------------------

	await ev( () => {

		const g = window.__game, p = window.__poi( 'garage' ), l = g.world.city.nearestLane( p.x, p.z );
		g.systems.traffic.clearArea( l.x, l.z, 25 );
		const v = g.entities.spawnVehicle( 'veh_hatch', l, l.heading, { owner: 'player', color: 0xb83a34 } );
		g.player.character.enterVehicle( v, 0 ); v.damage( 40 );

	} );
	await h.step( 0.4 );
	h.assert( await ev( () => window.__prompts.has( 'interact' ) ), 'garage prompt in the car on the street' );
	await press( 'interact' );
	await h.shot( `30-${ h.backend }-garage` );
	before = await cash();
	const colour = await ev( () => window.__game.player.vehicle.color.getHex() );
	await press( 'weapon1' );
	h.assert( await cash() === before - 200 && await ev( () => window.__game.player.vehicle.health === window.__game.player.vehicle.def.health ), 'repaired for 200' );
	await press( 'weapon2' );
	h.assert( await cash() === before - 350 && await ev( () => window.__game.player.vehicle.color.getHex() ) !== colour, 'resprayed for 150' );

	// ---- pickups -----------------------------------------------------------------------------------------------------------

	const field = await ev( () => { const p = window.__poi( 'spawn' ); return p; } );
	await place( field.x, field.z );
	await ev( ( f ) => { const g = window.__game, c = g.player.character; c.health = 50; c.armor = 0; [ 'cash', 'health', 'armor', 'ammo', 'shard', 'data', 'case' ].forEach( ( k, i ) => g.systems.pickups.spawn( k, f.x + 0.2, f.z + 2.6 + i * 1.5, undefined, { exact: true } ) ); g.camera.snap( 0 ); }, field );
	await h.step( 0.3 );
	await ev( ( f ) => window.__game.debug.view( { eye: [ f.x + 6, 2.6, f.z + 6.5 ], target: [ f.x, 0.6, f.z + 7.2 ] } ), field );
	await h.step( 0.05 );
	await h.shot( `30-${ h.backend }-pickups` );
	await h.debug( 'view', null );
	const walk = await ev( ( f ) => { const g = window.__game; g.player.spawn( f.x + 0.2, f.z, 0, 'teleport' ); g.camera.snap( 0 ); g.input.inject( { forward: true } ); g.debug.step( 3.2 ); g.input.inject( null ); return window.__got.map( ( p ) => p.kind ); }, field );
	h.log( `walked through: ${ walk }` );
	h.assert( [ 'cash', 'health', 'armor' ].every( ( k ) => walk.includes( k ) ), 'pickups are collected on foot' );
	const c = await ev( () => ( { health: window.__game.player.character.health, armor: window.__game.player.character.armor } ) );
	h.assert( c.health === 85 && c.armor === 50, `health +35, armor +50 (${ JSON.stringify( c ) })` );
	await ev( () => { const g = window.__game; for ( const p of [ ...g.systems.pickups.list ] ) if ( p.kind !== 'shard' || ! p.shard ) g.systems.pickups.remove( p ); const e = g.entities.spawnCharacter( 'char_guard', g.world.city.poisOf( 'spawn' )[ 0 ], 0 ); e.damage( 1e4 ); } );
	await ev( () => { const g = window.__game; for ( let k = 0; k < 60; k ++ ) g.systems.pickups.spawn( 'cash', - 100 + k, - 72 ); } );
	h.assert( await ev( () => window.__game.systems.pickups.list.filter( ( p ) => p.life > 0 ).length ) <= 40, 'drops are capped' );
	await h.step( 61 );
	h.assert( await ev( () => window.__game.systems.pickups.list.filter( ( p ) => p.life > 0 ).length ) === 0, 'drops expire' );

	// ---- shards ------------------------------------------------------------------------------------------------------------

	before = await cash();
	const shards = await ev( () => window.__game.world.city.poisOf( 'shard' ).map( ( p ) => ( { x: p.x, z: p.z } ) ) );
	h.assert( shards.length === 20, '20 shards' );
	for ( const [ i, p ] of shards.entries() ) { await place( p.x, p.z ); await ev( () => { window.__game.player.character.invulnerable = true; } ); await h.step( 0.05 ); if ( i === 9 ) h.assert( await ev( () => window.__game.profile.shards.length ) === 10, 'ten found' ); }
	await ev( () => { window.__game.player.character.invulnerable = false; } );
	h.assert( await ev( () => window.__game.profile.shards.length ) === 20 && await cash() === before + 20 * 250 + 5000, `all shards: ${ before } -> ${ await cash() }` );

	// ---- save ---------------------------------------------------------------------------------------------------------------

	await ev( () => { const g = window.__game; g.profile.missions.m1_last_order = 'done'; g.profile.stats.fares = 3; g.systems.trace.clear(); g.debug.setTimeOfDay( 21.5 ); } );
	await place( vendor.x, vendor.z ); await h.step( 0.1 );
	const w = await ev( () => window.__writes );
	await h.step( 61 );
	h.assert( await ev( () => window.__writes ) > w, 'autosave within a minute' );
	const saved = await ev( () => { const g = window.__game; g.systems.economy.saveGame(); return { cash: g.profile.cash, shards: g.profile.shards.length, x: g.player.x, z: g.player.z, hour: g.world.env.hour, owned: g.systems.combat.owned?.slice() ?? null, health: g.player.character.health }; } );
	await h.debug( 'startNewGame', {} );
	h.assert( await cash() === 500 && await ev( () => window.__game.systems.pickups.list.length ) === 20, 'a new game starts clean' );
	const loaded = await ev( () => { const g = window.__game, ok = g.systems.economy.loadGame(); g.debug.step( 0.05 ); return { ok, state: g.state, cash: g.profile.cash, shards: g.profile.shards.length, left: g.systems.pickups.list.filter( ( p ) => p.shard ).length, x: g.player.x, z: g.player.z, hour: g.world.env.hour, owned: g.systems.combat.owned?.slice() ?? null, health: g.player.character.health, fares: g.profile.stats.fares, m: g.systems.missions.list().slice( 0, 3 ).map( ( q ) => q.state ).join() }; } );
	h.log( `loaded ${ JSON.stringify( loaded ) }` );
	h.assert( loaded.ok && loaded.state === 'playing' && loaded.cash === saved.cash && loaded.shards === 20 && loaded.left === 0 && loaded.fares === 3, 'progress restored' );
	h.assert( Math.hypot( loaded.x - saved.x, loaded.z - saved.z ) < 1 && Math.abs( loaded.hour - saved.hour ) < 0.05 && Math.abs( loaded.health - saved.health ) < 0.01, `place, time and health restored: ${ JSON.stringify( saved ) }` );
	h.assert( JSON.stringify( loaded.owned ) === JSON.stringify( saved.owned ), 'weapons restored' );
	h.assert( loaded.m === 'done,available,locked', `missions ${ loaded.m }` );

	// broken data never throws and never half-loads
	const broken = await ev( () => {

		const g = window.__game, e = g.systems.economy, out = [];
		for ( const raw of [ '{', 'null', '[]', '42', '"x"', '{}', '{"version":99}' ] ) { localStorage.setItem( 'lattice:slot1', raw ); out.push( e.hasSave() || e.loadGame() ); }
		localStorage.setItem( 'lattice:slot1', JSON.stringify( { version: 1, cash: 'NaN', shards: [ 'shard_1', 'shard_1', 7, 'nope' ], missions: { m2_tail: 'done', evil: 1 }, stats: [ 1 ], pos: { x: 1e9 }, hour: 'late', health: - 5, combat: 'gun' } ) );
		const ok = e.loadGame(); g.debug.step( 0.1 );
		return { out, ok, cash: g.profile.cash, shards: g.profile.shards, missions: Object.keys( g.profile.missions ), x: g.player.x, health: g.player.character.health };

	} );
	h.assert( broken.out.every( ( v ) => v === false ), `unusable saves are ignored: ${ broken.out }` );
	h.assert( broken.ok && broken.cash === 500 && broken.shards.join() === 'shard_1' && broken.missions.length === 0 && Math.abs( broken.x ) < 596 && broken.health >= 1, `damaged save is repaired: ${ JSON.stringify( broken ) }` );

	// storage that starts to refuse writes: the session goes on from memory
	const full = await ev( () => { const g = window.__game, set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error( 'QuotaExceeded' ); }; g.debug.cash( 777 ); const kept = g.systems.economy.saveGame(), want = g.profile.cash; Storage.prototype.setItem = set; const ok = g.systems.economy.loadGame(); return { kept, ok, same: g.profile.cash === want }; } );
	h.assert( full.kept === false && full.ok && full.same, `full storage falls back to memory ${ JSON.stringify( full ) }` );

	// blocked from the start, as in a sandboxed frame
	const blocked = await ev( async () => { const { SaveStore } = await import( './src/core/save.js' ); const get = Object.getOwnPropertyDescriptor( Window.prototype, 'localStorage' ) ?? Object.getOwnPropertyDescriptor( window, 'localStorage' ); Object.defineProperty( window, 'localStorage', { configurable: true, get() { throw new DOMException( 'denied', 'SecurityError' ); } } ); const s = new SaveStore(); s.set( 'a', { b: 1 } ); const r = { v: s.get( 'a' )?.b, none: s.get( 'zz', 5 ), persistent: s.persistent }; if ( get ) Object.defineProperty( window, 'localStorage', get ); return r; } );
	h.assert( blocked.v === 1 && blocked.none === 5 && ! blocked.persistent, 'blocked localStorage works from memory' );

	await ev( () => window.__game.save.remove( 'slot1' ) );
	h.log( JSON.stringify( await h.stats() ) );

}
