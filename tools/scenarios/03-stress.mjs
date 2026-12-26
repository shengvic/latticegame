/** 30 vehicles + 40 characters around the player; reports stats and the CPU cost of a simulation step. */
export async function run( page, h ) {

	await h.debug( 'setAmbient', 0 ); // empty streets: ambient traffic is covered by 10-ambient
	await h.debug( 'startNewGame', { hour: 20 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, rng = g.rng, p = g.player;
		const V = [ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ], C = [ 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder', 'char_guard', 'char_weaver' ];
		const cars = [];
		for ( let k = 0; k < 30; k ++ ) {

			const q = g.world.city.randomLanePoint( rng, p.x, p.z, { min: 8, max: 110 } );
			const v = g.entities.get( d.spawnVehicle( V[ k % 6 ], q.x, q.z, q.heading ) );
			v.controller = { drive( w ) { w.controls.throttle = 0.5; w.controls.steer = Math.sin( g.time + k ) * 0.2; } };
			cars.push( v );

		}

		for ( let k = 0; k < 40; k ++ ) {

			const q = g.world.city.randomWalkNode( rng, p.x, p.z, { min: 3, max: 70 } );
			const c = g.entities.get( d.spawnCharacter( C[ k % 6 ], q.x, q.z, 0 ) );
			c.controller = { think( w ) { const a = k + Math.floor( g.time / 2 ); w.setMove( Math.sin( a ), Math.cos( a ), k % 3 ? 1.5 : 5 ); } };

		}

		d.step( 1 );
		const t0 = performance.now(); for ( let k = 0; k < 300; k ++ ) g.fixedStep(); const fixed = ( performance.now() - t0 ) / 300;
		const t1 = performance.now(); for ( let k = 0; k < 100; k ++ ) g.variableUpdate( 1 / 60 ); const variable = ( performance.now() - t1 ) / 100;
		return { fixedMs: fixed.toFixed( 3 ), variableMs: variable.toFixed( 3 ), moving: cars.filter( ( v ) => v.velocity > 1 ).length };

	} );
	h.log( JSON.stringify( r ) );
	await h.shot( `smoke-${ h.backend }-stress` );
	h.log( JSON.stringify( await h.stats() ) );
	h.assert( r.moving > 10, 'controllers drive the vehicles' );
	h.assert( ( await h.stats() ).vehicles >= 36, 'entities alive' );
	await h.debug( 'startNewGame', { hour: 9 } );
	const s = await h.stats();
	// the story contact near the start is spawned by the missions system as soon as a step has run
	s.characters = await page.evaluate( () => window.__game.entities.characters.filter( ( c ) => c.owner !== 'mission' ).length );
	h.assert( s.vehicles <= 6 && s.characters === 1, `new game clears entities (${ s.vehicles } / ${ s.characters })` );

}
