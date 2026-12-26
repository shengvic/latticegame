import { PLAYER } from '../core/config.js';
import { angleDelta } from '../core/math.js';

const PROMPT = 'vehicle';

/**
 * The player: input -> character on foot, input -> vehicle controls, the enter/exit sequence and respawning.
 * modes: 'foot' | 'entering' | 'driving' | 'dead'
 */
export class Player {

	constructor( game ) {

		this.game = game;
		/** @type {import('./character.js').Character} */
		this.character = null;
		this.mode = 'foot';
		/** Set false to freeze input (cutscenes, dialogs) without pausing the game. */
		this.inputEnabled = true;
		this.district = null;
		this._target = null;
		this._timer = 0;
		this._promptText = null;
		this._nearTimer = 0;
		this.nearVehicle = null;

	}

	get vehicle() { return this.character?.vehicle ?? null; }
	get x() { return this.character?.x ?? 0; }
	get z() { return this.character?.z ?? 0; }
	get y() { return this.character?.y ?? 0; }
	get heading() { return this.character?.heading ?? 0; }
	/** Ground speed in m/s, on foot or driving. */
	get speed() { return this.vehicle ? this.vehicle.velocity : this.character?.moveSpeed ?? 0; }

	/** @param reason 'new' | 'teleport' | 'wasted' | 'caught' | 'load' */
	spawn( x, z, heading = 0, reason = 'new' ) {

		const g = this.game;
		if ( ! this.character || this.character.removed ) this.character = g.entities.spawnCharacter( 'char_player', { x, z }, heading, { health: PLAYER.health, armor: PLAYER.armor, faction: 'player' } );
		else {

			if ( this.vehicle ) this.character.leaveVehicle();
			if ( this.character.dead ) this.character.revive();
			const p = { x, z };
			g.physics.resolveCircle( p, this.character.radius );
			this.character.teleport( p.x, p.z, heading );

		}

		this.mode = 'foot';
		this._target = null;
		this._prompt( null );
		g.camera.snap( heading );
		g.events.emit( 'player:spawn', { x, z, heading, reason } );

	}

	/** Respawn at the nearest point of interest: 'clinic' after dying, 'guardpost' after being caught. */
	respawn( kind = 'clinic', reason = 'wasted' ) {

		const poi = this.game.world.city.nearestPoi( kind, this.x, this.z );
		if ( poi ) this.spawn( poi.x, poi.z, poi.heading, reason );

	}

	/** Before physics. */
	fixedUpdate( dt ) {

		const c = this.character;
		if ( ! c ) return;
		if ( c.dead ) {

			if ( this.mode !== 'dead' ) { this.mode = 'dead'; this._prompt( null ); this.game.events.emit( 'player:wasted', { source: null } ); }
			if ( c.deadTime > 1.6 ) c.derez();
			if ( c.deadTime > 4 ) this.respawn( 'clinic', 'wasted' );
			return;

		}
		if ( this.mode === 'entering' ) this._enterStep( dt );
		else if ( c.vehicle ) this._drive( dt );
		else this._walk( dt );
		this._district();

	}

	// ---- on foot ---------------------------------------------------------------------------------------------

	_walk( dt ) {

		this.mode = 'foot';
		const { input, camera } = this.game, c = this.character;
		const on = this.inputEnabled;
		const mx = on ? input.axis.moveX : 0, my = on ? input.axis.moveY : 0;
		const aiming = on && input.held( 'aim' );
		// combat: a shot from the hip keeps the gun up for a moment; fists have no aim pose
		const combat = this.game.systems.combat, ready = aiming || ( on && combat.hipFire ), gun = combat.weapon !== 'fists';
		const yaw = camera.yaw, s = Math.sin( yaw ), k = Math.cos( yaw );
		// camera forward = (sin, cos), camera right = (-cos, sin)
		const dx = s * my - k * mx, dz = k * my + s * mx;
		const mag = Math.min( 1, Math.hypot( mx, my ) );
		const speed = aiming ? PLAYER.aimSpeed : on && input.held( 'sprint' ) && ! ready ? PLAYER.sprintSpeed : PLAYER.jogSpeed;
		c.setMove( dx, dz, mag > 0.08 ? speed * mag : 0 );
		c.face( ready ? yaw : null );
		c.setAim( ready && gun, camera.pitch );
		if ( ! on ) { this._prompt( null ); return; }
		if ( input.pressed( 'jump' ) ) c.jump();

		if ( ( this._nearTimer -= dt ) <= 0 ) { this._nearTimer = 0.1; this.nearVehicle = this.findVehicle(); this._prompt( this.nearVehicle ); }
		if ( input.pressed( 'enter' ) ) this.tryEnter( this.findVehicle() );

	}

