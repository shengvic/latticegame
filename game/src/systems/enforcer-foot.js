import { Vector3 } from 'three/webgpu';
import { angleDelta, clamp } from '../core/math.js';
import { hypot } from './enforcer-nav.js';

/** NPC handling per weapon: aim cone at point blank, burst length, pause between bursts, shots per second, favourite distance. */
const STYLE = {
	pistol: { cone: 0.034, burst: [ 2, 4 ], pause: [ 0.9, 1.7 ], rate: 2.2, range: 16, reach: 48 },
	smg: { cone: 0.048, burst: [ 4, 8 ], pause: [ 1.1, 1.9 ], rate: 8, range: 13, reach: 42 },
	shotgun: { cone: 0.085, burst: [ 1, 2 ], pause: [ 1.0, 1.6 ], rate: 0.9, range: 8, reach: 20 },
	thread: { cone: 0.02, burst: [ 1, 1 ], pause: [ 1.5, 2.6 ], rate: 1, range: 10, reach: 32 }
};
/** Worse aim at low levels. */
const SKILL = [ 1.15, 1.35, 1.2, 1.0, 0.88, 0.75 ];
const SIGHT = 60, REACTION = 0.45;
const RUN = 6.3, ADVANCE = 4.3, STRAFE = 2.1, LEAVE = 1.7;

const muzzle = new Vector3();
const eye = { x: 0, y: 0, z: 0 }, spot = { x: 0, y: 0, z: 0 }, dir = { x: 0, y: 0, z: 0 };
const coverHit = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
const coverOpts = { characters: false, ground: false, out: coverHit };

/** Common part of guards and Weavers: sight, walking along the sidewalk graph, shooting. `P` is the shared pursuit state of enforcers.js. */
class FootUnit {

	constructor( P, character, weapon ) {

		this.P = P; this.game = P.game; this.c = character;
		this.weapon = weapon;
		this.leaving = false;
		/** Scripted guards (missions): not counted, not recycled, `hostile` ones attack at any trace level. */
		this.scripted = false; this.hostile = false; this.alert = false;
		this.homeX = character.x; this.homeZ = character.z;
		this.sees = false; this.seenFor = 0; this.dist = 999;
		/** Time since the last update(); enforcers.js lets units further away think in every second step only. */
		this.lag = P.units.length % 2 / 60;
		this.node = - 1; this.direct = false;
		const r = this.game.rng.next();
		this.sightT = r * 0.2; this.navT = r * 0.35; this.nodeT = 2.5; this.stuckT = 0; this.sideT = 0; this.side = 1;
		this.lastX = character.x; this.lastZ = character.z;
		this.fireT = 0.5 + r; this.burst = 0; this.aimT = 0; this.wide = 1; this.steady = 0; this.goneX = 1e6; this.goneZ = 1e6; this.checked = false; this.goT = 0; this.scoutT = 0; this.scoutX = character.x; this.scoutZ = character.z;

	}

	get gone() { return this.c.removed || this.c.dead; }

	sense( dt ) {

		const { P, c } = this;
		this.dist = hypot( P.tx - c.x, P.tz - c.z );
		if ( ( this.sightT -= dt ) <= 0 ) {

			this.sightT = 0.2;
			eye.x = c.x; eye.y = c.y + c.height * 0.9; eye.z = c.z;
			this.sees = P.alive && this.dist < ( this.scripted && ! this.alert ? 32 : SIGHT ) && this.game.physics.lineOfSight( eye, P.targetEye );
			// an idle sentry has to look roughly your way unless you are close
			if ( this.sees && this.scripted && ! this.alert && this.dist > 9 && Math.abs( angleDelta( c.heading, Math.atan2( P.tx - c.x, P.tz - c.z ) ) ) > 1.2 ) this.sees = false;

		}

		this.seenFor = this.sees ? this.seenFor + dt : 0;
		if ( this.steady > 0 ) this.steady -= dt;

	}

