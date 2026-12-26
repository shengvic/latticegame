import { Group, Color } from 'three/webgpu';
import { VEHICLE_DEFS } from './vehicle-defs.js';
import { clamp, lerp, damp, lerpAngle, smoothstep } from '../core/math.js';

const G = 9.81;

/**
 * A drivable vehicle. Player and AI drive through the same `controls`:
 *   throttle -1..1 (negative = reverse), brake 0..1, steer -1..1 (+ = right), handbrake bool, horn bool
 * Set them directly every step, or assign `controller = { drive(vehicle, dt) }` which is called before the dynamics.
 */
export class Vehicle {

	constructor( game, defId, x, z, heading, opts = {} ) {

		this.type = 'vehicle';
		this.game = game;
		this.def = VEHICLE_DEFS[ defId ];
		if ( ! this.def ) throw new Error( `unknown vehicle ${ defId }` );
		this.id = 0;
		this.removed = false;

		// --- physics state (hx/hz/sin/cos make the object usable as a collision box)
		this.x = x; this.z = z; this.heading = heading;
		this.sin = Math.sin( heading ); this.cos = Math.cos( heading );
		this.hx = this.def.size[ 1 ] / 2; this.hz = this.def.size[ 0 ] / 2;
		this.radius = Math.hypot( this.hx, this.hz );
		this.vx = 0; this.vz = 0; this.yawRate = 0;
		this.invInertia = 1 / this.def.inertia;
		this.asleep = false;
		this._still = 0;
		/** Seconds of reduced tyre authority after a crash, so impacts can spin the car. */
		this.stun = 0;

		// --- control
		this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false };
		/** Works without a visible driver too. @type {{ drive(vehicle: Vehicle, dt: number): void } | null} */
		this.controller = null;
		/** Signed forward speed and sideways slip in m/s, refreshed every step. */
		this.speed = 0;
		this.slip = 0;
		this.steerAngle = 0;
		/** 0..1 tyre slip, >0 while skidding. */
		this.skid = 0;

		// --- gameplay state
		this.occupants = this.def.seats.map( () => null );
		this.health = this.def.health;
		this.destroyed = false;
		this.locked = false;
		/** Set by whoever owns the vehicle: 'traffic' | 'parked' | 'mission' | 'patrol' | 'player' ... */
		this.owner = opts.owner ?? null;
		this.lights = false;
		this.lightsAuto = true;
		this.braking = false;
		this.sirenOn = false;
		this.engineOn = false;
		this.hidden = false;
		this.color = new Color( opts.color ?? game.rng.pick( this.def.colors ) );

