import { EventBus } from '../core/events.js';
import { FIXED_DT } from '../core/config.js';
import { boxBox, boxCircle, circleBox, circleCircle, makeContact } from '../physics/collide.js';

/** At most this many steps, and at most this long (ms): a slow machine starts to play less well rehearsed rather than later. */
const STEPS = 640, PATIENCE = 700;

/**
 * Plays the streets behind the loading screen: three vehicles driven every way there is and a short walk, traffic, pedestrians, crashes. The browser compiles code
 * once it has run often, and throws the result away when it meets a case for the first time; both used to happen in the first seconds of a
 * game. The bodies of the people made here are kept by game.visuals for the game that follows. Nobody hears of it (the event bus is
 * exchanged meanwhile) and nothing of it is left.
 */
/** One body of each sort is kept: compiled code goes to the bin with the last object it was made for. */
const kept = new Set();

export function rehearse( game, patience = PATIENCE ) {

	const { entities, physics, player, camera, input, visuals, render, quality, world: { city } } = game, { traffic, pedestrians } = game.systems;
	const events = game.events, time = game.time, axis = { ...input.axis }, start = performance.now();
	// counters that decide who thinks in which step (the systems reset theirs): with them back, the same seed gives the same streets however far a machine gets here
	const nextId = entities._nextId, tick = physics._tick;
	const ids = [ 'veh_hatch', 'veh_scooter', 'veh_sport' ];
	const kinds = new Set();
	let steps = 0;
	game.events = new EventBus();
	try {

		const l = city.nearestLane( 76, 330, { heading: Math.PI } );
		const c = player.character = entities.spawnCharacter( 'char_player', l, l.heading, { faction: 'player' } );
		c.health = 1e9;
		for ( ; steps < STEPS && performance.now() - start < patience; steps ++ ) {

			if ( steps % 200 === 0 ) { // the next vehicle, back on the road

				const old = player.vehicle, id = ids[ steps / 200 ];
				if ( old ) { c.leaveVehicle( old.x, old.z ); entities.remove( old ); entities.flush(); }
				if ( id ) { const v = entities.spawnVehicle( id, l, l.heading, { owner: 'player' } ); v.damage = () => {}; c.enterVehicle( v, 0 ); }
				if ( steps === 0 ) { traffic.reset(); pedestrians.reset(); }

			}

			const v = player.vehicle, t = steps % 200, a = input.axis;
			a.throttle = t < 110 || t > 170 ? 1 : 0; a.brake = t > 125 && t < 170 ? 1 : 0;
			a.steer = t < 40 ? 0 : t < 60 ? 0.4 : t < 75 ? - 1 : t < 110 ? 1 : 0;
			a.moveY = 1; a.moveX = t < 20 ? 0 : 1; // the walk at the end
			if ( t % 40 === 20 ) upset( game, steps );
			game.time += FIXED_DT;
			player.fixedUpdate( FIXED_DT );
			if ( v?.driver ) v.controls.handbrake = t > 80 && t < 100;
			traffic.fixedUpdate( FIXED_DT ); pedestrians.fixedUpdate( FIXED_DT );
			const { characters, vehicles } = entities;
			for ( let i = 0; i < characters.length; i ++ ) if ( ! characters[ i ].removed ) characters[ i ].fixedUpdate( FIXED_DT );
			entities.flush();
			physics.step( FIXED_DT );
			for ( let i = 0; i < vehicles.length; i ++ ) vehicles[ i ].fixedUpdate( FIXED_DT );
			for ( let i = 0; i < characters.length; i ++ ) characters[ i ].lateFixedUpdate( FIXED_DT );
			entities.flush();
			for ( let i = 0; i < vehicles.length; i ++ ) vehicles[ i ].syncRender( 1 );
			for ( let i = 0; i < characters.length; i ++ ) characters[ i ].syncRender( 1 );
			for ( let i = 0; i < 3; i ++ ) camera.update( FIXED_DT );
			if ( steps % 5 ) continue;
			visuals.begin?.();
			for ( let i = 0; i < characters.length; i ++ ) characters[ i ].updateVisual( FIXED_DT * 5, render.camera, quality.characterDistance );

		}

		collide( game ); drills( game, start + patience * 1.3 );
		for ( const e of [ ...entities.vehicles, ...entities.characters ] ) { const k = `${ e.type } ${ e.owner } ${ Object.keys( e ).length }`; if ( ! kinds.has( k ) ) { kinds.add( k ); kept.add( e ); kept.add( e.controller ); } }

	} catch ( err ) { console.error( 'rehearsal', err ); // the game can do without it
	} finally {

		entities.clear();
		player.reset(); player.style = null; // it listens to the bus of the rehearsal
		traffic.reset(); pedestrians.reset(); physics.reset(); camera.reset();
		Object.assign( input.axis, axis );
		entities._nextId = nextId; physics._tick = tick;
		game.events = events; game.time = time;

	}

	return { steps, ms: performance.now() - start };

}