	/** Straight walk with a sidestep when something is in the way. */
	walk( x, z, speed, dt ) {

		const c = this.c;
		let dx = x - c.x, dz = z - c.z;
		const d = hypot( dx, dz );
		if ( d < 0.25 ) { c.stop(); return true; }
		if ( ( this.stuckT += dt ) > 0.5 ) {

			if ( hypot( c.x - this.lastX, c.z - this.lastZ ) < speed * 0.5 * 0.3 && this.sideT <= 0 ) { this.sideT = 0.45 + this.game.rng.next() * 0.5; this.side = this.game.rng.next() < 0.5 ? - 1 : 1; }
			this.stuckT = 0; this.lastX = c.x; this.lastZ = c.z;

		}

		if ( this.sideT > 0 ) { this.sideT -= dt; const s = this.side * 0.95, k = 0.3, rx = dx * k + dz * s, rz = dz * k - dx * s; dx = rx; dz = rz; }
		c.setMove( dx, dz, Math.min( speed, 0.8 + d * 3 ) );
		return false;

	}

	/** Walks to (x, z) around buildings: directly when the way is clear, otherwise from node to node down the distance field. */
	navigate( x, z, speed, dt ) {

		const { P, c } = this, { nav } = P;
		if ( ( this.navT -= dt ) <= 0 ) {

			this.navT = 0.35;
			this.direct = hypot( x - c.x, z - c.z ) < 70 && P.clearPath( c.x, c.z, x, z );

		}

		if ( this.direct ) { this.node = - 1; return this.walk( x, z, speed, dt ); }
		if ( ( this.nodeT -= dt ) <= 0 || this.node < 0 ) { this.nodeT = 2.5; this.node = nav.entryNode( c.x, c.z ); if ( this.node < 0 ) return this.walk( x, z, speed, dt ); }
		const n = nav.nodes[ this.node ];
		if ( hypot( n.x - c.x, n.z - c.z ) < 1.5 ) { const next = nav.nextNode( this.node ); if ( next === this.node ) return this.walk( x, z, speed, dt ); this.node = next; this.nodeT = 2.5; }
		const m = nav.nodes[ this.node ];
		this.walk( m.x, m.z, speed, dt );
		return false;

	}

	/** Looks around the last known position. */
	search( dt, speed ) {

		const { P, c, game } = this;
		// first to the very place where the player was last seen, only then into the streets around it
		if ( Math.abs( P.kx - this.goneX ) + Math.abs( P.kz - this.goneZ ) > 6 ) { this.goneX = P.kx; this.goneZ = P.kz; this.checked = false; this.goT = 25; }
		const away = hypot( P.kx - c.x, P.kz - c.z );
		if ( ! this.checked && ( away < 7 || ( this.goT -= dt ) <= 0 ) ) { this.checked = true; this.scoutT = 0; this.node = - 1; }
		if ( ! this.checked || ( away > 42 && this.scoutT <= 0 ) ) { this.navigate( P.kx, P.kz, this.checked ? speed : Math.max( speed, 5.2 ), dt ); return; }
		if ( ( this.scoutT -= dt ) <= 0 || hypot( this.scoutX - c.x, this.scoutZ - c.z ) < 1.6 ) {

			this.scoutT = 7;
			this.node = this.node < 0 ? P.nav.entryNode( c.x, c.z ) : this.node;
			if ( this.node >= 0 ) {

				const { links } = P.nav.nodes[ this.node ], l = links.length ? links[ game.rng.int( 0, links.length - 1 ) ].to : this.node, n = P.nav.nodes[ l ];
				if ( hypot( n.x - P.kx, n.z - P.kz ) < 45 + P.knownAge ) { this.node = l; this.scoutX = n.x; this.scoutZ = n.z; }

			}

		}

		this.walk( this.scoutX, this.scoutZ, speed * 0.75, dt );

	}

	leave( dt ) {

		const { P, c } = this, { nav } = P;
		c.face( null ); c.setAim( false );
		if ( this.node < 0 ) this.node = nav.entryNode( c.x, c.z );
		if ( this.node < 0 ) { c.stop(); return; }
		const n = nav.nodes[ this.node ];
		if ( this.walk( n.x, n.z, LEAVE, dt ) || hypot( n.x - c.x, n.z - c.z ) < 1.5 ) this.node = nav.awayNode( this.node, P.tx, P.tz );

	}

	aimAt( dt ) {

		const { P, c } = this, h = Math.atan2( P.tx - c.x, P.tz - c.z );
		c.face( h );
		c.setAim( true, Math.atan2( P.targetEye.y - 0.25 - ( c.y + c.height * 0.78 ), Math.max( 1, this.dist ) ) );
		this.aimT += dt;
		return Math.abs( angleDelta( c.heading, h ) ) < 0.3 && this.aimT > 0.3;

	}

