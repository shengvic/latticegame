const DASH_DISTANCE = 7, DASH_TIME = 0.1, DASH_SAFE = 0.15, DASH_COOLDOWN = 4;
const SLOW = 0.35, DRAIN = 5, REGEN = 16, REGEN_DELAY = 1.5, MIN_ENERGY = 0.25;
/** How much faster than the slowed world the player moves and acts (1 / SLOW would be full real speed). */
const PLAYER_FACTOR = 2.3;
/** Extra pull while driving in Overclock, share of the vehicle's own acceleration and top speed. */
const DRIVE_ACCEL = 0.9, DRIVE_TOP = 1.3, DRIVE_MAX = 62;
const SOLID = { building: true, solid: true, landmark: true, water: true };

/** Glitch Dash (Q) and Overclock (C). See docs/GAMEPLAY.md section 4. */
export function createAbilities( game ) {

	const state = { dash: { cooldown: 0, max: DASH_COOLDOWN }, overclock: { energy: 1, active: false } };
	const dash = { left: 0, vx: 0, vz: 0, x: 0, z: 0, safe: 0, shielded: false };
	let idle = 0;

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

		/** { dash: { cooldown, max }, overclock: { energy 0..1, active } } for the HUD. */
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
			state.dash.cooldown = Math.max( 0, state.dash.cooldown - real );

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

				if ( ( idle += dt ) > REGEN_DELAY ) oc.energy = Math.min( 1, oc.energy + dt / REGEN );
				if ( canAct && input.pressed( 'overclock' ) ) { if ( oc.energy >= MIN_ENERGY ) startOverclock(); else game.events.emit( 'sfx', { id: 'sfx_empty', volume: 0.5 } ); }

			}

		},

		update( dt ) {},

		reset() {

			if ( state.overclock.active ) game.timeScale = 1;
			state.dash.cooldown = 0; state.overclock.energy = 1; state.overclock.active = false;
			dash.left = 0; dash.safe = 0; dash.shielded = false; idle = 0;

		},

		dispose() {}

	};

}
