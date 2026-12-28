/** The parts of a fight the player reads: announced Weavers, style that feeds Overclock, the direction of a hit, why the level is what it is. */
export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 18 } );
	await page.evaluate( () => {

		const g = window.__game;
		g.systems.pedestrians.setDensity?.( 0 ); g.systems.traffic.setDensity?.( 0 );
		g.__park = () => { const l = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), n = g.world.city.nearestWalkNode( l.x, l.z, 60 ); g.debug.teleport( n.x, n.z, 0 ); };
		g.__park();

	} );

	// --- level 4: every Weaver steps out of a seam that was announced, in front, on free ground and at a distance
	const seam = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, E = g.systems.enforcers, seams = [], out = { weavers: 0, unannounced: 0 };
		const off = [ g.events.on( 'seam:open', ( e ) => {

			const a = Math.atan2( e.x - p.x, e.z - p.z ) - g.camera.yaw;
			seams.push( { x: e.x, y: e.y, z: e.z, at: g.time, seconds: e.seconds, kind: e.kind, d: Math.hypot( e.x - p.x, e.z - p.z ), off: Math.abs( Math.atan2( Math.sin( a ), Math.cos( a ) ) ), facing: Math.cos( e.heading - Math.atan2( p.x - e.x, p.z - e.z ) ), free: g.physics.isFree( e.x, e.z, 0.5 ), ground: Math.abs( e.y - g.world.city.groundHeight( e.x, e.z ) ) } );

		} ), g.events.on( 'entity:add', ( e ) => {

			const c = e.entity ?? e;
			if ( c.kind !== 'char_weaver' ) return;
			out.weavers ++;
			if ( ! seams.some( ( s ) => Math.hypot( s.x - c.x, s.z - c.z ) < 1 && Math.abs( g.time - s.at - s.seconds ) < 0.1 ) ) out.unannounced ++;

		} ) ];
		d.giveAll(); p.character.invulnerable = true; d.setTrace( 4 );
		for ( let t = 0; t < 30 && out.weavers < 2; t += 0.5 ) d.step( 0.5 );
		for ( const f of off ) if ( typeof f === 'function' ) f();
		p.character.invulnerable = false;
		return { ...out, seams };

	} );
	h.log( JSON.stringify( seam ) );
	h.assert( seam.weavers >= 1 && seam.unannounced === 0, 'weavers arrive through announced seams' );
	h.assert( seam.seams.every( ( s ) => s.d >= 12 && s.d <= 32 && s.off < 1 && s.facing > 0.9 && s.free && s.ground < 0.05 && s.seconds > 1 && s.kind ), `place of the seams ${ JSON.stringify( seam.seams ) }` );

	// --- the HUD says why, and whether they see the player
	const why = await page.evaluate( () => {

		const g = window.__game, T = g.systems.trace, $ = ( q ) => document.querySelector( q ), out = {};
		T.clear(); g.systems.enforcers.clear(); g.__park();
		T.report( { kind: 'explosion', x: g.player.x, z: g.player.z } ); g.debug.step( 0.1 ); window.__game.systems.hud.update( 0.016, 0.016 );
		out.level = T.level; out.reason = T.reason; out.text = $( '.trace-why' ).textContent; out.shown = ! $( '.trace-why' ).classList.contains( 'off' ); out.strip = $( '.strip-head' ).textContent; out.want = g.i18n.t( 'why.explosion' );
		T.clear(); g.debug.step( 0.1 ); g.systems.hud.update( 0.016, 0.016 ); out.gone = $( '.trace-why' ).classList.contains( 'off' );
		return out;

	} );
	h.log( JSON.stringify( why ) );
	h.assert( why.level === 1 && why.reason === 'explosion' && why.shown && why.text === why.want && why.strip.includes( '1' ) && why.gone, 'the HUD says why' );

	// --- style feeds Overclock, a chain pays more, and the callout names it
	const style = await page.evaluate( () => {

		const g = window.__game, A = g.systems.abilities, oc = A.state.overclock, st = A.state.style, p = g.player, out = { chain: [] };
		g.systems.enforcers.clear(); g.debug.step( 6 );
		oc.energy = 0;
		let e = oc.energy;
		for ( const kind of [ 'nearmiss', 'nearmiss', 'nearmiss' ] ) { g.events.emit( 'player:style', { kind, amount: 1, x: p.x, z: p.z } ); out.chain.push( [ st.chain, + ( oc.energy - e ).toFixed( 3 ) ] ); e = oc.energy; }
		g.systems.hud.update( 0.016, 0.016 );
		out.text = document.querySelector( '.style' ).textContent; out.want = g.i18n.t( 'style.nearmiss' ); out.shown = ! document.querySelector( '.style' ).classList.contains( 'off' );
		g.debug.step( 6 ); out.over = st.chain;
		oc.energy = 0.2; g.events.emit( 'player:style', { kind: 'drift', amount: 0.1, x: p.x, z: p.z } ); const small = oc.energy; oc.energy = 0.2; g.debug.step( 6 ); oc.energy = 0.2; g.events.emit( 'player:style', { kind: 'drift', amount: 1, x: p.x, z: p.z } ); out.amount = [ small, oc.energy ];
		for ( let k = 0; k < 40; k ++ ) g.events.emit( 'player:style', { kind: 'air', amount: 1, x: p.x, z: p.z } ); out.max = oc.energy;
		return out;

	} );
	h.log( JSON.stringify( style ) );
	h.assert( style.chain[ 0 ][ 1 ] > 0.03 && style.chain[ 2 ][ 0 ] === 3 && style.chain[ 2 ][ 1 ] > style.chain[ 0 ][ 1 ] && style.over === 0, 'style feeds Overclock and chains' );
	h.assert( style.amount[ 1 ] > style.amount[ 0 ] && style.amount[ 0 ] > 0.2 && style.max === 1, 'by its amount, up to a full clock' );
	h.assert( style.shown && style.text.startsWith( style.want ), 'the callout names it' );

	// --- a dash that lets a thread burn past comes back at once; one that had nothing to dodge does not; a takedown shortens it
	const dodge = await page.evaluate( () => {

		const g = window.__game, d = g.debug, A = g.systems.abilities.state, p = g.player, c = p.character, out = {};
		const dash = () => { A.dash.cooldown = 0; d.step( 0.1 ); d.setInput( { dash: true } ); d.step( 1 / 60 ); d.setInput( null ); d.step( 0.05 ); };
		const thread = ( off ) => { const foe = g.entities.get( d.spawnCharacter( 'char_guard', c.x + 9 + off, c.z + 9 ) ), from = { x: c.x + off - 9, y: 1.3, z: c.z }, to = { x: c.x + off - 9, y: 1.3, z: c.z + 18 }; if ( off ) from.x = to.x = c.x + 20; else { from.x = c.x - 9; to.x = c.x + 9; from.z = to.z = c.z; } g.events.emit( 'weapon:fire', { shooter: foe, weapon: 'thread', from, to, hit: null, pellet: 0, head: false } ); g.entities.remove( foe ); };
		g.__park(); d.step( 5 ); A.overclock.energy = 0;
		dash(); out.used = A.dash.cooldown; thread( 1 ); out.far = [ A.dash.cooldown, A.style.n ]; const n = A.style.n;
		thread( 0 ); out.near = [ A.dash.cooldown, A.style.n - n, A.style.kind ];
		d.step( 5 ); dash(); const before = A.dash.cooldown, g1 = g.systems.enforcers.spawnGuards( c.x + 8, c.z, 1, { hostile: false } )[ 0 ];
		g1.damage( 9999, c, 'bullet' ); out.kill = [ before - A.dash.cooldown, A.style.kind ];
		g.systems.trace.clear(); g.systems.enforcers.clear(); return out;

	} );
	h.log( JSON.stringify( dodge ) );
	h.assert( dodge.used > 3 && dodge.far[ 0 ] > 3 && dodge.near[ 0 ] === 0 && dodge.near[ 1 ] === 1 && dodge.near[ 2 ] === 'dodge' && Math.abs( dodge.kill[ 0 ] - 1.5 ) < 0.1 && dodge.kill[ 1 ] === 'kill', 'what dodges and takedowns give back' );

	// --- the arc points at the attacker, and keeps doing so while the view turns
	const dir = await page.evaluate( () => {

		const g = window.__game, c = g.player.character, out = [];
		g.debug.step( 2 );
		for ( const [ rel, turn ] of [ [ 0, 0 ], [ Math.PI / 2, 0 ], [ Math.PI, 0 ], [ - Math.PI / 2, 0 ], [ 0, Math.PI / 2 ] ] ) {

			c.health = 100; c.armor = 0;
			const world = g.camera.yaw + rel, foe = g.entities.get( g.debug.spawnCharacter( 'char_guard', c.x + Math.sin( world ) * 9, c.z + Math.cos( world ) * 9 ) );
			c.damage( 5, foe, 'bullet' );
			g.camera.yaw += turn; g.systems.hud.update( 0.016, 0.016 );
			// the arc sits at the top of its box: turned by its angle it lies towards the attacker. +heading is to the left of the screen.
			const arc = [ ...document.querySelectorAll( '.hurt' ) ].at( - 1 ), on = [ ...document.querySelectorAll( '.hurt' ) ].filter( ( e ) => e.style.transform ).map( ( e ) => Number( /rotate\((-?[\d.]+)/.exec( e.style.transform )[ 1 ] ) );
			const want = - ( rel - turn );
			out.push( { want: + want.toFixed( 2 ), found: on.some( ( a ) => Math.cos( a - want ) > 0.98 ), arc: !! arc } );
			g.camera.yaw -= turn; g.entities.remove( foe ); for ( let k = 0; k < 90; k ++ ) g.systems.hud.update( 0.016, 0.016 );

		}

		c.health = 100;
		return out;

	} );
	h.log( JSON.stringify( dir ) );
	h.assert( dir.every( ( q ) => q.found ), 'the damage arc points at the attacker' );

	// --- a lost mission goes on where it was: one van burnt, dead, held E next to the food stall, three vans left
	const again = await page.evaluate( () => {

		const g = window.__game, d = g.debug, M = g.systems.missions, out = {};
		d.setInput( null ); g.systems.trace.clear(); g.systems.enforcers.clear();
		const vans = () => g.entities.vehicles.filter( ( v ) => v.owner === 'mission' && v.locked && ! v.destroyed && ! v.removed && v.def.id === 'veh_van' ).length;
		const die = () => { const c = g.player.character; c.invulnerable = false; c.armor = 0; c.damage( 9999, null, 'debug' ); d.step( 6 ); };
		const holdE = ( s ) => { d.setInput( { interact: true } ); d.step( s ); d.setInput( null ); d.step( 0.4 ); };
		d.mission( 'm4_static' ); d.missionSkip(); d.step( 0.5 );
		out.before = vans(); const v = g.entities.vehicles.find( ( q ) => q.owner === 'mission' && q.locked && q.def.id === 'veh_van' );
		v.damage( 1e5, null, 'debug' ); d.step( 0.5 ); out.after = vans();
		die(); out.failed = M.active === null; out.prompt = g.systems.interactions.current?.text?.() ?? '';
		holdE( 0.8 ); out.active = M.active?.id ?? null; out.vans = vans(); out.health = g.player.character.health; out.armor = g.player.character.armor; out.leftOver = g.systems.trace.level; // (2: what the mission itself holds next to a van)
		M.abort(); d.step( 0.5 ); d.mission( 'm4_static' ); d.step( 0.5 ); out.fresh = vans(); M.abort(); d.step( 0.5 ); out.closed = g.debug.missionRetry() === false;
		return out;

	} );
	h.log( JSON.stringify( again ) );
	h.assert( again.before === 4 && again.after === 3 && again.failed && again.prompt.length > 5, 'the offer to try again' );
	h.assert( again.active === 'm4_static' && again.vans === 3 && again.health === 100 && again.armor >= 50 && again.leftOver <= 2, 'goes on at the checkpoint' );
	h.assert( again.fresh === 4 && again.closed, 'cancelling forgets the checkpoint' );
	// --- the finale: a try from a checkpoint starts near the next terminal, in peace; its crew beaten, the pursuit unravels for a while
	const finale = await page.evaluate( () => {

		const g = window.__game, d = g.debug, M = g.systems.missions, E = g.systems.enforcers, out = {};
		// whoever is on foot, or in a car that is not on its way out (a crew driving off is still in the list until it is far enough)
		const hunters = () => E._debug.P.units.filter( ( u ) => ! u.scripted && ! u.gone && ! ( u.riding && E._debug.suvs.some( ( s ) => s.leaving && s.v === u.c.vehicle ) ) ).length;
		g.systems.trace.clear(); E.clear(); g.player.character.armor = 0;
		d.mission( 'm6_core' ); d.step( 0.5 ); d.missionSkip(); d.step( 0.5 ); d.missionSkip(); d.step( 0.5 ); out.at = M.active.objective;
		{ const c = g.player.character; c.invulnerable = false; c.damage( 9999, null, 'debug' ); d.step( 6 ); }
		out.again = d.missionRetry(); d.step( 0.5 ); out.same = M.active?.objective === out.at;
		const p = g.player, c = p.character, t = M.active.target; c.invulnerable = true; out.way = Math.round( Math.hypot( t.x - p.x, t.z - p.z ) );
		let most = 0; for ( let k = 0; k < 24; k ++ ) { d.step( 0.5 ); most = Math.max( most, hunters() ); } out.quiet = most;
		d.step( 25 ); out.back = hunters() + E._debug.suvs.length;
		const crew = g.entities.characters.filter( ( q ) => q.missionGuard && ! q.dead && ! q.removed ); out.crew = crew.length;
		for ( const q of crew ) q.damage( 9999, c, 'bullet' ); d.step( 2 ); most = 0; for ( let k = 0; k < 24; k ++ ) { d.step( 0.5 ); most = Math.max( most, hunters() ); } out.lull = most;
		c.invulnerable = false; M.abort(); d.step( 0.5 ); g.systems.trace.clear(); E.clear(); return out;

	} );
	h.log( JSON.stringify( finale ) );
	h.assert( finale.again && finale.same && finale.way < 60, 'the finale goes on near the next terminal' );
	h.assert( finale.quiet === 0 && finale.back > 0 && finale.crew > 0 && finale.lull === 0, 'quiet after a retry and after the crew is beaten' );

}
