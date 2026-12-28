import { MISSION_TEXT } from './mission-text.js';
import { MissionRun, near } from './mission-run.js';
import { Places } from './mission-places.js';
import { postController } from './mission-npc.js';
import { STORY } from './missions-story.js';
import { COURIER, TAXI } from './missions-jobs.js';

const GIVER_MODEL = { sau: 'char_ped_vendor', moc: 'char_ped_student' };
/** Seconds after waking up during which a failed story mission can be tried again on the spot. */
const RETRY = 90;
/** What the player has at least when they try again. */
const RETRY_ARMOR = 50;
const LEAVE_VEHICLE = 90, LEAVE_CHARACTER = 40;

/**
 * Scripted missions, courier and taxi jobs. Contacts stand at city.poisOf( 'contact' ) (closest to the spawn first), jobs
 * start at 'courier' points or in any taxi. The scripts are in missions-story.js and missions-jobs.js, the step runner in
 * mission-run.js. Emits 'mission:start', 'mission:objective', 'mission:end' and the dialogue as 'subtitle'.
 */
export function createMissions( game ) {

	game.i18n.extend( 'vi', MISSION_TEXT.vi ); game.i18n.extend( 'en', MISSION_TEXT.en );
	const t = ( k, v ) => game.i18n.t( k, v );
	const toast = ( text, kind = 'info', seconds = 3 ) => game.events.emit( 'toast', { text, kind, seconds } );

	let run = null, contact = null, slow = 0, dirty = true, cabTime = 0, callIn = 0, contacts = [], couriers = [];
	const entries = [], lines = [], leftovers = [];
	let lineTime = 0;
	/** How far the last failed story mission got: { def, state, at }. */
	let saved = null;
	/** The mission that can be tried again right now: { def, origin, left }. */
	let retry = null;
	const contactSpec = { x: 0, z: 0, radius: 1.5, color: '#ffd24a', kind: 'beam' };
	const courierSpecs = [];
	/** What `next` hands out; filled in by refresh(). */
	const meet = { id: '', kind: 'story', title: '', objective: '', target: null, timeLeft: null };

	// ---- list ------------------------------------------------------------------------------------------------

	const isDone = ( id ) => game.profile.missions[ id ] === 'done';
	/** Index of the story mission that can be played now, or -1 when all are done. */
	const current = () => STORY.findIndex( ( m ) => ! isDone( m.id ) );
	const who = ( id ) => id ? t( 'who.' + id ) : '';

	/** Updates the shared list in place; the maps may read it every frame. */
	function refresh() {

		if ( ! contacts.length ) return;
		const next = current();
		STORY.forEach( ( m, i ) => {

			const e = entries[ i ] ??= { id: m.id, title: '', giver: '', x: contacts[ i ].x, z: contacts[ i ].z, state: 'locked', kind: 'story' };
			e.title = t( m.title ); e.giver = who( m.giver );
			e.state = run?.def === m ? 'active' : isDone( m.id ) ? 'done' : i === next ? 'available' : 'locked';

		} );
		couriers.forEach( ( p, i ) => {

			const e = entries[ STORY.length + i ] ??= { id: p.id, title: '', giver: '', x: p.x, z: p.z, state: 'available', kind: 'courier' };
			e.title = t( COURIER.title ); e.state = run?.def === COURIER && run.origin === p ? 'active' : 'available';

		} );
		api.next = run || next < 0 ? null : meet;
		if ( next >= 0 ) { meet.id = STORY[ next ].id; meet.title = entries[ next ].title; meet.objective = t( 'ms.meet', { name: entries[ next ].giver } ); meet.target = entries[ next ]; }
		const e = entries[ STORY.length + couriers.length ] ??= { id: 'taxi', title: '', giver: '', x: 0, z: 0, state: 'locked', kind: 'taxi' };
		e.title = t( TAXI.title );
		e.state = run?.def === TAXI ? 'active' : 'locked';
		findTaxi( e );

	}

	/** The job entry sits on the closest free taxi. */
	function findTaxi( e ) {

		const p = game.player;
		if ( ! p?.character ) return;
		if ( run?.def === TAXI ) { e.x = run.data.cab.x; e.z = run.data.cab.z; return; }
		let best = null, bd = 260 * 260;
		for ( const v of game.entities.vehicles ) if ( v.def.taxi && ! v.driver && ! v.destroyed && ! v.removed ) { const d = ( v.x - p.x ) ** 2 + ( v.z - p.z ) ** 2; if ( d < bd ) { bd = d; best = v; } }
		e.state = best ? 'available' : 'locked';
		if ( best ) { e.x = best.x; e.z = best.z; }

	}

	// ---- start and end ---------------------------------------------------------------------------------------

	function begin( def, origin ) {

		host.hush();
		retry = null;
		run = new MissionRun( host, def );
		if ( saved?.def === def ) run.resume = saved.state; else saved = null;
		run.origin = origin;
		api.active = run.view;
		dirty = true;
		run.view.title = t( def.title );
		game.events.emit( 'mission:start', { id: def.id, kind: def.kind, title: run.view.title } );
		try { run.begin(); } catch ( err ) { console.error( `[missions] ${ def.id } could not start`, err ); run?.fail( 'abort' ); return false; }
		refresh();
		return true;

	}

	const host = {

		game, places: new Places( game ),

		/** Queues a line of dialogue. */
		say( speaker, key, vars ) { lines.push( { speaker, key, vars } ); },
		hush() { lines.length = 0; lineTime = 0; },
		get speaking() { return lineTime > 0 || lines.length > 0; },

		/** Keeps an entity alive until the player has gone away. */
		leave( e ) { if ( ! e || e.removed || leftovers.includes( e ) ) return; e.owner = 'player'; if ( e.type === 'vehicle' ) { e.locked = false; e.sirenOn = false; } leftovers.push( e ); },

		remember( r, state, at ) {

			if ( r !== run || r.ended ) return;
			saved = { def: r.def, state, at: { x: at.x, z: at.z, heading: at.heading ?? 0 }, tries: 0 };
			toast( t( 'ms.checkpoint' ), 'good', 2.5 );

		},

		finish( r, ok, reason = ok ? 'done' : 'abort' ) {

			if ( r !== run || r.ended ) return;
			const { def } = r, title = r.view.title, { economy, combat } = game.systems, stats = game.profile.stats;
			run = null; api.active = null; dirty = true;
			r.cleanup();
			if ( ok || reason === 'abort' ) saved = null;
			retry = ! ok && reason !== 'abort' && def.kind === 'story' ? { def, origin: r.origin, left: RETRY, x: game.player.x, z: game.player.z } : null;
			if ( ok ) {

				if ( def.kind === 'story' ) { game.profile.missions[ def.id ] = 'done'; stats.missions = ( stats.missions ?? 0 ) + 1; }
				if ( def.reward ) economy.add( def.reward, 'mission' );
				if ( def.weapon ) { combat.give?.( ...def.weapon ); toast( t( 'ms.weapon', { name: t( 'wpn.' + def.weapon[ 0 ] ) } ), 'good', 4 ); }
				for ( const [ speaker, key ] of def.outro ?? [] ) host.say( speaker, key );

			} else { host.hush(); if ( def.fail && reason !== 'abort' ) host.say( def.giver, def.fail ); }

			game.events.emit( 'mission:end', { id: def.id, result: ok ? 'pass' : 'fail', reason, text: ok ? '' : t( 'fail.' + reason ), title, kind: def.kind, reward: ok && def.reward ? def.reward : r.paid } );
			refresh();
			const next = current();
			if ( ok && def.kind === 'story' && next >= 0 ) toast( t( 'ms.unlock', { title: t( STORY[ next ].title ) } ), 'info', 5 );
			economy.saveGame();

		}

	};

	/** @returns {{ def, origin } | null} */
	function lookup( id ) {

		const i = STORY.findIndex( ( m ) => m.id === id );
		if ( i >= 0 ) return { def: STORY[ i ], origin: contacts[ i ] };
		if ( id === 'courier' ) { const p = game.world.city.nearestPoi( 'courier', game.player.x, game.player.z ); return { def: COURIER, origin: couriers.find( ( c ) => c.id === p.id ) }; }
		const c = couriers.find( ( p ) => p.id === id );
		if ( c ) return { def: COURIER, origin: c };
		return id === 'taxi' ? { def: TAXI, origin: game.player.vehicle } : null;

	}

	const inTaxi = () => { const v = game.player.vehicle; return !! v && !! v.def.taxi && ! v.destroyed && game.player.character.seat === 0; };

	/** Started by the player: says why when it is not possible. */
	function request( id ) { if ( run ) toast( t( 'ms.busy' ) ); else if ( game.systems.trace.level > 0 ) toast( t( 'ms.hot' ), 'bad' ); else api.start( id ); }

	/** Straight back into the mission that was just lost, at its last checkpoint and with enough to stand a chance. */
	function tryAgain() {

		if ( ! retry || run ) return;
		const { def, origin } = retry, at = saved?.def === def ? saved.at : origin, c = game.player.character, { combat, trace } = game.systems;
		if ( trace.level > 0 ) trace.clear();
		game.systems.enforcers.standDown?.( true );
		game.player.spawn( at.x, at.z, at.heading ?? 0, 'teleport' );
		// who keeps failing at the same place gets a thicker vest
		if ( saved?.def === def ) saved.tries ++;
		c.health = c.maxHealth; c.armor = Math.max( c.armor, Math.min( 100, RETRY_ARMOR * ( saved?.def === def ? saved.tries : 1 ) ) );
		if ( combat.weapon === 'fists' && combat.owned.length > 1 ) combat.equip( combat.owned[ 1 ] );
		begin( def, origin );
		run?.rearm();

	}

	/** Where they woke up the offer comes before the food stall next door; once they walk off it only fills the gaps. */
	const retryFirst = () => retry !== null && ( game.player.x - retry.x ) ** 2 + ( game.player.z - retry.z ) ** 2 < 14 * 14;
	const canRetry = () => ! run && retry !== null && ! game.player.character.dead;

	function registerPoints() {

		const { interactions } = game.systems;
		interactions.register( { anywhere: true, where: 'any', maxSpeed: 99, hold: 0.5, first: retryFirst, enabled: canRetry, text: () => t( saved?.def === retry?.def ? 'ms.retryFrom' : 'ms.retry', { title: t( retry.def.title ) } ), onInteract: tryAgain } );
		contacts.forEach( ( p, i ) => {

			const m = STORY[ i ];
			if ( m ) interactions.register( { x: p.x, z: p.z, radius: 3, enabled: () => ! run && current() === i, text: () => t( 'ms.talk', { name: who( m.giver ) } ), onInteract: () => request( m.id ) } );

		} );
		for ( const p of couriers ) interactions.register( { x: p.x, z: p.z, radius: 6.5, where: 'any', maxSpeed: 3, enabled: () => ! run && ( ! game.player.vehicle || game.player.vehicle.def.kind === 'scooter' ), text: () => t( 'co.start' ), onInteract: () => request( p.id ) } );
		// offered for a few seconds after getting in, later whenever the cab stands still
		interactions.register( { anywhere: true, where: 'vehicle', maxSpeed: 12, enabled: () => ! run && inTaxi() && ( cabTime < 7 || game.player.vehicle.velocity < 1 ), text: () => t( 'tx.on' ), onInteract: () => request( 'taxi' ) } );

	}

	// ---- once a second -----------------------------------------------------------------------------------------

	function updateContact() {

		const i = run ? - 1 : current(), p = game.player;
		if ( contact ) {

			const c = contact.character, keep = contact.index === i || near( p, c, 60 );
			if ( ! c.removed && keep && near( p, c, 160 ) ) return;
			if ( ! c.removed ) game.entities.remove( c );
			contact = null;

		}

		if ( i < 0 || ! near( p, contacts[ i ], 130 ) ) return;
		const at = contacts[ i ], c = game.entities.spawnCharacter( GIVER_MODEL[ STORY[ i ].giver ], at, at.heading, { faction: 'contact' } );
		c.owner = 'mission'; c.invulnerable = true;
		c.controller = postController( game, at.x, at.z, at.heading );
		contact = { character: c, index: i };

	}

	function updateMarkers() {

		if ( ! dirty ) return;
		dirty = false;
		const { effects } = game.systems, i = run ? - 1 : current();
		if ( i >= 0 ) { contactSpec.x = contacts[ i ].x; contactSpec.z = contacts[ i ].z; }
		effects.setMarker?.( 'mission:contact', i >= 0 ? contactSpec : null );
		couriers.forEach( ( p, k ) => { effects.setMarker?.( 'job:' + p.id, run ? null : courierSpecs[ k ] ); } );

	}

	function sweep() {

		const p = game.player;
		for ( let i = leftovers.length - 1; i >= 0; i -- ) {

			const e = leftovers[ i ];
			if ( ! e.removed && ( e === p.vehicle || near( p, e, e.type === 'vehicle' ? LEAVE_VEHICLE : LEAVE_CHARACTER ) ) ) continue;
			game.entities.remove( e );
			leftovers.splice( i, 1 );

		}

	}

	function speak( dt ) {

		if ( lineTime > 0 ) { lineTime -= dt; return; }
		if ( ! lines.length ) return;
		const l = lines.shift(), text = t( l.key, l.vars ), seconds = Math.max( 2.8, 1.5 + text.length * 0.052 );
		lineTime = seconds + 0.25;
		game.events.emit( 'subtitle', { speaker: who( l.speaker ), text, seconds } );

	}

	const api = {

		/** Active mission { id, kind, title, objective, target: {x,z}|null, timeLeft } or null. */
		active: null,
		/** While nothing runs: the way to the next story contact, same fields as `active`. Null during missions and jobs and after the story. */
		next: null,
		storyIds: STORY.map( ( m ) => m.id ),
		/** Spot finder and street distances (mission-places.js). */
		places: host.places,
		/** True while a mission keeps the TRACE up. */
		get holdsTrace() { return run !== null && run.trace > 0; },
		/** [{ id, title, giver, x, z, state: 'locked'|'available'|'active'|'done', kind: 'story'|'courier'|'taxi' }], shared. */
		list() { return entries; },

		/** Starts an available mission: a story id, 'courier' (closest point), a courier point id, or 'taxi' while sitting in one. */
		start( id ) {

			if ( run || ! game.player.character || game.player.character.dead ) return false;
			const m = lookup( id );
			if ( ! m || ! m.origin || ( m.def === TAXI && ! inTaxi() ) || ( m.def.kind === 'story' && STORY[ current() ] !== m.def ) ) return false;
			return begin( m.def, m.origin );

		},
		abort() { run?.fail( 'abort' ); },

		init() {

			const { events, debug } = game, spawn = game.world.city.poisOf( 'spawn' )[ 0 ];
			const d = ( p ) => ( p.x - spawn.x ) ** 2 + ( p.z - spawn.z ) ** 2;
			contacts = game.world.city.poisOf( 'contact' ).sort( ( a, b ) => d( a ) - d( b ) ).slice( 0, STORY.length );
			couriers = game.world.city.poisOf( 'courier' );
			for ( const p of couriers ) courierSpecs.push( { x: p.x, z: p.z, radius: 2.4, color: '#27d9c8', kind: 'ring' } );
			events.on( 'player:wasted', () => run?.fail( 'wasted' ) );
			events.on( 'player:caught', () => run?.fail( 'caught' ) );
			events.on( 'player:spawn', ( { x, z } ) => { if ( retry ) { retry.x = x; retry.z = z; } } );
			events.on( 'vehicle:enter', ( { character } ) => { if ( character === game.player.character ) cabTime = 0; } );
			events.on( 'settings:change', ( { key } ) => { if ( key === 'language' ) { run?.refreshText(); refresh(); } } );
			refresh();

			if ( ! debug ) return;
			/** Starts any mission at once, whatever is locked or running. */
			debug.mission = ( id ) => {

				if ( run ) api.abort();
				const p = game.player;
				if ( id === 'taxi' && ! inTaxi() ) { const l = game.world.city.nearestLane( p.x, p.z ); if ( p.vehicle ) p.exit(); p.character.enterVehicle( game.entities.spawnVehicle( 'veh_taxi', l, l.heading, { owner: 'player' } ), 0 ); game.camera.snap( l.heading ); }
				const m = lookup( id );
				if ( ! m?.origin ) return false;
				saved = null;
				if ( ! near( p, m.origin, 40 ) ) p.spawn( m.origin.x, m.origin.z, m.origin.heading, 'teleport' );
				return begin( m.def, m.origin );

			};

			/** Tries the mission that was just lost again, as the prompt does. */
			debug.missionRetry = () => { if ( ! retry ) return false; tryAgain(); return true; };
			/** Completes the current objective. @returns text of the next one, or null when the mission has ended */
			debug.missionSkip = () => { if ( ! run ) return null; const r = run; if ( r.step.skip?.( r ) !== false ) r.next(); return run ? run.view.objective : null; };

		},

		fixedUpdate( dt ) {

			if ( ! game.player.character ) return;
			cabTime += dt;
			if ( retry && ! game.player.character.dead && game.player.inputEnabled && ( retry.left -= dt ) <= 0 ) retry = null;
			if ( run ) try { run.update( dt ); } catch ( err ) { console.error( `[missions] ${ run?.def.id } stopped`, err ); run?.fail( 'abort' ); }
			speak( dt );
			if ( ( slow -= dt ) > 0 ) return;
			slow = 0.5;
			updateContact(); updateMarkers(); sweep();
			// a new player has no objective yet and the first contact stands out of view: the contact calls once
			if ( callIn > 0 && ( callIn -= 0.5 ) <= 0 ) { if ( ! run && current() === 0 ) host.say( STORY[ 0 ].giver, 'm1.a0' ); }
			findTaxi( entries[ entries.length - 1 ] );

		},
		update( dt ) {},

		reset() {

			if ( run ) { const r = run; run = null; api.active = null; r.cleanup( true ); }
			host.hush();
			saved = retry = null;
			leftovers.length = 0; contact = null; slow = 0.5; callIn = 1.5; dirty = true; cabTime = 99;
			registerPoints();
			refresh();

		},
		dispose() { if ( run ) { run.cleanup( true ); run = null; } }

	};
	return api;

}
