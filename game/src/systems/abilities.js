const DASH_DISTANCE = 7, DASH_TIME = 0.1, DASH_SAFE = 0.15, DASH_COOLDOWN = 4;
const SLOW = 0.35, DRAIN = 5, REGEN = 16, REGEN_DELAY = 1.5, MIN_ENERGY = 0.25;
/** How much faster than the slowed world the player moves and acts (1 / SLOW would be full real speed). */
const PLAYER_FACTOR = 2.3;
/** Extra pull while driving in Overclock, share of the vehicle's own acceleration and top speed. */
const DRIVE_ACCEL = 0.9, DRIVE_TOP = 1.3, DRIVE_MAX = 62;
/**
 * Style feeds Overclock on top of its slow refill: share of the energy per deed. Riding, dodging and winning are worth it, a
 * deed within CHAIN_TIME seconds of the last one counts CHAIN_BONUS more each time, up to CHAIN_MAX in a row.
 */
const STYLE = { nearmiss: 0.09, drift: 0.13, air: 0.13, dodge: 0.2, kill: 0.1, headshot: 0.15, weaver: 0.3, escape: 0.3 };
const CHAIN_TIME = 4.5, CHAIN_BONUS = 0.25, CHAIN_MAX = 5;
/** Seconds a won fight takes off the dash cooldown; a dodged thread gives the whole dash back. */
const KILL_DASH = 1.5;
/** A thread that burns past this close (m) within DODGE_TIME seconds of a dash was dodged. */
const DODGE_RANGE = 3, DODGE_TIME = 0.55;
const SOLID = { building: true, solid: true, landmark: true, water: true };

