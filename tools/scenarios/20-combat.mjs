/** Weapons, damage, explosions, save data and abilities. */
export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 17 } );

	// --- every gun against a civilian and a guard, through real input and the aim camera
	const guns = await page.evaluate( () => {

		const g = window.__game, d = g.debug, combat = g.systems.combat, p = g.player, out = {}, ev = { fire: [], reload: 0, weapon: [] };
		g.events.on( 'weapon:fire', ( e ) => ev.fire.push( { w: e.weapon, pellet: e.pellet, kind: e.hit?.kind ?? null, id: e.hit?.entity?.id ?? 0, by: e.shooter.id, finite: [ e.from.x, e.from.y, e.from.z, e.to.x, e.to.y, e.to.z ].every( Number.isFinite ), d: Math.hypot( e.from.x - e.shooter.x, e.from.z - e.shooter.z ) } ) );
		g.events.on( 'weapon:reload', () => ev.reload ++ );
		g.events.on( 'player:weapon', ( e ) => ev.weapon.push( e.id ) );
		// a quiet stretch of road, looking along it
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } );
		d.teleport( lane.x, lane.z, lane.heading );
		out.start = { weapon: combat.weapon, ammo: combat.ammo, owned: [ ...combat.owned ] };
		out.refused = combat.equip( 'smg' ) === false && combat.weapon === 'fists';
		combat.give( 'pistol', 36 );
		out.given = { owned: [ ...combat.owned ] };
		d.giveAll();
		out.owned = [ ...combat.owned ];
		const fx = Math.sin( lane.heading ), fz = Math.cos( lane.heading );
		const press = ( key, extra = {} ) => { d.setInput( { ...extra, [ key ]: true } ); d.step( 1 / 60 ); d.setInput( extra ); };
		const camTo = ( x, y, z ) => { const c = g.render.camera.position; g.camera.yaw = Math.atan2( x - c.x, z - c.z ); g.camera.pitch = Math.atan2( y - c.y, Math.hypot( x - c.x, z - c.z ) ); };
		for ( const [ i, id ] of [ 'pistol', 'smg', 'shotgun' ].entries() ) {

			g.systems.trace.clear(); g.systems.enforcers.clear();
			d.teleport( lane.x, lane.z, lane.heading );
			press( `weapon${ i + 2 }` ); d.setInput( { aim: true } ); d.step( 0.7 );
			const dist = id === 'shotgun' ? 7 : 18, c = g.entities.get( d.spawnCharacter( 'char_ped_office', p.x + fx * dist, p.z + fz * dist ) );
			const n0 = ev.fire.length, clip0 = combat.ammo.clip;
			let t = 0, aimed = p.character.aiming, model = p.character.visual.attached.length;
			while ( ! c.dead && t < 6 ) { camTo( c.x, c.y + 1.2, c.z ); if ( id === 'smg' ) { d.setInput( { aim: true, attack: true } ); d.step( 1 / 60 ); t += 1 / 60; } else { press( 'attack', { aim: true } ); d.step( 0.1 ); t += 0.12; } }
			d.setInput( null );
			const shots = ev.fire.slice( n0 ).filter( ( e ) => e.by === p.character.id );
			out[ id ] = { killed: c.dead, t: + t.toFixed( 2 ), shots: shots.length, pellets: Math.max( ...shots.map( ( s ) => s.pellet ) ) + 1, hits: shots.filter( ( s ) => s.id === c.id ).length, muzzle: + Math.max( ...shots.map( ( s ) => s.d ) ).toFixed( 2 ), finite: shots.every( ( s ) => s.finite ), aimed, model, used: clip0 - combat.ammo.clip };
			d.step( 4 );
			out[ id ].derezzed = c.removed;

		}

		// empty the pistol: automatic reload, R reloads, reserve goes down
		combat.equip( 'pistol' ); d.step( 0.5 );
		combat.serialize(); const r0 = combat.ammo.reserve, k0 = ev.reload;
		for ( let k = 0; k < 14; k ++ ) { press( 'attack' ); d.step( 0.26 ); }
		d.step( 1.6 );
		out.auto = { reloads: ev.reload - k0, clip: combat.ammo.clip, spent: r0 - combat.ammo.reserve };
		press( 'attack' ); d.step( 0.4 ); press( 'reload' ); const during = combat.reloading; d.step( 1.4 );
		out.manual = { during, clip: combat.ammo.clip };
		press( 'weaponNext' ); out.next = combat.weapon; press( 'weaponPrev' ); out.prev = combat.weapon;
		press( 'weapon1' ); out.fists = combat.weapon; out.fistsAmmo = combat.ammo;

		// fists: lunge, cone, damage; nobody behind gets hurt
		d.step( 0.5 ); g.systems.trace.clear(); g.systems.enforcers.clear();
		d.teleport( lane.x, lane.z, lane.heading );
		const a = g.entities.get( d.spawnCharacter( 'char_ped_student', p.x + fx * 1.9, p.z + fz * 1.9 ) ), b = g.entities.get( d.spawnCharacter( 'char_ped_elder', p.x - fx * 1.2, p.z - fz * 1.2 ) );
		press( 'attack' ); d.step( 0.4 );
		out.punch = { front: a.health, back: b.health };
		let k = 0; while ( ! a.dead && k ++ < 12 ) { press( 'attack' ); d.step( 0.5 ); }
		out.punch.dead = a.dead; out.punch.n = k;

		// save data
		const data = JSON.parse( JSON.stringify( combat.serialize() ) );
		combat.reset(); out.reset = [ combat.weapon, combat.owned.length ];
		combat.restore( data ); out.restored = [ combat.weapon, ...combat.owned ]; combat.restore( { owned: { bogus: {}, pistol: { clip: 999, reserve: - 4 } } } ); out.sane = combat.serialize();
		return out;

	} );
	h.log( JSON.stringify( guns ) );
	h.assert( guns.start.weapon === 'fists' && guns.start.ammo === null && guns.refused, 'starts with fists, cannot equip what is not owned' );
	h.assert( guns.given.owned.join() === 'fists,pistol' && guns.owned.join() === 'fists,pistol,smg,shotgun', 'owned in slot order' );
	for ( const id of [ 'pistol', 'smg', 'shotgun' ] ) { const r = guns[ id ]; h.assert( r.killed && r.derezzed && r.finite && r.aimed && r.model === 1 && r.muzzle > 0.2 && r.muzzle < 1.6 && r.pellets === ( id === 'shotgun' ? 8 : 1 ), `${ id } ${ JSON.stringify( r ) }` ); }
	h.assert( guns.auto.reloads >= 1 && guns.auto.clip > 0 && guns.auto.spent === 12, 'automatic reload' );
	h.assert( guns.manual.during > 0 && guns.manual.clip === 12, 'manual reload' );
	h.assert( guns.next === 'smg' && guns.prev === 'pistol' && guns.fists === 'fists' && guns.fistsAmmo === null, 'weapon switching' );
	h.assert( guns.punch.front < 100 && guns.punch.back === 100 && guns.punch.dead, `fists ${ JSON.stringify( guns.punch ) }` );
	h.assert( guns.reset[ 0 ] === 'fists' && guns.reset[ 1 ] === 1 && guns.restored.length === 5 && guns.sane.owned.pistol.clip === 12 && guns.sane.owned.pistol.reserve === 0, 'serialize / restore' );

	// --- vehicles: bullets, burn, explosion, radial damage, chain, props
	const cars = await page.evaluate( () => {

		const g = window.__game, d = g.debug, combat = g.systems.combat, p = g.player, out = { explosions: 0 };
		g.events.on( 'explosion', () => out.explosions ++ );
		g.systems.trace.clear(); g.systems.enforcers.clear();
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), fx = Math.sin( lane.heading ), fz = Math.cos( lane.heading );
		// Empty streets for this part: in about 1 run in 10 a scooter stood within 5 m of the target (parked there, or left
		// by a rider who had just driven up), went up with it, was thrown some 10 m and exploded in turn: a third explosion,
		// once right beside the far bystander. That is a chain reaction, which works, and not what this part measures.
		d.setAmbient( 0 ); d.step( 0.1 );
		d.teleport( lane.x, lane.z, lane.heading ); d.giveAll(); combat.equip( 'smg' );
		const v = g.entities.get( d.spawnVehicle( 'veh_hatch', p.x + fx * 16, p.z + fz * 16, 0 ) );
		const near = g.entities.get( d.spawnCharacter( 'char_ped_vendor', v.x + 3.4, v.z ) ), far = g.entities.get( d.spawnCharacter( 'char_ped_vendor', v.x + fx * 14, v.z + fz * 14 ) );
		near.controller = far.controller = null;
		out.farBy = {}; g.events.on( 'character:damage', ( e ) => { if ( e.character === far ) out.farBy[ e.kind ] = ( out.farBy[ e.kind ] ?? 0 ) + e.amount; } );
		d.setInput( { aim: true } ); d.step( 0.6 );
		let t = 0; while ( ! v.destroyed && t < 25 ) { const c = g.render.camera.position; g.camera.yaw = Math.atan2( v.x - c.x, v.z - c.z ); g.camera.pitch = Math.atan2( 0.8 - c.y, Math.hypot( v.x - c.x, v.z - c.z ) ); d.setInput( { aim: true, attack: true } ); d.step( 1 / 30 ); t += 1 / 30; }
		d.setInput( null );
		out.t = t; out.before = out.explosions; out.nearBefore = near.dead;
		d.step( 3.2 );
		out.after = out.explosions; out.near = near.dead; out.far = far.health;
		// driver-less check of the direct call
		const w = g.entities.get( d.spawnVehicle( 'veh_van', p.x - fx * 20, p.z - fz * 20, 0 ) ), x0 = w.x, z0 = w.z;
		combat.explode( w.x + 2.5, 0.6, w.z, 6, 90, null ); d.step( 0.5 );
		out.van = { health: w.health, moved: Math.hypot( w.x - x0, w.z - z0 ) };
		// the player burns with his own car if he stays in
		g.systems.trace.clear(); g.systems.enforcers.clear(); d.step( 0.1 );
		d.setAmbient( 1 );
		return out;

	} );
	h.log( JSON.stringify( cars ) );
	h.assert( cars.t < 25 && cars.before === 0 && cars.after === 1 && cars.near && cars.far > 60, 'vehicle destroyed -> burn -> one explosion with radial damage' );
	h.assert( cars.van.health < 150 && cars.van.moved > 0.2, 'explosion pushes and damages vehicles' );

	// --- shooting from a scooter
	const seat = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player; let n = 0; const off = g.events.on( 'weapon:fire', ( e ) => { if ( e.shooter === p.character ) n ++; } );
		// The player has just spent half a minute standing in a traffic lane: without this a passing car can have killed them,
		// and a dead player takes no seat (p.vehicle stays null and the clean-up below throws).
		d.setAmbient( 0 ); d.step( 0.1 ); p.character.health = 100;
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } );
		d.teleport( lane.x, lane.z, lane.heading ); d.spawnVehicle( 'veh_scooter', p.x + 1, p.z, lane.heading ); d.enterNearestVehicle( 4 );
		g.systems.combat.equip( 'smg' ); d.step( 0.4 ); d.setInput( { attack: true, throttle: 1 } ); d.step( 0.6 ); d.setInput( null ); d.step( 1 ); off();
		const out = { n, mode: p.mode }; const v = p.vehicle; if ( v ) { p.exit(); g.entities.remove( v ); } out.dead = p.character.dead; d.setAmbient( 1 ); return out;

	} );
	h.log( JSON.stringify( seat ) );
	h.assert( seat.n >= 3 && seat.mode === 'driving', 'smg from the scooter' );

	// --- abilities
	const ab = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, A = g.systems.abilities, out = {}, ev = [];
		for ( const n of [ 'ability:start', 'ability:end' ] ) g.events.on( n, ( e ) => ev.push( `${ n.slice( 8 ) }:${ e.id }:${ Number.isFinite( e.x + e.y + e.z ) }` ) );
		const press = ( key, extra = {} ) => { d.setInput( { ...extra, [ key ]: true } ); d.step( 1 / 60 ); d.setInput( extra ); };
		g.systems.trace.clear(); g.systems.enforcers.clear(); g.systems.traffic.clearArea?.( 76, 330, 60 );
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } );
		d.teleport( lane.x, lane.z, lane.heading ); d.step( 0.2 );
		let x = p.x, z = p.z; press( 'dash' ); out.shield = p.character.invulnerable; d.step( 0.3 );
		out.open = Math.hypot( p.x - x, p.z - z ); out.unshield = ! p.character.invulnerable && ! p.character.noCollide; out.cooldown = A.state.dash.cooldown;
		x = p.x; z = p.z; press( 'dash' ); d.step( 0.3 ); out.again = Math.hypot( p.x - x, p.z - z );
		// into house fronts from the pavement, all over the city
		out.walls = { n: 0, inside: 0, max: 0 };
		for ( const b of g.world.city.buildings.filter( ( _, i ) => i % 70 === 0 ) ) {

			const n = g.world.city.nearestWalkNode( b.x, b.z, 60 ); if ( ! n ) continue;
			const tx = Math.max( b.x - b.w / 2, Math.min( b.x + b.w / 2, n.x ) ), tz = Math.max( b.z - b.d / 2, Math.min( b.z + b.d / 2, n.z ) );
			d.teleport( n.x, n.z, Math.atan2( tx - n.x, tz - n.z ) ); A.state.dash.cooldown = 0; d.step( 0.05 );
			press( 'dash' ); d.step( 0.25 ); out.walls.n ++;
			let inside = false; g.physics.statics.query( p.x, p.z, 0, ( c ) => { if ( c.kind === 'building' && Math.abs( c.x - p.x ) < c.hx && Math.abs( c.z - p.z ) < c.hz ) inside = true; } );
			if ( inside || Math.hypot( n.x - tx, n.z - tz ) > 0.3 && Math.sign( p.x - tx ) === - Math.sign( n.x - tx ) && Math.abs( n.x - tx ) > 0.5 && Math.abs( p.z - n.z ) < 0.3 ) out.walls.inside ++;

		}

		// overclock; whatever hits the player meanwhile (traffic!) is recorded, it would end the ability
		out.hurt = []; const offHurt = g.events.on( 'character:damage', ( e ) => { if ( e.character === p.character && e.kind !== 'test' ) out.hurt.push( `${ e.kind }:${ Math.round( e.amount ) }:${ e.source?.owner ?? e.source?.kind ?? '-' }` ); } );
		g.systems.traffic.clearArea?.( lane.x, lane.z, 150 );
		d.teleport( lane.x, lane.z, lane.heading ); d.step( 0.1 );
		x = p.x; z = p.z; d.setInput( { forward: true } ); d.step( 0.8 ); const v1 = p.speed;
		press( 'overclock', { forward: true } ); out.scale = g.timeScale; out.active = A.state.overclock.active; d.step( 0.7 );
		out.speedReal = p.speed * g.timeScale / v1; out.energy = A.state.overclock.energy; // 0.7 s simulated = 2 s real
		g.pause(); out.pausedScale = g.timeScale; g.resume(); out.resumedScale = g.timeScale;
		d.step( 1.4 ); out.empty = { scale: g.timeScale, active: A.state.overclock.active, energy: A.state.overclock.energy };
		press( 'overclock' ); out.refused = ! A.state.overclock.active;
		const curb = g.world.city.nearestWalkNode( lane.x, lane.z, 60 ); d.teleport( curb.x, curb.z, 0 );
		d.setInput( null ); d.step( 6 ); offHurt(); out.regen = A.state.overclock.energy;
		press( 'overclock' ); const on = g.timeScale; p.character.damage( 9999, null, 'test' ); d.step( 0.05 ); out.death = [ on, g.timeScale ]; d.step( 5 );
		A.state.overclock.energy = 1; press( 'overclock' ); g.events.emit( 'mission:end', { id: 'test', result: 'fail', reason: 'test' } ); out.mission = g.timeScale;
		out.ev = ev;
		return out;

	} );
	h.log( JSON.stringify( ab ) );
	h.assert( Math.abs( ab.open - 7 ) < 0.5 && ab.shield && ab.unshield && ab.cooldown > 3 && ab.again < 0.5, 'dash distance, shield, cooldown' );
	h.assert( ab.walls.n > 5 && ab.walls.inside === 0, 'dash never ends in a wall' );
	h.assert( ab.scale === 0.35 && ab.active && Math.abs( ab.energy - 0.6 ) < 0.03 && ab.speedReal > 0.6, 'overclock slows the world, drains in 5 real seconds' );
	h.assert( ab.hurt.length === 0, 'nothing disturbs the overclock test: ' + ab.hurt );
	h.assert( ab.pausedScale === 1 && ab.resumedScale === 0.35 && ab.empty.scale === 1 && ! ab.empty.active && ab.refused && ab.regen > 0.2 && ab.regen < 0.4, 'overclock end, pause, regeneration' );
	h.assert( ab.death[ 0 ] === 0.35 && ab.death[ 1 ] === 1 && ab.mission === 1, 'time scale restored after death and mission end' );
	h.assert( ab.ev.every( ( e ) => e.endsWith( 'true' ) ) && ab.ev.includes( 'end:dash:true' ), 'ability events' );

	// --- running into a parked car is harmless, also in Overclock; a moving one hurts
	const bump = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, out = [], hits = [];
		let n = 0, push = 0; g.events.on( 'vehicle:hitCharacter', ( e ) => { if ( e.character === p.character ) n ++; } );
		g.systems.trace.clear(); g.systems.enforcers.clear();
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), fx = Math.sin( lane.heading ), fz = Math.cos( lane.heading );
		for ( const mode of [ 'sprint', 'overclock', 'driven' ] ) {

			g.systems.traffic.clearArea?.( lane.x, lane.z, 150 );
			d.teleport( lane.x, lane.z, lane.heading ); p.character.health = 100; g.systems.abilities.reset();
			const v = g.entities.get( d.spawnVehicle( 'veh_van', p.x + fx * 9, p.z + fz * 9, lane.heading + ( mode === 'driven' ? Math.PI : Math.PI / 2 ) ) );
			if ( mode === 'driven' ) { v.vx = - fx * 12; v.vz = - fz * 12; } else { d.setInput( { forward: true, sprint: true, overclock: mode === 'overclock' } ); d.step( 1 / 60 ); d.setInput( { forward: true, sprint: true } ); }
			n = push = 0;
			for ( let k = 0; k < 90; k ++ ) { d.step( 1 / 60 ); push = Math.max( push, Math.hypot( p.character.pushX, p.character.pushZ ) ); }
			d.setInput( null );
			const gap = Math.hypot( v.x - p.x, v.z - p.z );
			hits.push( { n, push: + push.toFixed( 1 ), gap: + gap.toFixed( 1 ) } );
			out.push( Math.round( p.character.health ) ); g.systems.abilities.stop(); g.entities.remove( v ); d.step( 0.1 );

		}

		p.character.health = 100;
		return { out, hits };

	} );
	h.log( 'bump ' + JSON.stringify( bump ) );
	h.assert( bump.out[ 0 ] === 100 && bump.out[ 1 ] === 100 && bump.out[ 2 ] < 100, 'only moving vehicles hurt' );
	h.assert( bump.hits[ 0 ].gap < 3 && bump.hits[ 1 ].gap < 3, 'the runner did reach the parked van' );
	h.assert( bump.hits[ 0 ].n + bump.hits[ 1 ].n === 0 && bump.hits[ 0 ].push + bump.hits[ 1 ].push < 0.5 && bump.hits[ 2 ].n > 0 && bump.hits[ 2 ].push > 3, 'a parked vehicle does not hit or throw anybody, a moving one does' );

	// --- picture: three guards against the player
	await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player;
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ); d.teleport( lane.x, lane.z, lane.heading );
		p.character.health = 100; d.giveAll(); g.systems.combat.equip( 'smg' );
		const fx = Math.sin( lane.heading ), fz = Math.cos( lane.heading );
		g.systems.enforcers.spawnGuards( p.x + fx * 13 - 2, p.z + fz * 13, 3, { hostile: true, radius: 4 } );
		d.setInput( { aim: true } ); d.step( 0.8 ); d.setInput( { aim: true, attack: true } ); d.step( 0.5 );

	} );
	await h.shot( `20-firefight-${ h.backend }` );
	await h.debug( 'setInput', null );

}