	/** Hit by the player: loses the burst, at most once a second, so a good hit buys time but nobody can be locked in place. */
	flinch() { if ( this.steady > 0 ) return; this.steady = 1.1; this.burst = 0; this.aimT = 0; this.fireT = Math.max( this.fireT, FLINCH ); }

	lower() { this.c.setAim( false ); this.aimT = 0; }

	/** Bursts at the player with an aim cone that opens with distance and target speed. */
	shoot( dt, ready ) {

		const { P, c, game } = this, S = STYLE[ this.weapon ];
		this.fireT -= dt;
		if ( ! ready || ! this.sees || this.seenFor < REACTION || this.dist > S.reach || this.fireT > 0 || ! P.mayShoot ) return false;
		if ( this.burst <= 0 ) {

			// the group shares one rhythm of bursts: eight guards surround the player, but do not hit him eight times as hard
			if ( game.time < P.nextBurst ) { this.fireT = game.rng.range( 0.1, 0.45 ); return false; }
			P.nextBurst = game.time + BURST_GAP[ this.scripted ? 0 : P.level ];
			this.burst = game.rng.int( S.burst[ 0 ], S.burst[ 1 ] );
			this.wide = game.time - P.threatAt > WARNING ? 2.6 : 1;
			P.threatAt = game.time;

		}

		game.systems.combat.muzzle( c, muzzle );
		const dx = P.tx - muzzle.x, dy = P.targetEye.y - 0.2 - muzzle.y, dz = P.tz - muzzle.z, l = hypot( dx, dy, dz ) || 1;
		dir.x = dx / l; dir.y = dy / l; dir.z = dz / l;
		game.systems.combat.fire( c, this.weapon, muzzle, dir, S.cone * ( 1 + this.dist / 26 ) * ( 1 + P.tspeed / 8 ) * ( SKILL[ P.level ] ) * ( this.seenFor < 1.5 ? 1.35 : 1 ) * this.wide );
		c.playOneShot( 'shoot', SHOT );
		this.fireT = -- this.burst > 0 ? 1 / S.rate : game.rng.range( S.pause[ 0 ], S.pause[ 1 ] );
		return true;

	}

}

/** Seconds between the starts of two bursts of the whole group, by trace level (0 = mission guards). */
const BURST_GAP = [ 0.95, 0.9, 0.75, 0.6, 0.45, 0.34 ];
/** Seconds of quiet after which the next burst at the player only warns, and the pause a hit costs an enforcer. */
const WARNING = 4, FLINCH = 0.55;
/** A Weaver gathers the thread for CHARGE seconds; for the last LOCK of them the aim stands still: that is the moment to step or dash aside. */
const CHARGE = 0.75, LOCK = 0.24, SNAP = 45;
const SHOT = { layer: 'upper', speed: 1.5, fade: 0.03 };

/** City guard: arrests at low levels, otherwise keeps his distance, uses cover and shoots. */
export class Guard extends FootUnit {

	constructor( P, character, weapon ) {

		super( P, character, weapon );
		this.kind = 'guard';
		/** The patrol SUV he came with (Suv) and whether he sits in it. */
		this.suv = null;
		this.spotT = 0; this.spotX = character.x; this.spotZ = character.z;
		this.arresting = false;

	}

	get riding() { return this.c.vehicle !== null; }

	update( dt ) {

		const { P, c } = this;
		if ( this.gone ) return;
		this.arresting = false;
		if ( this.riding ) { // the car looks for its whole crew

			this.dist = hypot( P.tx - c.x, P.tz - c.z );
			this.sees = this.suv !== null && ! this.suv.gone && this.suv.sees && this.dist < SIGHT;
			this.seenFor = this.sees ? this.seenFor + dt : 0;
			return;

		}

		this.sense( dt );
		if ( this.leaving ) { this.leave( dt ); return; }
		if ( this.scripted ) {

			if ( ! this.alert && ( ( this.hostile && this.sees && this.seenFor > 0.3 ) || ( this.hostile && P.noise( c.x, c.z ) ) || c.health < c.maxHealth || ( P.level > 0 && this.sees ) ) ) this.alert = true;
			// away from the post for too long: go home again
			if ( this.alert && P.level === 0 && ! this.sees && P.knownAge > 14 ) this.alert = false;
			if ( ! this.alert ) { this.idle( dt ); return; }

		}

		if ( this.suv && this.remount( dt ) ) return;
		if ( ! P.alive ) { c.stop(); this.lower(); return; }
		if ( ! this.sees && P.knownAge > 1.5 ) { c.face( null ); this.lower(); if ( this.scripted && hypot( P.kx - this.homeX, P.kz - this.homeZ ) > 70 ) this.walkHome( dt ); else this.search( dt, P.level > 1 ? 5.2 : 4.4 ); return; }
		const helpless = P.unarmed || P.health < 35, low = P.level <= 2 && ! ( this.scripted && this.hostile );
		if ( low && ! P.v && helpless && ( P.level < 2 || this.dist < ( P.hot ? 7 : 13 ) ) ) this.arrest( dt ); else this.fight( dt, low && P.level < 2 && ! P.hot );

	}

