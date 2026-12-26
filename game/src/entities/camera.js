import { Vector3 } from 'three/webgpu';
import { CAMERA } from '../core/config.js';
import { clamp, damp, dampAngle, lerp, angleDelta, smoothstep } from '../core/math.js';

/**
 * Third-person camera. `yaw`/`pitch` are the look direction (same heading convention as entities, pitch + = up).
 * On foot the mouse orbits; in a vehicle the camera chases and the mouse adds a temporary offset.
 */
export class CameraRig {

	constructor( game ) {

		this.game = game;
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
		this._look = { x: 0, y: 0 };
		/** Trauma-based shake 0..1: camera.shake(0.4). */
		this.trauma = 0;
		this._t = 0;
		/** While set, the rig leaves the camera alone (cutscenes, debug viewpoints). */
		this.override = null;
		this._ray = { x: 0, y: 0, z: 0 };
		this._hit = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
		this._opts = { props: false, vehicles: false, characters: false, ground: false, out: this._hit };

	}

	/** Puts the camera behind the player at once. */
	snap( heading ) { this.yaw = heading; this.pitch = - 0.12; this._blend = 1; this._snap = true; }

	shake( amount ) { this.trauma = Math.min( 1, this.trauma + amount * this.game.settings.cameraShake ); }

	onEnterVehicle() { this._orbitTimer = 0; this._blend = 0; }
	onExitVehicle( v ) { this.yaw = v.heading; this._blend = 0; }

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
		// eases between foot and vehicle framing after entering or leaving
		this._blend = this._snap ? 1 : Math.min( 1, this._blend + dt / 0.55 );

		let fx, fy, fz, dist, side = 0, fov = CAMERA.fov, yaw, pitch;

		if ( v ) {

			const r = v.render, C = CAMERA.vehicle, sp = Math.abs( v.speed );
			if ( Math.abs( lx ) + Math.abs( ly ) > 0.0005 ) this._orbitTimer = 1.6; else this._orbitTimer -= dt;
			this.pitch = clamp( this.pitch - ly, - 0.75, 0.35 );
			const back = input.held( 'lookBack' );
			if ( this._orbitTimer <= 0 ) {

				// chase the travel direction rather than the nose, which makes drifts readable
				let want = r.heading;
				if ( v.speed > 5 ) want += clamp( angleDelta( r.heading, Math.atan2( v.vx, v.vz ) ), - 0.7, 0.7 ) * 0.55;
				if ( v.speed < - 3 && player.mode === 'driving' ) want = r.heading + Math.PI;
				this.yaw = dampAngle( this.yaw, want, 2.6 + sp * 0.07, dt );
				this.pitch = damp( this.pitch, - C.pitch, 2.5, dt );

			}

			if ( this._snap ) { this.yaw = r.heading; this.pitch = - C.pitch; }
			yaw = back ? r.heading + Math.PI : this.yaw; pitch = back ? - C.pitch : this.pitch;
			dist = ( C.distance + v.def.size[ 0 ] * C.lengthScale ) * ( this.zoom ? 1.45 : 1 ) + sp * 0.022;
			fov += C.speedFov * smoothstep( 12, 55, sp );
			fx = r.x; fz = r.z; fy = r.y + C.height + v.def.size[ 2 ] * 0.28;
			this._aim = 0;

		} else {

			const c = player.character, r = c.render, F = CAMERA.foot, A = CAMERA.aim;
			this._aim = damp( this._aim, c.aiming && ! game.systems.combat.hipFire ? 1 : 0, 13, dt );
			this.pitch = clamp( this.pitch - ly, F.pitchMin, F.pitchMax );
			const a = this._aim;
			yaw = this.yaw; pitch = this.pitch;
			dist = lerp( F.distance * ( this.zoom ? 1.6 : 1 ), A.distance, a );
			side = lerp( F.side, A.side, a );
			fov = lerp( fov, A.fov, a );
			fx = r.x; fz = r.z; fy = r.y + lerp( F.height, A.height, a );

		}

		// slightly lagged height hides kerbs and jumps
		this._height = this._snap || Math.abs( fy - this._height ) > 3 ? fy : damp( this._height, fy, 14, dt );
		fy = this._height;

		const cp = Math.cos( pitch ), sp = Math.sin( pitch ), sy = Math.sin( yaw ), cy = Math.cos( yaw );
		// shoulder offset first (camera right = (-cos, sin)), stopped by walls
		if ( side > 0 ) {

			const s = this._clear( fx, fy, fz, - cy, 0, sy, side + 0.25 ) - 0.25;
			const o = Math.max( 0, Math.min( side, s ) );
			fx += - cy * o; fz += sy * o;

		}

		const free = this._clear( fx, fy, fz, - sy * cp, - sp, - cy * cp, dist + 0.3 ) - 0.3;
		const want = Math.max( 0.5, Math.min( dist, free ) );
		// pull in at once when blocked, glide back out
		this._dist = this._snap || want < this._dist && free < dist ? want : damp( this._dist, want, 5, dt );

		let px = fx - sy * cp * this._dist, py = fy - sp * this._dist, pz = fz - cy * cp * this._dist;
		py = Math.max( py, 0.3 );

		if ( this._blend < 1 ) {

			const t = 1 - Math.pow( 1 - this._blend, 3 ), p = camera.position;
			px = lerp( p.x, px, t ); py = lerp( p.y, py, t ); pz = lerp( p.z, pz, t );

		}

		const sh = this.trauma * this.trauma;
		camera.position.set( px, py, pz );
		camera.rotation.set( pitch + sh * 0.05 * Math.sin( this._t * 47 ), yaw + Math.PI + sh * 0.05 * Math.sin( this._t * 39 + 1 ), sh * 0.06 * Math.sin( this._t * 53 + 2 ), 'YXZ' );
		this._fov = this._snap ? fov : damp( this._fov, fov, 6, dt );
		if ( Math.abs( camera.fov - this._fov ) > 0.01 ) { camera.fov = this._fov; camera.updateProjectionMatrix(); }
		camera.updateMatrixWorld();
		this._snap = false;

	}

	/** Free distance along a direction before a building blocks the view. */
	_clear( x, y, z, dx, dy, dz, max ) {

		const r = this._ray, d = _dir;
		r.x = x; r.y = y; r.z = z; d.x = dx; d.y = dy; d.z = dz;
		return this.game.physics.raycast( r, d, max, this._opts )?.distance ?? max;

	}

	reset() { this.override = null; this.trauma = 0; this.zoom = 0; this._snap = true; }

}

const _dir = { x: 0, y: 0, z: 1 };
