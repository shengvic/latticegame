import { clamp } from '../core/math.js';

/** Heat needed for levels 1..5; the last entry only scales the progress bar at level 5. */
const LEVELS = [ 0, 10, 30, 70, 130, 210, 300 ];
const HEAT = {
	gunfire: 3, hitrun: 8, carjack: 10, vandal: 1, killGuard: 40, assault: 6, kill: 18, explosion: 25, assaultGuard: 20, hitPatrol: 12, killWeaver: 60
};
/** Bumping and brushing people while fleeing never brings the last level: that takes shots, blasts or lives. */
const RAM_CAP = 4;
/** Heard through walls. */
const LOUD = { gunfire: true, explosion: true };
const SIGHT = 35, ENFORCER_RANGE = 60, HEARING = 45;
const UNSEEN = 6, COOL_BASE = 18, COOL_PER_LEVEL = 8;
const BUST_RANGE = 1.6, BUST_TIME = 2.5, BUST_HEALTH = 35, BUST_SHOW = 3;

/**
 * Pursuit level ("TRACE" / "DO LECH") 0..5: detects the player's crimes from game events, asks for witnesses, turns heat into
 * levels, runs the cooldown and the busted / wasted consequences. Enforcers only read `level` and tell `seen`.
 */
export function createTrace( game ) {

	const cooldown = { active: false, remaining: 0, total: 0 };
	/** entity -> game.time of the last assault counted for it, so a burst of bullets is one crime */
	let assaulted = new WeakMap();
	/** What brought the level to where it is: the kind of the last crime that counted, 'mission' or 'alarm' (HUD). */
	let reason = null;
	let points = 0, level = 0, minimum = 0, unseen = 0, gunfireAt = - 10, patrolHitAt = - 10, bust = 0, bustShow = 0;
	const eye = { x: 0, y: 1.5, z: 0 }, spot = { x: 0, y: 1.2, z: 0 };

	const player = () => game.player.character;
	/** The player's own vehicle, also for a moment after bailing out. */
	const playersCar = ( v ) => v?.type === 'vehicle' && ( v === game.player.vehicle || ( v.owner === 'player' && ! v.driver ) );
	const byPlayer = ( source ) => source !== null && source !== undefined && ( source === player() || playersCar( source ) );
	const isGuard = ( c ) => c.faction === 'guard' || c.faction === 'weaver';

	/** `escaped`: the level fell because the player stayed out of sight long enough. */
	function apply( next, escaped = false ) {

		if ( next === level ) return;
		const previous = level;
		level = next;
		if ( level === 0 ) reason = null;
		game.events.emit( 'trace:change', { level, previous, escaped } );

	}

	/** See settle(). */
	let calmUntil = - 1, calmAt = 5;
	function levelOf( p ) { let l = 0; while ( l < 5 && p >= LEVELS[ l + 1 ] ) l ++; return l; }

	function stopCooldown() {

		unseen = 0;
		if ( ! cooldown.active ) return;
		cooldown.active = false; cooldown.remaining = 0;
		game.events.emit( 'trace:cooldown', { active: false, remaining: 0, total: cooldown.total } );

	}

	/** Number of people who can report something at (x, z). */
	function witnesses( kind, x, z ) {

		let n = 0;
		const { entities, physics } = game, me = player(), loud = LOUD[ kind ] === true;
		spot.x = x; spot.z = z;
		for ( const e of game.systems.enforcers.list ) if ( ( e.x - x ) ** 2 + ( e.z - z ) ** 2 < ENFORCER_RANGE ** 2 ) n ++;
		for ( const c of entities.characters ) {

			if ( c === me || c.dead || c.removed || c.owner === 'enforcer' ) continue;
			const d2 = ( c.x - x ) ** 2 + ( c.z - z ) ** 2;
			if ( loud ? d2 > HEARING ** 2 : d2 > SIGHT ** 2 ) continue;
			eye.x = c.x; eye.z = c.z;
			if ( loud || physics.lineOfSight( eye, spot ) ) n ++;

		}

		// traffic may drive without a visible person at the wheel
		for ( const v of entities.vehicles ) {

			if ( v.owner !== 'traffic' || v.driver || ! v.controller || v.destroyed || v.removed ) continue;
			const d2 = ( v.x - x ) ** 2 + ( v.z - z ) ** 2;
			if ( loud ? d2 > HEARING ** 2 : d2 > SIGHT ** 2 ) continue;
			eye.x = v.x; eye.z = v.z;
			if ( loud || physics.lineOfSight( eye, spot ) ) n ++;

		}

		return n;

	}

	/** `cap`: highest level this crime can lead to. */
	function detect( kind, x, z, cap = 5 ) {

		const n = witnesses( kind, x, z );
		if ( n > 0 ) commit( kind, x, z, HEAT[ kind ] ?? 5, n, cap );

	}

	/** Fighting guards a mission put there is noticed, but does not call the whole city on top of them. */
	const capFor = ( victim ) => victim.missionGuard === true ? 2 : 5;

	function commit( kind, x, z, heat, count, cap = 5 ) {

		if ( bustShow > 0 || player()?.dead ) return;
		game.events.emit( 'crime', { kind, x, z, severity: heat, witnesses: count } );
		// broken street furniture alone never brings more than two guards
		if ( kind === 'vandal' ) cap = 1;
		// A mission that holds the level decides how hard the fight is: every pursuer shot would otherwise lead straight to level 5
		// with no way back down while the mission lasts.
		if ( minimum > 0 ) cap = Math.min( cap, minimum );
		if ( game.time < calmUntil ) cap = Math.min( cap, calmAt );
		points = cap < 5 ? Math.max( points, Math.min( points + heat, LEVELS[ cap + 1 ] - 1 ) ) : Math.min( LEVELS[ 6 ], points + heat );
		stopCooldown();
		if ( levelOf( points ) > 0 || minimum > 0 ) reason = kind;
		apply( Math.max( minimum, levelOf( points ) ) );
		game.systems.enforcers.alert?.( x, z );

	}

	/** Ends the pursuit whatever the minimum says (death, arrest). */
	function wipe() { points = 0; minimum = 0; bust = 0; stopCooldown(); apply( 0 ); }

	function fine( share, max, reason ) {

		const e = game.systems.economy, amount = Math.min( max, Math.floor( ( e.cash ?? 0 ) * share ) );
		if ( amount > 0 ) e.spend?.( amount, reason );

	}

	function updateBust( dt ) {

		const c = player();
		if ( bustShow > 0 ) {

			c.stop();
			if ( ( bustShow -= dt ) > 0 ) return;
			bustShow = 0;
			c.invulnerable = false;
			game.player.inputEnabled = true;
			game.player.respawn( 'guardpost', 'caught' );
			return;

		}

		const open = ( level === 1 || level === 2 ) && ! c.dead && ! c.vehicle && game.player.mode === 'foot' && ( game.systems.combat.weapon === 'fists' || c.health < BUST_HEALTH );
		if ( open && ( game.systems.enforcers.nearestGuard?.( c.x, c.z ) ?? Infinity ) < BUST_RANGE ) { if ( ( bust += dt ) >= BUST_TIME ) api.bust(); } else bust = Math.max( 0, bust - dt * 2 );

	}

	const api = {

		get level() { return level; },
		/** Progress towards the next level, 0..1. */
		get heat() { return clamp( ( points - LEVELS[ level ] ) / ( LEVELS[ level + 1 ] - LEVELS[ level ] ), 0, 1 ); },
		/** { active, remaining, total } seconds; live object. */
		cooldown,
		/** An enforcer sees the player right now. */
		get seen() { return game.systems.enforcers.seen === true; },
		get minimum() { return minimum; },
		/** Kind of the last crime that counted ('gunfire', 'killGuard', ...), 'mission', 'alarm', or null at level 0. */
		get reason() { return level > 0 ? reason : null; },
		/** 0..1 while a guard holds on to the player (HUD). */
		get arrest() { return bustShow > 0 ? 1 : bust / BUST_TIME; },

		/** Scripted crime, counts without a witness. crime: { kind, x, z, severity = heat points } */
		report( crime ) { commit( crime.kind, crime.x ?? game.player.x, crime.z ?? game.player.z, crime.severity ?? HEAT[ crime.kind ] ?? 5, crime.witnesses ?? 1 ); },

		setLevel( n ) {

			n = clamp( Math.round( n ), minimum, 5 );
			points = LEVELS[ n ];
			if ( n > level ) reason = minimum > 0 ? 'mission' : 'alarm';
			stopCooldown();
			apply( n );
			if ( n > 0 ) game.systems.enforcers.alert?.( game.player.x, game.player.z );

		},

		/** Missions: brings the level down to n, and for `seconds` no crime leads higher (what still burns and falls belongs to what is over). */
		settle( n, seconds ) { calmAt = n; calmUntil = game.time + seconds; if ( level > n ) api.setLevel( n ); },

		/** Wipes the trace (scrub booth). With a mission minimum it only falls back to that. */
		clear() { api.setLevel( minimum ); },

		/** Missions: the level cannot fall below n and cannot be scrubbed until setMinimum(0). */
		setMinimum( n ) {

			minimum = clamp( Math.round( n ), 0, 5 );
			if ( level < minimum ) api.setLevel( minimum );

		},

		/** Halves a running cooldown (respray). @returns {boolean} whether one was running */
		halveCooldown() { if ( ! cooldown.active ) return false; cooldown.remaining /= 2; return true; },

		/** Arrest the player now. */
		bust() {

			const c = player();
			if ( ! c || c.dead || bustShow > 0 ) return;
			bust = 0; bustShow = BUST_SHOW;
			game.player.inputEnabled = false;
			c.stop(); c.setAim( false ); c.invulnerable = true;
			fine( 0.1, Infinity, 'caught' );
			game.events.emit( 'player:caught', {} );

		},

		init() {

			const { events } = game;
			events.on( 'weapon:fire', ( { shooter, weapon, pellet } ) => {

				if ( shooter !== player() || weapon === 'fists' || pellet > 0 || game.time - gunfireAt < 1 ) return;
				gunfireAt = game.time;
				detect( 'gunfire', shooter.x, shooter.z, game.systems.enforcers.missionFight === true ? 2 : 5 );

			} );
			events.on( 'character:damage', ( { character: c, source, kind } ) => {

				// a deadly blow is reported as a kill, by somebody else than the victim
				if ( c.health <= 0 || kind === 'vehicle' || kind === 'explosion' || c === player() || ! byPlayer( source ) ) return;
				if ( game.time - ( assaulted.get( c ) ?? - 100 ) < 6 ) return;
				assaulted.set( c, game.time );
				detect( isGuard( c ) ? 'assaultGuard' : 'assault', c.x, c.z, capFor( c ) );

			} );
			events.on( 'character:die', ( { character: c, source } ) => {

				if ( c === player() || ! byPlayer( source ) ) return;
				detect( c.faction === 'weaver' ? 'killWeaver' : c.faction === 'guard' ? 'killGuard' : 'kill', c.x, c.z, capFor( c ) );

			} );
			events.on( 'vehicle:hitCharacter', ( { vehicle, character: c, speed } ) => {

				if ( speed < 3 || c === player() || ! playersCar( vehicle ) ) return;
				if ( game.time - ( assaulted.get( c ) ?? - 100 ) < 3 ) return;
				assaulted.set( c, game.time );
				detect( isGuard( c ) ? 'assaultGuard' : 'hitrun', c.x, c.z, Math.min( RAM_CAP, capFor( c ) ) );

			} );
			events.on( 'vehicle:jacked', ( { vehicle, by } ) => { if ( by === player() ) detect( 'carjack', vehicle.x, vehicle.z ); } );
			// a wreck counts when it dies, its later explosion does not count again
			events.on( 'vehicle:destroyed', ( { vehicle, source } ) => { if ( byPlayer( source ) && vehicle !== game.player.vehicle ) detect( 'explosion', vehicle.x, vehicle.z ); } );
			events.on( 'explosion', ( { x, z, source, vehicle } ) => { if ( ! vehicle && byPlayer( source ) ) detect( 'explosion', x, z ); } );
			events.on( 'prop:broken', ( { x, z, by } ) => { if ( byPlayer( by ) ) detect( 'vandal', x, z ); } );
			events.on( 'vehicle:collide', ( { vehicle, other, impulse } ) => {

				if ( impulse < 3 || vehicle !== game.player.vehicle || other?.type !== 'vehicle' || other.owner !== 'enforcer' || game.time - patrolHitAt < 4 ) return;
				patrolHitAt = game.time;
				// velocities are already resolved: whoever still moves towards the other one more did the ramming
				const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
				if ( Math.sin( vehicle.heading ) * dx + Math.cos( vehicle.heading ) * dz > 0 && other.speed < vehicle.speed + 6 ) detect( 'hitPatrol', vehicle.x, vehicle.z, RAM_CAP );

			} );
			events.on( 'vehicle:damage', ( { vehicle, source, kind } ) => {

				if ( kind !== 'bullet' || vehicle.owner !== 'enforcer' || source !== player() || game.time - patrolHitAt < 4 ) return;
				patrolHitAt = game.time;
				detect( 'hitPatrol', vehicle.x, vehicle.z );

			} );
			events.on( 'player:wasted', () => { bust = 0; fine( 0.08, 500, 'wasted' ); } );
			events.on( 'player:spawn', ( { reason } ) => { if ( reason === 'wasted' || reason === 'caught' ) { wipe(); game.systems.enforcers.standDown?.( true ); } } );
			game.debug ??= {};
			game.debug.setTrace = ( n ) => { api.setLevel( n ); return level; };

		},

		fixedUpdate( dt ) {

			const c = player();
			if ( ! c || c.removed ) return;
			updateBust( dt );
			if ( level === 0 || c.dead || bustShow > 0 ) { if ( level === 0 && points > 0 ) points = Math.max( 0, points - dt * 0.12 ); return; }
			if ( api.seen || level <= minimum || game.systems.enforcers.answering === true ) { stopCooldown(); return; }
			unseen += dt;
			if ( cooldown.active ) {

				if ( ( cooldown.remaining -= dt ) > 0 ) return;
				points = LEVELS[ minimum ];
				stopCooldown();
				apply( minimum, true );

			} else if ( unseen > UNSEEN ) {

				cooldown.active = true;
				cooldown.total = cooldown.remaining = COOL_BASE + COOL_PER_LEVEL * level;
				game.events.emit( 'trace:cooldown', { active: true, remaining: cooldown.remaining, total: cooldown.total } );

			}

		},

		update( dt ) {},

		reset() {

			points = level = minimum = unseen = bust = bustShow = 0;
			gunfireAt = patrolHitAt = - 10; calmUntil = - 1; reason = null;
			assaulted = new WeakMap();
			cooldown.active = false; cooldown.remaining = cooldown.total = 0;

		},

		dispose() {}

	};

	return api;

}