		/** Transform root for attachments (smoke, markers). The meshes themselves are instanced. */
		this.group = new Group();
		this.group.name = defId;
		this._prev = { x, z, heading, y: 0, pitch: 0, roll: 0, steer: 0, spin: 0 };
		this._now = { ...this._prev };
		/** Interpolated transform used for drawing: { x, y, z, heading, pitch, roll, steer, spin } */
		this.render = { ...this._prev };
		this._pitchV = 0; this._rollV = 0; this._accel = 0;
		this._place();

	}

	get driver() { return this.occupants[ 0 ]; }
	/** Absolute ground speed in m/s. */
	get velocity() { return Math.hypot( this.vx, this.vz ); }

	wake() { this.asleep = false; this._still = 0; }

	teleport( x, z, heading = this.heading ) {

		this.x = x; this.z = z; this.heading = heading;
		this.sin = Math.sin( heading ); this.cos = Math.cos( heading );
		this.vx = this.vz = this.yawRate = 0;
		this.wake();
		this._place();

	}

	/** Called by physics once per fixed step before the vehicle is moved. */
	integrate( dt ) {

		if ( this.controller && ! this.destroyed ) this.controller.drive( this, dt );
		const c = this.controls, d = this.def, driven = ( this.driver !== null || this.controller !== null ) && ! this.destroyed;
		if ( this.asleep ) { if ( ! driven || ( c.throttle === 0 && c.steer === 0 ) ) return; this.wake(); }

		const { sin, cos } = this;
		let vf = this.vx * sin + this.vz * cos, vr = - this.vx * cos + this.vz * sin;
		const vf0 = vf;
		const wet = 1 - this.game.world.env.weather.wet * 0.18;
		const hand = driven && c.handbrake;

		// --- longitudinal
		this.braking = false;
		if ( driven && ( this.engineOn || this.controller ) ) {

			const t = clamp( c.throttle, - 1, 1 );
			if ( t > 0 ) {

				if ( vf < - 0.4 ) { vf = Math.min( 0, vf + d.brake * dt ); this.braking = true; } else vf += d.accel * t * Math.max( 0, 1 - ( vf / d.top ) ** 2 ) * dt;

			} else if ( t < 0 ) {

				if ( vf > 0.4 ) { vf = Math.max( 0, vf - d.brake * - t * wet * dt ); this.braking = true; } else vf += d.accel * 0.6 * t * Math.max( 0, 1 + vf / d.reverse ) * dt;

			}

			if ( c.brake > 0 ) { const b = d.brake * c.brake * wet * dt; vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b; this.braking = true; }
			const roll = ( t === 0 ? 1.6 : 0.15 ) + vf * vf * 0.0006;
			vf = Math.abs( vf ) < roll * dt ? 0 : vf - Math.sign( vf ) * roll * dt;

		} else {

			const b = ( this.destroyed ? 7 : 4 ) * dt;
			vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b;

		}

		if ( hand ) { const b = 5.5 * dt; vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b; }

		// --- steering: wheel angle shrinks with speed, response stays quick
		const sp = Math.abs( vf );
		const maxAngle = d.steer / ( 1 + sp * 0.055 + sp * sp * 0.0009 );
		const target = driven ? clamp( c.steer, - 1, 1 ) * maxAngle : 0;
		this.steerAngle = damp( this.steerAngle, target, Math.abs( target ) < Math.abs( this.steerAngle ) ? 14 : 8.5, dt );

		// --- yaw: bicycle model limited by the available grip
		this.stun = Math.max( 0, this.stun - dt );
		const grip = d.grip * wet * G;
		let yaw = - vf * Math.tan( this.steerAngle ) / d.wheelbase;
		const limit = grip * ( hand ? 1.7 : 1.05 ) / Math.max( sp, 4 );
		yaw = clamp( yaw * ( hand ? 1.5 : 1 ), - limit, limit );
		const authority = this.stun > 0 ? 1.6 : hand ? 4.5 : 9;
		this.yawRate = damp( this.yawRate, yaw, authority, dt );

		// --- lateral: tyres cancel sideways speed up to the friction limit, beyond it the car slides
		const rear = hand ? d.drift : 1;
		const maxDv = grip * rear * ( this.stun > 0 ? 0.6 : 1 ) * 1.35 * dt;
		const want = vr * ( 1 - Math.exp( - 13 * dt ) );
		const dv = clamp( want, - maxDv, maxDv );
		vr -= dv;
		const sliding = smoothstep( 1.2, 6, Math.abs( vr ) ) * ( sp + Math.abs( vr ) > 3 ? 1 : 0 );
		this.skid = damp( this.skid, Math.max( sliding, this.braking && sp > 9 && c.throttle <= - 1 ? 0.35 : 0 ), 12, dt );
		// sliding scrubs speed off
		vf -= vf * Math.min( 0.5, Math.abs( vr ) * 0.012 ) * dt * 4;

		this.vx = vf * sin - vr * cos; this.vz = vf * cos + vr * sin;
		this.speed = vf; this.slip = vr;
		this._accel = damp( this._accel, clamp( ( vf - vf0 ) / dt, - 16, 14 ), 10, dt );
		if ( this.skid > 0.15 ) this.game.events.emit( 'vehicle:skid', { vehicle: this, intensity: this.skid } );

		if ( this.velocity < 0.06 && Math.abs( this.yawRate ) < 0.02 && ( ! driven || c.throttle === 0 ) ) { if ( ( this._still += dt ) > 0.4 ) { this.asleep = true; this.vx = this.vz = this.yawRate = 0; this.speed = 0; this.steerAngle = driven ? this.steerAngle : 0; } } else this._still = 0;

	}

	/** Physics tells us about hard contacts. */
	onImpact( closingSpeed ) { if ( closingSpeed > 3 ) this.stun = Math.min( 0.9, this.stun + closingSpeed * 0.035 ); }

	/** Per fixed step, after physics: suspension, wheel spin, lamps. */
	fixedUpdate( dt ) {

		const p = this._prev, n = this._now;
		Object.assign( p, n );
		n.x = this.x; n.z = this.z; n.heading = this.heading;
		if ( this.lightsAuto ) this.lights = this.engineOn && ! this.destroyed && this.game.world.env.night > 0.25;
		if ( this.asleep && this._settled ) return;

		const city = this.game.world.city, h = this.def.wheelbase * 0.45;
		const yf = city.groundHeight( this.x + this.sin * h, this.z + this.cos * h ), yr = city.groundHeight( this.x - this.sin * h, this.z - this.cos * h );
		n.y = damp( n.y, ( yf + yr ) / 2, 16, dt );
		const slope = Math.atan2( yr - yf, h * 2 );
		if ( this.def.kind === 'scooter' ) {

			const lean = this.driver ? clamp( Math.atan( this.speed * this.yawRate / G ) * 1.05, - 0.75, 0.75 ) : 0.16;
			// yaw to the left (+) leans the top towards +X, which is a negative rotation about +Z
			n.roll = damp( n.roll, - lean, 9, dt );
			n.pitch = damp( n.pitch, slope - this._accel * 0.004, 10, dt );

		} else {

			// damped springs driven by the accelerations
			const lat = this.speed * this.yawRate;
			const rollT = clamp( lat * 0.0065, - 0.09, 0.09 ), pitchT = clamp( - this._accel * 0.0042, - 0.05, 0.06 ) + slope;
			this._rollV += ( ( rollT - n.roll ) * 90 - this._rollV * 11 ) * dt; n.roll += this._rollV * dt;
			this._pitchV += ( ( pitchT - n.pitch ) * 110 - this._pitchV * 12 ) * dt; n.pitch += this._pitchV * dt;

		}

		n.steer = - this.steerAngle * 1.25;
		n.spin += this.speed * dt / this.def.wheels.r;
		this._settled = this.asleep && Math.abs( this._rollV ) + Math.abs( this._pitchV ) < 0.001 && Math.abs( n.y - ( yf + yr ) / 2 ) < 0.001;

	}

	/** Interpolates the drawn transform between the last two fixed steps. */
	syncRender( alpha ) {

		const p = this._prev, n = this._now, r = this.render;
		r.x = lerp( p.x, n.x, alpha ); r.z = lerp( p.z, n.z, alpha ); r.y = lerp( p.y, n.y, alpha );
		r.heading = lerpAngle( p.heading, n.heading, alpha );
		r.pitch = lerp( p.pitch, n.pitch, alpha ); r.roll = lerp( p.roll, n.roll, alpha );
		r.steer = lerp( p.steer, n.steer, alpha ); r.spin = lerp( p.spin, n.spin, alpha );
		this.group.position.set( r.x, r.y, r.z );
		this.group.rotation.set( r.pitch, r.heading, r.roll, 'YXZ' );

	}

	/** Transforms a point of vehicle space to world space (ground plane): out = {x, z}. */
	localToWorld( lx, lz, out ) { out.x = this.x + lx * this.cos + lz * this.sin; out.z = this.z - lx * this.sin + lz * this.cos; return out; }

	/** First free seat index (driver seat first) or -1. */
	freeSeat( from = 0 ) { for ( let k = from; k < this.occupants.length; k ++ ) if ( ! this.occupants[ k ] ) return k; return - 1; }

	/**
	 * Applies damage; emits 'vehicle:damage' and, once, 'vehicle:destroyed'.
	 * Combat / effects listen to the latter for the explosion.
	 */
	damage( amount, source = null, kind = 'hit' ) {

		if ( this.destroyed || amount <= 0 ) return;
		this.health = Math.max( 0, this.health - amount );
		this.game.events.emit( 'vehicle:damage', { vehicle: this, amount, source, kind } );
		if ( this.health === 0 ) { this.destroyed = true; this.engineOn = false; this.lights = false; this.game.events.emit( 'vehicle:destroyed', { vehicle: this, source, kind } ); }

	}

	repair() { this.health = this.def.health; this.destroyed = false; }

	setHorn( down ) { if ( this.controls.horn !== down ) { this.controls.horn = down; this.game.events.emit( 'vehicle:horn', { vehicle: this, down } ); } }

	resetControls() { const c = this.controls; c.throttle = c.brake = c.steer = 0; c.handbrake = false; this.setHorn( false ); }

	dispose() { this.group.removeFromParent(); }

	_place() {

		const y = this.game.world.city.groundHeight( this.x, this.z );
		for ( const s of [ this._prev, this._now ] ) Object.assign( s, { x: this.x, z: this.z, heading: this.heading, y } );
		this._settled = false;
		this.syncRender( 1 );

	}

}

