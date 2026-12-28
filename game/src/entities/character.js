import { Vector3, Quaternion } from 'three/webgpu';
import { PLAYER } from '../core/config.js';
import { clamp, damp, dampAngle, lerp, lerpAngle } from '../core/math.js';
import { CLIP_SPEED } from './char-clips.js';

const _v = new Vector3(), _q = new Quaternion();

class Place { constructor() { this.x = this.y = this.z = this.heading = NaN; } }

/**
 * Anything that walks. Movement is requested with setMove(); physics moves the circle; animations follow by themselves.
 * Controllers (player, pedestrian AI, guards) set `controller = { think(character, dt) }` or call the methods directly.
 */
export class Character {

	/** @param kind manifest id: char_player, char_ped_*, char_guard, char_weaver */
	constructor( game, kind, x, z, heading, opts = {} ) {

		this.type = 'character';
		this.game = game;
		this.kind = kind;
		this.id = 0;
		this.removed = false;
		/** Free tag for AI / combat: 'player' | 'civilian' | 'guard' | 'weaver' | 'contact' ... */
		this.faction = opts.faction ?? ( kind === 'char_player' ? 'player' : kind === 'char_guard' ? 'guard' : kind === 'char_weaver' ? 'weaver' : 'civilian' );

		// numbers that may hold a fraction start as one, see Vehicle
		this.x = this.y = this.z = this.heading = this.vx = this.vy = this.vz = this.pushX = this.pushZ = this.radius = this._air = this.support = this.clear = this.clearX = this.clearZ = NaN;
		this.hitCooldown = this.health = this.armor = this.deadTime = this._turn = this.aimPitch = this._tilt = this.moveSpeed = this.landed = this.airControl = this._step = this.derezAmount = this._lodTime = this.height = this._floor = NaN;
		this._look = 0;
		this.x = x; this.y = 0; this.z = z; this.heading = heading;
		this.vx = 0; this.vy = 0; this.vz = 0;
		/** Decaying shove from hits and vehicles. */
		this.pushX = 0; this.pushZ = 0;
		this.radius = PLAYER.radius;
		this.grounded = true;
		/** Seconds since the feet left the ground; 1 after a jump. */
		this._air = 0;
		/** Top of the crate, bench ... underfoot, set by physics for the player, who can jump onto low things. */
		this.support = 0;
		/** Kept by physics: metres of free ground around, see Physics. */
		this.clear = 0; this.clearVersion = - 1; this.clearX = x; this.clearZ = z;
		this.noCollide = false;
		this.hitCooldown = 0;

		this.maxHealth = opts.health ?? 100;
		this.health = this.maxHealth;
		this.armor = opts.armor ?? 0;
		this.dead = false;
		this.invulnerable = false;
		/** Seconds since death. */
		this.deadTime = 0;

		/** @type {import('./vehicle.js').Vehicle | null} */
		this.vehicle = null;
		this.seat = - 1;
		/** @type {{ think(character: Character, dt: number): void } | null} */
		this.controller = null;

		this._wish = { x: NaN, z: NaN, speed: NaN };
		this._wish.x = this._wish.z = this._wish.speed = 0;
		/** Heading to keep, when `_facing`. */
		this._facing = false; this._turn = 0;
		/** The driver of the ambient traffic whose crew this is; true for people of a mission's guard. */
		this.ambientDriver = null; this.missionGuard = false;
		/** Who looks after this one: 'ped' | 'traffic' | 'enforcer' | a mission. */
		this.owner = undefined;
		this.aiming = false;
		/** Vertical aim, radians, + = up; tilts the chest. */
		this.aimPitch = 0;
		this._tilt = 0;
		this.moveSpeed = 0;
		/** Feet at rest on the ground. */
		this._level = false;
		/** Fall speed of the last touchdown, m/s; the camera reads and clears it. */
		this.landed = 0;
		this.airControl = 1;
		this._step = 0;
		this.derezAmount = 0;
		this._derezzing = false;

		this.visual = game.visuals.acquire( kind );
		this.height = PLAYER.height * this.visual.scale;
		this.visual.root.scale.setScalar( this.visual.scale );
		game.render.scene.add( this.visual.root );
		this._prev = new Place(); this._now = new Place();
		/** Interpolated feet position used for drawing. */
		this.render = new Place();
		this._lodTime = 0;
		this.visual.animator.setBase( 'idle', 1, 0 );
		this.teleport( x, z, heading );

	}

