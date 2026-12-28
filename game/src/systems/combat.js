import { Vector3 } from 'three/webgpu';
import { angleDelta, clamp } from '../core/math.js';
import { hypot } from './enforcer-nav.js';
import { WEAPONS, SLOTS, WeaponModels } from './combat-weapons.js';

/** Damage the player takes from NPC bullets, by TRACE level: level 1-2 forgives standing in the open, level 5 does not. */
const PLAYER_SCALE = [ 0.27, 0.28, 0.3, 0.4, 0.52, 0.7 ];
/** Share of bullet damage that goes into a vehicle. */
const VEHICLE_BULLETS = 0.42;
const HEADSHOT = 1.6;
/** Seconds between a vehicle's last health point and its explosion: time to bail out. */
const BURN = 2.6;
/** How long the gun stays up after a shot from the hip. */
const RAISED = 0.8;
const MELEE_CONE = 0.95, MELEE_CONTACT = 0.13;
const SHOT_ANIM = { layer: 'upper', speed: 1.6, fade: 0.03 }, PUNCH_ANIM = { layer: 'upper', speed: 1.15, fade: 0.05 };

/**
 * Weapons, damage and explosions. Everyone shoots through fire(); damage goes through character.damage() / vehicle.damage(),
 * which emit the events and start the engine's hit, death and derez flow.
 */
