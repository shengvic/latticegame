import { ECONOMY_TEXT } from './economy-text.js';

const SLOT = 'slot1', VERSION = 1, AUTOSAVE = 60, START_CASH = 500;

export const PRICES = {
	pho: 60, scrub: 250, repair: 200, respray: 150, armor: 400,
	weapon: { pistol: 600, smg: 2200, shotgun: 1800 },
	clip: { pistol: 80, smg: 150, shotgun: 120 }
};
const WEAPONS = [ 'pistol', 'smg', 'shotgun' ];
export const CLIP = { pistol: 12, smg: 30, shotgun: 6 }, MAX_RESERVE = { pistol: 96, smg: 240, shotgun: 36 };
/** Story mission that has to be done before the vendor sells a weapon. */
const UNLOCK = { pistol: null, smg: 'm2_tail', shotgun: 'm3_seams' };
const SERVICE_COLOR = { vendor: '#ff3d8b', scrub: '#27d9c8', garage: '#ffb347', clinic: '#8fe3a0' };
const SERVICES = Object.keys( SERVICE_COLOR );

/** ₫12.500 */
export const money = ( n ) => '₫' + String( Math.round( n ) ).replace( /\B(?=(\d{3})+(?!\d))/g, '.' );

/**
 * Wallet, services and the save game. Cash lives in game.profile.cash; go through add() / spend() so 'cash:change'
 * fires. The save sits in game.save slot 'slot1'; everything read from it is checked field by field.
 */
