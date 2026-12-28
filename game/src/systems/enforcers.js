import { clamp } from '../core/math.js';
import { PursuitNav, hypot } from './enforcer-nav.js';
import { Guard, Weaver } from './enforcer-foot.js';
import { Suv } from './enforcer-suv.js';

/** Response per trace level (GAMEPLAY.md section 3). `guards` includes the SUV crews, `blocks` = roadblocks allowed. */
const RESPONSE = [
	{ guards: 0, suvs: 0, weavers: 0, blocks: 0, arms: [ 'pistol' ], armor: 0 },
	{ guards: 2, suvs: 0, weavers: 0, blocks: 0, arms: [ 'pistol' ], armor: 0 },
	{ guards: 4, suvs: 1, weavers: 0, blocks: 0, arms: [ 'pistol' ], armor: 0 },
	{ guards: 6, suvs: 2, weavers: 0, blocks: 1, arms: [ 'pistol', 'smg' ], armor: 0 },
	{ guards: 8, suvs: 3, weavers: 2, blocks: 1, arms: [ 'pistol', 'smg', 'shotgun' ], armor: 25 },
	{ guards: 10, suvs: 4, weavers: 4, blocks: 1, arms: [ 'smg', 'shotgun', 'smg' ], armor: 50 }
];
const WEAVER_HEALTH = 260;
const FOOT_MIN = 58, FOOT_MAX = 105, CAR_MIN = 65, CAR_MAX = 125, FOOT_LOST = 135, CAR_LOST = 170;
/** On a straight road nothing is ever hidden; this far away a parked SUV is a few pixels in the haze. */
const FAR_BLOCK = 230;
/**
 * Weavers come through seams: SEAM_TIME seconds after 'seam:open' the Weaver steps out, SEAM_MIN to SEAM_MAX metres in front of
 * where the player will then be. One that finds the player closer than SEAM_CLEAR stays shut.
 */
const SEAM_TIME = 1.25, SEAM_MIN = 13, SEAM_MAX = 28, SEAM_CLEAR = 6;
/** Seconds between two seams, and after a Weaver was beaten: a won fight buys a breath. */
const SEAM_GAP = 1.6, WEAVER_REST = 9;

