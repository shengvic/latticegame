import { rng, rand, srand, OPT, OPT_ALPHA } from './fx-core.js';

/** Everything that comes off a vehicle: tyre smoke, skid marks, spray, collision sparks, damage smoke, fire. */
const RANGE = 110, MAX_BURNING = 6;
const BURN = 16, SMOULDER = 40;

export function createVehicleFx( game, { P, opt, marks, light, camDist, ground } ) {

	const records = new Map(), list = []; // the same records twice: by vehicle, and as a list that can be walked without an iterator
	const out = { x: 0, z: 0 };
	let burnLight = 0;

	/** Per-vehicle state, created on the first skid or damage and dropped with the entity. */
	function record( v ) {

		let r = records.get( v );
		if ( ! r ) list.push( r = { v, tracks: v.def.kind === 'scooter' ? [ track( 0, v.def.wheels.zr ) ] : [ track( v.def.wheels.x, v.def.wheels.zr ), track( - v.def.wheels.x, v.def.wheels.zr ), track( v.def.wheels.x, v.def.wheels.zf ), track( - v.def.wheels.x, v.def.wheels.zf ) ], smoke: 0, damage: 0, hit: - 9, scrape: - 9, dead: - 1, fire: 0 } );
		records.set( v, r );
		return r;

	}

	const track = ( lx, lz ) => ( { lx, lz, on: false, time: 0, x: 0, z: 0, wx: 0, wz: 0, a: 0 } );

	function onSkid( { vehicle: v, intensity } ) {

		if ( v.destroyed && v.velocity < 0.5 || camDist( v.x, 0.5, v.z ) > RANGE ) return;
		const r = record( v ), wet = game.world.env.weather.wet, w = v.def.wheels.w * 0.5, now = game.time;
		for ( let i = 0; i < r.tracks.length; i ++ ) {

			const t = r.tracks[ i ];
			// front tyres only mark in heavy slides
			if ( i >= 2 && intensity < 0.55 ) { t.on = false; continue; }
			v.localToWorld( t.lx, t.lz, out );
			const alpha = Math.min( 1, intensity * 1.3 ) * ( 1 - wet * 0.75 ) * ( i >= 2 ? 0.7 : 1 );
			if ( ! t.on || now - t.time > 0.1 ) { t.on = true; t.x = out.x; t.z = out.z; t.wx = 0; t.wz = 0; t.a = 0; t.time = now; continue; }
			t.time = now;
			const dx = out.x - t.x, dz = out.z - t.z, d = Math.hypot( dx, dz );
			if ( d < 0.4 ) continue;
			if ( d > 4 ) { t.x = out.x; t.z = out.z; continue; }
			// width grows a little when the tyre slides sideways
			const side = Math.abs( ( dx * v.cos - dz * v.sin ) / d ), hw = w + side * 0.06;
			const wx = - dz / d * hw, wz = dx / d * hw;
			if ( t.wx === 0 && t.wz === 0 ) { t.wx = wx; t.wz = wz; }
			marks.skid( t.x, t.z, out.x, out.z, t.wx, t.wz, wx, wz, Math.max( ground( t.x, t.z ), ground( out.x, out.z ) ), t.a, alpha );
			t.x = out.x; t.z = out.z; t.wx = wx; t.wz = wz; t.a = alpha;

		}

		r.smoke += intensity * ( v.velocity > 2 ? 1 : 0.4 ) * 0.36;
		while ( r.smoke >= 1 ) {

			r.smoke --;
			const t = r.tracks[ Math.floor( rng.next() * Math.min( 2, r.tracks.length ) ) ];
			v.localToWorld( t.lx, t.lz, out );
			if ( wet > 0.5 ) P( 'splash', out.x, 0.1, out.z, opt( 3, v.vx * 0.4, 0.4, v.vz * 0.4, 0.8, 1.1 ) );
			else P( 'tyre', out.x, ground( out.x, out.z ) + 0.15, out.z, opt( 1, v.vx * 0.28, 0, v.vz * 0.28, 1, 0.8 + intensity * 0.5 ) );

		}

	}

	function onCollide( { vehicle: v, other, x, z, impulse } ) {

		if ( camDist( x, 0.5, z ) > RANGE ) return;
		const r = record( v );
		if ( impulse < 1.5 ) { scrape( v, r, x, z ); return; }
		if ( game.time - r.hit < 0.07 ) return;
		r.hit = game.time;
		const k = Math.min( 1, impulse / 14 ), y = ground( x, z ) + rand( 0.35, 0.75 );
		// away from the body, plus the sliding direction
		const nx = x - v.x, nz = z - v.z, l = Math.hypot( nx, nz ) || 1;
		const dx = v.vx * 0.35 - nx / l * 2, dz = v.vz * 0.35 - nz / l * 2;
		P( 'spark', x, y, z, opt( 6 + 34 * k, dx * 1.4, 1.4, dz * 1.4, 0.6 + 0.6 * k, 1.1 + 0.4 * k ) );
		if ( impulse > 4 ) {

			P( 'dust', x, y, z, opt( 2 + 4 * k, dx * 0.3, 0.3, dz * 0.3, 1, 1.4 ) );
			P( 'debris', x, y, z, opt( 2 + 8 * k, dx * 0.6, 0.6, dz * 0.6, 0.6, 0.7 ) );
			P( 'glass', x, y + 0.3, z, opt( 14 * k, dx * 0.6, 0.8, dz * 0.6, 0.8, 1 ) );
			light( x, y + 0.3, z, [ 1, 0.7, 0.35 ], 13 * k, 0.1, 5, 0, true );

		}

		if ( other === game.player.vehicle || v === game.player.vehicle ) game.systems.postfx.pulse?.( 'glitch', 0.3 * k * k );

	}

	/** Metal along a wall: a flat fan of sparks that is dragged behind the point of contact for as long as it rubs. */
	function scrape( v, r, x, z ) {

		if ( v.velocity < 5 || game.time - r.scrape < 0.03 ) return;
		r.scrape = game.time;
		const k = Math.min( 1, v.velocity / 22 ), y = ground( x, z ) + rand( 0.3, 0.65 ), nx = v.x - x, nz = v.z - z, l = Math.sqrt( nx * nx + nz * nz ) || 1;
		P( 'spark', x, y, z, opt( 2 + 4 * k, v.vx * 0.55 + nx / l * 0.8, 0.5, v.vz * 0.55 + nz / l * 0.8, 0.35, 0.9 ) );
		if ( rng.next() < 0.12 ) P( 'glow', x, y, z, opt( 1, 0, 0, 0, 1, 0.8, [ 1.4, 0.8, 0.35 ] ) );

	}

	function burn( v, r, dt, near ) {

		const ratio = v.health / v.def.health, h = v.def.size[ 2 ];
		if ( v.destroyed ) { if ( r.dead < 0 ) r.dead = 0; r.dead += dt; } else r.dead = - 1;
		if ( r.dead > SMOULDER ) return;
		// under the bonnet; scooters burn at the engine behind the seat
		const lz = v.def.kind === 'scooter' ? - 0.35 : v.def.lamps.head.z - 0.75;
		const flames = v.destroyed ? Math.max( 0, 1 - r.dead / BURN ) : ratio < 0.25 ? 0.55 : 0;
		const smoke = v.destroyed ? 11 * Math.max( 0.25, 1 - r.dead / SMOULDER ) : ratio < 0.25 ? 9 : ratio < 0.4 ? 6.5 : 3;
		const lod = near > 60 ? 0.5 : 1;
		r.damage += smoke * lod * dt;
		const size = v.def.kind === 'scooter' ? 0.6 : 1;
		while ( r.damage >= 1 ) {

			r.damage --;
			v.localToWorld( srand() * v.def.size[ 1 ] * 0.25, v.destroyed ? srand() * v.def.size[ 0 ] * 0.3 : lz, out );
			if ( v.destroyed || ratio < 0.25 ) P( 'soot', out.x, v.render.y + h * 0.65, out.z, opt( 1, v.vx * 0.5, 0.4, v.vz * 0.5, 0.6, 0.62 * size ) );
			else { const o = opt( 1, v.vx * 0.55, 0.2, v.vz * 0.55, 0.7, 0.75 * size, ratio < 0.4 ? 0x5a5a5e : null ); OPT[ OPT_ALPHA ] = ratio < 0.4 ? 1 : 0.7; P( 'smoke', out.x, v.render.y + h * 0.6, out.z, o ); }

		}

		if ( flames > 0 ) {

			r.fire += ( v.destroyed ? 17 : 11 ) * ( 0.4 + 0.6 * flames ) * lod * dt;
			while ( r.fire >= 1 ) {

				r.fire --;
				v.localToWorld( srand() * v.def.size[ 1 ] * 0.3, v.destroyed ? srand() * v.def.size[ 0 ] * 0.38 : lz + srand() * 0.3, out );
				P( 'fire', out.x, v.render.y + h * ( v.destroyed ? rand( 0.35, 0.75 ) : 0.62 ), out.z, opt( 1, v.vx * 0.7, 0, v.vz * 0.7, 0.7, size * ( 0.6 + 0.7 * flames ) ) );
				if ( rng.next() < 0.3 ) P( 'ember', out.x, v.render.y + h * 0.7, out.z, opt( 1, v.vx * 0.5, 0.4, v.vz * 0.5, 1, 1 ) );

			}

			// the closest fire flickers on a pooled light, at the lowest priority
			if ( burnLight <= 0 && near < 45 ) { burnLight = rand( 0.05, 0.1 ); light( v.x, v.render.y + h + 0.5, v.z, [ 1, 0.45, 0.14 ], rand( 70, 130 ) * ( 0.4 + 0.6 * flames ), 0.3, 18, 0 ); }

		}

	}

	game.events.on( 'vehicle:skid', onSkid );
	game.events.on( 'vehicle:collide', onCollide );
	game.events.on( 'vehicle:damage', ( { vehicle } ) => record( vehicle ) );
	game.events.on( 'vehicle:destroyed', ( { vehicle: v } ) => { record( v ); P( 'spark', v.x, v.def.size[ 2 ] * 0.7, v.z, opt( 24, v.vx * 0.5, 1.5, v.vz * 0.5, 1, 1.2 ) ); P( 'fire', v.x, v.def.size[ 2 ] * 0.7, v.z, opt( 5, v.vx * 0.5, 0.6, v.vz * 0.5, 1, 1.2 ) ); } );
	game.events.on( 'entity:remove', ( { entity } ) => { const r = records.get( entity ); if ( r ) { records.delete( entity ); list.splice( list.indexOf( r ), 1 ); } } );

	return {

		update( dt ) {

			burnLight -= dt;
			const wet = game.world.env.weather.wet;
			let burning = 0;
			for ( let i = 0; i < list.length; i ++ ) {

				const r = list[ i ], v = r.v;
				if ( v.removed ) continue;
				if ( ! v.destroyed && v.health >= v.def.health * 0.55 ) continue;
				const d = camDist( v.x, 1, v.z );
				if ( d > 170 || burning >= MAX_BURNING ) { if ( v.destroyed && r.dead >= 0 ) r.dead += dt; continue; }
				burning ++;
				burn( v, r, dt, d );

			}

			// spray behind fast vehicles on soaked streets
			if ( wet > 0.35 ) for ( let i = 0, all = game.entities.vehicles, c = game.render.camera.position; i < all.length; i ++ ) {

				const v = all[ i ], own = v === game.player.vehicle, dx = v.x - c.x, dz = v.z - c.z;
				if ( v.removed || v.vx * v.vx + v.vz * v.vz < 25 || dx * dx + dz * dz > 3600 || rng.next() > dt * ( 4 + v.velocity * ( own ? 2.2 : 0.9 ) ) * wet ) continue;
				const k = Math.min( 1, v.velocity / 24 );
				v.localToWorld( ( rng.next() < 0.5 ? - 1 : 1 ) * ( v.def.wheels.x ?? 0 ), v.def.wheels.zr - 0.35, out );
				const g = ground( out.x, out.z ), o = opt( 1, v.vx * 0.42, 0.4 + 0.9 * k, v.vz * 0.42, 0.8, 0.75 + 0.7 * k ); OPT[ OPT_ALPHA ] = 0.5 + 0.5 * k;
				P( 'spray', out.x, g + 0.16, out.z, o );
				P( 'splash', out.x, g + 0.08, out.z, opt( 2 + 2 * k, v.vx * 0.5, 0.2 + k, v.vz * 0.5, 0.8, 0.9 ) );

			}

		},

		/** Wrecks inside a blast keep burning from the start. */
		blast( e ) { for ( const r of list ) if ( r.v.destroyed && Math.hypot( r.v.x - e.x, r.v.z - e.z ) < 2.5 ) r.dead = 0; },

		reset() { records.clear(); list.length = 0; burnLight = 0; }

	};

}
