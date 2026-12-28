import { Vector3 } from 'three/webgpu';
import { CAMERA } from '../core/config.js';
import { clamp, damp, lerp, angleDelta, smoothstep } from '../core/math.js';

/** Thickness of the camera in metres. */
const PAD = 0.28;
/** Where it feels for corners: angle to the side in rad, and how much of the way there counts. */
const FEEL = [ - 0.18, 0.85, 0.18, 0.85, - 0.45, 0.5, 0.45, 0.5 ];

/**
 * Third-person camera. `yaw`/`pitch` are the look direction (same heading convention as entities, pitch + = up).
 * On foot the mouse orbits; in a vehicle the camera chases and the mouse adds a temporary offset.
 */
export class CameraRig {

	constructor( game ) {

		this.game = game;
		// numbers that may hold a fraction start as one, see entities/vehicle.js
		this.yaw = this.pitch = this._orbitTimer = this._aim = this._dist = this._height = this._fov = this._blend = this.trauma = this._t = this._side = NaN;
		this._surge = this._lead = this._lean = this._dip = this._dipV = this._calm = this._reverse = NaN;
		this.yaw = 0;
		this.pitch = - 0.12;
		/** 0 near, 1 far, cycled with the camera key. */
		this.zoom = 0;
		this._orbitTimer = 0;
		this._aim = 0;
		this._dist = CAMERA.foot.distance;
		this._height = 1.6;
		this._fov = CAMERA.fov;
		this._blend = 1;
		this._focus = new Vector3();
		this._look = { x: NaN, y: NaN };
		/** Trauma-based shake 0..1: camera.shake(0.4). */
		this.trauma = 0;
		this._t = 0;
		/** While set, the rig leaves the camera alone (cutscenes, debug viewpoints). */
		this.override = null;
		this._side = 0;
		/** Where the picture came from when the player got in or out, relative to where it goes; fades with _blend. */
		this._from = { x: NaN, y: NaN, z: NaN };
		/** Weight in a vehicle: smoothed thrust, look into the turn, sideways lean; on foot the dip of a landing. */
		this._surge = 0; this._lead = 0; this._lean = 0; this._dip = 0; this._dipV = 0;
		this._calm = 0; this._reverse = 0;

	}

	/** Puts the camera behind the player at once. */
	snap( heading ) { this.yaw = heading; this.pitch = - 0.12; this._blend = 1; this._snap = true; }

	shake( amount ) { this.trauma = Math.min( 1, this.trauma + amount * this.game.settings.cameraShake ); }

	onEnterVehicle() { this._orbitTimer = 0; this._blend = 0; }
	onExitVehicle() { this._blend = 0; }

	/** Unit view direction, for aiming rays. */
	direction( out ) { const c = Math.cos( this.pitch ); out.x = Math.sin( this.yaw ) * c; out.y = Math.sin( this.pitch ); out.z = Math.cos( this.yaw ) * c; return out; }

