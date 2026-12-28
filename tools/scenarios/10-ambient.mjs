/** Ambient traffic and pedestrians: long runs in several districts, reactions, streaming of parked cars, cost, looks. */
export const options = { quality: 'medium' };

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 17 } );
	await page.evaluate( () => {

		const g = window.__game;
		// fast stepping: the camera and visuals follow only now and then
		window.__run = ( seconds ) => { const n = Math.round( seconds * 60 ); for ( let k = 0; k < n; k ++ ) { g.fixedStep(); if ( k % 12 === 0 ) g.variableUpdate( 0.2 ); } };
		window.__check = () => {

			const { city } = g.world, T = g.systems.traffic, P = g.systems.pedestrians, bad = [];
			const inWall = ( x, z, m ) => city.buildings.some( ( b ) => Math.abs( x - b.x ) < b.w / 2 - m && Math.abs( z - b.z ) < b.d / 2 - m );
			const inWater = ( x, z ) => city.water.some( ( w ) => w.type === 'circle' ? Math.hypot( x - w.x, z - w.z ) < w.r - 0.5 : Math.abs( x - w.x ) < w.hx - 0.5 && Math.abs( z - w.z ) < w.hz - 0.5 );
			for ( const e of [ ...g.entities.vehicles, ...g.entities.characters ] ) {

				const what = `${ e.owner } ${ e.def?.id ?? e.kind } at ${ e.x.toFixed( 1 ) }, ${ e.z.toFixed( 1 ) }`;
				if ( ! Number.isFinite( e.x + e.z + e.heading + e.vx + e.vz ) ) bad.push( 'NaN ' + what );
				if ( inWall( e.x, e.z, 0.3 ) ) bad.push( 'in a wall: ' + what );
				if ( inWater( e.x, e.z ) ) bad.push( 'in the water: ' + what );
				if ( Math.abs( e.x ) > 590 || Math.abs( e.z ) > 590 ) bad.push( 'beyond the edge: ' + what );

			}

			return { bad, traffic: T.stats, people: P.stats, moving: T.drivers.filter( ( d ) => d.vehicle.velocity > 1 ).length, stuck: T.drivers.filter( ( d ) => Math.max( d.blocked, d.still ) > 30 ).length,
				scooters: T.drivers.filter( ( d ) => d.scooter ).length, riders: T.drivers.filter( ( d ) => d.scooter && d.vehicle.driver ).length };

		};
		// spawn / despawn in plain sight is counted during the whole run
		window.__pops = [];
		const seen = ( k ) => ( { entity: e } ) => {

			if ( g.time < 0.5 || ! window.__watchPops || e.dead || e.ambientDriver || e.vehicle ) return;
			const T = g.systems.traffic, S = T.sight;
			if ( e.type === 'character' && k === 'add' && e.owner === undefined ) return; // not tagged yet
			S.time = - 1;
			if ( S.distSq( e.x, e.z ) < 110 * 110 && S.sees( e.x, e.z, e.type === 'vehicle' ? 1 : 0.4 ) ) window.__pops.push( `${ k } ${ e.owner } ${ e.def?.id ?? e.kind } ${ Math.sqrt( S.distSq( e.x, e.z ) ).toFixed( 0 ) } m` );

		};
		g.events.on( 'entity:add', seen( 'add' ) ); g.events.on( 'entity:remove', seen( 'remove' ) );

	} );

	// ---- long runs -----------------------------------------------------------------------------------------------
	const places = [ [ 'old quarter', - 300, - 300, 17 ], [ 'downtown', 110, 60, 12 ], [ 'residential', - 400, 300, 8 ], [ 'harbour', 400, 330, 12 ] ].slice( 0, process.env.QUICK ? 1 : 4 );
	for ( const [ name, x, z, hour ] of places ) {

		await page.evaluate( ( [ x, z, hour ] ) => { const g = window.__game, n = g.world.city.nearestWalkNode( x, z, 120, ( n ) => n.kind === 'side' ); g.debug.startNewGame( { x: n.x, z: n.z, heading: 0.3, hour } ); g.player.character.invulnerable = true; g.debug.step( 1 ); window.__watchPops = true; }, [ x, z, hour ] );
		// Cars leave the area and new ones need an unseen lane, so the number dips now and then: a single look at the end of the run
		// says nothing. The average over the run (first half minute excepted) has to stay close to the cap.
		// The same holds for the mix: five scooters among 17 vehicles is an unlucky moment, a low average would be a wrong mix.
		const share = [], mix = [];
		for ( let k = 0; k < ( process.env.QUICK ? 2 : 10 ); k ++ ) for ( const [ s, m ] of await page.evaluate( () => { const out = [], T = window.__game.systems.traffic; for ( let i = 0; i < 6; i ++ ) { window.__run( 5 ); out.push( [ T.stats.active / T.stats.target, window.__check().scooters / Math.max( 1, T.stats.active ) ] ); } return out; } ) ) { share.push( s ); mix.push( m ); }
		const scooters = mix.slice( 6 ).reduce( ( a, b ) => a + b, 0 ) / mix.slice( 6 ).length;
		const steady = share.slice( 6 ), average = steady.reduce( ( a, b ) => a + b, 0 ) / steady.length, lowest = Math.min( ...steady );
		const r = await page.evaluate( () => { window.__watchPops = false; return window.__check(); } );
		h.log( name, JSON.stringify( r ), `share of the cap: ${ average.toFixed( 2 ) } on average, ${ lowest.toFixed( 2 ) } at worst; scooters ${ scooters.toFixed( 2 ) }` );
		h.assert( r.bad.length === 0, `${ name }: ${ r.bad.slice( 0, 4 ).join( '; ' ) }` );
		h.assert( average >= 0.85 && lowest >= 0.5 && r.traffic.target > 5, `${ name }: traffic at its cap (${ average.toFixed( 2 ) }, lowest ${ lowest.toFixed( 2 ) })` );
		h.assert( r.people.active >= r.people.target * 0.8 && r.people.target > 4, `${ name }: people at their cap` );
		h.assert( r.moving >= r.traffic.active * 0.3, `${ name }: traffic moves (${ r.moving } of ${ r.traffic.active })` );
		h.assert( r.stuck <= 1, `${ name }: no gridlock` );
		h.assert( scooters >= 0.5, `${ name }: scooters dominate (${ scooters.toFixed( 2 ) })` );

	}

	const pops = await page.evaluate( () => window.__pops );
	h.assert( pops.length === 0, `nothing pops in or out in view: ${ pops.length } ${ pops.slice( 0, 5 ).join( '; ' ) }` );

	// ---- parked cars come back --------------------------------------------------------------------------------------
	const parked = await page.evaluate( () => {

		const g = window.__game, T = g.systems.traffic;
		g.debug.startNewGame( { hour: 15 } ); g.debug.step( 2 );
		// wide enough to hold a handful of cars on the low preset too (2 within 75 m, fewer than the check needs)
		const list = () => T.parkedCars.live.filter( ( r ) => Math.hypot( r.spot.x - x, r.spot.z - z ) < 110 ).map( ( r ) => `${ r.spot.id } ${ r.vehicle.def.id } ${ r.vehicle.color.getHexString() }` ).sort();
		const { x, z } = g.player, before = list();
		g.debug.teleport( 300, 200 ); g.debug.step( 25 );
		const away = list().length;
		g.debug.teleport( x, z ); g.debug.step( 2 );
		return { before, after: list(), away };

	} );
	h.log( `parked near the start: ${ parked.before.length }, while away ${ parked.away }, back ${ parked.after.length }` );
	h.assert( parked.before.length > 2 && parked.before.every( ( s ) => parked.after.includes( s ) ), 'the same parked cars are back' );

	// ---- scooters get through the alleys, also past somebody who stands in the way ----------------------------------------
	const alley = await page.evaluate( () => {

		const g = window.__game, T = g.systems.traffic, a = g.world.city.nearestWalkNode( - 300, - 300, 120 ), inside = new Map(), out = { samples: 0, held: 0, through: 0, longest: 0 };
		g.debug.startNewGame( { x: a.x, z: a.z, heading: 0, hour: 17 } ); g.player.character.invulnerable = true; g.debug.step( 3 );
		for ( let k = 0; k < 600; k ++ ) {

			window.__run( 0.2 );
			for ( const d of T.drivers ) {

				if ( d.lane.cls === 'alley' ) { out.samples ++; if ( d.still > 8 ) out.held ++; out.longest = Math.max( out.longest, d.still ); inside.set( d, true ); } else if ( inside.delete( d ) ) out.through ++;

			}

		}

		return out;

	} );
	h.log( 'alleys', JSON.stringify( alley ) );
	h.assert( alley.through >= 5 && alley.held < alley.samples * 0.1, 'scooters get through the alleys' );

	// ---- the road ahead of a fast driver is not empty --------------------------------------------------------------------
	const ahead = await page.evaluate( () => {

		const g = window.__game, { city } = g.world, T = g.systems.traffic, out = { looks: 0, empty: 0, seen: 0 }, pt = {};
		g.debug.startNewGame( { x: 76, z: 330, hour: 17 } ); g.debug.step( 3 );
		let { lane, s } = city.nearestLane( 76, 330 );
		city.sampleLane( lane, s, pt );
		const v = g.entities.get( g.debug.spawnVehicle( 'veh_sport', pt.x, pt.z, pt.heading ?? 0 ) );
		g.debug.teleport( pt.x + 2, pt.z ); g.player.tryEnter( v ); g.debug.step( 2 );
		// carried along the lanes at 28 m/s: this is about the streets, not about the driving
		for ( let k = 0; k < 60 * 45; k ++ ) {

			s += 28 / 60;
			while ( s > lane.length ) { s -= lane.length; lane = city.lane( lane.next.find( ( i ) => city.lane( i ).turn === 'straight' ) ?? lane.next[ 0 ] ); }
			city.sampleLane( lane, s, pt );
			v.x = pt.x; v.z = pt.z; v.heading = pt.heading; v.vx = Math.sin( v.heading ) * 28; v.vz = Math.cos( v.heading ) * 28; v.health = v.def.health; v.sin = Math.sin( v.heading ); v.cos = Math.cos( v.heading );
			g.fixedStep(); if ( k % 12 === 0 ) g.variableUpdate( 0.2 );
			if ( k < 480 || k % 15 ) continue;
			let n = 0;
			for ( const d of T.drivers ) { const dx = d.vehicle.x - v.x, dz = d.vehicle.z - v.z, along = dx * v.sin + dz * v.cos; if ( along > 10 && along < 130 && Math.abs( dx * v.cos - dz * v.sin ) < 9 ) n ++; }
			out.looks ++; out.seen += n; if ( n === 0 ) out.empty ++;

		}

		return out;

	} );
	h.log( `road ahead at 28 m/s: ${ ( ahead.seen / ahead.looks ).toFixed( 1 ) } vehicles within 130 m, empty ${ ( 100 * ahead.empty / ahead.looks ).toFixed( 0 ) } % of the time` );
	h.assert( ahead.empty < ahead.looks * 0.4, 'the road ahead of a fast driver is not empty' );

	// ---- reactions -------------------------------------------------------------------------------------------------
	const react = await page.evaluate( () => {

		const g = window.__game, T = g.systems.traffic, P = g.systems.pedestrians, out = {};
		g.debug.startNewGame( { x: 110, z: 66, hour: 17 } ); g.player.character.invulnerable = true; g.debug.step( 5 );
		const p = g.player;
		P.alarm( p.x, p.z, 60, 'gunfire' ); g.debug.step( 1 );
		const near = P.people.filter( ( b ) => Math.hypot( b.c.x - p.x, b.c.z - p.z ) < 55 );
		out.near = near.length; out.scared = near.filter( ( b ) => b.fear > 0 || b.state === 'cower' ).length;
		g.events.emit( 'explosion', { x: p.x + 6, y: 0, z: p.z, radius: 6, source: null } );
		out.panicking = T.drivers.filter( ( d ) => d.panic > 0 ).length;
		// jack: seat the player through the public path
		g.debug.step( 30 );
		const d = T.drivers.find( ( q ) => q.vehicle.driver ), v = d.vehicle, driver = v.driver;
		const door = v.localToWorld( v.def.doors[ 0 ].x, 0, { x: 0, z: 0 } );
		v.vx = v.vz = 0; p.spawn( door.x, door.z, v.heading, 'teleport' ); v.controls.throttle = 0;
		d.daze = 9; g.debug.step( 0.1 ); d.daze = 9; p.tryEnter( v ); g.debug.step( 2 );
		out.jacked = p.vehicle === v; out.driverRuns = P.people.some( ( b ) => b.c === driver && b.fear > 0 ); out.managed = T.drivers.includes( d );
		// clearArea
		T.clearArea( p.x, p.z, 80 ); P.clearArea( p.x, p.z, 80 );
		out.left = [ ...T.drivers.map( ( q ) => q.vehicle ), ...P.people.map( ( b ) => b.c ) ].filter( ( e ) => Math.hypot( e.x - p.x, e.z - p.z ) < 80 ).length;
		T.setDensity( 0 ); P.setDensity( 0 ); g.debug.step( 60 );
		out.targets = [ T.stats.target, P.stats.target ]; out.thin = [ T.drivers.length, P.people.length ];
		return out;

	} );
	h.log( JSON.stringify( react ) );
	h.assert( react.near > 3 && react.scared >= react.near * 0.8, 'people are afraid of gunfire' );
	h.assert( react.panicking > 0, 'drivers panic after an explosion' );
	h.assert( react.jacked && react.driverRuns && ! react.managed, 'a jacked driver runs away' );
	h.assert( react.left === 0, 'clearArea empties the place' );
	h.assert( react.targets[ 0 ] === 0 && react.thin[ 0 ] <= 6 && react.thin[ 1 ] <= 8, 'setDensity( 0 ) thins the streets out' );

	// ---- cost at the medium caps --------------------------------------------------------------------------------------
	const cost = await page.evaluate( () => {

		const g = window.__game, T = g.systems.traffic, P = g.systems.pedestrians;
		g.debug.startNewGame( { x: - 300, z: - 262, hour: 17 } ); g.debug.step( 5 );
		let ai = 0, n = 0;
		const time = ( o, name ) => { const f = o[ name ]; o[ name ] = function ( ...a ) { const t = performance.now(); f.apply( this, a ); ai += performance.now() - t; }; return () => { o[ name ] = f; }; };
		const undo = [ time( T, 'fixedUpdate' ), time( P, 'fixedUpdate' ) ];
		if ( T.drivers[ 0 ] ) undo.push( time( Object.getPrototypeOf( T.drivers[ 0 ] ), 'drive' ) );
		if ( P.people[ 0 ] ) undo.push( time( Object.getPrototypeOf( P.people[ 0 ] ), 'look' ) );
		const t0 = performance.now();
		for ( ; n < 1200; n ++ ) g.fixedStep();
		const all = ( performance.now() - t0 ) / n;
		undo.forEach( ( f ) => f() );
		return { aiMs: ai / n, stepMs: all, vehicles: g.entities.vehicles.length, characters: g.entities.characters.length };

	} );
	h.log( JSON.stringify( cost ) );
	h.assert( cost.aiMs < 1, `AI cost ${ cost.aiMs.toFixed( 3 ) } ms per step` );

	// ---- looks -------------------------------------------------------------------------------------------------------
	for ( const [ hour, tag ] of [ [ 16.5, 'day' ], [ 20, 'night' ] ] ) {

		await page.evaluate( ( hour ) => {

			const g = window.__game, { city } = g.world;
			const n = city.net.intersections.filter( ( q ) => q.signal && q.degree === 4 ).sort( ( a, b ) => Math.hypot( a.x - 72, a.z - 165 ) - Math.hypot( b.x - 72, b.z - 165 ) )[ 0 ];
			g.debug.startNewGame( { x: n.x + n.hx + 2, z: n.z + n.hz + 2, hour } );
			g.debug.step( 20 );
			g.debug.view( { eye: [ n.x + n.hx + 7, 4.2, n.z + n.hz + 14 ], target: [ n.x - 2, 0.6, n.z - 6 ] } );

		}, hour );
		await h.shot( `10-junction-${ tag }-${ h.backend }` );
		await page.evaluate( ( hour ) => {

			const g = window.__game, a = g.world.city.net.alleys.find( ( q ) => q.x0 === q.x1 && Math.hypot( q.x0 + 300, q.z0 + 300 ) < 260 );
			g.debug.startNewGame( { x: a.x0 + 0.9, z: a.z0 + 8, heading: 0, hour } );
			g.debug.step( 25 );
			g.debug.view( { eye: [ a.x0 + 0.5, 1.8, a.z0 + 3 ], target: [ a.x0 - 0.2, 1.1, a.z0 + 30 ] } );

		}, hour );
		await h.shot( `10-alley-${ tag }-${ h.backend }` );

	}

	await h.debug( 'view', null );

}
