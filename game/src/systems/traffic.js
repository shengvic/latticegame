import { Color } from 'three/webgpu';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';
import { Sight, QuietZones, dayFactor, laneFrame, pickWeighted, seatSilently, PED_KINDS } from './ambient-util.js';
import { Driver, Junctions } from './traffic-driver.js';
import { ParkedCars } from './parked.js';

/** Vehicles live inside this radius around the player and are dropped (unseen) once they are EXTRA metres further out. */
const REACH = { low: 105, medium: 120, high: 140, ultra: 165 }, EXTRA = 32;
/** Up to this distance riders on scooters / drivers in cars are real characters. */
const RIDER_RANGE = { low: 75, medium: 100, high: 130, ultra: 170 }, DRIVER_RANGE = 26;
const MIX = [ [ 'veh_scooter', 60 ], [ 'veh_hatch', 16 ], [ 'veh_taxi', 10 ], [ 'veh_van', 7 ], [ 'veh_sport', 4 ], [ 'veh_patrol', 3 ] ];
const DISTRICT = { downtown: 1, oldquarter: 1, residential: 0.92, lakeside: 0.88, harbor: 0.85, void: 0.8 };
/** From this speed on (m/s) the road ahead of the player is filled first: newcomers may appear in the open once they are this far away (m; four pixels high on a 720p screen), up to AHEAD further, which is still within the draw distance of `low`. */
const FAST = 13, OPEN_SIGHT = 210, AHEAD = 30;
/** Looks around every so many steps (all drivers are spread over these steps). */
const SENSE_EVERY = 6;

/**
 * Ambient traffic: drivers on the lane graph (traffic-driver.js), parked cars (parked.js), and what happens to vehicles nobody drives any more.
 * Vehicles are spawned with owner 'traffic' / 'parked'; as soon as the owner changes (jacked, claimed by a mission) they are left alone.
 */
