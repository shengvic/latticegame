/** Handling of every vehicle, no tunnelling at 60 m/s, breakable props, run-over, death and respawn. */
export async function run( page, h ) {

	await h.debug( 'setAmbient', 0 ); // empty streets: ambient traffic is covered by 10-ambient
	await h.debug( 'startNewGame', { hour: 12 } );

	// every vehicle: accelerate, brake, turn, reverse on the open road
	for ( const id of [ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ] ) {

		const r = await page.evaluate( ( id ) => {

			const g = window.__game, d = g.debug, p = g.world.city.nearestLane( - 552, 330, { heading: Math.PI, max: 60 } ) ?? g.world.city.nearestLane( 76, 330, { heading: Math.PI } );
			d.setInput( null );
			if ( g.player.vehicle ) { const v = g.player.vehicle; g.player.exit(); g.entities.remove( v ); }
			d.teleport( p.x, p.z, p.heading );
			d.spawnVehicle( id, p.x, p.z, p.heading ); d.enterNearestVehicle( 4 );
			const v = g.player.vehicle, out = { id: v.def.id };
			d.step( 0.5 ); out.idle = v.velocity;
			d.setInput( { throttle: 1 } ); d.step( 5 ); out.v5 = v.speed; out.drift5 = Math.abs( v.x - p.x ) < 1.5;
			d.setInput( { brake: 1 } ); let t = 0; while ( v.speed > 0.5 && t < 8 ) { d.step( 0.1 ); t += 0.1; } out.brakeTime = t;
			d.step( 2 ); out.reverse = v.speed;
			d.setInput( { throttle: 1 } ); d.step( 2.5 ); const h0 = v.heading; d.setInput( { throttle: 0.5, steer: 1 } ); d.step( 0.6 ); out.turn = ( v.heading - h0 ); out.slip = v.slip;
			d.setInput( { throttle: 0.6, steer: 1, handbrake: true } ); d.step( 0.8 ); out.driftSlip = v.slip; out.finite = Number.isFinite( v.x + v.z + v.heading );
			return out;

		}, id );
		h.log( id, Object.entries( r ).slice( 1 ).map( ( [ k, v ] ) => `${ k }=${ typeof v === 'number' ? v.toFixed( 2 ) : v }` ).join( ' ' ) );
		h.assert( r.id === id && r.idle < 0.1 && r.v5 > 14 && r.brakeTime < 5 && r.reverse < - 2 && r.turn < - 0.15 && r.finite, `${ id } handling ${ JSON.stringify( r ) }` );

	}

	// 60 m/s into buildings from many directions
	const bad = await page.evaluate( () => {

		const g = window.__game, d = g.debug, out = [];
		d.setInput( null );
		if ( g.player.vehicle ) g.player.exit();
		const houses = g.world.city.buildings.filter( ( _, i ) => i % 60 === 0 );
		for ( const b of houses ) {

			const p = g.world.city.nearestLane( b.x, b.z, { max: 80 } );
			if ( ! p ) continue;
			const v = g.entities.get( d.spawnVehicle( 'veh_sport', p.x, p.z, Math.atan2( b.x - p.x, b.z - p.z ) ) );
			v.vx = Math.sin( v.heading ) * 60; v.vz = Math.cos( v.heading ) * 60; v.wake();
			for ( let k = 0; k < 45; k ++ ) { d.step( 1 / 60 ); let hit = false; g.physics.statics.query( v.x, v.z, 0, ( c ) => { if ( c.kind === 'building' && Math.abs( c.x - v.x ) < c.hx && Math.abs( c.z - v.z ) < c.hz ) hit = true; } ); if ( hit ) { out.push( [ b.x, b.z, v.x, v.z ] ); break; } }
			g.entities.remove( v );

		}

		return { n: houses.length, out };

	} );
	h.log( `rammed ${ bad.n } buildings, inside: ${ bad.out.length }` );
	h.assert( bad.n > 10 && ! bad.out.length, `vehicles ended up inside buildings ${ JSON.stringify( bad.out.slice( 0, 3 ) ) }` );

	// run-over, death, derez, respawn, prop breaking
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, seen = {};
		for ( const e of [ 'vehicle:hitCharacter', 'character:die', 'character:derez', 'player:wasted', 'player:spawn', 'prop:broken' ] ) g.events.on( e, () => { seen[ e ] = ( seen[ e ] ?? 0 ) + 1; } );
		const p = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), fx = Math.sin( p.heading ), fz = Math.cos( p.heading );
		const v = g.entities.get( d.spawnVehicle( 'veh_van', p.x, p.z, p.heading ) );
		const c = d.spawnCharacter( 'char_ped_office', p.x + fx * 14, p.z + fz * 14 );
		v.vx = fx * 22; v.vz = fz * 22; v.wake();
		d.step( 5 );
		const gone = g.entities.get( c ) === null;
		const prop = g.world.city.props.list.find( ( q ) => q.kind === 'prop_bin' );
		const w = g.entities.get( d.spawnVehicle( 'veh_patrol', prop.x - 5, prop.z, Math.PI / 2 ) );
		w.vx = 15; w.wake(); d.step( 1 );
		g.player.character.damage( 9999, null, 'test' ); d.step( 6 );
		return { seen, gone, mode: g.player.mode, health: g.player.character.health };

	} );
	h.log( JSON.stringify( r ) );
	h.assert( r.gone && r.seen[ 'character:die' ] >= 2 && r.seen[ 'player:wasted' ] === 1 && r.seen[ 'player:spawn' ] && r.mode === 'foot' && r.health > 0 && r.seen[ 'prop:broken' ], 'run-over / derez / respawn' );

}