	get animator() { return this.visual.animator; }

	teleport( x, z, heading = this.heading ) {

		this.x = x; this.z = z; this.heading = heading;
		this.vx = this.vy = this.vz = this.pushX = this.pushZ = this.support = this.clear = 0;
		this.grounded = true;
		this.y = this._floor = this.game.world.city.groundHeight( x, z );
		const p = this._prev, n = this._now, r = this.render;
		p.x = n.x = r.x = x; p.y = n.y = r.y = this.y; p.z = n.z = r.z = z; p.heading = n.heading = r.heading = heading;
		this._syncRoot();

	}

	// ---- intent ----------------------------------------------------------------------------------------------

	/** Desired walking direction (need not be normalised) and speed in m/s. Zero speed stops. */
	setMove( dx, dz, speed ) {

		const l = Math.sqrt( dx * dx + dz * dz );
		const w = this._wish;
		if ( l < 1e-4 || speed <= 0 ) { w.x = w.z = w.speed = 0; return; }
		w.x = dx / l; w.z = dz / l; w.speed = speed;

	}

	stop() { this._wish.speed = 0; this._wish.x = this._wish.z = 0; }

	/** Keep looking along `heading` while moving (strafe). Null: turn into the walking direction. */
	face( heading ) { this._facing = heading !== null; if ( this._facing ) this._turn = heading; }

	/** Raises the weapon arm on the upper body. */
	setAim( on, pitch = 0 ) { this.aimPitch = pitch; if ( on !== this.aiming ) { this.aiming = on; this.animator.setUpper( on ? 'aim' : null ); } }

	/** Off the ground; for a moment also after stepping off an edge. Returns true when it did. */
	jump() {

		if ( ! ( this.grounded || this._air < 0.13 ) || this.dead || this.vehicle ) return false;
		this.vy = PLAYER.jumpSpeed; this.grounded = false; this._air = 1;
		return true;

	}

	/** Plays punch / shoot / hit ... on top of whatever runs. See Animator.oneShot. */
	playOneShot( name, opts ) { if ( ! this.dead ) this.animator.oneShot( name, opts ); }

	/** Parents an Object3D (weapon, phone...) to a bone; it is removed automatically with the character. */
	attach( object, bone = 'hand_R' ) {

		( this.visual.bones[ bone ] ?? this.visual.root ).add( object );
		this.visual.attached.push( object );
		return object;

	}

	detach( object ) { object.removeFromParent(); const a = this.visual.attached, i = a.indexOf( object ); if ( i >= 0 ) a.splice( i, 1 ); }

	/** World position of a bone (e.g. muzzle origin). */
	bonePosition( bone, out ) { return ( this.visual.bones[ bone ] ?? this.visual.root ).getWorldPosition( out ); }

	// ---- health ----------------------------------------------------------------------------------------------

	/** Applies damage (armor first). kind: 'bullet' | 'melee' | 'vehicle' | 'explosion' | ... Returns true if it killed. */
	damage( amount, source = null, kind = 'hit' ) {

		if ( this.dead || this.invulnerable || amount <= 0 ) return false;
		const soaked = Math.min( this.armor, amount * 0.7 );
		this.armor -= soaked;
		this.health = Math.max( 0, this.health - ( amount - soaked ) );
		this.game.events.emit( 'character:damage', { character: this, amount, source, kind } );
		if ( this.health <= 0 ) { this.die( source, kind ); return true; }
		if ( ! this.vehicle ) this.playOneShot( 'hit', { layer: 'upper' } );
		return false;

	}

