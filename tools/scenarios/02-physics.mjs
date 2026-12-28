/** Handling of every vehicle, held drifts, near misses, sliding along walls, clipped corners, jumping over low things, the camera, no tunnelling at 60 m/s, breakable props, run-over, death and respawn. */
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

	// daring deeds: a drift held on the throttle and a car passed closely are told once each, a touched car is not
	const style = await page.evaluate( () => {

		const g = window.__game, d = g.debug, deeds = [], out = {};
		window.__deeds ??= ( g.events.on( 'player:style', ( e ) => window.__deeds.push( { ...e } ) ), deeds );
		const told = window.__deeds, fresh = ( id, x, z, h ) => {

			d.setInput( null );
			if ( g.player.vehicle ) { const v = g.player.vehicle; g.player.exit(); g.entities.remove( v ); }
			d.teleport( x, z, h ); d.spawnVehicle( id, x, z, h ); d.enterNearestVehicle( 4 ); told.length = 0;
			return g.player.vehicle;

		};
		const p = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), h = p.heading, fx = Math.sin( h ), fz = Math.cos( h );
		const go = ( v, sp ) => { v.vx = fx * sp; v.vz = fz * sp; v.speed = sp; v.wake(); };

		// a clear stretch is all this needs: the static world steps aside for the drift
		const S = g.physics.statics; S.query = S.around = () => {};
		let v = fresh( 'veh_sport', p.x, p.z, h ); go( v, 18 );
		d.setInput( { throttle: 1, steer: 1, handbrake: true } ); d.step( 0.5 );
		d.setInput( { throttle: 1, steer: 1 } ); d.step( 2.5 ); out.slip = Math.abs( v.slipAngle ); out.v = v.velocity;
		d.setInput( { throttle: 1 } ); d.step( 1.5 ); out.caught = Math.abs( v.slipAngle );
		out.drift = told.filter( ( e ) => e.kind === 'drift' ).length; out.amount = told[ 0 ]?.amount;
		delete S.query; delete S.around;

		const pass = ( side ) => {

			v = fresh( 'veh_hatch', p.x, p.z, h );
			const o = g.entities.get( d.spawnVehicle( 'veh_van', p.x + fx * 25 - fz * side, p.z + fz * 25 + fx * side, h ) );
			go( v, 24 ); o.controller = { drive() { o.vx = fx * 6; o.vz = fz * 6; o.speed = 6; } }; o.vx = fx * 6; o.vz = fz * 6; o.wake();
			let touched = false; const off = g.events.on( 'vehicle:collide', ( e ) => { if ( e.vehicle === v ) touched = true; } );
			d.setInput( { throttle: 0.6 } ); d.step( 2.2 );
			const n = told.filter( ( e ) => e.kind === 'nearmiss' ).length;
			// once more past the same one
			v.x = o.x - fx * 20 + fz * side; v.z = o.z - fz * 20 - fx * side; v.teleport( v.x, v.z, h ); go( v, 24 ); d.step( 1.5 );
			const again = told.filter( ( e ) => e.kind === 'nearmiss' ).length;
			off?.(); g.entities.remove( o );
			return { n, again, touched };

		};
		out.close = pass( - 2.4 ); out.wide = pass( - 4 ); out.hit = pass( - 1.6 );
		return out;

	} );
	h.log( 'style', JSON.stringify( style ) );
	h.assert( style.drift === 1 && style.amount > 0 && style.amount <= 1 && style.slip > 0.3 && style.v > 8 && style.caught < 0.12, 'a held drift is told once and ends straight' );
	h.assert( style.close.n === 1 && style.close.again === 1 && ! style.close.touched, 'a near miss is told once per car' );
	h.assert( style.wide.n === 0 && style.hit.n === 0 && style.hit.touched, 'no near miss for a wide berth or a touched car' );

	// a stick: the turn follows it evenly and at once, without swinging, and a small angle is enough to keep a lane
	const stick = await page.evaluate( () => {

		const g = window.__game, d = g.debug, S = g.physics.statics, out = [];
		S.query = S.around = () => {}; // an open plain
		const step = () => { g.input.sample(); g.fixedStep(); };
		for ( const id of [ 'veh_scooter', 'veh_hatch', 'veh_sport' ] ) for ( const speed of [ 5, 20 ] ) {

			const fresh = ( x, h ) => { d.setInput( null ); if ( g.player.vehicle ) { const v = g.player.vehicle; g.player.exit(); g.entities.remove( v ); } d.teleport( x, 0, h ); d.spawnVehicle( id, x, 0, h ); d.enterNearestVehicle( 4 ); const v = g.player.vehicle; v.vx = Math.sin( h ) * speed; v.vz = Math.cos( h ) * speed; v.speed = speed; v.wake(); return v; };
			const gas = ( v ) => Math.max( 0, Math.min( 1, ( speed - v.velocity ) * 1.2 + 0.12 ) );
			const radii = []; let swing = 0, late = 0, lag = 0, off = 0;
			for ( const steer of [ 0.25, 0.5, 0.75, 1 ] ) {

				const v = fresh( 0, 0 ), yaw = [];
				d.setInput( { throttle: 0.1, steer: 0.01 } ); step();
				for ( let k = 0; k < 120; k ++ ) { d.setInput( { throttle: gas( v ), steer } ); step(); yaw.push( - v.yawRate ); }
				const end = yaw[ 119 ];
				radii.push( v.velocity / end );
				swing = Math.max( swing, Math.max( ...yaw ) / end - 1, 1 - Math.min( ...yaw.slice( 60 ) ) / end ); late = Math.max( late, yaw.findIndex( ( y ) => y > end * 0.9 ) / 60 );

			}

			let v = fresh( 0, 0 );
			for ( let k = 0; k < 480; k ++ ) { const steer = Math.sin( k / 480 * Math.PI * 2 ); d.setInput( { throttle: gas( v ), steer } ); step(); if ( k > 20 ) lag = Math.max( lag, Math.abs( v.controls.steer - steer ) ); } // the first moments still let go of the turn before
			// back into the lane from one metre beside it, with a quarter second of reaction and never more than a third of the way
			v = fresh( 1, 0 );
			const late15 = [];
			for ( let k = 0; k < 600; k ++ ) { late15.push( Math.max( - 0.33, Math.min( 0.33, ( v.x + v.heading * 20 ) * 0.06 ) ) ); d.setInput( { throttle: gas( v ), steer: k < 15 ? 0.001 : late15[ k - 15 ] } ); step(); if ( k > 480 ) off = Math.max( off, Math.abs( v.x ) ); }
			out.push( { id, speed, radii, swing, late, lag, off } );

		}

		d.setInput( null ); delete S.query; delete S.around;
		return out;

	} );
	for ( const s of stick ) {

		h.log( `stick ${ s.id } at ${ s.speed } m/s: radius ${ s.radii.map( ( r ) => r.toFixed( 1 ) ).join( ' / ' ) } m at 0.25 / 0.5 / 0.75 / 1, there after ${ s.late.toFixed( 2 ) } s, swing ${ ( s.swing * 100 ).toFixed( 1 ) } %, lag ${ s.lag.toFixed( 3 ) }, lane kept to ${ s.off.toFixed( 2 ) } m` );
		h.assert( s.radii.every( ( r, i ) => r > 0 && ( i === 0 || r < s.radii[ i - 1 ] * 0.95 ) ) && s.radii[ 0 ] / s.radii[ 3 ] > 3 && s.radii[ 0 ] / s.radii[ 3 ] < 6, `${ s.id }: the turn does not follow the stick` );
		h.assert( s.swing < 0.05 && s.late < 0.5 && s.lag < 0.02 && s.off < 0.5, `${ s.id }: the stick is late, swings or does not keep a lane` );

	}

	// a glancing blow slides along the wall, a clipped corner lets the car past
	const glance = await page.evaluate( () => {

		const g = window.__game, d = g.debug, out = { wall: [] };
		const drop = () => { d.setInput( null ); if ( g.player.vehicle ) { const v = g.player.vehicle; g.player.exit(); g.entities.remove( v ); } };
		const box = g.physics.statics.addBox( 'solid', 76, 330, 1, 60, 0, 0, 4 ), S = g.physics.statics;
		// nothing but the wall counts
		S.query = ( x, z, r, fn ) => S.constructor.prototype.query.call( S, x, z, r, ( c ) => c === box ? fn( c ) : undefined );
		S.around = ( p, r, fn ) => S.query( p.x, p.z, r, fn );
		const start = ( id, x, z, h, sp ) => { drop(); d.teleport( x, z, h ); d.spawnVehicle( id, x, z, h ); d.enterNearestVehicle( 4 ); const v = g.player.vehicle; v.vx = Math.sin( h ) * sp; v.vz = Math.cos( h ) * sp; v.speed = sp; v.wake(); return v; };
		for ( const a of [ 10, 20, 30 ] ) {

			const v = start( 'veh_hatch', 81, 290, - a * Math.PI / 180, 20 );
			let min = 99; d.setInput( { throttle: 1 } );
			for ( let k = 0; k < 90; k ++ ) { d.step( 1 / 60 ); min = Math.min( min, v.velocity ); }
			out.wall.push( min );

		}

		const v = start( 'veh_hatch', 76 + 1 + 0.875 - 0.3, 245, 0, 20 ); d.setInput( { throttle: 1 } ); d.step( 2 );
		out.clip = v.velocity; out.past = v.z > 275;
		drop(); delete S.query; delete S.around; S.remove( box );
		return out;

	} );
	h.log( 'glancing', JSON.stringify( glance ) );
	h.assert( glance.wall[ 0 ] > 15 && glance.wall[ 1 ] > 13 && glance.wall[ 2 ] > 10, `slides along a wall (slowest m/s after 20 m/s at 10, 20, 30 degrees: ${ glance.wall.map( ( v ) => v.toFixed( 1 ) ) })` );
	h.assert( glance.past && glance.clip > 15, 'a clipped corner does not stop the car' );

	// on foot over a crate, and the camera never in a wall while somebody looks round in an alley
	const foot = await page.evaluate( () => {

		const g = window.__game, d = g.debug, out = { over: 0, tried: 0, walls: 0, frames: 0 };
		d.setInput( null );
		for ( const q of g.world.city.props.list.filter( ( q ) => q.kind === 'prop_crate' && ! q.removed ).slice( 0, 6 ) ) {

			const s = Math.sin( q.yaw ), c = Math.cos( q.yaw );
			if ( ! g.physics.isFree( q.x + s * 3, q.z + c * 3, 0.4 ) || ! g.physics.isFree( q.x - s * 2, q.z - c * 2, 0.4 ) ) continue;
			out.tried ++;
			d.teleport( q.x + s * 3, q.z + c * 3, q.yaw + Math.PI ); g.camera.yaw = q.yaw + Math.PI;
			const me = g.player.character; let left = 9;
			for ( let k = 0; k < 100 && left > - 1.2; k ++ ) { left = ( me.x - q.x ) * s + ( me.z - q.z ) * c; d.setInput( { forward: true, jump: left < 1.5 } ); d.step( 1 / 60 ); }
			if ( left < - 1 ) out.over ++;

		}

		const a = g.world.city.net.alleys.find( ( q ) => q.x0 === q.x1 );
		d.teleport( a.x0, a.z0 + 6, 0 );
		for ( let k = 0; k < 720; k ++ ) {

			const t = k / 60; g.input.lookX = Math.sin( t * 0.9 ) * 28; g.input.lookY = Math.cos( t * 0.7 ) * 6;
			d.setInput( { forward: t % 4 < 2.5, right: t % 5 < 1, aim: t % 6 > 4 } ); g.input.sample(); g.fixedStep(); g.variableUpdate( 1 / 60 );
			const p = g.render.camera.position; out.frames ++; if ( g.physics.inWalls( p.x, p.y, p.z, 0.05 ) ) out.walls ++;

		}

		d.setInput( null );
		return out;

	} );
	h.log( 'on foot', JSON.stringify( foot ) );
	h.assert( foot.tried > 2 && foot.over === foot.tried, 'jumps over crates' );
	h.assert( foot.walls === 0, 'the camera stays out of the walls in an alley' );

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