export function createTraffic( game ) {

	// numbers with fractions start as NaN and live in objects: that keeps them off the heap, see entities/vehicle.js
	const state = { density: NaN, ambient: NaN, bulk: 0, timer: NaN, slow: NaN, px: NaN, pz: NaN, dirX: NaN, dirZ: NaN, spawned: 0, despawned: 0 };
	state.density = state.ambient = 1; state.timer = state.slow = state.px = state.pz = state.dirX = state.dirZ = 0;
	/** Squared distance of `pick`, and the direction the player is going. */
	const found = { d2: NaN, x: NaN, z: NaN, sum: NaN };
	/** @type {Driver[]} */
	const drivers = [];
	/** Vehicles without a driver that still stand around: { v, t } wrecks, abandoned and formerly stolen cars. */
	const leftovers = [];
	const quiet = new QuietZones();
	const palettes = {};
	const frame = { s: NaN, x: NaN, z: NaN, tx: NaN, tz: NaN };
	let junctions = null, sight = null, step = 0, pick = null, pickN = 0;

	const self = {

		game, quiet, drivers,
		get density() { return state.density * state.ambient; },
		get junctions() { return junctions; },
		get sight() { return sight; },

		/** 0..1 multiplier on the preset's vehicle count (missions may thin the streets out). A new game sets it back to 1. */
		setDensity( k ) { state.density = Math.max( 0, k ); },

		/** Removes ambient vehicles around a point, e.g. before a scripted scene. They stay away for `seconds`. */
		clearArea( x, z, radius, seconds = 25 ) {

			const until = game.time + seconds;
			quiet.add( x, z, radius, until );
			for ( let i = drivers.length - 1; i >= 0; i -- ) { const v = drivers[ i ].vehicle; if ( ( v.x - x ) ** 2 + ( v.z - z ) ** 2 < radius * radius ) despawn( i ); }
			for ( let i = leftovers.length - 1; i >= 0; i -- ) { const v = leftovers[ i ].v; if ( ( v.x - x ) ** 2 + ( v.z - z ) ** 2 < radius * radius && ! v.driver ) dropLeftover( i, true ); }
			parked.clearArea( x, z, radius, until );

		},

		/** Current numbers, for tests and tuning. */
		get stats() { return { active: drivers.length, target: target(), parked: parked.live.length, parkedLimit: parked.limit, leftovers: leftovers.length, spawned: state.spawned, despawned: state.despawned }; },

		init() {

			sight = new Sight( game );
			junctions = new Junctions( game.world.city );
			parked.init();
			const on = ( name, fn ) => game.events.on( name, fn );
			on( 'game:new', () => { state.bulk = 3; } );
			on( 'player:spawn', () => { state.bulk = Math.max( state.bulk, 2 ); } );
			on( 'vehicle:jacked', onJacked );
			on( 'vehicle:collide', onCollide );
			on( 'vehicle:destroyed', ( { vehicle } ) => { const i = indexOf( vehicle ); if ( i >= 0 ) abandon( i, vehicle, true ); } );
			on( 'character:die', ( { character } ) => { const d = character.ambientDriver; if ( ! d ) return; character.ambientDriver = null; if ( d.gone || character === d.pillion ) { d.pillion = null; return; } const i = drivers.indexOf( d ); if ( i >= 0 ) release( i, true ); } );
			on( 'weapon:fire', ( { from, pellet } ) => { if ( from && ! pellet ) panic( from.x, from.z, 42 ); } );
			on( 'explosion', ( { x, z, radius } ) => panic( x, z, 50 + ( radius || 5 ) * 3 ) );
			if ( game.debug ) installDebug();

		},

		fixedUpdate( dt ) {

			const p = game.player;
			if ( ! p.character ) return;
			step ++;
			// a jump of the player (teleport by script) refills the streets at once
			const mx = p.x - state.px, mz = p.z - state.pz;
			if ( mx * mx + mz * mz > 60 * 60 ) state.bulk = Math.max( state.bulk, 1 );
			else { const k = Math.min( 1, dt * 2 ); state.dirX += ( mx / dt - state.dirX ) * k; state.dirZ += ( mz / dt - state.dirZ ) * k; }
			state.px = p.x; state.pz = p.z;

			for ( let i = drivers.length - 1; i >= 0; i -- ) {

				const d = drivers[ i ], v = d.vehicle;
				if ( v.removed ) { forget( i ); continue; }
				if ( v.owner !== 'traffic' || v.controller !== d ) { release( i, false ); continue; }
				if ( ( v.id + step ) % SENSE_EVERY === 0 ) { d.sense( dt * SENSE_EVERY ); crew( d ); if ( d.fails > 7 ) abandon( i, v, false ); }

			}

			const waiting = state.bulk > 1, bulk = state.bulk > 0 && -- state.bulk === 0;
			if ( waiting ) return; // nothing appears in the first steps of a new game
			if ( bulk ) refill();
			parked.update( dt, bulk );
			if ( ! bulk && ( state.timer -= dt ) <= 0 ) {

				state.timer = 0.1;
				const missing = target() - drivers.length, fast = state.dirX * state.dirX + state.dirZ * state.dirZ > FAST * FAST;
				for ( let k = missing > 5 ? 3 : missing > 0 ? 1 : 0; k > 0; k -- ) { trySpawn( false ); if ( fast ) spawnAhead(); }
				prune( fast );

			}
			if ( ( state.slow -= dt ) <= 0 ) { state.slow = 1; tidyLeftovers(); parked.tidy( game.time ); }

		},

		update() {},

		reset() {

			drivers.length = 0; leftovers.length = 0;
			junctions?.reset(); sight?.reset(); parked.reset(); quiet.reset(); step = cursor = 0;
			state.density = 1; state.bulk = 3; state.timer = state.slow = 0; state.dirX = state.dirZ = state.px = state.pz = 0;

		},

		dispose() {},

		/** A vehicle of ours that nobody looks after any more (stolen and left, wrecked): kept while it may be seen or wanted. */
		leave( v ) { if ( ! v.removed ) leftovers.push( { v, t: 0 } ); },

		/** Is somebody stuck in an alley near here? Then nobody else needs to ride in. */
		alleyJam( x, z ) {

			for ( let i = 0; i < drivers.length; i ++ ) { const d = drivers[ i ]; if ( d.still > 6 && d.lane.kind === 'alley' && ( d.vehicle.x - x ) ** 2 + ( d.vehicle.z - z ) ** 2 < 90 * 90 ) return true; }
			return false;

		},

		/** Paint colours for a model: the asset's own suggestions, else the definition's. */
		colors( id ) {

			let list = palettes[ id ];
			if ( ! list ) { const t = game.assets.manifest.models?.[ id ]?.tints; list = palettes[ id ] = Array.isArray( t ) && t.length ? t.map( ( c ) => new Color( c ).getHex() ) : VEHICLE_DEFS[ id ].colors; }
			return list;

		}

	};
	const parked = self.parkedCars = new ParkedCars( self );

	function installDebug() {

		/** Persistent switch for tests and screenshots: 0 = empty streets, 1 = normal. Survives a new game. */
		game.debug.setAmbient = ( k ) => { state.ambient = k; game.systems.pedestrians.setAmbient?.( k ); if ( k === 0 ) { self.clearArea( 0, 0, 5000, 0 ); game.systems.pedestrians.clearArea( 0, 0, 5000, 0 ); } else state.bulk = 2; };

	}

	const reach = () => REACH[ game.qualityName ] ?? 120;
	const target = () => Math.round( game.quality.traffic * self.density * dayFactor( game.world.env.hour, 1 ) * ( DISTRICT[ game.player.district ] ?? 1 ) );
	const indexOf = ( v ) => { for ( let i = 0; i < drivers.length; i ++ ) if ( drivers[ i ].vehicle === v ) return i; return - 1; };

	// ---- population --------------------------------------------------------------------------------------------

	function refill() {

		for ( let i = drivers.length - 1; i >= 0; i -- ) { const v = drivers[ i ].vehicle; if ( far2( v ) > reach() ** 2 ) despawn( i ); }
		const want = target();
		for ( let k = 0; k < want * 8 && drivers.length < want; k ++ ) trySpawn( true );

	}

	const far2 = ( v ) => ( v.x - state.px ) ** 2 + ( v.z - state.pz ) ** 2;

	/** Picks a lane point at random around a random spot near the player. */
	function choose( rec ) {

		const l = rec.lane;
		if ( rec.s < 8 || rec.s > l.length - ( l.kind === 'alley' ? 10 : 12 ) ) return;
		if ( game.rng.next() * ++ pickN < 1 ) { pick = rec; found.d2 = ( rec.x - state.px ) ** 2 + ( rec.z - state.pz ) ** 2; }

	}

	function trySpawn( bulk ) {

		const { rng, physics, entities } = game;
		// lean towards where the player is heading when moving fast
		const lead = bulk ? 0 : 2.5;
		const a = rng.next() * Math.PI * 2, r = bulk ? 20 + rng.next() * ( reach() - 40 ) : 40 + rng.next() * ( reach() - 45 );
		pick = null; pickN = 0;
		game.world.city.laneGrid.each( state.px + state.dirX * lead + Math.sin( a ) * r, state.pz + state.dirZ * lead + Math.cos( a ) * r, 22, choose );
		if ( ! pick || found.d2 < ( bulk ? 18 * 18 : 38 * 38 ) || found.d2 > ( reach() + EXTRA ) ** 2 ) return false;
		const lane = pick.lane, s = pick.s;
		if ( quiet.has( pick.x, pick.z, game.time ) ) return false;
		if ( lane.kind === 'alley' && self.alleyJam( pick.x, pick.z ) ) return false;
		// most newcomers drive towards the player
		if ( ! bulk && found.d2 > 60 * 60 && Math.sin( pick.heading ) * ( state.px - pick.x ) + Math.cos( pick.heading ) * ( state.pz - pick.z ) < 0 && rng.chance( 0.75 ) ) return false;
		let id = lane.scooterOnly ? 'veh_scooter' : pickWeighted( rng, MIX );
		if ( id === 'veh_patrol' && drivers.some( isPatrol ) ) id = 'veh_hatch';
		const scooter = id === 'veh_scooter';
		if ( ! bulk && sight.sees( pick.x, pick.z, scooter ? 1 : 2.4 ) ) return false;
		if ( ! place( id, lane, s, bulk ) ) return false;
		// scooters like company
		for ( let k = 0; k < 2 && scooter && lane.kind === 'road' && drivers.length < target() && rng.chance( 0.5 ); k ++ ) {

			const s2 = s - 4.5 * ( k + 1 ) - rng.next() * 2;
			if ( s2 < 5 ) break;
			laneFrame( lane, s2, frame );
			if ( ! bulk && sight.sees( frame.x, frame.z, 1 ) ) break;
			place( id, lane, s2, bulk );

		}

		return true;

	}

	/** Lanes the player is about to reach, most of all the road they are on. */
	function chooseAhead( rec ) {

		const l = rec.lane;
		if ( l.kind !== 'road' || rec.s < 8 || rec.s > l.length - 12 ) return;
		const dx = rec.x - state.px, dz = rec.z - state.pz, along = dx * found.x + dz * found.z, across = Math.abs( dx * found.z - dz * found.x );
		const same = Math.sin( rec.heading ) * found.x + Math.cos( rec.heading ) * found.z;
		const w = ( across < 12 ? 5 : 1 ) * ( same > 0.7 ? 2 : 1 ); // those who go the same way stay ahead for longer
		if ( along > 0 && game.rng.next() * ( found.sum += w ) < w ) { pick = rec; found.d2 = dx * dx + dz * dz; }

	}

	function spawnAhead() {

		const { rng } = game, sp = Math.sqrt( state.dirX * state.dirX + state.dirZ * state.dirZ ), r = 70 + rng.next() * ( OPEN_SIGHT + AHEAD - 70 );
		found.x = state.dirX / sp; found.z = state.dirZ / sp; found.sum = 0; pick = null;
		let there = 0; // enough to weave through, not a wall
		for ( let i = 0; i < drivers.length; i ++ ) { const v = drivers[ i ].vehicle, dx = v.x - state.px, dz = v.z - state.pz; if ( dx * found.x + dz * found.z > 20 && Math.abs( dx * found.z - dz * found.x ) < 12 ) there ++; }
		if ( there >= 11 ) return;
		game.world.city.laneGrid.each( state.px + found.x * r, state.pz + found.z * r, 20, chooseAhead );
		if ( ! pick || found.d2 < 60 * 60 || quiet.has( pick.x, pick.z, game.time ) ) return;
		const { lane, s } = pick, id = pickWeighted( rng, MIX );
		if ( found.d2 < OPEN_SIGHT * OPEN_SIGHT && sight.sees( pick.x, pick.z, 2.4 ) ) return;
		place( id === 'veh_patrol' ? 'veh_hatch' : id, lane, s, false );

	}

	function place( id, lane, s, bulk ) {

		const { rng, entities, physics } = game, scooter = id === 'veh_scooter';
		laneFrame( lane, s, frame );
		if ( far2( frame ) < 15 * 15 ) return false; // never on top of the player
		// physics only knows entities from the last step, so fresh ones are checked by hand
		const space = scooter ? 4 : 9;
		for ( const o of drivers ) { const v = o.vehicle; if ( ( v.x - frame.x ) ** 2 + ( v.z - frame.z ) ** 2 < ( space + v.hz ) ** 2 && ( ! scooter || o.lane === lane || v.hz > 1.5 ) ) return false; }
		if ( ! physics.isFree( frame.x, frame.z, scooter ? 0.7 : 1.6 ) ) return false;
		const colors = self.colors( id );
		const v = entities.spawnVehicle( id, frame, Math.atan2( frame.tx, frame.tz ), { owner: 'traffic', color: rng.pick( colors ) } );
		const d = new Driver( self, v, lane, s );
		v.x -= frame.tz * d.home; v.z += frame.tx * d.home; d.lat = d.home;
		if ( lane.kind === 'alley' ) { v.x = frame.x; v.z = frame.z; d.lat = 0; }
		v.teleport( v.x, v.z );
		// rolling, unless a red light is right ahead
		const sp = lane.speed * d.pace * ( bulk && lane.length - s < 30 ? 0.35 : 0.8 );
		v.vx = frame.tx * sp; v.vz = frame.tz * sp; v.speed = sp;
		v.engineOn = true;
		d.kind = id === 'veh_patrol' ? 'char_guard' : id === 'veh_van' ? 'char_ped_vendor' : rng.pick( PED_KINDS );
		d.pillionKind = scooter && rng.chance( 0.22 ) ? rng.pick( PED_KINDS ) : null;
		v.controller = d;
		drivers.push( d );
		state.spawned ++;
		crew( d );
		return true;

	}

	/** Streams the visible driver / rider in and out with distance. */
	function crew( d ) {

		const v = d.vehicle, d2 = sight.distSq( v.x, v.z );
		const range = d.scooter ? RIDER_RANGE[ game.qualityName ] ?? 100 : DRIVER_RANGE;
		if ( ! v.driver ) {

			if ( d2 < range * range ) { board( d, d.kind, 0 ); if ( d.pillionKind ) d.pillion = board( d, d.pillionKind, 1 ); }

		} else if ( d2 > ( range + 14 ) ** 2 ) unboard( d );

	}

	function board( d, kind, seat ) {

		const v = d.vehicle, c = game.entities.spawnCharacter( kind, v, v.heading, { faction: kind === 'char_guard' ? 'guard' : 'civilian' } );
		c.owner = 'traffic'; c.ambientDriver = d;
		seatSilently( c, v, seat );
		return c;

	}

	function unboard( d ) {

		for ( const c of d.vehicle.occupants ) if ( c && c.ambientDriver === d ) game.entities.remove( c );
		d.pillion = null;

	}

	/** Takes unseen vehicles away that are far off, surplus or hopelessly stuck. Looks at a few per call. */
	let cursor = 0;
	function prune( fast ) {

		const surplus = drivers.length - target(), keep2 = ( reach() + EXTRA ) ** 2, sp = Math.sqrt( state.dirX * state.dirX + state.dirZ * state.dirZ );
		for ( let k = fast ? 5 : 2; k > 0 && drivers.length; k -- ) {

			const i = cursor ++ % drivers.length, d = drivers[ i ], v = d.vehicle, d2 = far2( v ), along = fast ? ( ( v.x - state.px ) * state.dirX + ( v.z - state.pz ) * state.dirZ ) / sp : 0;
			const leaving = fast && along < - 45 && d2 > 60 * 60, kept = fast && along > 0 && d2 < ( OPEN_SIGHT + AHEAD + 20 ) ** 2; // a fast player leaves it behind, or comes to it soon
			const bad = d.blocked > 20 || d.still > 30 || d.lost > 8 || d.fails > 3 || ( d.blocked > 10 && d2 > 50 * 50 );
			if ( ! ( ( d2 > keep2 && ! kept ) || leaving || surplus > 0 || bad ) ) continue;
			if ( d2 > 300 * 300 || ( d2 > 25 * 25 && ! sight.sees( v.x, v.z, v.hz ) ) ) despawn( i );

		}

	}

	function forget( i ) {

		const d = drivers[ i ];
		junctions.release( d );
		d.gone = true;
		drivers[ i ] = drivers[ drivers.length - 1 ]; drivers.pop();
		return d;

	}

	function despawn( i ) { const d = forget( i ); state.despawned ++; game.entities.remove( d.vehicle ); }

	/** Stops managing a vehicle; `idle` = nobody drives it now, so it needs cleaning up later. */
	function release( i, idle ) {

		const d = forget( i ), v = d.vehicle;
		if ( v.controller === d ) { v.controller = null; v.resetControls(); }
		if ( idle || v.owner === 'player' ) self.leave( v );
		return d;

	}

	// ---- trouble -----------------------------------------------------------------------------------------------

	/** The crew jumps out and runs from (x, z). The vehicle stays behind. */
	function abandon( i, v, violent, x = v.x, z = v.z ) {

		const d = release( i, true );
		if ( ! v.driver && d.kind && ! v.destroyed && sight.distSq( v.x, v.z ) < 90 * 90 ) board( d, d.kind, 0 );
		if ( violent ) v.engineOn = false;
		evict( d, v, x, z, violent );

	}

	function evict( d, v, x, z, violent ) {

		for ( let s = 0; s < v.occupants.length; s ++ ) {

			const c = v.occupants[ s ];
			if ( ! c || c.ambientDriver !== d ) continue;
			c.leaveVehicle();
			toPedestrian( c, x, z, violent );

		}

	}

	function toPedestrian( c, x, z, violent ) {

		c.ambientDriver = null;
		game.systems.pedestrians.adopt?.( c, { x, z, knocked: violent } );

	}

	function onJacked( { vehicle, by, driver } ) {

		const d = driver?.ambientDriver;
		if ( ! d ) return;
		const i = drivers.indexOf( d );
		if ( i >= 0 ) { forget( i ); if ( vehicle.controller === d ) vehicle.controller = null; }
		self.leave( vehicle );
		toPedestrian( driver, by.x, by.z, false );
		evict( d, vehicle, by.x, by.z, false );

	}

	function panic( x, z, radius ) {

		if ( drivers.length === 0 ) return;
		for ( let i = drivers.length - 1; i >= 0; i -- ) {

			const d = drivers[ i ], v = d.vehicle, d2 = ( v.x - x ) ** 2 + ( v.z - z ) ** 2;
			if ( d2 > radius * radius ) continue;
			const fresh = d.panic <= 0;
			d.panic = 7 + d.nerve * 6; d.daze = 0;
			if ( ! fresh ) continue;
			if ( d2 < 40 * 40 && game.time > d.hornNext ) d.honk( game.time, 0.3 + d.nerve );
			// drivers right in front of the danger, or stuck in a queue, leave the car
			const ahead = ( x - v.x ) * v.sin + ( z - v.z ) * v.cos > 0;
			if ( v.def.id !== 'veh_patrol' && v.velocity < 4 && d2 < 26 * 26 && ( ( ahead && d.nerve < 0.6 ) || ( d.gap < 4 && d.nerve < 0.8 ) ) ) abandon( i, v, false, x, z );

		}

	}

	function onCollide( { vehicle: v, other, impulse } ) {

		if ( v.owner !== 'traffic' || impulse < 1.6 ) return;
		const d = v.controller;
		if ( ! ( d instanceof Driver ) || d.gone ) return;
		const byPlayer = other?.type === 'vehicle' && other === game.player.vehicle;
		d.daze = Math.max( d.daze, Math.min( 3.5, 0.5 + impulse * 0.3 ) );
		if ( impulse > ( d.scooter ? 5 : byPlayer ? 6.5 : 9 ) && ( d.scooter || d.nerve < 0.6 ) ) {

			const i = drivers.indexOf( d );
			// from inside the physics step: leaving the vehicle is safe, nothing is removed here
			if ( i >= 0 ) abandon( i, v, d.scooter, other?.x ?? v.x, other?.z ?? v.z );

		} else if ( byPlayer && game.time > d.hornNext ) d.honk( game.time, 0.7 );

	}

	// ---- wrecks and left cars ------------------------------------------------------------------------------------

	function dropLeftover( i, remove ) { const { v } = leftovers[ i ]; leftovers[ i ] = leftovers[ leftovers.length - 1 ]; leftovers.pop(); if ( remove ) game.entities.remove( v ); }

	function tidyLeftovers() {

		const mine = game.player.vehicle;
		let keep = 0; // the player's last few cars stay longer
		for ( let i = leftovers.length - 1; i >= 0; i -- ) {

			const l = leftovers[ i ], v = l.v;
			if ( v.removed || ( v.owner !== 'traffic' && v.owner !== 'parked' && v.owner !== 'player' ) ) { dropLeftover( i, false ); continue; }
			if ( v === mine || v.driver ) { l.t = 0; continue; }
			l.t ++;
			const stolen = v.owner === 'player' && ! v.destroyed, d2 = far2( v );
			const patience = leftovers.length > 14 ? 4 : stolen && keep ++ < 3 ? 240 : 20;
			if ( l.t < patience || d2 < ( l.t > 45 && ! stolen ? 14 * 14 : 35 * 35 ) ) continue;
			if ( d2 > 260 * 260 || ! sight.sees( v.x, v.z, v.hz ) ) dropLeftover( i, true );

		}

	}

	return self;

}

const isPatrol = ( d ) => d.vehicle.def.id === 'veh_patrol';