	die( source = null, kind = 'hit' ) {

		if ( this.dead ) return;
		if ( this.vehicle ) this.leaveVehicle();
		this.dead = true; this.deadTime = 0; this.health = 0;
		this.stop(); this.setAim( false );
		this.animator.oneShot( 'die', { fade: 0.1 } );
		this.game.events.emit( 'character:die', { character: this, source, kind } );

	}

	/** Unravels the body (shader dissolve) and, for NPCs, removes the entity afterwards. */
	derez() {

		if ( this._derezzing ) return;
		this._derezzing = true;
		this.game.events.emit( 'character:derez', { character: this, x: this.x, y: this.y, z: this.z } );

	}

	revive( health = this.maxHealth ) {

		this.dead = false; this._derezzing = false; this.derezAmount = 0; this.health = health;
		for ( const m of this.visual.meshes ) m.userData.derez = 0;
		this.visual.root.visible = true;
		this.animator.reset(); this.aiming = false;
		this.animator.setBase( 'idle', 1, 0 );

	}

	// ---- vehicles --------------------------------------------------------------------------------------------

	/** Puts the character straight into a seat. The walk-to-door sequence lives in player.js. */
	enterVehicle( vehicle, seat = 0 ) {

		if ( vehicle.occupants[ seat ] || this.dead ) return false;
		if ( this.vehicle ) this.leaveVehicle();
		vehicle.occupants[ seat ] = this;
		this.vehicle = vehicle; this.seat = seat;
		this.stop(); this.setAim( false );
		this.vx = this.vz = this.vy = 0;
		if ( seat === 0 ) { vehicle.engineOn = ! vehicle.destroyed; vehicle.wake(); }
		this.animator.setBase( vehicle.def.pose, 1, 0.15 );
		this.game.events.emit( 'vehicle:enter', { vehicle, character: this, seat } );
		return true;

	}

	/** Steps out next to the vehicle at (x, z) (default: the first free spot around it). */
	leaveVehicle( x, z ) {

		const v = this.vehicle;
		if ( ! v ) return;
		if ( x === undefined ) { const p = findExit( this.game, v, this.seat ); x = p.x; z = p.z; }
		const seat = this.seat;
		v.occupants[ seat ] = null;
		if ( seat === 0 ) v.resetControls();
		this.vehicle = null; this.seat = - 1;
		const push = Math.min( v.velocity, 9 ) / Math.max( v.velocity, 0.01 );
		this.teleport( x, z, v.heading );
		this.pushX = v.vx * push * 0.7; this.pushZ = v.vz * push * 0.7;
		this.animator.setBase( 'idle', 1, 0.15 );
		this.game.events.emit( 'vehicle:exit', { vehicle: v, character: this, seat } );

	}

	// ---- update ----------------------------------------------------------------------------------------------

	/** Before physics: turn intent into velocity. */
	fixedUpdate( dt ) {

		if ( this.hitCooldown > 0 ) this.hitCooldown -= dt;
		if ( this.controller && ! this.dead ) this.controller.think( this, dt );

		if ( this._derezzing ) {

			this.derezAmount = Math.min( 1, this.derezAmount + dt / 1.3 );
			for ( const m of this.visual.meshes ) m.userData.derez = this.derezAmount;
			if ( this.derezAmount >= 1 ) { this.visual.root.visible = false; if ( this !== this.game.player?.character ) this.game.entities.remove( this ); }

		}

		if ( this.dead && ( this.deadTime += dt ) > 1.6 && this !== this.game.player.character ) this.derez();
		if ( this.vehicle ) { this.x = this.vehicle.x; this.z = this.vehicle.z; this.heading = this.vehicle.heading; this.y = 0; return; }

		const w = this._wish, tx = w.x * w.speed, tz = w.z * w.speed;
		const rate = ( w.speed > 0 ? PLAYER.accel : PLAYER.decel ) * ( this.grounded ? 1 : PLAYER.airControl ) * dt;
		const dx = tx - this.vx, dz = tz - this.vz, d = Math.sqrt( dx * dx + dz * dz );
		if ( d <= rate ) { this.vx = tx; this.vz = tz; } else { this.vx += dx / d * rate; this.vz += dz / d * rate; }
		if ( this._facing ) this.heading = dampAngle( this.heading, this._turn, 18, dt );
		else if ( w.speed > 0 ) this.heading = dampAngle( this.heading, Math.atan2( w.x, w.z ), PLAYER.turnRate, dt );

	}