	/** Per rendered frame, after entities were interpolated. */
	update( dt ) {

		const { game } = this, { input, settings, player } = game;
		const look = input.takeLook( this._look );
		if ( this.override || ! player.character ) return;
		const camera = game.render.camera;
		const v = player.vehicle, k = CAMERA.sensitivity * settings.sensitivity;
		const lx = look.x * k, ly = look.y * k * ( settings.invertY ? - 1 : 1 );
		if ( game.state === 'playing' && input.held( 'camera' ) !== this._camKey ) { this._camKey = input.held( 'camera' ); if ( this._camKey ) this.zoom = ( this.zoom + 1 ) % 2; }

		this.yaw -= lx;
		this._t += dt;
		this.trauma = Math.max( 0, this.trauma - dt * 1.6 );
		if ( this._snap ) this._blend = 1;

		let fx, fy, fz, dist, side = 0, fov = CAMERA.fov, yaw, pitch, dip = 0, roll = 0;

		if ( v ) {

			const r = v.render, C = CAMERA.vehicle, sp = Math.abs( v.speed );
			// a crash: the car may spin, the picture takes its time
			this._calm = v.stun > 0.12 ? 1 : Math.max( 0, this._calm - dt * 1.4 );
			this._reverse = v.speed < - 3 && player.mode === 'driving' ? Math.min( 0.6, this._reverse + dt ) : v.speed > - 0.5 ? Math.max( 0, this._reverse - dt * 2 ) : this._reverse;
			this._surge = damp( this._surge, v._accel, 3.5, dt );
			this._lead = damp( this._lead, sp > 2 ? clamp( v.yawRate, - 1.6, 1.6 ) * ( 1 - v.drift * 0.6 ) * Math.sign( v.speed ) * ( 1 - this._calm ) : 0, 6, dt );
			this._lean = damp( this._lean, clamp( v._lat, - 12, 12 ), 4, dt );
			if ( Math.abs( lx ) + Math.abs( ly ) > 0.0005 ) this._orbitTimer = 1.6; else this._orbitTimer -= dt;
			this.pitch = clamp( this.pitch - ly, - 0.75, 0.35 );
			const back = input.held( 'lookBack' );
			if ( this._orbitTimer <= 0 ) {

				// chase the travel direction rather than the nose, which makes drifts readable, and look into the turn: the lead makes up for the lag of the chase and a little more
				const rate = ( 2.6 + sp * 0.07 ) * ( 1 - this._calm * 0.65 );
				let want = r.heading + this._lead * ( 1 / rate + C.lookAhead );
				if ( v.speed > 5 ) want += clamp( angleDelta( r.heading, Math.atan2( v.vx, v.vz ) ), - 0.8, 0.8 ) * 0.55;
				if ( this._reverse > 0.45 ) want = r.heading + Math.PI;
				const step = angleDelta( this.yaw, want ) * ( 1 - Math.exp( - rate * dt ) );
				this.yaw += clamp( step, - C.turnRate * dt, C.turnRate * dt );
				this.pitch = damp( this.pitch, - C.pitch, 2.5, dt );

			}

			if ( this._snap ) { this.yaw = r.heading; this.pitch = - C.pitch; }
			yaw = back ? r.heading + Math.PI : this.yaw; pitch = back ? - C.pitch : this.pitch;
			dist = ( C.distance + v.def.size[ 0 ] * C.lengthScale ) * ( this.zoom ? 1.45 : 1 ) + Math.min( sp, C.speedDistanceMax ) * C.speedDistance + clamp( this._surge * C.surge, - 0.55, 0.5 );
			fov += C.speedFov * smoothstep( 9, 50, sp );
			fx = r.x; fz = r.z; fy = r.y + C.height + v.def.size[ 2 ] * 0.28;
			roll = this._lean * C.lean * settings.cameraShake;
			this._aim = this._side = 0;

		} else {

			const c = player.character, r = c.render, F = CAMERA.foot, A = CAMERA.aim;
			this._aim = damp( this._aim, c.aiming && ! game.systems.combat.hipFire ? 1 : 0, 13, dt );
			this.pitch = clamp( this.pitch - ly, F.pitchMin, F.pitchMax );
			const a = this._aim;
			yaw = this.yaw; pitch = this.pitch;
			dist = lerp( F.distance * ( this.zoom ? 1.6 : 1 ), A.distance, a );
			side = lerp( F.side, A.side, a );
			fov = lerp( fov, A.fov, a );
			if ( ! c.aiming && c.moveSpeed > 5.5 ) fov += F.sprintFov * smoothstep( 5.5, 7, c.moveSpeed );
			fx = r.x; fz = r.z; fy = r.y + lerp( F.height, A.height, a );
			if ( c.landed > 0 ) { this._dipV -= Math.min( c.landed, 9 ) * F.landing; c.landed = 0; }
			this._dipV += ( - this._dip * 160 - this._dipV * 19 ) * dt; this._dip += this._dipV * dt;
			dip = this._dip; this._surge = this._lead = this._lean = this._calm = this._reverse = 0;

		}

		// slightly lagged height hides kerbs and jumps
		this._height = this._snap || Math.abs( fy - this._height ) > 3 ? fy : damp( this._height, fy, 14, dt );
		fy = this._height;

		const cp = Math.cos( pitch ), sp = Math.sin( pitch ), sy = Math.sin( yaw ), cy = Math.cos( yaw );
		const { physics } = game, q = physics.ray;
		q.x = fx; q.y = fy; q.z = fz; q.pad = PAD;
		// shoulder offset first (camera right = (-cos, sin)), stopped by walls
		if ( side > 0 || this._side > 0 ) {

			q.dx = - cy; q.dy = 0; q.dz = sy; q.max = 1.2; physics.sweep();
			this._side = Math.min( damp( this._side, side, 12, dt ), q.free );
			fx += - cy * this._side; fz += sy * this._side;
			q.x = fx; q.z = fz;

		}

		// Free way behind the player, and a little to both sides of it: a corner that is about to get in between already draws the camera closer.
		if ( sp > 0 ) dist = Math.max( 0.6, Math.min( dist, ( fy - 0.3 ) / sp ) ); // looking up from low down: closer instead of through the ground
		q.dx = - sy * cp; q.dy = - sp; q.dz = - cy * cp; q.max = dist; physics.sweep();
		const free = q.free;
		let want = free;
		for ( let k = 0; k < FEEL.length; k += 2 ) {

			const s = Math.sin( yaw + FEEL[ k ] ), c = Math.cos( yaw + FEEL[ k ] );
			q.dx = - s * cp; q.dz = - c * cp; physics.sweep();
			want = Math.min( want, dist + ( q.free - dist ) * FEEL[ k + 1 ] );

		}

		want = Math.max( want, Math.min( free, 0.9 ) );
		this._dist = this._snap ? want : damp( this._dist, want, want < this._dist ? 16 : 3.5, dt );

		let px = fx - sy * cp * this._dist, py = fy - sp * this._dist, pz = fz - cy * cp * this._dist;
		if ( this._blend < 1 ) {

			// getting in and out: the difference between the two pictures melts away, whatever speed the car has
			const o = this._from;
			if ( this._blend === 0 ) { const p = camera.position; o.x = p.x - px; o.y = p.y - py; o.z = p.z - pz; }
			this._blend = Math.min( 1, this._blend + dt / 0.6 );
			const k = 1 - smoothstep( 0, 1, this._blend );
			px += o.x * k; py += o.y * k; pz += o.z * k;

		}

		// Behind a corner for a moment is fine, inside a wall never.
		if ( this._dist > free && physics.inWalls( px, py, pz, PAD * 0.8 ) || this._blend < 1 && physics.inWalls( px, py, pz, PAD * 0.8 ) ) {

			const dx = px - fx, dy = py - fy, dz = pz - fz, l = Math.max( 0.01, Math.sqrt( dx * dx + dy * dy + dz * dz ) );
			q.dx = dx / l; q.dy = dy / l; q.dz = dz / l; q.max = l; physics.sweep();
			const d = q.free / l;
			px = fx + dx * d; py = fy + dy * d; pz = fz + dz * d;
			this._dist = Math.min( this._dist, Math.max( free, l * d ) );

		}

		py = Math.max( py + dip, 0.3 );

		const sh = this.trauma * this.trauma;
		camera.position.set( px, py, pz );
		camera.rotation.set( pitch + sh * 0.05 * Math.sin( this._t * 47 ), yaw + Math.PI + sh * 0.05 * Math.sin( this._t * 39 + 1 ), roll + sh * 0.06 * Math.sin( this._t * 53 + 2 ), 'YXZ' );
		this._fov = this._snap ? fov : damp( this._fov, fov, 6, dt );
		if ( Math.abs( camera.fov - this._fov ) > 0.01 ) { camera.fov = this._fov; camera.updateProjectionMatrix(); }
		camera.updateMatrixWorld();
		this._snap = false;

	}

	reset() { this.override = null; this._t = this._orbitTimer = 0; this.trauma = 0; this.zoom = 0; this._snap = true; this._surge = this._lead = this._lean = this._calm = this._reverse = this._dip = this._dipV = this._side = 0; }

}
