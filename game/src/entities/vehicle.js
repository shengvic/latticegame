import { Group, Color } from 'three/webgpu';
import { VEHICLE_DEFS } from './vehicle-defs.js';
import { clamp, lerp, damp, approach, lerpAngle, smoothstep } from '../core/math.js';

const G = 9.81;

/**
 * Largest front wheel angle at a speed for a player: full lock asks for what the tyres can give, a little less the faster it goes,
 * so a held key never throws the car about. AI drivers use driverSteer(): their gains (traffic, enforcers, missions) were made for it.
 */
export function maxSteer( def, speed, wet = 1 ) {

	const low = def.steer / ( 1 + speed * 0.03 );
	if ( speed < 5 ) return low;
	return Math.min( low, Math.atan( def.grip * wet * G * ( 1.12 - 0.5 * smoothstep( 9, 34, speed ) ) * def.wheelbase / ( speed * speed ) ) );

}

export const driverSteer = ( def, speed ) => def.steer / ( 1 + speed * 0.055 + speed * speed * 0.0009 );

/** Drawn transform; NaN first for the reason given in Vehicle. */
class Pose {

	constructor( x, z, heading ) {

		this.x = this.y = this.z = this.heading = this.pitch = this.roll = this.steer = this.spin = NaN;
		this.x = x; this.z = z; this.heading = heading; this.y = this.pitch = this.roll = this.steer = this.spin = 0;

	}

}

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

		// The engine keeps a number field that has seen a fraction in a slot of its own, and rebuilds the shape of all vehicles when a field that
		// was whole so far gets its first one: that throws compiled code away and litters the heap. So every field that may hold one starts as one.
		this.x = this.z = this.heading = this.sin = this.cos = this.hx = this.hz = this.radius = this.vx = this.vz = this.yawRate = this.invInertia = this._still = this.stun = NaN;
		this.drift = this.slipAngle = this._hand = this._halt = this._loose = this.scraped = this.ghost = this.clear = this.clearX = this.clearZ = this._jam = this._jamX = this._jamZ = NaN;
		this.speed = this.slip = this.steerAngle = this.skid = this.health = this._pitchV = this._rollV = this._accel = this._lat = this.lodDistance = this._yf = this._yr = NaN;
		this._look = 0;

		// --- physics state (hx/hz/sin/cos make the object usable as a collision box)
		this.x = x; this.z = z; this.heading = heading;
		this.sin = Math.sin( heading ); this.cos = Math.cos( heading );
		this.hx = this.def.size[ 1 ] / 2; this.hz = this.def.size[ 0 ] / 2;
		this.radius = Math.sqrt( this.hx * this.hx + this.hz * this.hz );
		this.vx = 0; this.vz = 0; this.yawRate = 0;
		this.invInertia = 1 / this.def.inertia;
		this.asleep = false;
		this._still = 0;
		/** Seconds of reduced tyre authority after a crash, so impacts can spin the car. */
		this.stun = 0;
		/** 0 = the tyres hold, 1 = the rear is loose: the driver steers the angle of the slide instead of the line. */
		this.drift = 0;
		/** Angle between nose and travel in rad, + while the nose points further right than the car goes. */
		this.slipAngle = 0;
		this._hand = 0; this._halt = 0; this._loose = 0;
		/** Game time of the last light scrape, kept by physics. */
		this.scraped = - 1;
		/** Seconds in which posts and trees let the car through and walls are a little wider apart: help for a player who is wedged in. */
		this.ghost = 0;
		/** Kept by physics: metres of free ground around, valid for this version of the static world. */
		this.clear = 0; this.clearVersion = - 1; this.clearX = this.x; this.clearZ = this.z;
		/** Seconds the driver has been pushing on one spot. */
		this._jam = 0; this._jamX = x; this._jamZ = z;
		this._skidEvent = { vehicle: this, intensity: NaN };

		// --- control
		this.controls = { throttle: NaN, brake: NaN, steer: NaN, handbrake: false, horn: false };
		this.controls.throttle = this.controls.brake = this.controls.steer = 0;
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
		this._prev = new Pose( x, z, heading );
		this._now = new Pose( x, z, heading );
		/** Interpolated transform used for drawing: { x, y, z, heading, pitch, roll, steer, spin } */
		this.render = new Pose( x, z, heading );
		/** Kept by the renderer. */
		this.seen = this.shadowed = false; this.lod = 0; this.lodDistance = 0;
		this._pitchV = 0; this._rollV = 0; this._accel = 0; this._lat = 0;
		this._place();

	}

	get driver() { return this.occupants[ 0 ]; }
	/** Absolute ground speed in m/s. */
	get velocity() { return Math.sqrt( this.vx * this.vx + this.vz * this.vz ); }

	wake() { this.asleep = false; this._still = 0; }

	teleport( x, z, heading = this.heading ) {

		this.x = x; this.z = z; this.heading = heading;
		this.sin = Math.sin( heading ); this.cos = Math.cos( heading );
		this.vx = this.vz = this.yawRate = 0;
		this.drift = this.slipAngle = this.stun = this.steerAngle = this.ghost = this._jam = this.clear = 0;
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
		const vf0 = vf, hands = driven && this.controller === null; // a person at the wheel
		const wet = 1 - this.game.world.env.weather.wet * 0.18;
		const hand = driven && c.handbrake, steer = driven ? clamp( c.steer, - 1, 1 ) : 0;
		let push = 0; // throttle that really drives the wheels

		if ( hands ) this._wriggle( dt );

		// --- longitudinal
		this.braking = false;
		if ( driven && ( this.engineOn || this.controller ) ) {

			const t = clamp( c.throttle, - 1, 1 );
			if ( t > 0 ) {

				if ( vf < - 0.4 ) { vf = Math.min( 0, vf + d.brake * dt ); this.braking = true; } else { push = t; vf += d.accel * t * ( hand ? 0.45 : 1 ) * Math.max( 0, 1 - ( vf / d.top ) ** 2 ) * dt; }

			} else if ( t < 0 ) {

				if ( vf > 0.4 ) { vf = Math.max( 0, vf - d.brake * - t * wet * dt ); this.braking = true; this._halt = hands ? 0.16 : 0; } else if ( this._halt > 0 ) { this._halt -= dt; vf = 0; this.braking = true; } // the car stands for a moment before the brake key means reverse
				else vf += d.accel * ( hands ? 0.85 : 0.6 ) * t * Math.max( 0, 1 + vf / d.reverse ) * dt;

			}

			if ( c.brake > 0 ) { const b = d.brake * c.brake * wet * dt; vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b; this.braking = true; }
			const roll = ( t === 0 ? 1.6 : 0.15 ) + vf * vf * 0.0006;
			vf = Math.abs( vf ) < roll * dt ? 0 : vf - Math.sign( vf ) * roll * dt;

		} else {

			const b = ( this.destroyed ? 7 : 4 ) * dt;
			vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b;

		}

		if ( hand ) { const b = 5 * dt; vf = Math.abs( vf ) < b ? 0 : vf - Math.sign( vf ) * b; }

		// --- steering: the wheel angle shrinks with speed, response stays quick
		const sp = Math.abs( vf ), speed = Math.sqrt( vf * vf + vr * vr );
		const target = steer * ( hands ? maxSteer( d, sp, wet ) : driverSteer( d, sp ) );
		this.steerAngle = damp( this.steerAngle, target, Math.abs( target ) < Math.abs( this.steerAngle ) ? hands ? 20 : 14 : hands ? 17 : 8.5, dt );

		// --- does the rear hold? The handbrake breaks it loose; so does the throttle of a strong car in a tight corner. Steering into the
		// slide with the throttle down keeps it going, anything else lets the tyres bite again.
		this.stun = Math.max( 0, this.stun - dt );
		const slip = this.slipAngle = speed > 1.5 ? Math.atan2( - vr, vf ) : 0, into = steer * slip > 0 && Math.abs( steer ) > 0.25;
		this._hand = hand ? this._hand + dt : 0;
		const spin = hands && push > 0.9 && d.power > 0 && Math.abs( steer ) > 0.75 && speed > 4 && speed < 23;
		this._loose = spin ? Math.min( 1, this._loose + dt * 2.4 ) : Math.max( 0, this._loose - dt * 4 );
		if ( hand && speed > 4 ) this.drift = Math.min( 1, this.drift + dt * 9 );
		else if ( this._loose === 1 && this.drift < d.power ) this.drift = Math.min( d.power, this.drift + dt * 2.5 );
		else if ( ! ( hands && push > 0.45 && into && Math.abs( slip ) > 0.1 && speed > 5 ) ) this.drift = Math.max( 0, this.drift - dt * ( push > 0.45 ? 1.9 : 3.2 ) );

		// --- sideways: tyres cancel the slip up to the friction limit, beyond it the car slides
		const grip = d.grip * wet * G, held = hand ? d.drift : lerp( 1.35, d.slide, this.drift );
		const maxDv = grip * held * ( this.stun > 0 ? 0.7 : 1 ) * dt;
		const dv = clamp( vr * ( 1 - Math.exp( - 13 * dt ) ), - maxDv, maxDv );
		vr -= dv;
		if ( hands && push > 0 && vf > 0 ) vf += Math.abs( dv ) * Math.min( 0.6, Math.abs( vr ) / ( vf + 1 ) ) * 0.55 * push; // momentum is carried round instead of burnt
		const sliding = smoothstep( 1.2, 6, Math.abs( vr ) ) * ( speed > 3 ? 1 : 0 );
		this.skid = damp( this.skid, Math.max( sliding, this.braking && sp > 9 && c.throttle <= - 1 ? 0.35 : 0 ), 12, dt );
		vf -= vf * Math.min( 0.5, Math.abs( vr ) * 0.012 ) * dt * ( this.drift > 0.1 ? 0.8 : 4 );

		// --- yaw: bicycle model limited by the grip; in a slide the nose is turned to hold the slip angle the driver asks for
		const limit = grip * ( hand ? 1.7 : 1.12 ) / Math.max( sp, 4 );
		let yaw = clamp( - vf * Math.tan( this.steerAngle ) / d.wheelbase * ( hand ? 1.4 : 1 ), - limit, limit ), quick = this.stun > 0 ? ( hands ? 3.5 : 1.6 ) : hands ? d.turnIn : 9;
		if ( this.drift > 0 && speed > 3 && vf > - 1 ) {

			// how fast the path itself bends: tyre force and thrust across the direction of travel
			const path = ( - dv / dt * Math.cos( slip ) + ( vf - vf0 ) / dt * Math.sin( slip ) ) / speed;
			const want = steer * d.angle * ( hand ? 1.25 + Math.max( 0, this._hand - 0.55 ) * 1.8 : this.drift );
			const swing = clamp( - path - ( hand ? 4.4 : 3 ) * ( want - slip ), - d.spin, d.spin );
			yaw = lerp( yaw, swing, this.drift ); quick = lerp( quick, 10, this.drift );

		}

		if ( hands && this.stun <= 0 && Math.abs( yaw ) < Math.abs( this.yawRate ) ) quick = Math.max( quick, 11 ); // even a heavy one goes straight when the wheel does
		this.yawRate = damp( this.yawRate, yaw, quick, dt );

		this.vx = vf * sin - vr * cos; this.vz = vf * cos + vr * sin;
		this.speed = vf; this.slip = vr;
		this._accel = damp( this._accel, clamp( ( vf - vf0 ) / dt, - 16, 14 ), 10, dt );
		this._lat = damp( this._lat, clamp( dv / dt, - 16, 16 ), 9, dt );
		if ( this.skid > 0.15 ) { this._skidEvent.intensity = this.skid; this.game.events.emit( 'vehicle:skid', this._skidEvent ); }

		if ( this.velocity < 0.06 && Math.abs( this.yawRate ) < 0.02 && ( ! driven || c.throttle === 0 ) ) { if ( ( this._still += dt ) > 0.4 ) { this.asleep = true; this.vx = this.vz = this.yawRate = 0; this.speed = 0; this.steerAngle = driven ? this.steerAngle : 0; } } else this._still = 0;

	}

	/** Two seconds of trying without leaving the spot: whatever holds the car gives way for a moment. */
	_wriggle( dt ) {

		if ( this.ghost > 0 ) this.ghost -= dt;
		if ( ( this.x - this._jamX ) ** 2 + ( this.z - this._jamZ ) ** 2 > 4 ) { this._jamX = this.x; this._jamZ = this.z; this._jam = 0; } else if ( Math.abs( this.controls.throttle ) > 0.5 && ( this._jam += dt ) > 2 ) { this._jam = 0; this.ghost = 2.5; }

	}

	/** Physics tells us about hard contacts. */
	onImpact( closingSpeed ) { if ( closingSpeed > 3 ) this.stun = Math.min( this.controller === null ? 0.45 : 0.9, this.stun + closingSpeed * 0.035 ); }

	/** Per fixed step, after physics: suspension, wheel spin, lamps. */
	fixedUpdate( dt ) {

		const p = this._prev, n = this._now;
		if ( this.asleep && this._settled && this._rested && n.x === this.x && n.z === this.z && n.heading === this.heading ) { if ( this.lightsAuto ) this.lights = this.engineOn && ! this.destroyed && this.game.world.env.night > 0.25; return; }
		p.x = n.x; p.z = n.z; p.heading = n.heading; p.y = n.y; p.pitch = n.pitch; p.roll = n.roll; p.steer = n.steer; p.spin = n.spin;
		n.x = this.x; n.z = this.z; n.heading = this.heading;
		if ( this.lightsAuto ) this.lights = this.engineOn && ! this.destroyed && this.game.world.env.night > 0.25;
		this._rested = this.asleep && this._settled; // drawn transform and the one before are the same now
		if ( this._rested ) return;

		const city = this.game.world.city, h = this.def.wheelbase * 0.45;
		// the ground under both axles: every step for a person at the wheel, every fourth for the others, who hardly ever cross a kerb
		if ( ( ++ this._look & 3 ) === 0 || this.controller === null ) { this._yf = city.groundHeight( this.x + this.sin * h, this.z + this.cos * h ); this._yr = city.groundHeight( this.x - this.sin * h, this.z - this.cos * h ); }
		const yf = this._yf, yr = this._yr;
		n.y = damp( n.y, ( yf + yr ) / 2, 16, dt );
		const slope = Math.atan2( yr - yf, h * 2 );
		if ( this.def.kind === 'scooter' ) {

			const lean = this.driver ? clamp( Math.atan( this.speed * this.yawRate / G ) * 1.05, - 0.75, 0.75 ) : 0.16;
			// yaw to the left (+) leans the top towards +X, which is a negative rotation about +Z
			n.roll = damp( n.roll, - lean, 9, dt );
			n.pitch = damp( n.pitch, slope - this._accel * 0.004, 10, dt );

		} else {

			// damped springs driven by the accelerations
			const b = this.def.body;
			const rollT = clamp( this._lat * b.roll, - 0.13, 0.13 ), pitchT = clamp( - this._accel * b.pitch, - 0.07, 0.08 ) + slope;
			this._rollV += ( ( rollT - n.roll ) * b.stiff - this._rollV * b.damp ) * dt; n.roll += this._rollV * dt;
			this._pitchV += ( ( pitchT - n.pitch ) * b.stiff * 1.2 - this._pitchV * b.damp * 1.1 ) * dt; n.pitch += this._pitchV * dt;

		}

		n.steer = - this.steerAngle * 1.25;
		n.spin += this.speed * dt / this.def.wheels.r;
		this._settled = this.asleep && ( this._look & 3 ) === 0 && Math.abs( this._rollV ) + Math.abs( this._pitchV ) < 0.001 && Math.abs( n.y - ( yf + yr ) / 2 ) < 0.001;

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
		const p = this._prev, n = this._now;
		p.x = n.x = this.x; p.z = n.z = this.z; p.heading = n.heading = this.heading; p.y = n.y = y; this._yf = this._yr = y; this._look = - 1;
		this._settled = this._rested = false;
		this.syncRender( 1 );

	}

}