/** Everything that seldom happens to people and drivers, all over the place. */
function upset( { systems: { traffic, pedestrians }, player: { vehicle: v }, time }, n ) {

	if ( ! v ) return;
	for ( let i = 0; i < traffic.drivers.length; i ++ ) {

		const d = traffic.drivers[ i ];
		switch ( ( i + n / 20 ) % 9 ) {

			case 0: d.panic = 1; break;
			case 1: d.daze = 3; break;
			case 2: d.scare = 0.6; d.duck = true; break;
			case 3: d.honk( time, 0.3 ); break;
			case 4: d.reverse = 0.4; break;
			case 5: d.blocked = 7; break;

		}

	}

	for ( let i = 0; i < pedestrians.people.length; i ++ ) {

		const p = pedestrians.people[ i ];
		switch ( ( i + n / 20 ) % 11 ) {

			case 0: p.scare( v.x, v.z, 1.5, true ); break;
			case 1: p.scare( v.x, v.z, 2, false ); break;
			case 2: p.knock( v.x, v.z, true ); break;
			case 3: p.knock( v.x, v.z, false ); break;
			case 4: p.c.x = v.x + v.sin * 5; p.c.z = v.z + v.cos * 5; break; // in front of the car

		}

	}

}

/** Every state a vehicle can be in, with somebody at the wheel, with a driver of the traffic and with nobody. */
function drills( { entities: { vehicles } }, until ) {

	const at = [ vehicles.find( ( v ) => v.driver && v.controller === null ), vehicles.find( ( v ) => v.controller !== null && v.def.kind === 'scooter' ), vehicles.find( ( v ) => v.controller !== null && v.def.kind !== 'scooter' ), vehicles.find( ( v ) => ! v.driver && ! v.controller ) ].filter( Boolean );
	const quiet = { drive() {} };
	for ( let i = 0; i < 6000 && ( i % 200 !== 0 || performance.now() < until ); i ++ ) {

		const v = at[ i % at.length ], c = v.controls, k = Math.floor( i / at.length ), own = v.controller;
		if ( own !== null ) v.controller = quiet;
		const sp = ( k % 13 ) * 3 - 4;
		if ( k % 5 < 3 ) { v.vx = v.sin * sp - v.cos * ( k % 4 ) * 2; v.vz = v.cos * sp + v.sin * ( k % 4 ) * 2; }
		c.throttle = ( k % 7 - 3 ) / 3; c.brake = k % 11 === 0 ? 0.6 : 0; c.steer = ( k % 9 - 4 ) / 4; c.handbrake = k % 6 === 0;
		v.stun = k % 17 === 0 ? 0.3 : 0; v.drift = k % 10 / 9; v.engineOn = k % 23 !== 0; v.destroyed = k % 29 === 0; v.lightsAuto = k % 31 !== 0;
		if ( k % 19 === 0 ) { v.vx = v.vz = v.yawRate = c.throttle = c.steer = 0; v._still = 1; }
		if ( k % 19 === 1 ) c.throttle = c.steer = 0; // stays asleep
		v.integrate( FIXED_DT ); v.fixedUpdate( FIXED_DT );
		v.controller = own; v.destroyed = false; v.engineOn = true;

	}

}

/** Bodies against bodies in every position. */
function collide( { entities: { vehicles, characters }, physics: { statics } } ) {

	const c = makeContact(), solid = statics.cells.find( ( l ) => l.some( ( s ) => s.shape === 'box' ) && l.some( ( s ) => s.shape === 'circle' ) );
	if ( vehicles.length < 2 || ! characters.length || ! solid ) return;
	const box = solid.find( ( s ) => s.shape === 'box' ), round = solid.find( ( s ) => s.shape === 'circle' ), p = characters[ 0 ];
	for ( let i = 0; i < 4000; i ++ ) {

		const a = vehicles[ i % vehicles.length ], b = vehicles[ ( i + 1 ) % vehicles.length ], s = Math.sin( i ), k = Math.cos( i ), r = 0.5 + ( i % 7 ) * 0.7;
		a.sin = s; a.cos = k;
		a.x = b.x + k * r; a.z = b.z + s * r; boxBox( a, b, c );
		p.x = b.x + s * r; p.z = b.z + k * r; circleBox( p.x, p.z, p.radius, b, c );
		a.x = box.x + s * ( box.hx + r ); a.z = box.z + k * ( box.hz + r ); boxBox( a, box, c );
		a.x = round.x + s * r; a.z = round.z + k * r; boxCircle( a, round.x, round.z, round.r, c );
		circleCircle( round.x + s * r * 0.3, round.z, p.radius, round.x, round.z, round.r, c );

	}

}