	/** After physics: height, footsteps, animation choice, render state. */
	lateFixedUpdate( dt ) {

		const p = this._prev, n = this._now;
		p.x = n.x; p.y = n.y; p.z = n.z; p.heading = n.heading;
		// somebody who stands (most of the street does at any time) needs nothing else
		if ( this.grounded && this._level && this.moveSpeed < 0.01 && this.x === n.x && this.z === n.z && this.support === 0 && ! this.vehicle ) { n.heading = this.heading; if ( ! this.dead ) this.animator.setBase( 'idle' ); return; }
		if ( ! this.vehicle ) {

			// somebody else's kerb is looked for in every fourth step
			if ( ( ++ this._look & 3 ) === 0 || ! this.grounded || this === this.game.player.character ) this._floor = this.game.world.city.groundHeight( this.x, this.z );
			const ground = Math.max( this._floor, this.support );
			if ( this.grounded && this.y - ground > 0.3 ) { this.grounded = false; this.vy = 0; this._air = 0; } // over an edge
			if ( ! this.grounded ) {

				this._air += dt;

				this.vy -= PLAYER.gravity * dt; this.y += this.vy * dt;
				if ( this.y <= ground && this.vy < 0 ) { this.landed = - this.vy; this.y = ground; this.vy = 0; this.grounded = true; this._air = 0; }

			} else this.y = damp( this.y, ground, 18, dt );

			// measured displacement, so walking against a wall does not play the run cycle
			const ax = this.x - n.x, az = this.z - n.z, real = Math.sqrt( ax * ax + az * az ) / dt;
			this.moveSpeed = damp( this.moveSpeed, Math.min( real, Math.sqrt( this.vx * this.vx + this.vz * this.vz ) + 0.2 ), 14, dt );
			this._level = Math.abs( this.y - ground ) < 0.002;
			if ( ! this.dead ) this._locomotion( dt );

		}

		n.x = this.x; n.y = this.y; n.z = this.z; n.heading = this.heading;

	}

	_locomotion( dt ) {

		const s = this.moveSpeed, a = this.animator;
		if ( ! this.grounded ) { a.setBase( 'run', 0.35 ); return; }
		if ( s < 0.25 ) a.setBase( 'idle' );
		else {

			// walking backwards while strafing plays the cycle in reverse
			const back = this._facing && this.vx * Math.sin( this.heading ) + this.vz * Math.cos( this.heading ) < - 0.2 ? - 1 : 1;
			if ( s < 2.7 ) a.setBase( 'walk', back * clamp( s / CLIP_SPEED.walk, 0.6, 1.8 ) );
			else a.setBase( 'run', back * clamp( s / CLIP_SPEED.run, 0.72, 1.55 ) );
			this._step += s * dt;
			const stride = s < 2.7 ? 0.8 : 1.7;
			if ( this._step > stride ) { this._step -= stride; this.game.events.emit( 'character:footstep', { character: this, x: this.x, z: this.z, running: s > 2.7 } ); }

		}

	}

	syncRender( alpha ) {

		const p = this._prev, n = this._now, r = this.render;
		r.x = lerp( p.x, n.x, alpha ); r.y = lerp( p.y, n.y, alpha ); r.z = lerp( p.z, n.z, alpha );
		r.heading = lerpAngle( p.heading, n.heading, alpha );

	}