/** Glitch Dash (Q) and Overclock (C). See docs/GAMEPLAY.md section 4. */
export function createAbilities( game ) {

	const state = { dash: { cooldown: 0, max: DASH_COOLDOWN }, overclock: { energy: 1, active: false }, style: { n: 0, kind: '', chain: 0, gain: 0, left: 0 } };
	const dash = { left: 0, vx: 0, vz: 0, x: 0, z: 0, safe: 0, shielded: false, fromX: 0, fromZ: 0 };
	let idle = 0, dashedAt = - 10, headAt = - 10;
	const cue = { id: '', volume: 1, rate: 1 };

	/** A sound without a place. */
	function sound( id, volume = 1, rate = 1 ) { cue.id = id; cue.volume = volume; cue.rate = rate; game.events.emit( 'sfx', cue ); }

	/** Something daring worked: energy, longer chains more of it. `amount` 0..1 */
	function award( kind, amount = 1 ) {

		const c = game.player.character, s = state.style, oc = state.overclock, base = STYLE[ kind ];
		if ( base === undefined || ! c || c.dead ) return;
		s.chain = s.left > 0 ? Math.min( CHAIN_MAX, s.chain + 1 ) : 1;
		s.left = CHAIN_TIME; s.kind = kind; s.n ++;
		s.gain = base * ( 0.5 + 0.5 * Math.min( 1, Math.max( 0, amount ) ) ) * ( 1 + CHAIN_BONUS * ( s.chain - 1 ) );
		const before = oc.energy;
		oc.energy = Math.min( 1, oc.energy + s.gain );
		sound( 'syn_style', 0.8, 1 + 0.09 * ( s.chain - 1 ) );
		if ( ! oc.active && before < MIN_ENERGY && oc.energy >= MIN_ENERGY ) sound( 'syn_ready' );

	}

	function onShot( e ) {

		const c = game.player.character;
		if ( e.shooter === c ) { if ( e.head ) headAt = game.time; return; }
		if ( e.weapon !== 'thread' || ! c || c.vehicle || game.time - dashedAt > DODGE_TIME || ( e.hit?.entity === c && ! c.invulnerable ) ) return;
		const { from, to } = e, dx = to.x - from.x, dz = to.z - from.z, t = Math.min( 1, Math.max( 0, ( ( c.x - from.x ) * dx + ( c.z - from.z ) * dz ) / ( dx * dx + dz * dz || 1 ) ) );
		// measured from where the dash began or where it ended, whichever the thread came closer to
		const ex = from.x + dx * t - c.x, ez = from.z + dz * t - c.z, u = Math.min( 1, Math.max( 0, ( ( dash.fromX - from.x ) * dx + ( dash.fromZ - from.z ) * dz ) / ( dx * dx + dz * dz || 1 ) ) ), sx = from.x + dx * u - dash.fromX, sz = from.z + dz * u - dash.fromZ;
		if ( Math.min( ex * ex + ez * ez, sx * sx + sz * sz ) > DODGE_RANGE * DODGE_RANGE ) return;
		dashedAt = - 10; state.dash.cooldown = 0;
		award( 'dodge' );

	}

	function onKill( { character: k, source } ) {

		const c = game.player.character;
		if ( k === c || ( source !== c && ( ! source || source !== game.player.vehicle ) ) || ( k.faction !== 'guard' && k.faction !== 'weaver' ) ) return;
		state.dash.cooldown = Math.max( 0, state.dash.cooldown - KILL_DASH );
		award( k.faction === 'weaver' ? 'weaver' : game.time - headAt < 0.05 ? 'headshot' : 'kill' );

	}

	/** Longest free blink from the character along (dx, dz): walls and water stop it, thin props and vehicles do not, but nobody lands in them. */
	function dashDistance( c, dx, dz ) {

		const { physics } = game;
		let best = 0;
		for ( let d = 0.2; d <= DASH_DISTANCE + 0.001; d += 0.2 ) {

			const x = c.x + dx * d, z = c.z + dz * d;
			let wall = false;
			physics.statics.query( x, z, c.radius, ( s ) => {

				if ( ! SOLID[ s.kind ] ) return;
				if ( s.shape === 'circle' ) wall = ( s.x - x ) ** 2 + ( s.z - z ) ** 2 < ( s.r + c.radius ) ** 2;
				else {

					const px = x - s.x, pz = z - s.z, lx = px * s.cos - pz * s.sin, lz = px * s.sin + pz * s.cos;
					const ex = Math.max( 0, Math.abs( lx ) - s.hx ), ez = Math.max( 0, Math.abs( lz ) - s.hz );
					wall = ex * ex + ez * ez < c.radius * c.radius;

				}

				return wall;

			} );
			if ( wall ) break;
			if ( physics.isFree( x, z, c.radius + 0.02 ) ) best = d;

		}

		return best;

	}

	function startDash( c ) {

		let dx = c._wish.x, dz = c._wish.z;
		if ( c._wish.speed <= 0 || dx * dx + dz * dz < 0.5 ) { dx = Math.sin( c.heading ); dz = Math.cos( c.heading ); }
		const d = dashDistance( c, dx, dz );
		if ( d < 0.4 ) return;
		state.dash.cooldown = DASH_COOLDOWN;
		dash.left = DASH_TIME; dash.vx = dx * d / DASH_TIME; dash.vz = dz * d / DASH_TIME;
		dash.x = c.x + dx * d; dash.z = c.z + dz * d;
		dash.safe = DASH_SAFE;
		dash.shielded = ! c.invulnerable;
		c.invulnerable = true; c.noCollide = true;
		dashedAt = game.time; dash.fromX = c.x; dash.fromZ = c.z;
		c.pushX = c.pushZ = 0;
		game.events.emit( 'ability:start', { id: 'dash', x: c.x, y: c.y + 1, z: c.z } );
		game.systems.effects.glitchBurst?.( c.x, c.y + 1, c.z, 0.7 );

	}

	function endDash( c, arrived ) {

		if ( dash.left > 0 || arrived ) {

			dash.left = 0;
			if ( c ) { c.noCollide = false; if ( arrived ) { c.x = dash.x; c.z = dash.z; } game.events.emit( 'ability:end', { id: 'dash', x: c.x, y: c.y + 1, z: c.z } ); }

		}

	}

	function dropShield( c ) { if ( dash.shielded && c ) c.invulnerable = false; dash.shielded = false; dash.safe = 0; }

	function cancelDash() { const c = game.player.character; endDash( c, false ); dropShield( c ); }

	function startOverclock() {

		const c = game.player.character;
		state.overclock.active = true;
		game.timeScale = SLOW;
		game.events.emit( 'ability:start', { id: 'overclock', x: c.x, y: c.y + 1, z: c.z } );

	}

	function endOverclock() {

		if ( ! state.overclock.active ) return;
		state.overclock.active = false;
		game.timeScale = 1;
		idle = 0;
		const c = game.player?.character, v = game.player?.vehicle;
		if ( v ) { const k = v.def.top / Math.max( v.def.top, v.velocity ); v.vx *= k; v.vz *= k; }
		game.events.emit( 'ability:end', { id: 'overclock', x: c?.x ?? 0, y: ( c?.y ?? 0 ) + 1, z: c?.z ?? 0 } );

	}

	/** Lets the player outrun the slowed world a little. Runs after player.fixedUpdate, before movement and physics. */
	function boost( c, dt ) {

		if ( ! c.vehicle ) { c._wish.speed *= PLAYER_FACTOR; return; }
		const v = c.vehicle, d = v.def, t = v.controls.throttle;
		if ( c.seat !== 0 || t <= 0 || v.speed < 0 || v.destroyed ) return;
		const top = Math.min( DRIVE_MAX, d.top * DRIVE_TOP );
		const a = d.accel * DRIVE_ACCEL * t * Math.max( 0, 1 - ( v.speed / top ) ** 2 ) * dt;
		v.vx += v.sin * a; v.vz += v.cos * a;

	}

	return {

		/** { dash: { cooldown, max }, overclock: { energy 0..1, active }, style: { n: deeds so far, kind, chain, gain, left } } for the HUD. */
		state,
		/** Time factor for the player's own actions (weapon handling), 1 outside Overclock. */
		get playerFactor() { return state.overclock.active ? PLAYER_FACTOR : 1; },
		/** Ends whatever runs (cutscenes, mission scripts). */
		stop() { cancelDash(); endOverclock(); },

		init() {

			const { events } = game, stop = () => this.stop();
			events.on( 'player:wasted', stop );
			events.on( 'player:caught', stop );
			events.on( 'mission:end', stop );
			events.on( 'player:spawn', stop );
			events.on( 'player:style', ( { kind, amount } ) => award( kind, amount ) );
			events.on( 'weapon:fire', onShot );
			events.on( 'character:die', onKill );
			events.on( 'trace:change', ( { previous, escaped } ) => { if ( escaped && previous > 0 ) award( 'escape', previous / 5 ); } );
			events.on( 'state:change', ( { to } ) => {

				// menus and overlays run at normal speed; resuming picks the slow motion up again
				if ( to === 'menu' ) { this.stop(); return; }
				if ( state.overclock.active ) game.timeScale = to === 'playing' ? SLOW : 1;

			} );

		},

		fixedUpdate( dt ) {

			const c = game.player.character, { input, player } = game, oc = state.overclock;
			if ( ! c ) return;
			const real = oc.active ? dt / SLOW : dt;
			if ( state.dash.cooldown > 0 && ( state.dash.cooldown -= real ) <= 0 ) { state.dash.cooldown = 0; if ( ! c.vehicle && ! c.dead ) sound( 'syn_ready', 0.6, 1.2 ); }
			if ( state.style.left > 0 && ( state.style.left -= real ) <= 0 ) state.style.chain = 0;

			if ( c.dead ) { if ( dash.left > 0 || dash.shielded || oc.active ) this.stop(); return; }
			const canAct = player.inputEnabled && ( player.mode === 'foot' || player.mode === 'driving' );

			if ( dash.left > 0 ) {

				dash.left -= dt;
				if ( dash.left > 0.0001 ) { c.x += dash.vx * dt; c.z += dash.vz * dt; } else endDash( c, true );

			}

			if ( dash.shielded && ( dash.safe -= dt ) <= 0 ) dropShield( c );
			if ( canAct && player.mode === 'foot' && ! c.vehicle && dash.left <= 0 && state.dash.cooldown <= 0 && input.pressed( 'dash' ) ) startDash( c );

			if ( oc.active ) {

				oc.energy -= real / ( DRAIN * ( game.profile.stats?.finale ? 2 : 1 ) );
				if ( oc.energy <= 0 ) { oc.energy = 0; endOverclock(); } else if ( canAct && input.pressed( 'overclock' ) ) endOverclock(); else boost( c, dt );

			} else {

				if ( ( idle += dt ) > REGEN_DELAY && oc.energy < 1 ) { const e = oc.energy; oc.energy = Math.min( 1, e + dt / REGEN ); if ( e < MIN_ENERGY && oc.energy >= MIN_ENERGY ) sound( 'syn_ready' ); }
				if ( canAct && input.pressed( 'overclock' ) ) { if ( oc.energy >= MIN_ENERGY ) startOverclock(); else game.events.emit( 'sfx', { id: 'sfx_empty', volume: 0.5 } ); }

			}

		},

		update( dt ) {},

		reset() {

			if ( state.overclock.active ) game.timeScale = 1;
			state.dash.cooldown = 0; state.overclock.energy = 1; state.overclock.active = false;
			dash.left = 0; dash.safe = 0; dash.shielded = false; idle = 0; dashedAt = headAt = - 10;
			state.style.n = 0; state.style.chain = 0; state.style.left = 0; state.style.kind = '';

		},

		dispose() {}

	};

}