	/** Closest usable vehicle in reach, preferring the one the player faces. */
	findVehicle( range = PLAYER.enterRange ) {

		const c = this.character;
		let best = null, bs = Infinity;
		this.game.physics.queryEntities( c.x, c.z, range + 2.5, ( v, d2 ) => {

			if ( v.destroyed || v.locked || v.velocity > 6 ) return;
			const reach = Math.sqrt( d2 ) - v.hx;
			if ( reach > range ) return;
			const facing = Math.abs( angleDelta( c.heading, Math.atan2( v.x - c.x, v.z - c.z ) ) );
			const score = reach + facing * 0.6;
			if ( score < bs ) { bs = score; best = v; }

		}, 'vehicle' );
		return best;

	}

	tryEnter( v ) {

		if ( ! v || this.mode === 'entering' || this.vehicle ) return false;
		this._target = v; this._timer = 0; this.mode = 'entering';
		this.character.setAim( false );
		this._prompt( null );
		return true;

	}

	/** Walk to the driver's door, then take the seat (pulling out an NPC driver if there is one). */
	_enterStep( dt ) {

		const c = this.character, v = this._target;
		this._timer += dt;
		const cancel = this.game.input.pressed( 'enter' ) || v.removed || v.destroyed || v.velocity > 7;
		if ( cancel && this._timer > 0.15 ) { this.mode = 'foot'; c.noCollide = false; return; }

		// use whichever side is closer; the driver slides over
		const door = v.def.doors[ 0 ];
		const a = v.localToWorld( door.x, door.z, _a ), b = v.localToWorld( - door.x, door.z, _b );
		const t = Math.hypot( a.x - c.x, a.z - c.z ) <= Math.hypot( b.x - c.x, b.z - c.z ) + 0.6 ? a : b;
		const dx = t.x - c.x, dz = t.z - c.z, d = Math.hypot( dx, dz );
		if ( d > 0.35 && this._timer < 1.6 ) { c.face( null ); c.setMove( dx, dz, Math.min( PLAYER.jogSpeed, 1.6 + d * 3 ) ); return; }

		c.stop();
		const driver = v.driver;
		if ( driver ) {

			driver.leaveVehicle();
			this.game.events.emit( 'vehicle:jacked', { vehicle: v, by: c, driver } );

		}

		v.controller = null; v.owner = 'player';
		v.resetControls();
		if ( c.enterVehicle( v, 0 ) ) { this.mode = 'driving'; this.game.camera.onEnterVehicle( v ); } else this.mode = 'foot';

	}

	// ---- driving ---------------------------------------------------------------------------------------------

	_drive() {

		this.mode = 'driving';
		const { input } = this.game, v = this.vehicle, k = v.controls;
		if ( this.character.seat !== 0 ) { if ( this.inputEnabled && input.pressed( 'enter' ) ) this.exit(); return; }
		if ( ! this.inputEnabled ) { k.throttle = k.steer = 0; k.brake = 0.6; k.handbrake = false; return; }

		k.throttle = input.axis.throttle - input.axis.brake;
		k.brake = 0;
		k.steer = input.axis.steer;
		k.handbrake = input.held( 'handbrake' );
		v.setHorn( input.held( 'horn' ) );
		if ( input.pressed( 'lights' ) ) { v.lightsAuto = false; v.lights = ! v.lights; }

		if ( input.pressed( 'enter' ) ) this._wantExit = true;
		if ( this._wantExit ) {

			// brake first when it is too fast to step out; nobody waits for that in a burning wreck
			if ( v.velocity > PLAYER.exitMaxSpeed && ! v.destroyed ) { k.throttle = 0; k.brake = 1; if ( ! input.held( 'enter' ) && input.axis.throttle > 0 ) this._wantExit = false; } else this.exit();

		}

	}

	exit() {

		const v = this.vehicle;
		if ( ! v ) return;
		this._wantExit = false;
		this.character.leaveVehicle();
		this.mode = 'foot';
		this.game.camera.onExitVehicle( v );

	}

	// ---- misc ------------------------------------------------------------------------------------------------

	_district() {

		const d = this.game.world.city.districtAt( this.x, this.z );
		if ( d === this.district ) return;
		this.district = d;
		const info = this.game.world.city.districtInfo( d );
		this.game.events.emit( 'district:enter', { district: d, name: info[ this.game.settings.language ] ?? info.vi } );

	}

	_prompt( vehicle ) {

		const text = vehicle ? this.game.i18n.t( vehicle.driver ? 'prompt.jack' : 'prompt.enter', { name: vehicle.def.name[ this.game.settings.language ] ?? vehicle.def.name.vi } ) : null;
		if ( text === this._promptText ) return;
		this._promptText = text;
		if ( text ) this.game.events.emit( 'prompt:set', { id: PROMPT, key: 'F', text } );
		else this.game.events.emit( 'prompt:clear', { id: PROMPT } );

	}

	reset() { this.character = null; this.mode = 'foot'; this.district = null; this.inputEnabled = true; this._wantExit = false; this._target = null; this.nearVehicle = null; this._promptText = null; }

}

const _a = { x: 0, z: 0 }, _b = { x: 0, z: 0 };