export function createCombat( game ) {

	const models = new WeaponModels( game );
	/** character -> weapon model in hand */
	const armed = new Map();
	const owned = {};
	const ammoView = { clip: 0, clipSize: 0, reserve: 0 };
	const burning = [];
	let cooldown = 0, reload = 0, raised = 0, buffered = 0, bloom = 0, recoil = 0, switching = 0, meleeAt = - 1, meleeTarget = null, meleeHeading = 0, menuWas = false;

	// --- scratch
	const hit = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
	const aimHit = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
	const ignore = [ null, null ];
	const shotOpts = { ignore, out: hit }, aimOpts = { ignore, out: aimHit };
	const from = { x: 0, y: 0, z: 0 }, to = { x: 0, y: 0, z: 0 }, dirS = { x: 0, y: 0, z: 0 };
	const hitInfo = { kind: 'world', entity: null, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
	const fireEvent = { shooter: null, weapon: '', from, to, hit: null, pellet: 0, head: false };
	const aimDir = { x: 0, y: 0, z: 1 }, chest = { x: 0, y: 0, z: 0 }, probe = { x: 0, y: 0, z: 0 };
	const muzzleV = new Vector3();

	const isEnforcer = ( c ) => c.faction === 'guard' || c.faction === 'weaver';
	const spec = () => WEAPONS[ api.weapon ];

	function refreshAmmo() {

		const o = owned[ api.weapon ];
		if ( ! o || api.weapon === 'fists' ) { api.ammo = null; return; }
		ammoView.clip = o.clip; ammoView.clipSize = WEAPONS[ api.weapon ].clip; ammoView.reserve = o.reserve;
		api.ammo = ammoView;

	}

	function rebuildOwned() { api.owned.length = 0; for ( const id of SLOTS ) if ( owned[ id ] ) api.owned.push( id ); }

	/** Damage rules on top of character.damage(): enforcers do not hurt each other, the player is protected at low levels. */
	function hurtCharacter( c, amount, source, kind ) {

		const player = game.player.character;
		if ( source && source !== c && source !== player && source.type === 'character' ) {

			if ( isEnforcer( source ) && isEnforcer( c ) ) return false;
			// mission guards stay as strong as they started, whatever trace level the fight brings
			if ( c === player ) amount *= PLAYER_SCALE[ source.missionGuard === true ? 0 : game.systems.trace.level ] ?? 0.5;
			else amount *= 0.35;

		}

		return c.damage( amount, source, kind );

	}

	function hurtVehicle( v, amount, source, kind ) {

		if ( v.destroyed ) return;
		// Crossfire must not blow up their own patrol cars (or what a mission told them to protect) next to the player.
		if ( v !== game.player.vehicle && source?.type === 'character' && isEnforcer( source ) ) {

			if ( v.owner === 'enforcer' || v.owner === 'mission' ) return;
			amount *= 0.3; // a row of parked cars is cover, not a chain of bombs

		}
		if ( v === game.player.vehicle && source !== game.player.character ) amount *= ( PLAYER_SCALE[ game.systems.trace.level ] ?? 0.5 ) * 0.65;
		v.damage( amount, source, kind );

	}

	/** One hitscan ray including the event and the damage. */
	function ray( shooter, w, origin, dir, spread, pellet ) {

		// uniform disc around the aim direction
		const a = game.rng.next() * Math.PI * 2, r = Math.sqrt( game.rng.next() ) * spread;
		const h = hypot( dir.x, dir.z ) || 1e-6, u = Math.cos( a ) * r, v = Math.sin( a ) * r;
		dirS.x = dir.x - dir.z / h * u - dir.x * dir.y / h * v; dirS.y = dir.y + h * v; dirS.z = dir.z + dir.x / h * u - dir.z * dir.y / h * v;
		const l = hypot( dirS.x, dirS.y, dirS.z );
		dirS.x /= l; dirS.y /= l; dirS.z /= l;

		from.x = origin.x; from.y = origin.y; from.z = origin.z;
		ignore[ 0 ] = shooter; ignore[ 1 ] = shooter?.vehicle ?? null;
		const got = game.physics.raycast( from, dirS, w.range, shotOpts );
		const dist = got ? hit.distance : w.range;
		to.x = from.x + dirS.x * dist; to.y = from.y + dirS.y * dist; to.z = from.z + dirS.z * dist;
		fireEvent.hit = null;
		if ( got ) {

			hitInfo.kind = hit.type === 'character' || hit.type === 'vehicle' ? hit.type : 'world';
			hitInfo.entity = hitInfo.kind === 'world' ? null : hit.entity;
			hitInfo.x = hit.point.x; hitInfo.y = hit.point.y; hitInfo.z = hit.point.z;
			hitInfo.nx = hit.normal.x; hitInfo.ny = hit.normal.y; hitInfo.nz = hit.normal.z;
			fireEvent.hit = hitInfo;

		}

		const target = got ? hitInfo.entity : null, hy = to.y;
		const ix = dirS.x, iz = dirS.z;
		fireEvent.shooter = shooter; fireEvent.weapon = w.id; fireEvent.pellet = pellet;
		const head = fireEvent.head = shooter === game.player.character && target?.type === 'character' && hy > target.y + target.height * 0.86;
		game.events.emit( 'weapon:fire', fireEvent );
		if ( ! target || target.removed ) return null;
		let amount = w.damage * ( 1 - ( 1 - w.falloff ) * dist / w.range );
		if ( target.type === 'character' ) {

			if ( head ) amount *= HEADSHOT;
			target.pushX += ix * w.push; target.pushZ += iz * w.push;
			hurtCharacter( target, amount, shooter, 'bullet' );

		} else hurtVehicle( target, amount * VEHICLE_BULLETS, shooter, 'bullet' );
		return target;

	}

	/** Point under the crosshair -> unit vector from `origin` into aimDir. */
	function crosshair( c, origin, range ) {

		const cam = game.render.camera.position;
		game.camera.direction( aimDir );
		// start beside the player, so nothing between the camera and the player's back catches the shot
		const t = Math.max( 0, ( c.x - cam.x ) * aimDir.x + ( c.y + 1.5 - cam.y ) * aimDir.y + ( c.z - cam.z ) * aimDir.z );
		probe.x = cam.x + aimDir.x * t; probe.y = cam.y + aimDir.y * t; probe.z = cam.z + aimDir.z * t;
		ignore[ 0 ] = c; ignore[ 1 ] = c.vehicle;
		const got = game.physics.raycast( probe, aimDir, range, aimOpts ), d = got ? aimHit.distance : range;
		const dx = probe.x + aimDir.x * d - origin.x, dy = probe.y + aimDir.y * d - origin.y, dz = probe.z + aimDir.z * d - origin.z, l = hypot( dx, dy, dz );
		// a wall right at the shoulder: keep shooting along the view
		if ( l < 0.6 || dx * aimDir.x + dy * aimDir.y + dz * aimDir.z < 0 ) return;
		aimDir.x = dx / l; aimDir.y = dy / l; aimDir.z = dz / l;

	}

	/** Drive-by: the view axis hits the road right ahead, so pick a target near the view direction or shoot level. */
	function seatAim( c, origin, range ) {

		const yaw = game.camera.yaw;
		let best = null, bs = 0.42;
		const consider = ( e, hostile ) => {

			const dx = e.x - origin.x, dz = e.z - origin.z, d = hypot( dx, dz );
			if ( d > range * 0.8 || d < 1 ) return;
			const s = Math.abs( angleDelta( yaw, Math.atan2( dx, dz ) ) ) + ( hostile ? 0 : 0.2 );
			probe.x = e.x; probe.y = 1.1; probe.z = e.z;
			if ( s < bs && game.physics.lineOfSight( origin, probe ) ) { bs = s; best = e; }

		};
		for ( const e of game.systems.enforcers.list ) consider( e, true );
		if ( ! best ) for ( const e of game.entities.characters ) if ( e !== c && ! e.dead && ! e.removed && ! e.vehicle ) consider( e, false );
		if ( ! best ) { aimDir.x = Math.sin( yaw ); aimDir.y = - 0.005; aimDir.z = Math.cos( yaw ); return; }
		const dx = best.x - origin.x, dy = ( best.type === 'vehicle' ? 0.9 : best.y + 1.1 ) - origin.y, dz = best.z - origin.z, l = hypot( dx, dy, dz );
		aimDir.x = dx / l; aimDir.y = dy / l; aimDir.z = dz / l;

	}

	/** Current half angle of the player's shots. */
	const cone = ( c, w ) => w.pellets > 1 ? w.spread : ( w.spread + bloom ) * ( c.aiming && game.input.held( 'aim' ) ? 1 : 1.9 ) * ( 1 + c.moveSpeed * 0.06 );

	function shoot( c, w ) {

		const o = owned[ w.id ];
		if ( o.clip <= 0 ) {

			if ( ! api.reload() && buffered > 0 ) { game.events.emit( 'sfx', { id: 'sfx_empty', x: c.x, y: 1.3, z: c.z, volume: 0.8 } ); cooldown = 0.25; }
			buffered = 0;
			return;

		}

		buffered = 0;
		// the arm needs a moment to come up: until then the shot starts at the shoulder instead of a gun that still hangs down
		const settled = c.vehicle || raised > 0 || game.input.held( 'aim' );
		api.muzzle( c, muzzleV, ! settled );
		if ( c.vehicle ) seatAim( c, muzzleV, w.range ); else crosshair( c, muzzleV, w.range );
		o.clip --;
		cooldown = 1 / w.rate; raised = RAISED;
		c.playOneShot( 'shoot', SHOT_ANIM );
		api.fire( c, w.id, muzzleV, aimDir, cone( c, w ) );
		bloom = Math.min( 0.05, bloom + w.bloom );
		if ( ! c.vehicle ) { recoil += w.kick; game.camera.pitch += w.kick; game.camera.yaw += ( game.rng.next() - 0.5 ) * w.kick * 0.7; }
		game.camera.shake( w.shake );
		if ( o.clip === 0 ) api.reload();

	}

	function punch( c ) {

		buffered = 0;
		cooldown = 1 / WEAPONS.fists.rate;
		meleeAt = MELEE_CONTACT;
		meleeTarget = null;
		const view = game.input.held( 'aim' ) || game.input.axis.moveX || game.input.axis.moveY ? game.camera.yaw : c.heading;
		const base = game.input.axis.moveX || game.input.axis.moveY ? Math.atan2( c._wish.x, c._wish.z ) : view;
		let best = 1.3;
		for ( const e of game.entities.characters ) {

			if ( e === c || e.dead || e.removed || e.vehicle ) continue;
			const dx = e.x - c.x, dz = e.z - c.z, d = hypot( dx, dz );
			if ( d > 3 ) continue;
			const s = Math.abs( angleDelta( base, Math.atan2( dx, dz ) ) ) + d * 0.12;
			if ( s < best ) { best = s; meleeTarget = e; }

		}

		meleeHeading = meleeTarget ? Math.atan2( meleeTarget.x - c.x, meleeTarget.z - c.z ) : base;
		const gap = meleeTarget ? hypot( meleeTarget.x - c.x, meleeTarget.z - c.z ) - 0.95 : 0.35;
		// the shove decays at 5 / s, so the distance covered is a fifth of it
		const lunge = clamp( gap, 0, 1.5 ) * 5;
		c.pushX += Math.sin( meleeHeading ) * lunge; c.pushZ += Math.cos( meleeHeading ) * lunge;
		c.playOneShot( 'punch', PUNCH_ANIM );

	}

	/** The moment the fist arrives. */
	function contact( c ) {

		const w = WEAPONS.fists;
		let target = null, bd = w.range;
		for ( const e of game.entities.characters ) {

			if ( e === c || e.dead || e.removed || e.vehicle ) continue;
			const dx = e.x - c.x, dz = e.z - c.z, d = hypot( dx, dz ) - ( e === meleeTarget ? 0.2 : 0 );
			if ( d < bd && Math.abs( angleDelta( meleeHeading, Math.atan2( dx, dz ) ) ) < MELEE_CONE ) { bd = d; target = e; }

		}

		const sx = Math.sin( meleeHeading ), sz = Math.cos( meleeHeading );
		from.x = c.x; from.y = c.y + 1.35; from.z = c.z;
		to.x = target ? target.x : c.x + sx * 1.2; to.y = c.y + 1.4; to.z = target ? target.z : c.z + sz * 1.2;
		if ( target && ! game.physics.lineOfSight( from, to ) ) target = null;
		fireEvent.shooter = c; fireEvent.weapon = 'fists'; fireEvent.pellet = 0; fireEvent.hit = null; fireEvent.head = false;
		if ( target ) { hitInfo.kind = 'character'; hitInfo.entity = target; hitInfo.x = to.x - sx * 0.25; hitInfo.y = to.y; hitInfo.z = to.z - sz * 0.25; hitInfo.nx = - sx; hitInfo.ny = 0; hitInfo.nz = - sz; fireEvent.hit = hitInfo; }
		game.events.emit( 'weapon:fire', fireEvent );
		if ( ! target ) return;
		target.pushX += sx * w.push; target.pushZ += sz * w.push;
		target.damage( w.damage, c, 'melee' );
		game.camera.shake( 0.12 );

	}

	/** Keeps the right model in the player's hand and hides it when it should not be seen. */
	function updateHand( c ) {

		const h = armed.get( c );
		if ( ( h?.id ?? 'fists' ) !== api.weapon ) api.arm( c, api.weapon );
		const w = armed.get( c );
		if ( w ) w.group.visible = ! c.dead && ( ! c.vehicle || ( raised > 0 && c.vehicle.def.open ) ) && game.player.mode !== 'entering';

	}

	const api = {

		/** Equipped weapon id: 'fists' | 'pistol' | 'smg' | 'shotgun' */
		weapon: 'fists',
		/** { clip, clipSize, reserve } of the equipped weapon, or null for fists (HUD). Live object. */
		ammo: null,
		/** Owned weapon ids in slot order. */
		owned: [ 'fists' ],
		/** 0..1 while reloading, otherwise null. */
		get reloading() { return reload > 0 ? 1 - reload / spec().reload : null; },
		/** Half angle (radians) the next shot may stray by; the crosshair shows it. */
		get spread() { const c = game.player?.character, w = spec(); return c ? cone( c, w ) : w.spread; },
		/** The gun is up because of a shot from the hip, not because the player aims (player.js, camera.js read this). */
		hipFire: false,

		/** Adds a weapon with `ammo` rounds (default: one clip). Owned already: only the ammo. */
		give( id, ammo = WEAPONS[ id ]?.clip ) {

			const w = WEAPONS[ id ];
			if ( ! w || w.slot === 0 ) return;
			if ( ! owned[ id ] ) { const clip = Math.min( w.clip, ammo ); owned[ id ] = { clip, reserve: Math.min( w.reserve, ammo - clip ) }; rebuildOwned(); } else api.addAmmo( id, ammo );
			refreshAmmo();

		},

		/** Reserve ammo for an owned gun; without an id (or for fists) the best owned one. Returns the rounds taken. */
		addAmmo( id, n = 0 ) {

			if ( ! id || id === 'fists' ) id = api.owned[ api.owned.length - 1 ];
			const w = WEAPONS[ id ], o = owned[ id ];
			if ( ! o || id === 'fists' ) return 0;
			const taken = clamp( w.reserve - o.reserve, 0, n );
			o.reserve += taken;
			refreshAmmo();
			return taken;

		},

		/** Every gun the player owns is empty. */
		get dry() { let guns = 0; for ( let i = 0; i < SLOTS.length; i ++ ) { const o = SLOTS[ i ] === 'fists' ? null : owned[ SLOTS[ i ] ]; if ( ! o ) continue; if ( o.clip + o.reserve > 0 ) return false; guns ++; } return guns > 0; },

		/** Brings the reserve of an owned gun up to at least `n` rounds. */
		refill( id, n ) { const o = owned[ id ]; if ( o && id !== 'fists' && o.reserve < n ) { o.reserve = Math.min( WEAPONS[ id ].reserve, n ); refreshAmmo(); } },

		/** @returns {boolean} false when the weapon is not owned */
		equip( id ) {

			if ( ! owned[ id ] ) return false;
			if ( id === api.weapon ) return true;
			api.weapon = id;
			reload = 0; switching = 0.3; raised = 0; bloom = 0; meleeAt = - 1; api.hipFire = false;
			refreshAmmo();
			game.events.emit( 'player:weapon', { id } );
			return true;

		},

		/** Starts reloading the equipped gun. @returns {boolean} false when there is nothing to load */
		reload() {

			const w = spec(), o = owned[ w.id ];
			if ( w.clip === 0 || o.clip >= w.clip || o.reserve <= 0 ) return false;
			if ( reload > 0 ) return true;
			reload = w.reload;
			game.events.emit( 'weapon:reload', { shooter: game.player.character, weapon: w.id } );
			return true;

		},

		/**
		 * Hitscan shot by any character. origin/dir: {x,y,z}, dir normalised. `spread` overrides the weapon's cone (NPC accuracy).
		 * Emits one 'weapon:fire' per pellet and applies the damage. Returns the entity that was hit last, or null.
		 */
		fire( shooter, weaponId, origin, dir, spread ) {

			const w = WEAPONS[ weaponId ];
			if ( ! w || w.id === 'fists' ) return null;
			// callers may pass the event's own vectors back in
			const ox = origin.x, oy = origin.y, oz = origin.z, dx = dir.x, dy = dir.y, dz = dir.z;
			let entity = null;
			for ( let i = 0; i < w.pellets; i ++ ) { _o.x = ox; _o.y = oy; _o.z = oz; _d.x = dx; _d.y = dy; _d.z = dz; entity = ray( shooter, w, _o, _d, spread ?? w.spread, i ) ?? entity; }
			return entity;

		},

		/** World position of the gun's muzzle, pulled back to the chest when it pokes through a wall. */
		muzzle( c, out, simple = false ) {

			const w = armed.get( c ), s = Math.sin( c.heading ), k = Math.cos( c.heading ), scale = c.height / 1.75;
			chest.x = c.x; chest.y = c.y + 1.36 * scale; chest.z = c.z;
			let ok = false;
			if ( w && ! simple && ! c.vehicle && c.visual.root.visible ) {

				w.group.updateWorldMatrix( true, false );
				out.copy( w.muzzle ).applyMatrix4( w.group.matrixWorld );
				ok = ( out.x - chest.x ) ** 2 + ( out.y - chest.y ) ** 2 + ( out.z - chest.z ) ** 2 < 2.2;

			}

			if ( ! ok ) out.set( chest.x + s * 0.6 - k * 0.16, chest.y + 0.04, chest.z + k * 0.6 + s * 0.16 );
			if ( ! c.vehicle && ! game.physics.lineOfSight( chest, out ) ) out.set( chest.x, chest.y + 0.05, chest.z );
			return out;

		},

		/** Puts a weapon model into a character's hand ('fists' or null: empty hand). */
		arm( c, id ) {

			const old = armed.get( c );
			if ( old ) { c.detach( old.group ); models.release( old ); armed.delete( c ); }
			if ( ! WEAPONS[ id ]?.model || c.removed ) return;
			const w = models.acquire( id, c.kind );
			c.attach( w.group, 'hand_R' );
			armed.set( c, w );

		},

		/** Radial damage + impulse; emits 'explosion'. `vehicle`: the wreck that blew up, its occupants get the full blast. */
		explode( x, y, z, radius = 6, damage = 120, source = null, vehicle = null ) {

			game.events.emit( 'explosion', { x, y, z, radius, source, vehicle } );
			const { physics, entities, view, player } = game, from = { x, y: Math.max( y, 0.8 ), z }, at = { x: 0, y: 1, z: 0 };
			const power = ( d ) => clamp( 1.25 - d / radius, 0, 1 );
			for ( const c of [ ...entities.characters ] ) {

				if ( c.removed || c.dead ) continue;
				const d = hypot( c.x - x, c.z - z );
				if ( d > radius * 1.25 ) continue;
				at.x = c.x; at.z = c.z;
				if ( d > 1 && ! physics.lineOfSight( from, at ) ) continue;
				const inside = c.vehicle !== null && ! c.vehicle.def.open, k = c.vehicle === vehicle && vehicle ? 1.4 : power( d ) * ( inside ? 0.3 : 1 );
				if ( ! c.vehicle ) { c.pushX += ( c.x - x ) / Math.max( d, 0.5 ) * 11 * k; c.pushZ += ( c.z - z ) / Math.max( d, 0.5 ) * 11 * k; }
				c.damage( damage * k, source, 'explosion' );

			}

			for ( const v of [ ...entities.vehicles ] ) {

				if ( v.removed ) continue;
				const dx = v.x - x, dz = v.z - z, d = Math.max( 0, hypot( dx, dz ) - v.radius * 0.6 );
				if ( d > radius * 1.25 ) continue;
				at.x = v.x; at.z = v.z;
				if ( v !== vehicle && ! physics.lineOfSight( from, at ) ) continue;
				const k = power( d ), l = Math.max( hypot( dx, dz ), 0.5 ), kick = 9 * k * Math.min( 2.5, 1300 / v.def.mass );
				if ( v !== vehicle ) { v.vx += dx / l * kick; v.vz += dz / l * kick; v.yawRate += ( game.rng.next() - 0.5 ) * 3 * k; v.stun = 0.8; v.damage( damage * k * 0.75, source, 'explosion' ); } else v.yawRate += ( game.rng.next() - 0.5 ) * 2.4;
				v.wake();

			}

			const props = [];
			physics.statics.query( x, z, radius * 0.8, ( s ) => { if ( s.prop && s.breakable ) props.push( s.prop ); } );
			for ( const p of props ) { const d = Math.max( 0.6, hypot( p.x - x, p.z - z ) ); if ( d < radius ) physics.loose.knock( p, ( p.x - x ) / d * 9, ( p.z - z ) / d * 9, source ); }
			const dp = hypot( view.x - x, view.z - z );
			if ( player.character && dp < 45 ) game.camera.shake( 0.8 * ( 1 - dp / 45 ) );

		},

		/** Owned weapons and ammo for the save game. */
		serialize() {

			const out = {};
			for ( const id of api.owned ) if ( id !== 'fists' ) out[ id ] = { clip: owned[ id ].clip, reserve: owned[ id ].reserve };
			return { weapon: api.weapon, owned: out };

		},

		restore( data ) {

			for ( const id of SLOTS ) if ( id !== 'fists' ) delete owned[ id ];
			for ( const [ id, a ] of Object.entries( data?.owned ?? {} ) ) {

				const w = WEAPONS[ id ];
				if ( w && w.slot > 1 ) owned[ id ] = { clip: clamp( a?.clip | 0, 0, w.clip ), reserve: clamp( a?.reserve | 0, 0, w.reserve ) };

			}

			rebuildOwned();
			reload = 0;
			if ( ! owned[ api.weapon ] ) api.weapon = 'fists';
			if ( ! api.equip( data?.weapon ) ) api.equip( 'fists' );
			refreshAmmo();

		},

		init() {

			const { events } = game;
			events.on( 'vehicle:hitCharacter', ( { vehicle, character, speed } ) => {

				let k = 7;
				if ( vehicle.owner === 'enforcer' ) k = character === game.player.character ? 3 : isEnforcer( character ) ? 1 : 3.5;
				const hurt = ( speed - 3 ) * k;
				if ( hurt > 0 ) character.damage( hurt, vehicle, 'vehicle' );

			} );
			events.on( 'vehicle:collide', ( { vehicle, other, impulse } ) => {

				if ( impulse <= 4 ) return;
				// patrol SUVs are built for ramming, traffic must not wreck itself in its own scrapes
				const o = other?.type === 'vehicle' ? other : null;
				const k = vehicle.owner === 'enforcer' ? 0.45 : vehicle.owner === 'traffic' && o?.owner === 'traffic' ? 0.4 : 1;
				vehicle.damage( ( impulse - 4 ) * 2.2 * k, o?.driver ?? null, 'crash' );

			} );
			events.on( 'vehicle:destroyed', ( { vehicle, source, kind } ) => { burning.push( { vehicle, source, t: kind === 'explosion' ? 0.35 + game.rng.next() * 0.5 : BURN } ); } );
			events.on( 'character:derez', ( { character } ) => { if ( character !== game.player.character ) api.arm( character, null ); } );
			events.on( 'entity:remove', ( { entity } ) => { if ( armed.has( entity ) ) api.arm( entity, null ); } );
			events.on( 'player:spawn', () => { reload = 0; raised = 0; meleeAt = - 1; api.hipFire = false; } );
			game.debug ??= {};
			/** All weapons with full reserves (tests, screenshots). */
			game.debug.giveAll = () => { for ( const id of SLOTS ) if ( id !== 'fists' ) { api.give( id, 0 ); owned[ id ].clip = WEAPONS[ id ].clip; owned[ id ].reserve = WEAPONS[ id ].reserve; } refreshAmmo(); return api.owned; };
			game.debug.equip = ( id ) => api.equip( id );

		},

		fixedUpdate( dt ) {

			for ( let i = burning.length - 1; i >= 0; i -- ) {

				const b = burning[ i ], v = b.vehicle;
				if ( ( b.t -= dt ) > 0 && ! v.removed && v.destroyed ) continue;
				burning.splice( i, 1 );
				if ( v.removed || ! v.destroyed ) continue;
				v.color.multiplyScalar( 0.12 );
				api.explode( v.x, 0.7, v.z, 6.5, 145, b.source, v );

			}

			const c = game.player.character, { input } = game;
			if ( ! c || c.removed ) return;
			// Overclock: the player's own hands stay close to real time
			const pdt = dt * ( game.systems.abilities.playerFactor ?? 1 );
			cooldown -= pdt; switching -= pdt; raised -= pdt; buffered -= pdt;
			bloom = Math.max( 0, bloom - pdt * 0.09 );
			if ( recoil > 0.0001 ) { const back = recoil * Math.min( 1, pdt * 7 ); recoil -= back; if ( ! c.vehicle ) game.camera.pitch -= back * 0.75; }

			// an open shop list uses the number keys and the wheel, also in the step that closes it
			const open = game.systems.interactions.menu?.isOpen === true, menu = open || menuWas;
			menuWas = open;
			const mode = game.player.mode, active = ! menu && game.player.inputEnabled && ! c.dead && ( mode === 'foot' || mode === 'driving' );
			if ( active ) {

				for ( let k = 0; k < 4; k ++ ) if ( input.pressed( SLOT_KEYS[ k ] ) ) api.equip( SLOTS[ k ] );
				const step = ( input.pressed( 'weaponNext' ) ? 1 : 0 ) - ( input.pressed( 'weaponPrev' ) ? 1 : 0 );
				if ( step && api.owned.length > 1 ) api.equip( api.owned[ ( api.owned.indexOf( api.weapon ) + step + api.owned.length ) % api.owned.length ] );
				if ( input.pressed( 'reload' ) ) api.reload();

			}

			if ( reload > 0 && ! c.dead && ( reload -= pdt ) <= 0 ) {

				const w = spec(), o = owned[ w.id ], n = Math.min( w.clip - o.clip, o.reserve );
				o.clip += n; o.reserve -= n; reload = 0;

			}

			const w = spec();
			if ( active ) {

				if ( input.pressed( 'attack' ) ) buffered = 0.18;
				const wants = buffered > 0 || ( ( w.auto || w.id === 'fists' ) && input.held( 'attack' ) );
				if ( wants && cooldown <= 0 && switching <= 0 && reload <= 0 ) {

					if ( w.id === 'fists' ) { if ( ! c.vehicle ) punch( c ); } else if ( ! c.vehicle || w.seat ) shoot( c, w );

				}

				if ( reload > 0 && w.clip && input.held( 'attack' ) ) raised = Math.max( raised, 0.1 );

			}

			if ( meleeAt > 0 ) {

				c.face( meleeHeading );
				if ( ! c.dead && ! c.vehicle ) { if ( ( meleeAt -= pdt ) <= 0 ) contact( c ); } else meleeAt = - 1;

			}

			api.hipFire = raised > 0 && w.id !== 'fists' && ! ( active && input.held( 'aim' ) );
			// player.js handles the pose on foot; in a seat nobody else touches it
			if ( c.vehicle && ! c.dead ) c.setAim( raised > 0 && c.vehicle.def.open, 0 );
			refreshAmmo();
			updateHand( c );

		},

		update( dt ) {},

		reset() {

			for ( const id of SLOTS ) delete owned[ id ];
			owned.fists = { clip: 0, reserve: 0 };
			rebuildOwned();
			for ( const c of [ ...armed.keys() ] ) api.arm( c, null );
			burning.length = 0;
			api.weapon = 'fists'; api.ammo = null; api.hipFire = false;
			cooldown = reload = raised = buffered = bloom = recoil = switching = 0; meleeAt = - 1; meleeTarget = null;

		},

		dispose() {}

	};

	owned.fists = { clip: 0, reserve: 0 };
	return api;

}

const SLOT_KEYS = [ 'weapon1', 'weapon2', 'weapon3', 'weapon4' ];
const _o = { x: 0, y: 0, z: 0 }, _d = { x: 0, y: 0, z: 0 };