export function createEconomy( game ) {

	game.i18n.extend( 'vi', ECONOMY_TEXT.vi ); game.i18n.extend( 'en', ECONOMY_TEXT.en );
	const t = ( k, v ) => game.i18n.t( k, v );
	const toast = ( text, kind = 'info', seconds = 3 ) => game.events.emit( 'toast', { text, kind, seconds } );
	const change = ( delta, reason ) => { game.profile.cash += delta; game.events.emit( 'cash:change', { cash: game.profile.cash, delta, reason } ); };
	let saveTimer = 0, markTimer = 0;
	const marks = {};
	for ( const k of SERVICES ) marks[ k ] = { spec: { x: 0, z: 0, radius: k === 'garage' ? 4 : 1.3, color: SERVICE_COLOR[ k ], kind: 'ring' }, poi: null };

	/** Charges the price or explains why not. */
	function pay( amount, reason ) {

		if ( api.spend( amount, reason ) ) return true;
		toast( t( 'shop.poor', { price: money( amount ) } ), 'bad' );
		game.events.emit( 'sfx', { id: 'sfx_empty' } );
		return false;

	}

	// ---- services --------------------------------------------------------------------------------------------

	function eat() {

		const c = game.player.character;
		if ( c.health >= c.maxHealth ) { toast( t( 'shop.pho.full' ) ); return; }
		if ( ! pay( PRICES.pho, 'pho' ) ) return;
		c.health = c.maxHealth;
		toast( t( 'shop.pho.done' ), 'good' );
		api.saveGame();

	}

	const owns = ( id ) => !! game.systems.combat.owned?.includes( id );
	/** Reserve rounds of any owned gun. */
	const reserve = ( id ) => { const { combat } = game.systems; return combat.weapon === id ? combat.ammo?.reserve ?? 0 : combat.serialize?.().owned?.[ id ]?.reserve ?? 0; };
	const ammoFull = ( id ) => reserve( id ) >= MAX_RESERVE[ id ];

	function vendorRows() {

		const { combat } = game.systems, c = game.player.character;
		const rows = WEAPONS.map( ( id ) => {

			const name = t( 'wpn.' + id );
			if ( owns( id ) ) {

				if ( ammoFull( id ) ) return { label: t( 'shop.ammo.full', { name } ), off: true, act() { toast( t( 'shop.ammo.full', { name } ) ); } };
				return { label: t( 'shop.ammo', { name, n: CLIP[ id ] } ), price: money( PRICES.clip[ id ] ), act() {

					if ( ! pay( PRICES.clip[ id ], 'ammo' ) ) return;
					combat.addAmmo?.( id, CLIP[ id ] );
					bought( t( 'shop.ammo', { name, n: CLIP[ id ] } ) );

				} };

			}

			if ( UNLOCK[ id ] && game.profile.missions[ UNLOCK[ id ] ] !== 'done' ) return { label: t( 'shop.locked', { name } ), off: true, act() { toast( t( 'shop.locked', { name } ), 'bad' ); } };
			return { label: name, price: money( PRICES.weapon[ id ] ), act() {

				if ( ! pay( PRICES.weapon[ id ], 'weapon' ) ) return;
				combat.give?.( id, CLIP[ id ] * 2 );
				bought( name );

			} };

		} );
		rows.push( c.armor >= 100 ? { label: t( 'shop.armor.full' ), off: true, act() { toast( t( 'shop.armor.full' ) ); } }
			: { label: t( 'shop.armor' ), price: money( PRICES.armor ), act() { if ( ! pay( PRICES.armor, 'armor' ) ) return; c.armor = 100; bought( t( 'shop.armor' ) ); } } );
		return rows;

	}

	function bought( name ) { toast( t( 'shop.bought', { name } ), 'good' ); api.saveGame(); }

	function scrub() {

		const { trace } = game.systems;
		if ( trace.level <= 0 ) { toast( t( 'shop.scrub.clean' ) ); return; }
		if ( game.systems.missions.holdsTrace ) { toast( t( 'shop.scrub.held' ), 'bad' ); return; }
		if ( trace.seen ) { toast( t( 'shop.scrub.seen' ), 'bad' ); return; }
		if ( ! pay( PRICES.scrub * trace.level, 'scrub' ) ) return;
		trace.clear();
		toast( t( 'shop.scrub.done' ), 'good' );
		api.saveGame();

	}

	function garageRows() {

		const v = game.player.vehicle, { trace } = game.systems;
		if ( ! v ) return [];
		const intact = v.health >= v.def.health, fixedLivery = v.def.colors.length < 2;
		return [
			intact ? { label: t( 'shop.repair.full' ), off: true, act() { toast( t( 'shop.repair.full' ) ); } }
				: { label: t( 'shop.repair' ), price: money( PRICES.repair ), act() { if ( ! pay( PRICES.repair, 'repair' ) ) return; v.repair(); toast( t( 'shop.repair.done' ), 'good' ); api.saveGame(); } },
			fixedLivery ? { label: t( 'shop.respray.no' ), off: true, act() { toast( t( 'shop.respray.no' ), 'bad' ); } }
				: { label: t( 'shop.respray' ), price: money( PRICES.respray ), act() {

					if ( ! pay( PRICES.respray, 'respray' ) ) return;
					const old = v.color.getHex(), tints = game.assets.manifest.models?.[ v.def.id ]?.tints, list = ( tints?.length > 1 ? tints : v.def.colors );
					for ( let k = 0; k < 8; k ++ ) { v.color.set( game.rng.pick( list ) ); if ( v.color.getHex() !== old ) break; }
					const cd = trace.cooldown, cool = !! cd?.active;
					if ( cool ) { if ( trace.halveCooldown ) trace.halveCooldown(); else try { cd.remaining *= 0.5; } catch { /* read-only */ } }
					toast( t( cool ? 'shop.respray.cool' : 'shop.respray.done' ), 'good' );
					api.saveGame();

				} }
		];

	}

	function registerServices() {

		const { interactions } = game.systems, { city } = game.world, { menu } = interactions;
		for ( const p of city.props.list ) {

			if ( p.kind !== 'prop_stall' || p.removed ) continue;
			interactions.register( { x: p.x + Math.sin( p.yaw ) * 1.4, z: p.z + Math.cos( p.yaw ) * 1.4, radius: 1.9, enabled: () => p.alive, text: () => t( 'shop.pho', { price: money( PRICES.pho ) } ), onInteract: eat } );

		}

		for ( const p of city.poisOf( 'vendor' ) ) interactions.register( { x: p.x, z: p.z, radius: 2.2, text: () => t( 'shop.vendor' ),
			onInteract() { menu.open( { x: p.x, z: p.z, radius: 2.6, where: 'foot', title: () => t( 'shop.vendor.title' ), rows: vendorRows } ); } } );
		for ( const p of city.poisOf( 'scrub' ) ) interactions.register( { x: p.x, z: p.z, radius: 2.2, onInteract: scrub,
			text: () => { const l = game.systems.trace.level; return l > 0 ? t( 'shop.scrub', { price: money( PRICES.scrub * l ) } ) : t( 'shop.scrub.idle' ); } } );
		for ( const p of city.poisOf( 'garage' ) ) interactions.register( { x: p.x, z: p.z, radius: 9, where: 'vehicle', maxSpeed: 3, text: () => t( 'shop.garage' ), enabled: () => game.player.character.seat === 0,
			onInteract() { menu.open( { x: p.x, z: p.z, radius: 10, where: 'vehicle', title: () => t( 'shop.garage.title' ), rows: garageRows } ); } } );

	}

	/** Ground rings at the closest service of each kind, so they can be found from the street. */
	function markServices() {

		const { effects } = game.systems, { x, z } = game.player;
		for ( let i = 0; i < SERVICES.length; i ++ ) {

			const kind = SERVICES[ i ], m = marks[ kind ];
			let p = game.world.city.nearestPoi( kind, x, z );
			if ( p && ( p.x - x ) ** 2 + ( p.z - z ) ** 2 > 90 * 90 ) p = null;
			if ( p === m.poi ) continue;
			m.poi = p;
			if ( p ) { m.spec.x = p.x; m.spec.z = p.z; }
			effects.setMarker?.( 'svc:' + kind, p ? m.spec : null );

		}

	}

	// ---- save ------------------------------------------------------------------------------------------------

	/** Reads the slot and returns only what makes sense, or null. */
	function read() {

		const d = game.save.get( SLOT );
		if ( ! d || typeof d !== 'object' || d.version !== VERSION ) return null;
		const num = ( v, lo, hi, def ) => typeof v === 'number' && Number.isFinite( v ) ? Math.min( hi, Math.max( lo, v ) ) : def;
		const { city } = game.world, known = new Set( city.poisOf( 'shard' ).map( ( p ) => p.id ) );
		const missions = {}, stats = { started: true };
		for ( const id of game.systems.missions.storyIds ?? [] ) { if ( d.missions?.[ id ] !== 'done' ) break; missions[ id ] = 'done'; }
		if ( d.stats && typeof d.stats === 'object' ) for ( const [ k, v ] of Object.entries( d.stats ) ) if ( typeof v === 'boolean' || Number.isFinite( v ) ) stats[ k ] = v;
		const spawn = city.poisOf( 'spawn' )[ 0 ];
		let x = num( d.pos?.x, - 590, 590, null ), z = num( d.pos?.z, - 590, 590, null );
		if ( x === null || z === null ) { x = spawn.x; z = spawn.z; }
		return {
			cash: Math.round( num( d.cash, 0, 1e9, START_CASH ) ), missions, stats, x, z,
			shards: Array.isArray( d.shards ) ? [ ...new Set( d.shards ) ].filter( ( s ) => known.has( s ) ) : [],
			heading: num( d.pos?.heading, - 10, 10, 0 ), hour: num( d.hour, 0, 23.99, undefined ),
			health: num( d.health, 1, 100, 100 ), armor: num( d.armor, 0, 100, 0 ), combat: d.combat && typeof d.combat === 'object' ? d.combat : null
		};

	}

	const api = {

		money,
		get cash() { return game.profile.cash; },
		add( amount, reason = '' ) { amount = Math.round( amount ); if ( amount > 0 ) change( amount, reason ); },
		/** @returns {boolean} false (and no change) when the player cannot afford it */
		spend( amount, reason = '' ) { amount = Math.round( amount ); if ( ! ( amount >= 0 ) || amount > game.profile.cash ) return false; if ( amount > 0 ) change( - amount, reason ); return true; },

		/** @returns {boolean} true when a usable save exists */
		hasSave() { return !! game.world && read() !== null; },

		/** What saveGame() writes, or null without a character. Also used by Game.snapshot(). */
		serialize() {

			const { player, profile, world } = game, c = player.character;
			if ( ! c ) return null;
			let x = player.x, z = player.z;
			if ( player.vehicle ) { const n = world.city.nearestWalkNode( x, z ); if ( n ) { x = n.x; z = n.z; } } // saved games resume on foot
			let combat = null;
			try { combat = game.systems.combat.serialize?.() ?? null; } catch ( err ) { console.warn( '[economy] combat state not saved', err ); }
			const r = ( v ) => Math.round( v * 100 ) / 100;
			return { version: VERSION, cash: profile.cash, shards: profile.shards, missions: profile.missions, stats: profile.stats, combat,
				pos: { x: r( x ), z: r( z ), heading: r( player.heading ) }, hour: r( world.env.hour ), health: r( c.dead ? 100 : c.health ), armor: r( c.armor ) };

		},

		/** Writes the slot; emits 'save:written'. @returns {boolean} true when it will survive a reload */
		saveGame() {

			const slot = api.serialize();
			if ( ! slot ) return false;
			const kept = game.save.set( SLOT, slot );
			saveTimer = 0;
			game.events.emit( 'save:written', { slot: SLOT } );
			return kept;

		},

		/** Starts playing from the slot. @returns {boolean} false (nothing changed) without a usable save */
		loadGame() {

			const d = game.world ? read() : null;
			if ( ! d ) return false;
			game.profile = { cash: d.cash, shards: d.shards, missions: d.missions, stats: d.stats };
			game.newGame( { keepProfile: true, x: d.x, z: d.z, heading: d.heading, hour: d.hour } );
			if ( ! game.physics.isFree( d.x, d.z, 0.4 ) ) { const n = game.world.city.nearestWalkNode( d.x, d.z, 400 ); if ( n ) { d.x = n.x; d.z = n.z; } }
			game.player.spawn( d.x, d.z, d.heading, 'load' );
			const c = game.player.character;
			c.health = d.health; c.armor = d.armor;
			if ( d.combat ) try { game.systems.combat.restore?.( d.combat ); } catch ( err ) { console.warn( '[economy] saved weapons ignored', err ); }
			game.events.emit( 'cash:change', { cash: d.cash, delta: 0, reason: 'load' } );
			return true;

		},

		init() {

			// leaving to the title screen keeps the progress
			game.events.on( 'state:change', ( { from, to } ) => { if ( to === 'menu' && ( from === 'paused' || from === 'playing' ) && api.canAutosave() ) api.saveGame(); } );
			game.debug && ( game.debug.cash = ( n ) => { if ( n >= 0 ) api.add( n, 'debug' ); else api.spend( Math.min( - n, game.profile.cash ), 'debug' ); return game.profile.cash; } );

		},

		/** Not in a mission, alive and with TRACE at 0. */
		canAutosave() { const c = game.player.character; return !! c && ! c.dead && ! game.systems.missions.active && game.systems.trace.level === 0; },

		fixedUpdate( dt ) {

			saveTimer += dt; markTimer -= dt;
			if ( saveTimer >= AUTOSAVE && api.canAutosave() ) api.saveGame();
			if ( markTimer <= 0 ) { markTimer = 1; markServices(); }

		},
		update( dt ) {},

		reset() {

			saveTimer = 0; markTimer = 0;
			for ( const k of SERVICES ) marks[ k ].poi = null;
			if ( ! game.profile.stats.started ) { game.profile.stats.started = true; game.profile.cash = START_CASH; }
			game.events.emit( 'cash:change', { cash: game.profile.cash, delta: 0, reason: 'reset' } );
			registerServices();

		},
		dispose() {}

	};
	return api;

}
