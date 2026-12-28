/** All six story missions, courier and taxi, played through the debug helpers plus real driving, walking and collecting. */
export const options = { quality: 'low', width: 960, height: 540 };

export async function run( page, h ) {

	const ev = ( fn, arg ) => page.evaluate( fn, arg );
	const state = () => ev( () => { const m = window.__game.systems.missions.active; return m ? { id: m.id, objective: m.objective, target: m.target && { ...m.target }, timeLeft: m.timeLeft } : null; } );
	await h.debug( 'startNewGame', { hour: 17.5 } );
	await ev( () => {

		const g = window.__game, log = window.__log = { start: [], objective: [], end: [], subtitle: [], markers: new Set(), prompts: new Map() };
		for ( const k of [ 'start', 'objective', 'end' ] ) g.events.on( 'mission:' + k, ( p ) => log[ k ].push( { ...p, target: p.target && { ...p.target } } ) );
		g.events.on( 'subtitle', ( s ) => log.subtitle.push( { ...s } ) );
		g.events.on( 'prompt:set', ( p ) => log.prompts.set( p.id, { ...p } ) );
		g.events.on( 'prompt:clear', ( p ) => log.prompts.delete( p.id ) );
		const fx = g.systems.effects, set = fx.setMarker;
		fx.setMarker = ( key, spec ) => { if ( spec ) log.markers.add( key ); else log.markers.delete( key ); return set?.call( fx, key, spec ); };
		// keeps the player alive: these runs test the scripts, not the fighting
		window.__safe = ( on ) => { g.player.character.invulnerable = on; };
		/** Everything a finished mission must have taken away. */
		window.__leaks = () => {

			const out = [], contact = ( e ) => e.type === 'character' && e.invulnerable && e.faction === 'contact';
			for ( const e of [ ...g.entities.vehicles, ...g.entities.characters ] ) if ( ! e.removed && e.owner === 'mission' && ! contact( e ) ) out.push( `${ e.kind ?? e.def.id }#${ e.id }` );
			for ( const k of log.markers ) if ( k === 'mission:target' ) out.push( 'marker ' + k );
			for ( const p of g.systems.pickups.list ) if ( p.kind === 'data' || p.kind === 'case' ) out.push( 'pickup ' + p.kind );
			for ( const p of g.systems.interactions.points.values() ) if ( p.hold && ! p.anywhere ) out.push( 'hold point' ); // (the offer to try again has no place and always exists)
			if ( g.systems.missions.active ) out.push( 'active' );
			if ( g.systems.trace.minimum ) out.push( 'trace minimum ' + g.systems.trace.minimum );
			if ( g.timeScale !== 1 ) out.push( 'timeScale' );
			return out;

		};

	} );

	const noLeaks = async ( what ) => { await h.step( 0.1 ); const l = await ev( () => window.__leaks() ); h.assert( l.length === 0, `${ what } left behind: ${ l.join( ', ' ) }` ); };
	const press = async ( action, hold = 0.05 ) => { await h.debug( 'setInput', { [ action ]: true } ); await h.step( hold ); await h.debug( 'setInput', null ); await h.step( 0.05 ); };
	const cash = () => ev( () => window.__game.profile.cash );
	const safe = ( on = true ) => ev( ( v ) => window.__safe( v ), on );
	/** Steps until fn() is true in the page. */
	const until = async ( fn, seconds, what ) => { for ( let t = 0; t < seconds; t += 0.5 ) { if ( await ev( fn ) ) return t; await h.step( 0.5 ); } h.assert( false, `${ what } within ${ seconds } s (state ${ JSON.stringify( await state() ) })` ); };
	const place = ( x, z ) => ev( ( [ x, z ] ) => { const g = window.__game; if ( g.player.vehicle ) g.player.exit(); g.player.spawn( x, z, g.player.heading, 'teleport' ); }, [ x, z ] );
	const ended = ( id ) => ev( ( q ) => window.__log.end.filter( ( e ) => e.id === q ).pop() ?? null, id );
	const passed = async ( id, before, reward ) => {

		const e = await ended( id ), now = await cash(), s = await ev( ( q ) => window.__game.systems.missions.list().find( ( m ) => m.id === q )?.state, id );
		h.assert( e?.result === 'pass', `${ id } passed (${ JSON.stringify( e ) })` );
		h.assert( now - before >= reward && now - before < reward + 1500, `${ id } reward: ${ before } -> ${ now }` );
		h.assert( s === 'done', `${ id } is ${ s }` );
		await noLeaks( id );
		h.log( `${ id } passed, cash ${ before } -> ${ now }` );

	};

	// ---- world data: what missions are built on ----------------------------------------------------------------

	const spots = await ev( () => {

		const g = window.__game, pl = g.world.city, out = { blocked: [], list: g.systems.missions.list().map( ( m ) => ( { ...m } ) ) };
		for ( const k of [ 'contact', 'courier', 'vendor', 'scrub', 'clinic', 'guardpost' ] ) for ( const p of pl.poisOf( k ) ) if ( ! g.physics.isFree( p.x, p.z, 0.4 ) ) out.blocked.push( p.id );
		for ( const p of g.systems.pickups.list ) if ( p.kind === 'shard' && ! g.physics.isFree( p.x, p.z, 0.4 ) ) out.blocked.push( p.shard );
		return out;

	} );
	h.assert( spots.blocked.length === 0, `points inside something: ${ spots.blocked }` );
	h.assert( spots.list.filter( ( m ) => m.kind === 'story' ).map( ( m ) => m.state ).join() === 'available,locked,locked,locked,locked,locked', 'only the first mission is open' );
	h.assert( await ev( () => window.__game.systems.missions.start( 'm3_seams' ) ) === false, 'locked missions do not start' );

	// ---- 1: through the front door: walk up, press E, ride, deliver ----------------------------------------------

	/** The standing objective of a free player: what the missions module says, what the HUD shows and where the route ends. */
	const lead = () => ev( () => {

		const g = window.__game, M = g.systems.missions, map = g.systems.minimap, vis = ( q ) => [ ...document.querySelectorAll( q ) ].some( ( e ) => e.getClientRects().length && getComputedStyle( e ).visibility !== 'hidden' );
		map.refreshRoute(); const r = map.route, n = r.count;
		return { active: M.active?.id ?? null, next: M.next?.id ?? null, line: vis( '.objective' ) ? document.querySelector( '.obj-text' ).textContent : null, metres: vis( '.objective .distance' ), band: vis( '.band' ), toasts: vis( '.toast' ) ? [ ...document.querySelectorAll( '.toast:not(.off)' ) ].map( ( e ) => e.textContent ) : [],
			kind: map.routeKind, end: n ? [ r.pts[ n * 2 - 2 ], r.pts[ n * 2 - 1 ] ].map( Math.round ) : null };

	} );
	const leadsTo = ( l, m, giver ) => l.active === null && l.next === m.id && l.line === `Gặp ${ giver }` && l.metres && l.kind === 'target' && l.end?.join() === [ m.x, m.z ].map( Math.round ).join();
	const c1 = spots.list[ 0 ];
	await h.step( 0.1 );
	let l = await lead();
	h.assert( leadsTo( l, c1, 'Dì Sáu' ), `a new player is led to the first contact ${ JSON.stringify( l ) }` );
	await place( c1.x + 1, c1.z + 1 );
	await h.step( 1 );
	h.assert( await ev( () => window.__log.prompts.has( 'interact' ) ), 'talk prompt at the contact' );
	await h.step( 1.5 );
	h.assert( await ev( () => window.__log.subtitle.length ) === 1, 'the first contact calls a new player, once' );
	h.assert( await ev( () => window.__game.entities.characters.some( ( c ) => c.faction === 'contact' ) ), 'Dì Sáu is there' );
	await h.shot( `30-${ h.backend }-contact` );
	let money = await cash();
	await press( 'interact' );
	h.assert( ( await state() )?.id === 'm1_last_order', 'E starts the mission' );
	await h.step( 1 );
	l = await lead();
	h.assert( l.next === null && l.active === 'm1_last_order' && l.line && ! l.line.startsWith( 'Gặp' ), `the mission's own objective replaces it ${ JSON.stringify( l ) }` );
	await h.shot( `30-${ h.backend }-m1-scooter` );
	await safe();
	const bike = await ev( () => { const g = window.__game, v = g.entities.vehicles.find( ( q ) => q.owner === 'mission' ), p = v.localToWorld( 1.2, 0, { x: 0, z: 0 } ); g.player.spawn( p.x, p.z, v.heading, 'teleport' ); return { id: v.def.id, free: g.physics.isFree( p.x, p.z, 0.3 ) }; } );
	h.assert( bike.id === 'veh_scooter', 'mission scooter' );
	await h.step( 0.3 );
	await press( 'enter' ); await h.step( 2 );
	let s = await state();
	h.assert( ( await h.player() ).vehicle === 'veh_scooter' && s.timeLeft > 200, `riding, clock runs: ${ JSON.stringify( s ) }` );
	for ( let n = 1; n <= 3; n ++ ) {

		s = await state();
		const ok = await ev( ( t ) => { const g = window.__game; return g.physics.isFree( t.x, t.z, 0.4 ) && ! g.world.city.roadAt( t.x, t.z ); }, s.target );
		h.assert( ok, `door ${ n } is on free pavement` );
		await place( s.target.x + 0.6, s.target.z + 0.6 );
		await h.step( 0.4 );
		if ( n === 2 ) await h.shot( `30-${ h.backend }-m1-door` );
		await press( 'interact' );

	}

	await until( () => ! window.__game.systems.missions.active, 60, 'the call ends' );
	await passed( 'm1_last_order', money, 1200 );
	h.assert( await ev( () => { const o = window.__game.systems.combat.owned; return ! o || o.includes( 'pistol' ); } ), 'pistol received' );

	// first the banner, alone; then the way to the next contact and the news
	const second = spots.list[ 1 ], news = ( q ) => q.toasts.some( ( x ) => x.startsWith( 'Nhiệm vụ mới' ) );
	l = await lead();
	h.assert( l.band && l.line === null && ! news( l ) && l.next === 'm2_tail', `nothing on top of the banner ${ JSON.stringify( l ) }` );
	for ( let k = 0; k < 40 && ( l = await lead() ).band; k ++ ) { h.assert( ! news( l ) && l.line === null, `nothing on top of the banner ${ JSON.stringify( l ) }` ); await h.step( 0.25 ); await page.waitForTimeout( 60 ); }
	await h.step( 0.1 ); l = await lead();
	h.assert( ! l.band && news( l ) && leadsTo( l, second, second.giver || 'Mộc' ), `then the next contact ${ JSON.stringify( l ) }` );
	await h.shot( `30-${ h.backend }-next-contact` );
	// a job takes the line away, a saved game brings it back
	h.assert( await ev( () => window.__game.systems.missions.start( 'courier' ) ), 'a job starts' ); await h.step( 0.1 );
	l = await lead(); h.assert( l.next === null && l.line && ! l.line.startsWith( 'Gặp' ), `a job has the line for itself ${ JSON.stringify( l ) }` );
	await ev( () => window.__game.systems.missions.abort() ); await noLeaks( 'aborted job' );
	h.assert( ( await lead() ).next === 'm2_tail', 'free again' );
	h.assert( ( await ev( () => window.__log.subtitle.length ) ) >= 6, 'dialogue was spoken' );

	// ---- fail, abort, death and restart ---------------------------------------------------------------------------

	await h.debug( 'mission', 'm2_tail' ); await h.step( 0.2 );
	await ev( () => window.__game.systems.missions.abort() );
	h.assert( ( await ended( 'm2_tail' ) )?.reason === 'abort', 'abort fails the mission' );
	await noLeaks( 'abort' );
	h.assert( await ev( () => window.__game.systems.missions.start( 'm2_tail' ) ), 'a failed mission starts again' );
	await safe( false );
	await h.debug( 'missionSkip' ); await h.debug( 'missionSkip' ); await h.step( 0.2 );
	await ev( () => { const c = window.__game.player.character; if ( c.vehicle ) c.leaveVehicle(); c.invulnerable = false; c.armor = 0; c.damage( 1000 ); } );
	await h.step( 0.2 );
	h.assert( ( await ended( 'm2_tail' ) )?.reason === 'wasted', 'death fails the mission' );
	await noLeaks( 'death' );
	await h.step( 5 );
	h.assert( ( await h.player() ).mode === 'foot', 'back on foot after dying' );

	// ---- 2: real chase --------------------------------------------------------------------------------------------

	money = await cash();
	await h.debug( 'mission', 'm2_tail' ); await safe();
	await h.debug( 'missionSkip' );
	h.assert( [ 'veh_hatch', 'veh_sport', 'veh_van' ].includes( ( await h.player() ).vehicle ), 'seated in the car' );
	await h.debug( 'missionSkip' );
	await h.step( 3 );
	const van = await ev( () => { const v = window.__game.entities.vehicles.find( ( q ) => q.owner === 'mission' && q.locked && q.def.id === 'veh_van' ); return { speed: v.velocity, health: v.health }; } );
	h.assert( van.speed > 4, `the van runs (${ van.speed.toFixed( 1 ) } m/s)` );
	await h.shot( `30-${ h.backend }-m2-chase` );
	// a simple chaser: steer at the van, full throttle
	const chase = await ev( () => {

		const g = window.__game, v = g.entities.vehicles.find( ( q ) => q.owner === 'mission' && q.locked && q.def.id === 'veh_van' );
		let t = 0, far = 0, stuck = 0, moved = 0;
		const wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );
		while ( g.systems.missions.active?.objective && ! g.systems.pickups.list.some( ( p ) => p.kind === 'case' ) && t < 150 ) {

			const c = g.player.vehicle;
			if ( ! c ) return { t, lostCar: true };
			if ( c.health < 40 ) c.repair();
			const d = Math.hypot( v.x - c.x, v.z - c.z );
			far = Math.max( far, d );
			const px = v.x, pz = v.z;
			if ( d > 45 || stuck > 2 ) { const b = g.world.city.nearestLane( v.x - Math.sin( v.heading ) * 16, v.z - Math.cos( v.heading ) * 16, { heading: v.heading } ); if ( b ) c.teleport( b.x, b.z, v.heading ); stuck = 0; }
			const turn = wrap( Math.atan2( v.x - c.x, v.z - c.z ) - c.heading );
			g.input.inject( { throttle: 1, steer: Math.max( - 1, Math.min( 1, - turn * 2 ) ) } );
			g.debug.step( 0.1 ); t += 0.1;
			moved += Math.hypot( v.x - px, v.z - pz );
			stuck = c.velocity < 2 ? stuck + 0.1 : 0;

		}

		g.input.inject( null );
		return { t: Math.round( t ), far: Math.round( far ), vanDrove: Math.round( moved ), health: v.health, destroyed: v.destroyed };

	} );
	h.log( `chase ${ JSON.stringify( chase ) }` );
	s = await state();
	h.assert( chase.t < 150 && ! chase.destroyed && chase.vanDrove > 20, 'the van was rammed until it stalled' );
	if ( s ) { // otherwise the car has already rolled over the spool

		await place( s.target.x + 4, s.target.z ); await h.step( 0.4 );
		await h.shot( `30-${ h.backend }-m2-case` );
		if ( await state() ) await place( s.target.x, s.target.z );

	}

	await until( () => ! window.__game.systems.missions.active, 5, 'the case is collected' );
	await passed( 'm2_tail', money, 2500 );

	// ---- 3: yard --------------------------------------------------------------------------------------------------

	money = await cash();
	await h.debug( 'mission', 'm3_seams' ); await safe();
	await h.debug( 'missionSkip' ); await h.step( 0.5 );
	const shards = await ev( () => { const g = window.__game; return { n: g.systems.pickups.list.filter( ( p ) => p.kind === 'data' ).map( ( p ) => ( { x: p.x, z: p.z, free: g.physics.isFree( p.x, p.z, 0.4 ) } ) ), guards: g.entities.characters.filter( ( c ) => c.owner === 'mission' && c.faction !== 'contact' ).length }; } );
	h.assert( shards.n.length === 5 && shards.n.every( ( p ) => p.free ), `five reachable data shards ${ JSON.stringify( shards.n ) }` );
	h.log( `yard guards: ${ shards.guards }` );
	for ( const [ i, p ] of shards.n.entries() ) {

		await place( p.x + 3, p.z ); await safe(); await h.step( 0.2 );
		if ( i === 1 ) await h.shot( `30-${ h.backend }-m3-shard` );
		await place( p.x, p.z ); await h.step( 0.2 );

	}

	s = await state();
	if ( s ) { h.log( `after the shards: ${ s.objective }, trace ${ await ev( () => window.__game.systems.trace.level ) }` ); await h.debug( 'missionSkip' ); }
	await passed( 'm3_seams', money, 4000 );
	h.assert( await ev( () => { const o = window.__game.systems.combat.owned; return ! o || o.includes( 'smg' ); } ), 'SMG received' );

	// ---- 4: relay vans ----------------------------------------------------------------------------------------------

	money = await cash();
	await h.debug( 'mission', 'm4_static' ); await safe();
	await h.debug( 'missionSkip' ); await safe(); await h.step( 0.5 );
	s = await state();
	h.assert( s.timeLeft >= 295, `five minutes on the clock (${ s.timeLeft })` );
	const traced = await ev( () => ( { min: window.__game.systems.trace.minimum, level: window.__game.systems.trace.level } ) );
	h.assert( traced.min === 2 && traced.level >= 2, `trace held at 2 (${ JSON.stringify( traced ) })` );
	const answer = await ev( () => { const g = window.__game, T = g.systems.trace; for ( let k = 0; k < 6; k ++ ) T.report( { kind: 'killGuard' } ); return T.level; } );
	h.assert( answer === 2, `shooting back does not raise a level the mission holds (${ answer })` );
	// one van by hand: walk up, hold E, step back
	await place( s.target.x + 2.2, s.target.z + 2.2 ); await safe(); await h.step( 0.3 );
	await h.shot( `30-${ h.backend }-m4-van` );
	await press( 'interact', 1.9 );
	await ev( () => { const g = window.__game, p = g.player, l = g.world.city.nearestWalkNode( p.x + 25, p.z, 80 ); p.spawn( l.x, l.z, 0, 'teleport' ); } );
	await h.step( 3.6 );
	const burnt = await ev( () => window.__game.systems.missions.active?.objective );
	h.assert( /1\/4/.test( burnt ), `planted charge destroyed one van: ${ burnt }` );
	await h.debug( 'missionSkip' ); await h.step( 0.1 );
	h.assert( await ev( () => { const T = window.__game.systems.trace; T.report( { kind: 'killGuard' } ); T.report( { kind: 'explosion' } ); return T.level; } ) <= 1, 'the getaway after the last van starts at level 1, whatever still blows up' );
	s = await state();
	if ( s ) { h.assert( await ev( () => ! window.__game.systems.trace.minimum ), 'minimum lifted after the last van' ); await h.debug( 'missionSkip' ); }
	await passed( 'm4_static', money, 6000 );

	// ---- 5: escort ----------------------------------------------------------------------------------------------------

	money = await cash();
	await h.debug( 'mission', 'm5_weavers' ); await safe();
	s = await state();
	h.assert( await ev( ( t ) => { const g = window.__game, b = g.world.city.blockAt( t.x, t.z ); return b?.special === 'lake' && g.physics.isFree( t.x, t.z, 0.4 ); }, s.target ), 'pick-up is on the lake promenade, not in the water' );
	await ev( () => { const g = window.__game, v = g.entities.vehicles.find( ( q ) => q.owner === 'mission' && q.def.kind === 'car' ), t = g.systems.missions.active.target, l = g.world.city.nearestLane( t.x, t.z ); if ( g.player.vehicle ) g.player.exit(); g.systems.traffic.clearArea( l.x, l.z, 25 ); g.player.character.enterVehicle( v, 0 ); v.teleport( l.x, l.z, l.heading ); } );
	await h.step( 1 );
	await h.shot( `30-${ h.backend }-m5-pickup` );
	const boarded = await until( () => window.__game.entities.characters.some( ( c ) => c.kind === 'char_ped_elder' && c.owner === 'mission' && c.vehicle && c.vehicle === window.__game.player.vehicle ), 12, 'Bà Tư gets in' );
	h.log( `Bà Tư got in after ${ boarded } s` );
	await h.step( 0.2 );
	h.assert( await ev( () => window.__game.systems.trace.level >= 4 ), 'trace held at 4' );
	s = await state();
	await ev( ( t ) => { const g = window.__game, l = g.world.city.nearestLane( t.x, t.z ); g.systems.traffic.clearArea( l.x, l.z, 25 ); g.player.vehicle.teleport( l.x, l.z, l.heading ); }, s.target );
	await until( () => ! window.__game.systems.missions.active, 4, 'arrival at the safehouse' );
	await passed( 'm5_weavers', money, 8000 );
	h.assert( await ev( () => window.__game.systems.trace.level === 0 ), 'the safehouse clears the trace' );

	// ---- 6: finale -----------------------------------------------------------------------------------------------------

	money = await cash();
	/** Lock terminals in the collision grid around the tower. */
	const terminals = () => ev( () => { let n = 0; window.__game.physics.statics.query( 0, 0, 40, ( c ) => { if ( c.kind === 'solid' && c.shape === 'circle' ) n ++; } ); return n; } );
	await h.debug( 'mission', 'm6_core' ); await safe(); await h.step( 0.2 );
	h.assert( await terminals() === 3, 'three terminals stand at the tower' );
	h.log( `roadblock cars: ${ await ev( () => window.__game.entities.vehicles.filter( ( v ) => v.owner === 'mission' ).length ) }` );
	await h.debug( 'missionSkip' ); await safe();
	for ( let n = 1; n <= 3; n ++ ) {

		s = await state();
		const p = await ev( ( t ) => { const r = Math.hypot( t.x, t.z ); return { x: t.x + t.x / r * 1.5, z: t.z + t.z / r * 1.5 }; }, s.target );
		await place( p.x, p.z ); await safe(); await h.step( 0.3 );
		await h.debug( 'setInput', { interact: true } ); await h.step( 2 );
		if ( n === 1 ) { const q = await ev( () => window.__log.prompts.get( 'interact' ) ); h.assert( q?.progress > 0.3 && q.progress < 0.7, `hold progress ${ JSON.stringify( q ) }` ); await h.shot( `30-${ h.backend }-m6-terminal` ); }
		await h.step( 2.3 ); await h.debug( 'setInput', null ); await h.step( 0.1 );
		const o = ( await state() ).objective;
		h.assert( n < 3 ? o.includes( `${ n }/3` ) : true, `terminal ${ n } opened: ${ o }` );

	}

	await h.step( 2 );
	await h.shot( `30-${ h.backend }-m6-wave` );
	await until( () => ! window.__game.systems.missions.active, 40, 'the wave passes' );
	await passed( 'm6_core', money, 12000 );
	for ( let k = 0; k < 40 && ( l = await lead() ).band; k ++ ) { await h.step( 0.25 ); await page.waitForTimeout( 60 ); }
	h.assert( l.next === null && l.line === null && l.end === null, `the story is over, nobody waits ${ JSON.stringify( l ) }` );
	h.assert( await ev( () => window.__game.profile.stats.finale === true && ! window.__game.player.character.invulnerable ), 'finale flag set, player mortal again' );
	h.assert( await terminals() === 0, 'terminal colliders removed' );
	h.assert( await ev( () => window.__game.systems.missions.list().filter( ( m ) => m.kind === 'story' ).every( ( m ) => m.state === 'done' ) ), 'story complete' );

	// ---- the clocks run out ----------------------------------------------------------------------------------------------

	for ( const [ id, skips ] of [ [ 'm1_last_order', 1 ], [ 'm4_static', 1 ] ] ) {

		await h.debug( 'mission', id ); await safe();
		for ( let k = 0; k < skips; k ++ ) await h.debug( 'missionSkip' );
		await h.step( 0.2 );
		await ev( () => window.__game.systems.combat.equip( 'pistol' ) ); // guards arrest whoever stands there with empty hands
		const limit = ( await state() ).timeLeft;
		money = await cash();
		await h.step( limit - 2 );
		h.assert( ( await state() )?.timeLeft < 2.5, `${ id }: still running two seconds before the end` );
		await h.step( 2.5 );
		const e = await ended( id );
		h.assert( await state() === null && e?.result === 'fail' && e.reason === 'time' && e.text, `${ id } fails when its ${ Math.round( limit ) } s are over (${ JSON.stringify( e ) })` );
		h.assert( await cash() === money, `${ id }: no reward for a missed deadline` );
		await noLeaks( `${ id } after its deadline` );
		await safe( false );
		await ev( () => window.__game.systems.trace.clear() );

	}

	// ---- side jobs -------------------------------------------------------------------------------------------------------

	money = await cash();
	await h.debug( 'mission', 'courier' ); await h.debug( 'missionSkip' );
	const limits = [];
	for ( let n = 1; n <= 5; n ++ ) {

		s = await state();
		h.assert( s && s.timeLeft > 20, `drop ${ n } has a clock: ${ JSON.stringify( s ) }` );
		limits.push( Math.round( s.timeLeft ) );
		await ev( ( t ) => { const g = window.__game, l = g.world.city.nearestLane( t.x, t.z ); g.player.vehicle.teleport( l.x, l.z, l.heading ); }, s.target );
		await h.step( 0.2 );

	}

	h.assert( ( await ended( 'courier' ) )?.result === 'pass', 'courier chain finished' );
	const earned = await cash() - money;
	h.assert( earned > 400, `courier pay ${ earned }` );
	h.log( `courier: limits ${ limits } s, earned ${ earned }` );
	await noLeaks( 'courier' );

	money = await cash();
	await h.debug( 'mission', 'taxi' ); await h.step( 0.2 );
	s = await state();
	await ev( ( t ) => { const g = window.__game, l = g.world.city.nearestLane( t.x, t.z ); g.systems.traffic.clearArea( l.x, l.z, 20 ); g.player.vehicle.teleport( l.x, l.z, l.heading ); }, s.target );
	await until( () => window.__game.player.vehicle.occupants.some( ( c, i ) => i > 0 && c ), 12, 'the fare gets in' );
	await h.step( 0.2 );
	s = await state();
	h.assert( s.timeLeft > 30, `fare on board: ${ JSON.stringify( s ) }` );
	await h.shot( `30-${ h.backend }-taxi` );
	await ev( ( t ) => { const g = window.__game, l = g.world.city.nearestLane( t.x, t.z ); g.player.vehicle.teleport( l.x, l.z, l.heading ); }, s.target );
	await h.step( 0.3 );
	h.assert( await cash() > money + 50, 'fare paid' );
	await h.step( 1.5 );
	await press( 'interact' );
	h.assert( ( await ended( 'taxi' ) )?.result === 'pass', 'E ends the shift' );
	await noLeaks( 'taxi' );

	// ---- new game in the middle of a mission ---------------------------------------------------------------------------------

	await h.debug( 'mission', 'm6_core' ); await h.step( 0.3 );
	await h.debug( 'startNewGame', { hour: 12 } ); await h.step( 0.6 );
	await noLeaks( 'new game' );
	const fresh = await ev( () => ( { cash: window.__game.profile.cash, trace: window.__game.systems.trace.level, states: window.__game.systems.missions.list().slice( 0, 2 ).map( ( m ) => m.state ).join() } ) );
	h.assert( await terminals() === 0 && fresh.cash === 500 && fresh.trace === 0 && fresh.states === 'available,locked', `fresh state ${ JSON.stringify( fresh ) }` );
	h.log( JSON.stringify( await h.stats() ) );

}
