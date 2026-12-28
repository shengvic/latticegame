/** TRACE levels, witnesses, response of the enforcers, cooldown, minimum, busted, wasted, cost per step. */
export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 18 } );
	await page.evaluate( () => {

		const g = window.__game, E = g.systems.enforcers._debug;
		// every enforcer that appears is checked at birth: distance, on screen, inside a building
		g.__births = [];
		// a Weaver may step out in front of the player, but only where a seam was announced in time
		g.__seams = [];
		g.events.on( 'seam:open', ( e ) => g.__seams.push( { x: e.x, z: e.z, at: g.time, seconds: e.seconds } ) );
		g.events.on( 'entity:add', ( { entity: e } ) => queueMicrotask( () => {} ) || ( g.__fresh ??= [] ).push( e ) );
		g.__check = () => { for ( const e of g.__fresh ?? [] ) {

			if ( e.removed || e.owner !== 'enforcer' || e.vehicle ) continue;
			let inside = false; g.physics.statics.query( e.x, e.z, 0, ( c ) => { if ( c.kind === 'building' && Math.abs( c.x - e.x ) < c.hx && Math.abs( c.z - e.z ) < c.hz ) inside = true; } );
			if ( e.kind === 'char_weaver' && g.__seams.some( ( q ) => Math.hypot( q.x - e.x, q.z - e.z ) < 1 && Math.abs( g.time - q.at - q.seconds ) < 0.1 ) && ! inside ) { g.__stepped = ( g.__stepped ?? 0 ) + 1; continue; }
			g.__births.push( { kind: e.kind ?? e.def.id, d: Math.round( Math.hypot( e.x - g.player.x, e.z - g.player.z ) ), seen: E.visible( e.x, e.z, 1.7 ), inside } );

		} g.__fresh = []; };
		g.__run = ( s ) => { for ( let k = 0; k < s * 60; k ++ ) { g.debug.step( 1 / 60 ); g.__check(); } };
		g.__park = ( hx = 76, hz = 330 ) => { const l = g.world.city.nearestLane( hx, hz, { heading: Math.PI } ); const n = g.world.city.nearestWalkNode( l.x, l.z, 60 ); g.debug.teleport( n.x, n.z, 0 ); };

	} );

	// --- crimes need witnesses
	const crime = await page.evaluate( () => {

		const g = window.__game, d = g.debug, T = g.systems.trace, p = g.player, out = {}, seen = [];
		g.events.on( 'crime', ( e ) => seen.push( `${ e.kind }:${ e.severity }:${ e.witnesses > 0 }` ) );
		g.systems.pedestrians.setDensity?.( 0 ); g.systems.traffic.setDensity?.( 0 );
		g.__park(); for ( const c of [ ...g.entities.characters ] ) if ( c !== p.character ) g.entities.remove( c ); for ( const v of [ ...g.entities.vehicles ] ) if ( v.owner === 'traffic' ) g.entities.remove( v );
		d.step( 0.1 );
		const victim = g.entities.get( d.spawnCharacter( 'char_ped_office', p.x + 2, p.z ) );
		victim.damage( 200, p.character, 'bullet' ); out.alone = [ T.level, seen.length ];
		const v2 = g.entities.get( d.spawnCharacter( 'char_ped_office', p.x + 2, p.z ) ); d.spawnCharacter( 'char_ped_elder', p.x + 3, p.z + 2 );
		v2.damage( 5, p.character, 'bullet' ); out.assault = [ T.level, +T.heat.toFixed( 2 ) ];
		v2.damage( 5, p.character, 'bullet' ); out.once = seen.length;
		v2.damage( 200, p.character, 'bullet' ); out.kill = T.level;
		out.seen = seen; T.clear(); out.cleared = T.level;
		T.report( { kind: 'gunfire', x: p.x, z: p.z } ); out.scripted = +T.heat.toFixed( 2 ); T.clear();
		for ( let k = 0; k < 50; k ++ ) g.events.emit( 'prop:broken', { prop: {}, x: p.x, z: p.z, speed: 5, by: p.character } ); out.vandal = T.level; T.clear(); g.systems.enforcers.clear();
		return out;

	} );
	h.log( JSON.stringify( crime ) );
	h.assert( crime.alone[ 0 ] === 0 && crime.alone[ 1 ] === 0, 'no witness, no crime' );
	h.assert( crime.assault[ 0 ] === 0 && crime.assault[ 1 ] === 0.6 && crime.once === 1 && crime.kill === 1 && crime.cleared === 0 && crime.vandal === 1, 'heat table' );

	// --- every level: the response arrives, comes closer and sees the player
	for ( const level of [ 1, 2, 3, 4, 5 ] ) {

		const r = await page.evaluate( ( level ) => {

			const g = window.__game, d = g.debug, E = g.systems.enforcers, p = g.player;
			g.systems.trace.clear(); E.clear(); g.__park(); p.character.health = 100; p.character.invulnerable = true; g.__births = []; g.__stepped = 0;
			d.giveAll(); g.systems.combat.equip( 'pistol' ); // unarmed the guards would simply arrest the player
			d.setTrace( level );
			let first = null, near = 999, seenAt = null, moved = 0;
			for ( let t = 0; t < 34; t += 0.5 ) { g.__run( 0.5 ); for ( const e of E.list ) near = Math.min( near, Math.hypot( e.x - p.x, e.z - p.z ) ); if ( first === null && E.count ) first = t; if ( seenAt === null && g.systems.trace.seen ) seenAt = t; }
			const by = {}; for ( const e of E.list ) { const k = e.kind ?? e.def.id; by[ k ] = ( by[ k ] ?? 0 ) + 1; }
			const t0 = performance.now(); for ( let k = 0; k < 240; k ++ ) { E.fixedUpdate( 1 / 60 ); g.systems.combat.fixedUpdate( 1 / 60 ); g.systems.trace.fixedUpdate( 1 / 60 ); }
			const ms = ( performance.now() - t0 ) / 240;
			const finite = [ ...g.entities.characters, ...g.entities.vehicles ].every( ( e ) => Number.isFinite( e.x + e.z + e.heading + e.vx + e.vz ) );
			p.character.invulnerable = false;
			return { level: g.systems.trace.level, first, seenAt, near: Math.round( near ), by, births: g.__births, stepped: g.__stepped, finite, ms: + ms.toFixed( 3 ) };

		}, level );
		const bad = r.births.filter( ( b ) => b.inside || b.seen || b.d < 50 );
		h.log( `level ${ level }`, JSON.stringify( { ...r, births: r.births.length, bad } ) );
		h.assert( r.level === level && r.first !== null && r.first < 6 && r.near < 22 && r.seenAt !== null, `response at level ${ level }` );
		h.assert( ! bad.length, `spawned in view, too close or inside a building ${ JSON.stringify( bad ) }` );
		h.assert( r.finite && r.ms < 1, `finite, cost ${ r.ms } ms` );
		if ( level >= 4 ) h.assert( r.by.char_weaver >= 1 || r.births.some( ( b ) => b.kind === 'char_weaver' ) || r.stepped > 0, 'weavers appear' );
		if ( level === 4 ) await h.shot( `20-level4-foot-${ h.backend }` );

	}

	// --- hide: cooldown starts, being seen cancels it, it clears the level and the pursuers leave
	const cool = await page.evaluate( () => {

		const g = window.__game, d = g.debug, T = g.systems.trace, E = g.systems.enforcers, p = g.player, out = { ev: [] };
		g.events.on( 'trace:cooldown', ( e ) => out.ev.push( [ e.active, Math.round( e.total ) ] ) );
		T.clear(); E.clear(); g.__park(); d.setTrace( 2 ); g.__run( 12 );
		// far away, nobody around
		const vanish = ( x, z ) => { g.__park( x, z ); g.__run( 0.5 ); E.clear(); };
		vanish( - 300, - 300 ); g.__run( 7 );
		out.active = T.cooldown.active; out.total = T.cooldown.total;
		const guard = E.spawnGuards( p.x + 4, p.z + 1, 1, { hostile: true } )[ 0 ]; guard.heading = Math.atan2( p.x - guard.x, p.z - guard.z ); g.__run( 1 );
		out.cancelled = ! T.cooldown.active && T.seen; p.character.health = 100;
		g.entities.remove( guard ); vanish( 300, 450 ); let t = 0; while ( T.level > 0 && t < 90 ) { p.character.health = 100; g.__run( 1 ); t ++; }
		out.t = t; out.level = T.level; g.__run( 20 ); out.left = E.count;
		T.setMinimum( 3 ); out.min = T.level; T.clear(); out.minClear = T.level; T.setMinimum( 0 ); out.still = T.level; T.clear(); out.zero = T.level; E.clear(); out.cleared = g.entities.characters.filter( ( c ) => c.owner === 'enforcer' && ! c.removed ).length;
		return out;

	} );
	h.log( JSON.stringify( cool ) );
	h.assert( cool.active && cool.total === 34 && cool.cancelled, 'cooldown starts out of sight and stops when seen' );
	h.assert( cool.level === 0 && cool.left === 0, `cooldown clears the level (${ cool.t } s)` );
	h.assert( cool.min === 3 && cool.minClear === 3 && cool.still === 3 && cool.zero === 0 && cool.cleared === 0, 'minimum level' );

	// --- busted, then wasted
	const end = await page.evaluate( () => {

		const g = window.__game, d = g.debug, T = g.systems.trace, E = g.systems.enforcers, p = g.player, out = { ev: [] };
		for ( const n of [ 'player:caught', 'player:wasted' ] ) g.events.on( n, () => out.ev.push( n ) );
		g.events.on( 'player:spawn', ( e ) => out.ev.push( e.reason ) );
		const near = ( kind ) => { const q = g.world.city.nearestPoi( kind, p.x, p.z ); return Math.hypot( q.x - p.x, q.z - p.z ); };
		T.clear(); E.clear(); g.__park(); out.ev.length = 0; p.character.health = 100; g.systems.combat.equip( 'fists' );
		g.profile.cash = 1000; d.setTrace( 1 );
		let t = 0; while ( ! out.ev.includes( 'player:caught' ) && t < 60 ) { g.__run( 0.5 ); t += 0.5; }
		out.bustT = t; out.frozen = ! p.inputEnabled; g.__run( 3.5 );
		out.bust = { cash: g.profile.cash, level: T.level, at: near( 'guardpost' ), input: p.inputEnabled, vulnerable: ! p.character.invulnerable, left: E.count };
		d.giveAll(); g.systems.combat.equip( 'pistol' ); g.profile.cash = 10000; out.ev2 = out.ev.splice( 0 );
		g.__park(); d.setTrace( 5 ); out.ev.length = 0; t = 0; while ( ! p.character.dead && t < 90 ) { g.__run( 0.5 ); t += 0.5; }
		out.killedAfter = t; g.__run( 4.5 );
		out.wasted = { cash: g.profile.cash, level: T.level, at: near( 'clinic' ), health: p.character.health, left: E.count, scale: g.timeScale };
		return out;

	} );
	h.log( JSON.stringify( end ) );
	h.assert( end.ev2.join() === 'player:caught,caught' && end.frozen && end.bust.cash === 900 && end.bust.level === 0 && end.bust.at < 3 && end.bust.input && end.bust.vulnerable && end.bust.left === 0, 'busted flow' );
	h.assert( end.ev.join() === 'player:wasted,wasted' && end.wasted.cash === 9500 && end.wasted.level === 0 && end.wasted.at < 3 && end.wasted.health === 100 && end.wasted.left === 0, 'wasted flow' );

	// --- chase: drive the ring at level 4, patrols must keep up and not hang in walls
	const chase = await page.evaluate( () => {

		const g = window.__game, d = g.debug, E = g.systems.enforcers, p = g.player, S = E._debug.suvs, out = { stuck: 0, near: 0, samples: 0, inside: 0, maxSuv: 0, blocks: 0 };
		g.systems.trace.clear(); E.clear(); g.__births = [];
		const l = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ); d.teleport( l.x, l.z, l.heading );
		d.spawnVehicle( 'veh_hatch', l.x, l.z, l.heading ); d.enterNearestVehicle( 5 );
		const v = p.vehicle, city = g.world.city, pt = { x: 0, z: 0, heading: 0 }; let lane = l.lane, s = l.s, hadBlock = false, still = 0, back = 0;
		// a simple autopilot that follows lanes and turns at random
		v.controller = null; p.inputEnabled = false;
		// This measures driving at level 4: the autopilot sees nobody, so whom it runs over is no choice of a player. When that brings
		// level 5 it is taken back to 4 at once, but only while they see the player, so that it tells them nothing new.
		out.raised = 0; const holdLevel = () => { const T = g.systems.trace; if ( T.level > 4 && T.seen ) { out.raised ++; T.setLevel( 4 ); } };
		// a blast next to the car must not end the run (healing every step cannot stop a single big hit)
		const hits = { n: 0, max: 0 }; v.damage = ( a ) => { hits.n ++; hits.max = Math.max( hits.max, a ); }; out.hits = hits;
		g.__drive = ( secs ) => { for ( let k = 0; k < secs * 60; k ++ ) {

			city.sampleLane( lane, s, pt );
			while ( Math.hypot( pt.x - v.x, pt.z - v.z ) < 9 ) { s += 1; if ( s > lane.length ) { s = 0; lane = city.lane( lane.next[ g.rng.int( 0, lane.next.length - 1 ) ] ); } city.sampleLane( lane, s, pt ); }
			const e = Math.atan2( Math.sin( Math.atan2( pt.x - v.x, pt.z - v.z ) - v.heading ), Math.cos( Math.atan2( pt.x - v.x, pt.z - v.z ) - v.heading ) );
			const want = Math.abs( e ) > 0.25 || lane.kind === 'connector' ? 9 : 19;
			// like any driver it backs out of what it is wedged into: a chase of a car that stands still measures nothing
			still = Math.abs( v.speed ) < 1 ? still + 1 : 0; if ( still > 90 ) { back = 100; still = 0; out.wedged = ( out.wedged ?? 0 ) + 1; }
			d.setInput( null ); p.inputEnabled = true; d.setInput( back -- > 0 ? { throttle: 0, brake: 1, steer: Math.sign( e ) || 1 } : { throttle: v.speed < want ? 1 : 0, brake: v.speed > want + 3 ? 1 : 0, steer: Math.max( - 1, Math.min( 1, - e * 2.2 ) ) } );
			p.character.health = 1000; g.debug.step( 1 / 60 ); g.__check(); holdLevel();

		} };
		d.setTrace( 4 );
		for ( let t = 0; t < 75; t ++ ) {

			g.__drive( 1 );
			const act = S.filter( ( q ) => ! q.fixed && ! q.gone && ! q.leaving );
			out.maxSuv = Math.max( out.maxSuv, act.length );
			if ( E._debug.block && ! hadBlock ) out.blocks ++; hadBlock = !! E._debug.block;
			if ( t > 12 ) { out.samples ++; if ( act.some( ( q ) => q.dist < 45 ) ) out.near ++; // a crew that got out next to a car that stands still has parked, it is not stuck
				if ( act.some( ( q ) => q.fails >= 3 && ! ( q.mode === 'parked' && Math.abs( v.speed ) < 3 ) ) ) out.stuck ++; }
			for ( const q of act ) g.physics.statics.query( q.v.x, q.v.z, 0, ( c ) => { if ( c.kind === 'building' && Math.abs( c.x - q.v.x ) < c.hx && Math.abs( c.z - q.v.z ) < c.hz ) out.inside ++; } );

		}
		out.bad = g.__births.filter( ( b ) => b.inside || ( b.seen && b.d < 220 ) || b.d < 50 ); out.births = g.__births.length; out.level = g.systems.trace.level; out.wrecked = v.destroyed;
		return out;

	} );
	h.log( JSON.stringify( chase ) );
	h.assert( ! chase.wrecked && chase.level === 4, 'the chase lasted to the end' );
	h.assert( chase.near > chase.samples * 0.35 && chase.maxSuv >= 2, 'patrols keep up with a hatchback' );
	h.assert( chase.stuck < chase.samples * 0.2 && ! chase.inside && ! chase.bad.length, `no stuck patrols, clean spawns ${ JSON.stringify( chase.bad ) }` );
	for ( let k = 0; k < 40; k ++ ) if ( await page.evaluate( () => { const g = window.__game; if ( g.systems.enforcers._debug.suvs.some( ( q ) => q.dist < 16 && ! q.fixed ) ) return true; g.__drive( 0.5 ); return false; } ) ) break;
	await h.shot( `20-chase4-${ h.backend }` );
	await page.evaluate( () => { const g = window.__game, c = g.camera; c.yaw += Math.PI; c._orbitTimer = 2; g.debug.step( 1 / 60 ); } );
	await h.shot( `20-chase4-back-${ h.backend }` );


	// --- guards of a mission: killing them in front of witnesses never leads beyond level 2
	const cap = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, T = g.systems.trace, E = g.systems.enforcers;
		d.setInput( null ); if ( p.vehicle ) { const v = p.vehicle; p.exit(); g.entities.remove( v ); }
		T.clear(); E.clear();
		const n = g.world.city.nearestWalkNode( 76, 330, 60 ); d.teleport( n.x, n.z, 0 );
		const list = E.spawnGuards( p.x + Math.sin( p.heading ) * 9, p.z + Math.cos( p.heading ) * 9, 6, { hostile: false } );
		// guards who do not know yet are no witnesses and nobody else is on this street: without this one the check depended on a chance passer-by
		d.spawnCharacter( 'char_ped_elder', p.x + 3, p.z + 2 );
		let max = 0;
		for ( const c of list ) { c.damage( 9999, p.character, 'bullet' ); d.step( 0.05 ); max = Math.max( max, T.level ); }
		const out = { n: list.length, dead: list.filter( ( c ) => c.dead ).length, max };
		T.clear(); E.clear(); return out;

	} );
	h.log( 'mission guards ' + JSON.stringify( cap ) );
	h.assert( cap.n === 6 && cap.dead === 6 && cap.max === 2, 'mission guards bring at most level 2' );

}