	arrest( dt ) {

		const { P, c } = this;
		this.arresting = true;
		this.lower();
		if ( this.dist < 1.05 ) { c.stop(); c.face( Math.atan2( P.tx - c.x, P.tz - c.z ) ); return; }
		c.face( null );
		// slow down for the last metre instead of running through the player
		this.navigate( P.tx + P.tvx * 0.25, P.tz + P.tvz * 0.25, this.dist < 2.5 ? Math.max( 3, P.tspeed + 1.6 ) : RUN, dt );

	}

	fight( dt, holdFire ) {

		const { P, c } = this, S = STYLE[ this.weapon ], far = this.dist > S.range + 12;
		if ( ! this.sees || far ) {

			// closing in; stops for a burst now and then when the way is open
			if ( this.sees && ! holdFire && this.dist < S.reach && ( this.burst > 0 || this.fireT < 0.28 ) ) { c.stop(); this.shoot( dt, this.aimAt( dt ) ); return; }
			this.fireT = Math.max( this.fireT - dt, 0.29 );
			if ( this.sees && this.dist < S.reach && this.fireT < 0.31 && this.game.rng.next() < dt * 0.8 ) this.fireT = 0.2;
			c.face( null ); this.lower();
			this.navigate( P.kx, P.kz, RUN, dt );
			return;

		}

		if ( ( this.spotT -= dt ) <= 0 ) { this.spotT = this.game.rng.range( 2.6, 5 ); this.pickSpot( S.range ); }
		const d = hypot( this.spotX - c.x, this.spotZ - c.z ), hurry = d > 3.5 && this.burst <= 0;
		if ( hurry ) { c.face( null ); this.lower(); this.fireT -= dt; this.walk( this.spotX, this.spotZ, ADVANCE, dt ); return; }
		const ready = this.aimAt( dt );
		if ( d > 0.7 ) this.walk( this.spotX, this.spotZ, STRAFE, dt ); else c.stop();
		if ( ! holdFire ) this.shoot( dt, ready );

	}

	/** Best of a few random places nearby: right distance, clear shot, low cover in front, not on top of a colleague. */
	pickSpot( range ) {

		const { P, c, game } = this, { physics, rng } = game;
		let best = - Infinity;
		for ( let k = 0; k < 7; k ++ ) {

			const a = rng.next() * Math.PI * 2, r = k === 0 ? 0 : 2 + rng.next() * 7;
			const x = c.x + Math.sin( a ) * r, z = c.z + Math.cos( a ) * r, d = hypot( P.tx - x, P.tz - z );
			if ( d < 4 || ( k > 0 && ! physics.isFree( x, z, 0.42 ) ) ) continue;
			eye.x = x; eye.y = 1.45; eye.z = z;
			if ( ! physics.lineOfSight( eye, P.targetEye ) ) continue;
			spot.x = c.x; spot.y = 0.7; spot.z = c.z;
			eye.y = 0.7;
			if ( k > 0 && ! physics.lineOfSight( spot, eye ) ) continue;
			let s = - Math.abs( d - range ) * 0.45 - r * 0.12 + rng.next();
			dir.x = ( P.tx - x ) / d; dir.y = 0; dir.z = ( P.tz - z ) / d;
			eye.y = 0.55;
			if ( physics.raycast( eye, dir, 2.6, coverOpts ) ) s += 5;
			for ( const u of P.units ) if ( u !== this && u.c && ! u.c.vehicle && hypot( u.c.x - x, u.c.z - z ) < 2.8 ) s -= 3;
			if ( s > best ) { best = s; this.spotX = x; this.spotZ = z; }

		}

	}