	/** Per frame: advance the mixer (less often when far away) and place the root. */
	updateVisual( dt, camera, maxDistance ) {

		const root = this.visual.root;
		if ( this.derezAmount >= 1 ) return;
		const r = this.vehicle ? this.vehicle.render : this.render;
		const d2 = ( r.x - camera.position.x ) ** 2 + ( r.z - camera.position.z ) ** 2;
		if ( this.vehicle !== null && this.vehicle.def.open ) maxDistance *= 1.8; // no riderless scooters in the distance
		const hidden = d2 > maxDistance * maxDistance || ( this.vehicle !== null && this.vehicle.hidden );
		root.visible = ! hidden;
		this._lodTime += dt;
		if ( hidden ) return;
		const seen = this.game.visuals.refine( this, r );
		const every = d2 > 70 * 70 || ( ! seen && this !== this.game.player.character ) ? 0.1 : d2 < 30 * 30 ? 0 : 0.045;
		if ( this._lodTime >= every ) { this._undoAimPose(); this.animator.update( every === 0 ? dt : this._lodTime ); this._lodTime = 0; this._aimPose(); }
		this._syncRoot();

	}

	_aimPose() {

		if ( ! this.aiming || Math.abs( this.aimPitch ) < 0.01 ) return;
		const chest = this.visual.bones.chest;
		if ( ! chest ) return;
		this._tilt = - clamp( this.aimPitch, - 0.7, 0.7 );
		chest.quaternion.premultiply( _q.setFromAxisAngle( _v.set( 1, 0, 0 ), this._tilt ) );

	}

	/** The mixer skips bones whose value did not change, so the tilt has to be taken back by hand. */
	_undoAimPose() {

		if ( ! this._tilt ) return;
		this.visual.bones.chest.quaternion.premultiply( _q.setFromAxisAngle( _v.set( 1, 0, 0 ), - this._tilt ) );
		this._tilt = 0;

	}

	_syncRoot() {

		const root = this.visual.root;
		if ( ! this.vehicle ) {

			// private fields on purpose: numbers handed to the setters end up on the heap, for every body in every frame
			const r = this.render, p = root.position, e = root.rotation, q = root.quaternion, h = r.heading * 0.5;
			p.x = r.x; p.y = r.y; p.z = r.z;
			e._x = e._z = 0; e._y = r.heading;
			q._x = q._z = 0; q._y = Math.sin( h ); q._w = Math.cos( h );
			return;

		}

		// Seated: whatever the clip does with the hips, they end up on the seat's hip point.
		const g = this.vehicle.group, seat = this.vehicle.def.seats[ this.seat ], hips = this.visual.bones.hips;
		root.quaternion.copy( g.quaternion );
		let hy = 0.55, hz = 0;
		if ( hips ) { hips.updateWorldMatrix( true, false ); _v.setFromMatrixPosition( hips.matrixWorld ); root.updateWorldMatrix( false, false ); root.worldToLocal( _v ); hy = _v.y * root.scale.y; hz = _v.z * root.scale.z; }
		_v.set( seat.x, seat.y - hy, seat.z - hz ).applyQuaternion( root.quaternion );
		root.position.copy( g.position ).add( _v );

	}

	dispose() {

		if ( this.vehicle ) { this.vehicle.occupants[ this.seat ] = null; this.vehicle = null; }
		this._undoAimPose();
		this.game.visuals.release( this.visual );

	}

}

/** Free standing spot next to a vehicle: own door first, then the other side, back, front, further out. */
export function findExit( game, vehicle, seat ) {

	const { def } = vehicle, door = def.doors[ seat ] ?? def.doors[ 0 ], hz = vehicle.hz;
	const spots = [ [ door.x, door.z ], [ - door.x, door.z ], [ 0, - hz - 0.6 ], [ 0, hz + 0.6 ], [ door.x * 1.8, door.z ], [ - door.x * 1.8, door.z ], [ door.x, - hz ], [ - door.x, - hz ] ];
	const p = { x: 0, z: 0 };
	for ( const [ lx, lz ] of spots ) { vehicle.localToWorld( lx, lz, p ); if ( game.physics.isFree( p.x, p.z, 0.34, vehicle ) && ! blocked( game, vehicle, p ) ) return p; }
	vehicle.localToWorld( 0, 0, p );
	game.physics.resolveCircle( p, 0.4 );
	return p;

}

/** A wall between the seat and the spot (thin parapets, alley corners). */
const blocked = ( game, v, p ) => ! game.physics.lineOfSight( { x: v.x, y: 0.8, z: v.z }, { x: p.x, y: 0.8, z: p.z } );