/** Guards on foot, patrol SUVs, roadblocks and Weavers that answer to game.systems.trace.level. */
export function createEnforcers( game ) {

	/** Shared pursuit state, read by all units. */
	const P = {
		game, nav: null, units: [], level: 0,
		/** Player: alive, feet position, velocity, vehicle, point to look and shoot at, road type under him. */
		alive: false, tx: 0, tz: 0, tvx: 0, tvz: 0, tspeed: 0, v: null, targetEye: { x: 0, y: 1.4, z: 0 }, road: null,
		unarmed: true, health: 100, hot: false, mayShoot: true,
		/** Last known position and its age in seconds. */
		kx: 0, kz: 0, knownAge: 999,
		/** game.time from which the next guard may start a burst. */
		nextBurst: 0,
		/** game.time of the last burst at the player: the first one after a pause goes wide, as a warning. */
		threatAt: - 100,
		clearPath, noise
	};
	const suvs = [], list = [], wrecks = [];
	/** Seams that are tearing open; a Weaver comes out of each when `t` is up. */
	const seams = [ 0, 1, 2, 3 ].map( () => ( { on: false, x: 0, y: 0, z: 0, heading: 0, t: 0 } ) );
	const seamEvent = { x: 0, y: 0, z: 0, heading: 0, seconds: SEAM_TIME, kind: 'weaver' };
	let weaverT = 0, seamMiss = 0;
	let hotUntil = - 1, noiseAt = - 10, noiseX = 0, noiseZ = 0, spawnT = 0, roadT = 0, walkT = 0, blockT = 0, fastT = 0, seenT = 0, tidyT = 0;
	/** Until then no replacement for SUVs the player has outrun: a gap that was earned stays open for a while. */
	let carT = 0;
	/** Seconds during which witnesses keep reporting where the player goes, until the first unit has seen him. */
	let answering = 0;
	/** @type {{ x: number, z: number, age: number } | null} */
	let block = null;

	const from = { x: 0, y: 0.25, z: 0 }, dir = { x: 0, y: 0, z: 0 }, camP = { x: 0, y: 0, z: 0 }, at = { x: 0, y: 0, z: 0 };
	const pathHit = { type: null, entity: null, collider: null, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 0 }, distance: 0 };
	const pathOpts = { props: false, vehicles: false, characters: false, ground: false, water: true, out: pathHit };

	/** Straight way on the ground without buildings, low walls or water. */
	function clearPath( x0, z0, x1, z1 ) {

		const dx = x1 - x0, dz = z1 - z0, l = hypot( dx, dz );
		if ( l < 0.1 ) return true;
		from.x = x0; from.z = z0; dir.x = dx / l; dir.z = dz / l;
		return game.physics.raycast( from, dir, l, pathOpts ) === null;

	}

	/** Shots by the player within earshot of (x, z) during the last second. */
	function noise( x, z ) { return game.time - noiseAt < 1 && hypot( noiseX - x, noiseZ - z ) < 42; }

	/** Could the player see something `h` metres tall at (x, z) on the screen (or right behind the back)? */
	function visible( x, z, h = 1.8, wide = 0 ) {

		const cam = game.render.camera, e = cam.matrixWorld.elements, dx = x - cam.position.x, dz = z - cam.position.z, d = hypot( dx, dz );
		if ( d < 14 ) return true;
		const fl = hypot( e[ 8 ], e[ 10 ] ) || 1, c = ( - e[ 8 ] * dx - e[ 10 ] * dz ) / ( fl * d );
		const half = Math.atan( Math.tan( cam.fov * Math.PI / 360 ) * cam.aspect ) + 0.14;
		if ( c < Math.cos( Math.min( 3, half ) ) ) return false;
		camP.x = cam.position.x; camP.y = cam.position.y; camP.z = cam.position.z;
		return sightLine( x, z, h, wide );

	}

	function sightLine( x, z, h, wide ) {

		const { physics } = game;
		at.x = x; at.z = z; at.y = h;
		if ( physics.lineOfSight( camP, at ) ) return true;
		at.y = 0.4;
		if ( physics.lineOfSight( camP, at ) ) return true;
		if ( wide > 0 ) for ( let k = - 1; k <= 1; k += 2 ) for ( let j = - 1; j <= 1; j += 2 ) { at.x = x + k * wide; at.z = z + j * wide; at.y = h; if ( physics.lineOfSight( camP, at ) ) return true; }
		return false;

	}

	/** Spawn test: off screen, and preferably behind a corner even if the player turns round. */
	function hidden( x, z, h, wide, strict ) {

		if ( visible( x, z, h, wide ) ) return false;
		if ( ! strict ) return true;
		camP.x = P.tx; camP.y = 1.7; camP.z = P.tz;
		return ! sightLine( x, z, h, wide );

	}

	// ---- shared state ------------------------------------------------------------------------------------------

	function track( dt ) {

		const c = game.player.character, v = game.player.vehicle;
		P.level = game.systems.trace.level;
		P.alive = ! c.dead && ! c.removed;
		P.tx = c.x; P.tz = c.z; P.v = v;
		P.tvx = v ? v.vx : c.vx; P.tvz = v ? v.vz : c.vz; P.tspeed = hypot( P.tvx, P.tvz );
		P.targetEye.x = c.x; P.targetEye.z = c.z; P.targetEye.y = v ? ( v.def.open ? 1.35 : 1.15 ) : c.y + 1.45;
		P.unarmed = game.systems.combat.weapon === 'fists'; P.health = c.health;
		P.hot = game.time < hotUntil;
		P.mayShoot = P.alive && ! c.invulnerable && ( game.systems.trace.arrest ?? 0 ) < 1;
		if ( P.level >= 0 ) for ( let i = 0; i < P.units.length; i ++ ) if ( P.units[ i ].sees && ! P.units[ i ].leaving ) seenT = 0.3;
		for ( let i = 0; i < suvs.length; i ++ ) if ( suvs[ i ].sees && ! suvs[ i ].leaving ) seenT = 0.3;
		seenT -= dt;
		// for a moment after losing sight they still guess right; missions with a fixed level keep the hunters informed
		if ( seenT > 0 || ( P.level > 0 && P.knownAge > 0 && P.knownAge < ( P.v ? 3 : 1 ) && answering <= 0 ) ) { P.kx = P.tx; P.kz = P.tz; }
		if ( seenT > 0 ) { P.knownAge = 0; answering = 0; } else P.knownAge += dt;
		if ( answering > 0 && P.level > 0 && ( answering -= dt ) > 0 && P.knownAge > 2 ) { P.kx = P.tx; P.kz = P.tz; P.knownAge = 0.5; }
		if ( P.level > 0 && game.systems.trace.minimum > 0 && P.knownAge > 7 ) { P.kx = P.tx; P.kz = P.tz; P.knownAge = 1.2; }

	}

	function paths( dt ) {

		if ( P.units.length + suvs.length === 0 ) return;
		if ( suvs.length && ( roadT -= dt ) <= 0 ) { roadT = 0.4; P.nav.updateRoads( P.kx, P.kz ); } else if ( P.units.length && ( walkT -= dt ) <= 0 ) { walkT = 0.9; P.nav.updateWalk( P.kx, P.kz ); }

	}

	// ---- spawning ----------------------------------------------------------------------------------------------

	function armFor( level, n ) { const a = RESPONSE[ level ].arms; return a[ n % a.length ]; }

	function makeGuard( x, z, heading, weapon, armor = 0, health = 100 ) {

		const c = game.entities.spawnCharacter( 'char_guard', { x, z }, heading, { faction: 'guard', armor, health } );
		c.owner = 'enforcer';
		game.systems.combat.arm( c, weapon );
		const u = new Guard( P, c, weapon );
		P.units.push( u );
		return u;

	}

	/** New units start around the last known position, not around a player who is hiding somewhere else. */
	function spawnFoot( kind, strict ) {

		const { rng, world, physics } = game;
		for ( let k = 0; k < 3; k ++ ) {

			const n = world.city.randomWalkNode( rng, P.kx, P.kz, FOOT_RING );
			if ( ! n || hypot( n.x - P.tx, n.z - P.tz ) < 45 || ! physics.isFree( n.x, n.z, 0.6 ) || ! hidden( n.x, n.z, kind === 'weaver' ? 2.1 : 1.8, 0, strict ) ) continue;
			const h = Math.atan2( P.kx - n.x, P.kz - n.z ), R = RESPONSE[ P.level ];
			if ( kind === 'weaver' ) makeWeaver( n, h ); else makeGuard( n.x, n.z, h, armFor( P.level, P.units.length ), R.armor );
			return true;

		}

		return false;

	}

	function makeWeaver( at, heading ) {

		const c = game.entities.spawnCharacter( 'char_weaver', at, heading, { faction: 'weaver', health: WEAVER_HEALTH } );
		c.owner = 'enforcer';
		const u = new Weaver( P, c );
		P.units.push( u );
		game.systems.pedestrians.alarm?.( at.x, at.z, 18, 'weaver' );
		return u;

	}

	// ---- seams -------------------------------------------------------------------------------------------------

	/** Looks for open ground in front of the player and lets the weave tear there. @returns {boolean} */
	function openSeam() {

		const { rng, physics } = game, s = seams.find( isShut );
		if ( ! s ) return false;
		// where the player will be when it opens, and which way they look
		const px = P.tx + P.tvx * SEAM_TIME, pz = P.tz + P.tvz * SEAM_TIME, ahead = P.tspeed > 6 ? Math.atan2( P.tvx, P.tvz ) : game.camera.yaw;
		if ( P.tspeed > 2 && ! clearPath( P.tx, P.tz, px, pz ) ) return false;
		for ( let k = 0; k < 6; k ++ ) {

			const a = ahead + ( rng.next() - 0.5 ) * 1.3, r = SEAM_MIN + rng.next() * ( SEAM_MAX - SEAM_MIN );
			const x = px + Math.sin( a ) * r, z = pz + Math.cos( a ) * r;
			if ( hypot( x - P.tx, z - P.tz ) < SEAM_MIN || ! physics.isFree( x, z, 0.9 ) || ! clearPath( px, pz, x, z ) || busy( x, z ) ) continue;
			s.on = true; s.x = x; s.z = z; s.t = SEAM_TIME;
			s.y = game.world.city.groundHeight( x, z );
			s.heading = Math.atan2( px - x, pz - z );
			seamEvent.x = x; seamEvent.y = s.y; seamEvent.z = z; seamEvent.heading = s.heading; seamEvent.seconds = SEAM_TIME;
			game.events.emit( 'seam:open', seamEvent );
			return true;

		}

		return false;

	}

	/** Another seam, a unit or a vehicle is already there. */
	function busy( x, z ) {

		for ( let i = 0; i < seams.length; i ++ ) if ( seams[ i ].on && ( seams[ i ].x - x ) ** 2 + ( seams[ i ].z - z ) ** 2 < 25 ) return true;
		for ( let i = 0; i < P.units.length; i ++ ) if ( ( P.units[ i ].c.x - x ) ** 2 + ( P.units[ i ].c.z - z ) ** 2 < 6 ) return true;
		return crowded( x, z, 3 );

	}

	function runSeams( dt ) {

		for ( let i = 0; i < seams.length; i ++ ) {

			const s = seams[ i ];
			if ( ! s.on || ( s.t -= dt ) > 0 ) continue;
			s.on = false;
			// the pursuit is over, or the player ran right into it: nobody comes out, the seam closes by itself
			if ( RESPONSE[ P.level ].weavers === 0 || ! P.alive || hypot( s.x - P.tx, s.z - P.tz ) < SEAM_CLEAR || ! game.physics.isFree( s.x, s.z, 0.5 ) ) continue;
			makeWeaver( s, s.heading ).emerge = EMERGE;

		}

	}

	function makeSuv( x, z, heading ) {

		const v = game.entities.spawnVehicle( 'veh_patrol', { x, z }, heading, { owner: 'enforcer' } );
		v.sirenOn = true;
		const s = new Suv( P, v );
		s.role = suvs.length % 2;
		suvs.push( s );
		return s;

	}

	function spawnSuv( strict ) {

		const { rng, world, physics } = game;
		for ( let k = 0; k < 3; k ++ ) {

			const q = world.city.randomLanePoint( rng, P.kx, P.kz, CAR_RING );
			if ( ! q || hypot( q.x - P.tx, q.z - P.tz ) < 50 || q.lane.kind !== 'road' ) continue;
			// a fleeing player is better met from the front or the side
			if ( P.tspeed > 14 && ( q.x - P.tx ) * P.tvx + ( q.z - P.tz ) * P.tvz < 0 && rng.next() < 0.7 ) continue;
			if ( ! hidden( q.x, q.z, 1.7, 2, strict ) || crowded( q.x, q.z, 8 ) || ! physics.isFree( q.x, q.z, 1.3 ) ) continue;
			const s = makeSuv( q.x, q.z, q.heading ), R = RESPONSE[ P.level ];
			for ( let i = 0; i < 2; i ++ ) {

				const u = makeGuard( q.x, q.z, q.heading, armFor( P.level, P.units.length ), R.armor );
				u.suv = s; s.crew.push( u );
				u.c.enterVehicle( s.v, i );

			}

			s.v.vx = Math.sin( q.heading ) * 9; s.v.vz = Math.cos( q.heading ) * 9;
			return true;

		}

		return false;

	}

	let _near = false;
	const nearFn = () => { _near = true; return true; };
	function crowded( x, z, r ) { _near = false; game.physics.queryEntities( x, z, r, nearFn, 'vehicle' ); return _near; }

	/** SUVs across the road with two guards behind them, somewhere the fleeing player is likely to arrive. */
	function spawnBlock() {

		const { net } = P.nav, { city } = game.world, { rng, physics } = game;
		const road = city.roadAt( P.tx, P.tz );
		if ( ! road || road.type === 'alley' ) return false;
		const alongX = Math.abs( P.tvx ) > Math.abs( P.tvz ), d = alongX ? ( P.tvx > 0 ? 1 : 3 ) : P.tvz > 0 ? 0 : 2;
		let n;
		if ( road.type === 'inter' ) n = road.ref; else { const e = road.ref; if ( ( e.axis === 'x' ) !== alongX ) return false; n = net.intersections[ d === 0 || d === 1 ? e.b : e.a ]; }
		// walk straight on, collecting straight and crossing edges
		for ( let hop = 0; hop < 4 && n; hop ++ ) {

			for ( let q = 0; q < 4; q ++ ) {

				const id = n.edges[ q ];
				if ( id < 0 || q === ( d + 2 ) % 4 ) continue;
				const e = net.edges[ id ];
				if ( e.length < 34 || rng.next() < 0.35 ) continue;
				const x = ( e.x0 + e.x1 ) / 2, z = ( e.z0 + e.z1 ) / 2, dist = hypot( x - P.tx, z - P.tz );
				if ( dist < 85 || dist > 340 || ( dist < FAR_BLOCK && ! hidden( x, z, 1.7, 3, q !== d ) ) ) continue;
				const ex = e.axis === 'x' ? 1 : 0, ez = 1 - ex, wide = e.half > 7, cars = wide ? 2 : 1, h = ( ex ? Math.PI / 2 : 0 ) + Math.PI / 2;
				let free = true;
				for ( let i = 0; i < cars && free; i ++ ) {

					const o = wide ? ( i ? 3.1 : - 3.1 ) : 0;
					for ( let s = - 1.7; s < 2; s += 1.7 ) if ( ! physics.isFree( x + ez * ( o + s ), z + ex * ( o + s ), 1.1 ) ) free = false;

				}

				if ( ! free ) continue;
				// the crew stands on the far side of the cars
				const away = ( ex ? Math.sign( x - n.x ) : Math.sign( z - n.z ) ) || 1;
				for ( let i = 0; i < cars; i ++ ) { const o = wide ? ( i ? 3.1 : - 3.1 ) : 0; const s = makeSuv( x + ez * o, z + ex * o, h + ( i ? 0.14 : - 0.14 ) ); s.fixed = true; s.role = 0; }
				for ( let i = - 1; i <= 1; i += 2 ) {

					const u = makeGuard( x + ex * away * 2.6 + ez * i * 1.6, z + ez * away * 2.6 + ex * i * 1.6, Math.atan2( - ex * away, - ez * away ), armFor( P.level, i + 1 ), RESPONSE[ P.level ].armor );
					u.post = true;

				}

				block = { x, z, age: 0 };
				return true;

			}

			n = n.edges[ d ] >= 0 ? net.intersections[ other( net.edges[ n.edges[ d ] ], n.id ) ] : null;

		}

		return false;

	}

	const other = ( e, id ) => e.a === id ? e.b : e.a;

	/** Compares what is out there with what the level asks for, at most one action per call. */
	function direct( dt ) {

		const R = RESPONSE[ P.level ], q = game.quality;
		const people = clamp( Math.round( q.pedestrians * 0.5 ), 8, 16 ), maxSuvs = clamp( Math.floor( q.traffic / 6 ), 2, 4 );
		const wantWeavers = R.weavers, wantGuards = Math.min( R.guards, people - wantWeavers ), wantSuvs = Math.min( R.suvs, maxSuvs );
		let guards = 0, weavers = 0, cars = 0, spare = null, spareD = - 1;
		for ( const u of P.units ) {

			if ( u.scripted || u.post || u.gone ) continue;
			if ( u.leaving ) { if ( P.level > 0 ) { if ( u.kind === 'weaver' ? weavers < wantWeavers : guards < wantGuards ) { u.leaving = false; } else continue; } else continue; }
			if ( u.kind === 'weaver' ) weavers ++; else guards ++;
			const over = u.kind === 'weaver' ? weavers > wantWeavers : guards > wantGuards;
			if ( over && ! ( u.kind === 'guard' && u.riding ) && u.dist > spareD ) { spare = u; spareD = u.dist; }

		}

		for ( const s of suvs ) { if ( s.fixed || s.gone ) continue; if ( s.leaving && P.level > 0 && lullT <= 0 && cars < wantSuvs ) s.leaving = false; if ( s.leaving ) continue; if ( ++ cars > wantSuvs ) s.leaving = true; }
		if ( spare ) spare.leaving = true;
		if ( lullT > 0 ) lullT -= dt;
		if ( P.level === 0 || lullT > 0 ) return;
		for ( let i = 0; i < seams.length; i ++ ) if ( seams[ i ].on ) weavers ++;

		// Weavers do not travel: they come where the player is known to be. In a place without room for a seam they walk in from afar.
		if ( ( weaverT -= dt ) <= 0 && weavers < wantWeavers && P.knownAge < 1.5 && P.tspeed < 24 && P.alive ) {

			if ( openSeam() ) { weavers ++; weaverT = SEAM_GAP; seamMiss = 0; } else { seamMiss ++; weaverT = 0.15; }

		}

		carT -= dt;
		if ( ( spawnT -= dt ) > 0 ) return;
		// nobody new drops in on a player who got away; only the first answer to a crime may take its time
		if ( game.systems.trace.cooldown.active || P.knownAge > ( answering > 0 ? 25 : P.v ? 6 : 4 ) ) { spawnT = 0.5; return; }
		let done = false, wanted = true;
		const strict = tries < 24;
		if ( carT <= 0 && cars < wantSuvs && guards + 1 < wantGuards + 2 && ( cars === 0 || guards + 2 <= wantGuards + 1 ) ) done = spawnSuv( strict );
		else if ( guards < wantGuards && P.tspeed < 10 ) done = spawnFoot( 'guard', strict );
		else if ( weavers < wantWeavers && seamMiss > 40 ) { done = spawnFoot( 'weaver', strict ); if ( done ) seamMiss = 20; }
		else wanted = false;
		tries = done || ! wanted ? 0 : tries + 1;
		spawnT = done ? 1.1 : wanted ? 0.1 : 0.5;

	}

	let tries = 0, planT = 0;
	/** Seconds during which nobody new comes. */
	let lullT = 0;

	function roadblocks( dt ) {

		if ( block ) {

			block.age += dt;
			const d = hypot( block.x - P.tx, block.z - P.tz );
			if ( ( d > 130 && block.age > 14 || P.level < 3 && d > 60 ) && ! visible( block.x, block.z, 1.7, 3 ) || d > 420 ) clearBlock();
			return;

		}

		fastT = P.v && P.tspeed > 10 ? fastT + dt : Math.max( 0, fastT - dt );
		if ( RESPONSE[ P.level ].blocks === 0 || fastT < 2 || ( blockT -= dt ) > 0 || P.knownAge > 4 ) return;
		blockT = spawnBlock() ? 16 : 0.8;

	}

	function clearBlock() {

		block = null;
		for ( const s of suvs ) if ( s.fixed && ! s.v.removed && s.v.owner === 'enforcer' ) game.entities.remove( s.v );
		for ( const u of P.units ) if ( u.post && ! u.c.removed ) { if ( u.dist > 110 ) game.entities.remove( u.c ); else u.post = false; }

	}

	/** Drops finished units from the lists and removes those nobody can see any more. */
	function tidy() {

		for ( let i = P.units.length - 1; i >= 0; i -- ) {

			const u = P.units[ i ];
			if ( u.gone ) { if ( u.kind === 'weaver' && u.c.dead ) weaverT = Math.max( weaverT, WEAVER_REST ); else if ( ! u.scripted && u.c.dead ) spawnT = Math.max( spawnT, ( game.systems.trace.minimum > 0 ? 15 : 7 ) - P.level ); remove( P.units, i ); continue; }
			if ( u.scripted ? ! u.leaving : u.riding || u.post ) continue;
			if ( ( u.leaving && u.dist > 28 || u.dist > FOOT_LOST ) && ! visible( u.c.x, u.c.z ) ) { game.entities.remove( u.c ); remove( P.units, i ); }

		}

		for ( let i = suvs.length - 1; i >= 0; i -- ) {

			const s = suvs[ i ], v = s.v;
			if ( s.gone ) {

				for ( const u of s.crew ) if ( u.suv === s ) u.suv = null;
				if ( v.destroyed && ! v.removed && v.owner === 'enforcer' ) wrecks.push( v );
				remove( suvs, i );
				continue;

			}

			if ( s.fixed ) continue;
			let crew = 0;
			for ( const u of s.crew ) if ( ! u.gone && u.suv === s ) crew ++;
			// abandoned, lost or hopelessly stuck
			const lost = crew === 0 && s.dist > 45 || s.dist > CAR_LOST || s.leaving && s.dist > 40 || s.fails > 4 || ! v.driver && s.dist > 90;
			if ( ! lost || visible( v.x, v.z, 1.7, 2 ) ) { if ( crew === 0 ) s.leaving = true; continue; }
			if ( ! s.leaving && s.dist > CAR_LOST ) carT = 14 - P.level;
			for ( const u of s.crew ) if ( ! u.gone && u.riding && u.c.vehicle === v ) game.entities.remove( u.c );
			game.entities.remove( v );
			remove( suvs, i );

		}

		for ( let i = wrecks.length - 1; i >= 0; i -- ) {

			const v = wrecks[ i ];
			if ( v.removed || v.owner !== 'enforcer' ) { remove( wrecks, i ); continue; }
			if ( hypot( v.x - P.tx, v.z - P.tz ) > ( wrecks.length > 4 ? 35 : 70 ) && ! visible( v.x, v.z, 1.7, 2 ) ) { game.entities.remove( v ); remove( wrecks, i ); }

		}

	}

	const remove = ( a, i ) => { a[ i ] = a[ a.length - 1 ]; a.pop(); };

	function refreshList() {

		list.length = 0;
		for ( let i = 0; i < suvs.length; i ++ ) { const s = suvs[ i ]; if ( ! s.gone && ! s.leaving ) list.push( s.v ); }
		for ( let i = 0; i < P.units.length; i ++ ) { const u = P.units[ i ]; if ( ! u.gone && ! u.leaving && ! u.c.vehicle && ( ! u.scripted || u.alert || P.level > 0 ) ) list.push( u.c ); }

	}

	/** Everyone goes home; `now` removes them at once (the player respawns somewhere else). Scripted guards stay. */
	function standDown( now ) {

		for ( const u of P.units ) if ( ! u.scripted ) { if ( now ) game.entities.remove( u.c ); else { u.leaving = true; u.post = false; u.node = - 1; } } else if ( now ) u.alert = false;
		for ( const s of suvs ) if ( now ) { if ( s.v.owner === 'enforcer' ) game.entities.remove( s.v ); } else { s.leaving = true; if ( ! s.fixed ) s.v.sirenOn = false; }
		if ( now ) {

			for ( const v of wrecks ) if ( ! v.removed && v.owner === 'enforcer' ) game.entities.remove( v );
			wrecks.length = suvs.length = 0; block = null;
			for ( let i = P.units.length - 1; i >= 0; i -- ) if ( P.units[ i ].c.removed ) remove( P.units, i );
			P.knownAge = 999; seenT = answering = 0;
			for ( let i = 0; i < seams.length; i ++ ) seams[ i ].on = false;

		}

		refreshList();

	}

	return {

		/** Live pursuers: SUVs and everyone on foot (minimap blips). Same array every time, refreshed 20 times a second. */
		list,
		get count() { return list.length; },
		/** A pursuer sees the player right now. */
		get seen() { return seenT > 0; },

		/** The first units are still on their way: the cooldown waits for them. */
		get answering() { return answering > 0; },

		/** The player is fighting guards a mission put there. */
		get missionFight() { for ( let i = 0; i < P.units.length; i ++ ) { const u = P.units[ i ]; if ( u.scripted && u.alert && ! u.gone && u.dist < 70 ) return true; } return false; },

		/** Distance from (x, z) to the closest guard on foot who takes part in the pursuit. */
		nearestGuard( x, z ) {

			let best = Infinity;
			for ( let i = 0; i < P.units.length; i ++ ) { const u = P.units[ i ]; if ( u.kind === 'guard' && ! u.gone && ! u.leaving && ! u.riding && ( ! u.scripted || u.alert ) ) best = Math.min( best, hypot( u.c.x - x, u.c.z - z ) ); }
			return best;

		},

		/** Trace tells where the player was noticed. */
		alert( x, z ) { P.kx = x; P.kz = z; P.knownAge = 0; if ( P.units.length + suvs.length === 0 ) answering = 12 + 3 * game.systems.trace.level; roadT = walkT = 0; },

		/** Removes every pursuer at once, scripted guards included. */
		clear() { for ( const u of P.units ) if ( u.scripted ) game.entities.remove( u.c ); standDown( true ); },

		standDown,

		/** Missions: everyone on foot who came with the pursuit unravels, cars with a crew drive off and nobody comes for `seconds`. Mission guards stay. */
		unravel( seconds ) {

			for ( const u of P.units ) if ( ! u.scripted && ! u.gone && ! u.riding ) u.c.derez();
			for ( const s of suvs ) if ( ! s.fixed ) s.leaving = true;
			lullT = seconds;

		},

		/**
		 * Guards for missions around (x, z). opts: { hostile = true: attack without a trace level, weapon, health, armor, radius = 5 }.
		 * They hold their post, are never recycled and leave when the mission ends. Returns the characters.
		 */
		spawnGuards( x, z, n = 1, opts = {} ) {

			const { rng, physics } = game, { radius = 5, weapon = null, health = 100, armor = 0, hostile = true } = opts, out = [], p = { x, z };
			for ( let i = 0; i < n; i ++ ) {

				for ( let k = 0; k < 20; k ++ ) {

					const a = rng.next() * Math.PI * 2, r = ( i === 0 && k === 0 ) ? 0 : 1 + rng.next() * ( radius + k * 0.4 );
					p.x = x + Math.sin( a ) * r; p.z = z + Math.cos( a ) * r;
					let ok = physics.isFree( p.x, p.z, 0.45 ) && ( r === 0 || clearPath( x, z, p.x, p.z ) );
					for ( const c of out ) if ( hypot( c.x - p.x, c.z - p.z ) < 1.2 ) ok = false;
					if ( ok ) break;

				}

				physics.resolveCircle( p, 0.4 );
				const u = makeGuard( p.x, p.z, rng.next() * Math.PI * 2, weapon ?? ( i % 3 === 2 ? 'smg' : 'pistol' ), armor, health );
				u.scripted = true; u.hostile = hostile; u.c.missionGuard = true;
				out.push( u.c );

			}

			return out;

		},

		init() {

			P.nav = new PursuitNav( game );
			const { events } = game;
			events.on( 'trace:change', ( { level, previous } ) => { if ( level === 0 ) standDown( false ); else if ( level > previous ) { if ( game.state === 'playing' ) game.camera.shake( 0.08 + 0.05 * level ); weaverT = Math.min( weaverT, 0.8 ); seamMiss = 0; spawnT = Math.min( spawnT, previous === 0 ? 0.6 : 0.3 ); tries = 0; } } );
			events.on( 'weapon:fire', ( { shooter, weapon } ) => { if ( shooter === game.player.character && weapon !== 'fists' ) { hotUntil = game.time + 9; noiseAt = game.time; noiseX = shooter.x; noiseZ = shooter.z; } } );
			events.on( 'character:damage', ( { character, source } ) => { if ( source && source === game.player.character && character.faction === 'guard' ) hotUntil = game.time + 9; } );
			events.on( 'character:damage', ( { character, amount, source } ) => {

				if ( source !== game.player.character || character.owner !== 'enforcer' && character.missionGuard !== true ) return;
				for ( let i = 0; i < P.units.length; i ++ ) if ( P.units[ i ].c === character ) { P.units[ i ].flinch( amount ); return; }

			} );
			events.on( 'mission:end', () => { for ( const u of P.units ) if ( u.scripted ) { u.leaving = true; u.node = - 1; } } );

		},

		fixedUpdate( dt ) {

			const c = game.player.character;
			if ( ! c || c.removed ) return;
			track( dt );
			// who should be out there: every third step is plenty
			const plan = ( planT += dt ) > PLAN;
			if ( plan ) { P.road = game.world.city.roadAt( c.x, c.z )?.type ?? null; direct( planT ); }
			runSeams( dt );
			if ( plan ) roadblocks( planT );
			paths( dt );
			// close by, everybody thinks in every step; further away in every second one, half of them at a time (moves and controls stay as set)
			for ( let i = 0; i < P.units.length; i ++ ) { const u = P.units[ i ]; if ( ( u.lag += dt ) > HALF || u.dist < NEAR || u.charge > 0 ) { u.update( u.lag ); u.lag = 0; } }
			for ( let i = 0; i < suvs.length; i ++ ) { const s = suvs[ i ]; if ( ( s.lag += dt ) > HALF || s.dist < NEAR_CAR ) { if ( ! s.gone ) s.update( s.lag ); s.lag = 0; } }
			if ( ( tidyT -= dt ) <= 0 ) { tidyT = 0.25; tidy(); refreshList(); } else if ( plan ) refreshList();
			if ( plan ) planT = 0;

		},

		update( dt ) {},

		reset() {

			P.units.length = suvs.length = list.length = wrecks.length = 0;
			block = null; tries = 0; answering = lullT = 0;
			for ( let i = 0; i < seams.length; i ++ ) seams[ i ].on = false;
			weaverT = seamMiss = 0;
			hotUntil = noiseAt = - 10; spawnT = planT = carT = roadT = walkT = blockT = fastT = seenT = tidyT = 0;
			P.level = 0; P.knownAge = 999; P.v = null; P.nextBurst = 0; P.threatAt = - 100;

		},

		dispose() {},

		/** Unit records for tests and debugging. */
		_debug: { P, suvs, seams, visible, clearPath, get block() { return block; } }

	};

}

/** Seconds a Weaver needs to step out of its seam. */
const EMERGE = 0.7;
/** Seconds between two looks at the whole pursuit, longest wait of a unit that is not close, and what counts as close on foot and in a car (metres). */
const PLAN = 0.045, HALF = 0.03, NEAR = 5, NEAR_CAR = 28;
const isShut = ( s ) => ! s.on;
const FOOT_RING = { min: FOOT_MIN, max: FOOT_MAX }, CAR_RING = { min: CAR_MIN, max: CAR_MAX };