	/** Runs back to the SUV when the player drives off. @returns {boolean} busy with it */
	remount( dt ) {

		const { P, c, suv } = this;
		if ( suv.gone || suv.fixed || ! P.v || P.tspeed < 7 || this.dist < 20 ) return false;
		const v = suv.v, d = hypot( v.x - c.x, v.z - c.z );
		if ( d > 32 || v.freeSeat() < 0 || v.freeSeat() > 1 ) return false;
		this.lower(); c.face( null );
		if ( d < 2.9 ) { c.stop(); if ( c.enterVehicle( v, v.freeSeat() ) ) suv.boarded(); return true; }
		this.walk( v.x, v.z, RUN, dt );
		return true;

	}

	/** Sentry duty: stands, looks around, strolls a few steps. */
	idle( dt ) {

		const { c, game } = this;
		this.lower();
		if ( ( this.spotT -= dt ) <= 0 ) {

			this.spotT = game.rng.range( 3, 7 );
			const a = game.rng.next() * Math.PI * 2, r = game.rng.next() * 4, x = this.homeX + Math.sin( a ) * r, z = this.homeZ + Math.cos( a ) * r;
			if ( game.physics.isFree( x, z, 0.45 ) ) { this.spotX = x; this.spotZ = z; }
			c.face( null );

		}

		if ( hypot( this.spotX - c.x, this.spotZ - c.z ) > 0.6 ) this.walk( this.spotX, this.spotZ, 1.4, dt ); else c.stop();

	}

	walkHome( dt ) { this.c.face( null ); this.walk( this.homeX, this.homeZ, 2, dt ); }

}

/** Loom repair unit: blinks towards the player and burns a gold thread through the air. */
export class Weaver extends FootUnit {

	constructor( P, character ) {

		super( P, character, 'thread' );
		this.kind = 'weaver';
		this.blinkT = 1.2; this.charge = 0;
		/** Seconds left of stepping out of a seam. */
		this.emerge = 0;
		this.aimX = this.aimY = this.aimZ = 0; this.glowT = 0; this.taken = 0;

	}

	update( dt ) {

		const { P, c, game } = this;
		if ( this.gone ) return;
		this.sense( dt );
		if ( this.leaving ) { this.leave( dt ); return; }
		if ( ! P.alive ) { c.stop(); this.lower(); return; }
		this.blinkT -= dt;

		if ( this.charge > 0 ) { // standing still, thread gathers: the moment to dodge

			this.gather( dt );
			return;

		}

		if ( this.emerge > 0 ) { this.emerge -= dt; this.fireT = Math.max( this.fireT, 0.5 ); this.blinkT = Math.max( this.blinkT, 0.4 ); c.face( null ); c.setMove( P.tx - c.x, P.tz - c.z, 2.4 ); return; }

		if ( this.sees && this.dist < 26 ) {

			this.aimAt( dt );
			if ( this.blinkT <= 0 && ( this.dist > 13 || this.dist < 4.5 || game.rng.next() < 0.6 ) ) { this.reposition(); return; }
			this.blinkT = Math.max( this.blinkT, 0 );
			if ( ( this.fireT -= dt ) <= 0 && this.seenFor > REACTION && P.mayShoot ) { this.startCharge(); return; }
			// slow glide around the player
			const a = Math.atan2( c.x - P.tx, c.z - P.tz ) + this.side * 0.35, r = clamp( this.dist, 7, 11 );
			this.walk( P.tx + Math.sin( a ) * r, P.tz + Math.cos( a ) * r, 2.2, dt );
			return;

		}

		this.lower(); c.face( null );
		if ( this.sees || P.knownAge < 4 ) {

			this.navigate( P.kx, P.kz, 4, dt );
			if ( this.blinkT <= 0 ) {

				const t = this.direct ? null : P.nav.nodes[ Math.max( 0, this.node ) ];
				this.blinkTowards( t ? t.x : P.kx, t ? t.z : P.kz, 9 );
				this.blinkT = this.dist > 32 ? 0.75 : 1.3;

			}

		} else this.search( dt, 4 );

	}

	startCharge() {

		const { c, game } = this;
		this.charge = CHARGE; this.glowT = 0; this.taken = 0;
		game.events.emit( 'sfx', { id: 'syn_charge', x: c.x, y: c.y + 1.3, z: c.z, volume: 0.9 } );

	}

	/** The thread gathers in the hand and feels its way to the player; then it stands still for a moment and burns. */
	gather( dt ) {

		const { P, c, game } = this, { systems } = game;
		c.stop();
		if ( this.charge > LOCK ) {

			this.aimAt( dt );
			// a little ahead of a running player, not always enough
			this.aimX = P.tx; this.aimY = P.targetEye.y - 0.2; this.aimZ = P.tz;
			if ( this.charge - dt <= LOCK ) { const lead = LOCK * game.rng.range( 0.3, 1.05 ); this.aimX += P.tvx * lead; this.aimZ += P.tvz * lead; this.glowT = 0; }

		}

		if ( ( this.glowT -= dt ) <= 0 ) {

			this.glowT = 0.12;
			systems.combat.muzzle( c, muzzle );
			const k = 1 - this.charge / CHARGE;
			systems.effects.aimThread?.( muzzle.x, muzzle.y, muzzle.z, this.aimX, this.aimY, this.aimZ, 0.12 + k * 0.35, 0.2 );

		}

		if ( ( this.charge -= dt ) > 0 ) return;
		this.blinkT = Math.max( this.blinkT, 0.5 );
		this.fireT = game.rng.range( STYLE.thread.pause[ 0 ], STYLE.thread.pause[ 1 ] );
		if ( ! P.mayShoot ) return;
		systems.combat.muzzle( c, muzzle );
		const dx = this.aimX - muzzle.x, dy = this.aimY - muzzle.y, dz = this.aimZ - muzzle.z, l = Math.sqrt( dx * dx + dy * dy + dz * dz ) || 1;
		dir.x = dx / l; dir.y = dy / l; dir.z = dz / l;
		systems.combat.fire( c, 'thread', muzzle, dir, 0.006 );
		c.playOneShot( 'shoot', SHOT );

	}

	/** Enough damage while the thread gathers tears it: the Weaver has to blink away and start again. */
	flinch( amount ) {

		if ( this.charge <= 0 || ( this.taken += amount ) < SNAP ) return;
		const { c, game } = this;
		this.charge = 0; this.fireT = 1.3; this.blinkT = 0;
		game.systems.effects.glitchBurst?.( c.x, c.y + 1.3, c.z, 0.9 );
		game.events.emit( 'sfx', { id: 'syn_snap', x: c.x, y: c.y + 1.3, z: c.z, volume: 1 } );

	}

	/** A new place around the player at a medium distance. */
	reposition() {

		const { P, c, game } = this, { rng, physics } = game;
		this.blinkT = rng.range( 1.8, 3.4 );
		this.side = rng.next() < 0.5 ? - 1 : 1;
		if ( this.dist > 13 ) { this.blinkTowards( P.tx, P.tz, Math.min( 9, this.dist - 7 ) ); return; }
		for ( let k = 0; k < 6; k ++ ) {

			const a = Math.atan2( c.x - P.tx, c.z - P.tz ) + this.side * rng.range( 0.5, 1.4 ), r = rng.range( 6.5, 11 );
			const x = P.tx + Math.sin( a ) * r, z = P.tz + Math.cos( a ) * r;
			if ( hypot( x - c.x, z - c.z ) < 10 && this.blink( x, z ) ) return;

		}

	}

	blinkTowards( x, z, max ) {

		const c = this.c, d = hypot( x - c.x, z - c.z );
		if ( d < 1.5 ) return;
		for ( let l = Math.min( max, d ); l > 2.5; l -= 2 ) if ( this.blink( c.x + ( x - c.x ) / d * l, c.z + ( z - c.z ) / d * l ) ) return;

	}

	/** Never through a wall, never into something. */
	blink( x, z ) {

		const { c, game } = this, { physics, systems, events } = game;
		eye.x = c.x; eye.y = 0.8; eye.z = c.z; spot.x = x; spot.y = 0.8; spot.z = z;
		if ( ! physics.isFree( x, z, 0.5 ) || ! physics.lineOfSight( eye, spot ) ) return false;
		systems.effects.glitchBurst?.( c.x, c.y + 1.1, c.z, 0.8 );
		c.teleport( x, z, Math.atan2( this.P.tx - x, this.P.tz - z ) );
		systems.effects.glitchBurst?.( x, c.y + 1.1, z, 1 );
		events.emit( 'sfx', { id: 'sfx_glitch', x, y: 1.2, z, volume: 0.55, rate: 1.15 } );
		return true;

	}

}
