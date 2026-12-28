import { Group, Mesh, BoxGeometry, ConeGeometry, TorusGeometry, CylinderGeometry, MeshStandardNodeMaterial } from 'three/webgpu';
import { seat, warp, near, loseTrace } from './mission-run.js';
import { timeFor } from './mission-places.js';
import { Companion, LaneDriver, leaveController } from './mission-npc.js';

/** The story, in order. The n-th mission starts at the n-th closest contact point from the spawn. */
export const STORY = [

	// ---- 1: tutorial delivery --------------------------------------------------------------------------------
	{
		id: 'm1_last_order', kind: 'story', title: 'm1.title', giver: 'sau', reward: 1200, weapon: [ 'pistol', 36 ], fail: 'm1.f',
		steps( m ) {

			const { places, data } = m, { x, z } = m.origin;
			data.doors = [];
			let from = m.origin, metres = 0;
			for ( let k = 0; k < 3; k ++ ) { const d = places.door( from.x, from.z, { min: 110, max: 330, district: 'oldquarter', avoid: [ m.origin, ...data.doors ], gap: 70 } ); metres += places.routeLength( from.x, from.z, d.x, d.z ); data.doors.push( d ); from = d; }
			data.limit = Math.max( 210, timeFor( metres, 3 ) );

			const drop = ( n ) => {

				const door = data.doors[ n - 1 ];
				let done = false, flicker = 0;
				return {
					text: n === 3 ? 'm1.last' : 'm1.drop', vars: { n },
					enter() {

						if ( n === 1 ) m.timer( data.limit );
						m.target( door.x, door.z, { radius: 1.4 } );
						m.point( { x: door.x, z: door.z, radius: 2.4, enabled: () => ! done && m.step === this, text: () => m.game.i18n.t( 'm1.give' ), onInteract: () => { done = true; } } );

					},
					update( _, dt ) {

						if ( n === 3 && ! done && near( m.game.player, door, 60 ) && ( flicker -= dt ) <= 0 ) { flicker = 1.1; const p = m.game.player; m.game.systems.effects.glitchBurst?.( p.x, 1.1, p.z, 0.25 ); }
						return done;

					},
					exit() {

						if ( n < 3 ) m.say( 'sau', 'm1.b' + n );
						else { m.stopTimer(); m.game.systems.effects.glitchBurst?.( door.x, 1.2, door.z, 0.7 ); m.game.events.emit( 'sfx', { id: 'sfx_glitch', x: door.x, y: 1, z: door.z } ); }

					},
					skip() { warp( m, door.x, door.z ); }
				};

			};

			return [
				{
					text: 'm1.scooter',
					enter() { data.bike = m.vehicle( 'veh_scooter', places.pavement( m.origin ), { color: 0x17a398 } ); m.target( data.bike.x, data.bike.z, { kind: 'arrow', y: 1.6, radius: 1 } ); m.say( 'sau', 'm1.a1' ); m.say( 'sau', 'm1.a2' ); },
					update: () => m.game.player.vehicle?.def.kind === 'scooter',
					skip() { seat( m, data.bike ); }
				},
				drop( 1 ), drop( 2 ), drop( 3 ),
				{ text: 'm1.call', enter() { m.say( 'linh', 'm1.c0' ); m.say( 'moc', 'm1.c1' ); m.say( 'moc', 'm1.c2' ); m.say( 'moc', 'm1.c3' ); }, update: () => m.elapsed > 1 && ! m.host.speaking }
			];

		}
	},

	// ---- 2: chase --------------------------------------------------------------------------------------------
	{
		id: 'm2_tail', kind: 'story', title: 'm2.title', giver: 'moc', reward: 2500, fail: 'm2.f', outro: [ [ 'moc', 'm2.d1' ] ],
		steps( m ) {

			const { game, places, data } = m, { x, z } = m.origin, { city } = game.world;
			const percent = () => Math.max( 0, Math.ceil( ( data.van.health / data.max - 0.35 ) / 0.65 * 5 ) * 20 );
			let shown = 100, hitPause = 0, grind = 0, far = 0, warned = false;
			/** Our hits never take the last fifth: only shots and explosions can destroy the van. */
			const wear = ( amount ) => data.van.damage( Math.min( amount * 2, data.van.health - data.max * 0.2 ), game.player.character, 'crash' );

			return [
				{
					text: 'm2.car',
					enter() {

						data.car = m.ride( 'car', 'veh_hatch', m.origin, 60, { color: 0x3b6fa0 } );
						data.car.health *= 2; // reinforced bumper: it has to survive five rams
						m.target( data.car.x, data.car.z, { kind: 'arrow', y: 2.1, radius: 1.4 } );
						for ( const k of [ 1, 2, 3 ] ) m.say( 'moc', 'm2.a' + k );

					},
					update: () => game.player.vehicle?.def.kind === 'car',
					skip() { seat( m, data.car ); }
				},
				{
					text: 'm2.find',
					enter() {

						const ok = ( r, px, pz ) => r.lane.kind === 'road' && r.s > 12 && r.s < r.lane.length - 25 && Math.abs( px ) < 500 && Math.abs( pz ) < 500 && places.free( px, pz, 2.8 );
						const p = city.randomLanePoint( game.rng, x, z, { min: 140, max: 270, filter: ok } ) ?? city.randomLanePoint( game.rng, x, z, { min: 80, max: 450, filter: ok } ) ?? city.nearestLane( x + 150, z );
						const van = data.van = m.vehicle( 'veh_van', p, { color: 0xe2ddd0 } );
						van.locked = true;
						// twice as tough as usual, so that one hard crash cannot take it from running to burning
						data.max = van.health *= 2;
						const driver = data.driver = m.character( 'char_ped_office', p );
						driver.enterVehicle( van, 0 );
						m.target( van.x, van.z, { kind: 'arrow', y: 3.2, radius: 2 } );
						m.on( 'vehicle:destroyed', ( { vehicle } ) => { if ( vehicle === van && ! data.stalled ) m.fail( 'destroyed' ); } );
						m.on( 'vehicle:collide', ( { vehicle, other, impulse } ) => {

							// ramming counts whatever the mass ratio says
							if ( other !== van || vehicle !== game.player.vehicle || hitPause > 0 || impulse < 2 || data.stalled ) return;
							hitPause = 0.6;
							wear( Math.max( 8, Math.min( 24, impulse * 2.4 ) ) );

						} );

					},
					update: () => { m.moveTarget( data.van.x, data.van.z ); return near( game.player, data.van, 60 ); },
					skip() { const v = data.van; v.controller = null; const p = v.localToWorld( 0, - 22, { x: 0, z: 0 } ), l = city.nearestLane( p.x, p.z, { heading: v.heading } ) ?? p; game.player.vehicle?.teleport( l.x, l.z, v.heading ); }
				},
				{
					text: 'm2.ram', vars: { n: 100 },
					enter() { data.brain = data.van.controller = new LaneDriver( game, data.van, { pace: 13 } ); m.moveTarget( data.van.x, data.van.z ); m.target( data.van.x, data.van.z, { kind: 'arrow', y: 3.2, radius: 2, color: '#ff5a4d' } ); game.systems.traffic.setDensity?.( 0.55 ); m.undo( () => game.systems.traffic.setDensity?.( 1 ) ); m.say( 'moc', 'm2.b1' ); },
					update( _, dt ) {

						const { van, brain } = data, p = game.player, d = Math.hypot( van.x - p.x, van.z - p.z );
						hitPause -= dt;
						m.moveTarget( van.x, van.z );
						brain.pace = d > 130 ? 8.5 : d > 60 ? 11.5 : d < 22 ? 15 : 13.5; // waits a little for those who fall behind
						if ( d > 230 ) { far += dt; if ( ! warned ) { warned = true; m.toast( 'm2.close', undefined, 'bad' ); } if ( far > 14 ) { m.fail( 'lost' ); return false; } } else { far = 0; warned = false; }
						// leaning on it with the throttle down wears it out too, only slower
						const c = p.vehicle;
						if ( c && c.controls.throttle > 0.5 && d < c.radius + van.radius && van.velocity > 4 ) { if ( ( grind += dt ) > 0.6 ) { grind = 0; wear( 3 ); } }
						const n = percent();
						if ( n !== shown ) { shown = n; m.objective( 'm2.ram', { n } ); }
						return van.health <= data.max * 0.35;

					},
					exit() {

						const { van, driver } = data;
						data.stalled = true;
						van.controller = null; van.resetControls(); van.engineOn = false; van.controls.brake = 1;
						if ( driver && ! driver.removed && ! driver.dead ) { driver.leaveVehicle(); driver.controller = leaveController( game, 6, true ); }
						game.systems.traffic.setDensity?.( 1 );

					},
					skip() { data.van.health = data.max * 0.3; }
				},
				{
					text: 'm2.grab',
					enter() {

						const p = data.van.localToWorld( 0, - data.van.hz - 2, { x: 0, z: 0 } );
						const c = m.pickup( 'case', p.x, p.z, () => { data.got = true; } );
						if ( ! c ) data.got = true; else m.target( c.x, c.z, { radius: 1.2 } );
						m.say( 'moc', 'm2.c1' );

					},
					update: () => data.got === true,
					skip() { data.got = true; }
				}
			];

		}
	},

	// ---- 3: guarded yard -------------------------------------------------------------------------------------
	{
		id: 'm3_seams', kind: 'story', title: 'm3.title', giver: 'moc', reward: 4000, weapon: [ 'smg', 90 ], fail: 'm3.f', outro: [ [ 'moc', 'm3.d1' ] ],
		steps( m ) {

			const { game, places, data } = m;
			const yard = game.world.city.blocks.find( ( b ) => b.special === 'yard' ) ?? game.world.city.blocks.find( ( b ) => b.district === 'harbor' );
			const c = { x: ( yard.x0 + yard.x1 ) / 2, z: ( yard.z0 + yard.z1 ) / 2 };
			const inside = ( p ) => p.x > yard.x0 && p.x < yard.x1 && p.z > yard.z0 && p.z < yard.z1;
			const spots = places.inBlock( yard, 9, 26 );
			const items = [];
			let left = 5, aim = 0, manned = false;
			const man = () => { if ( manned ) return; manned = true; for ( const s of spots.slice( 5, 9 ) ) m.guards( s.x, s.z, 2, { weapon: 'pistol' } ); };

			return [
				{
					text: 'm3.go',
					enter() { m.target( c.x, c.z, { radius: 6 } ); m.say( 'moc', 'm3.a1' ); m.say( 'moc', 'm3.a2' ); },
					update() { const p = game.player; if ( near( p, c, 190 ) ) man(); return inside( p ); },
					skip() { warp( m, yard.x0 + 2, c.z ); man(); }
				},
				{
					text: 'm3.collect', vars: { n: 0 },
					enter() { man(); for ( const s of spots.slice( 0, 5 ) ) items.push( m.pickup( 'data', s.x, s.z, () => { left --; aim = 0; if ( left > 0 ) m.objective( 'm3.collect', { n: 5 - left } ); } ) ); left = items.length; m.say( 'moc', 'm3.b1' ); },
					update( _, dt ) {

						if ( ( aim -= dt ) <= 0 && left > 0 ) {

							aim = 0.5;
							let best = null, bd = Infinity;
							for ( const i of items ) if ( i && ! i.removed ) { const d = ( i.x - game.player.x ) ** 2 + ( i.z - game.player.z ) ** 2; if ( d < bd ) { bd = d; best = i; } }
							if ( ! best ) return true;
							if ( ! m.view.target || m.view.target.x !== best.x || m.view.target.z !== best.z ) m.target( best.x, best.z, { radius: 1.3, color: '#27d9c8' } );

						}

						return left <= 0;

					},
					exit() { m.say( 'moc', 'm3.c1' ); },
					skip() { for ( const i of items ) game.systems.pickups.remove( i ); left = 0; }
				},
				loseTrace( 2 )
			];

		}
	},

	// ---- 4: relay vans ---------------------------------------------------------------------------------------
	{
		id: 'm4_static', kind: 'story', title: 'm4.title', giver: 'moc', reward: 6000, weapon: [ 'shotgun', 24 ], fail: 'm4.f', outro: [ [ 'loom', 'm4.l1' ] ],
		steps( m ) {

			const { game, places, data } = m, vans = data.vans = [];
			let aim = 0, alive = 4;
			/** Bays of the vans that still stand when the mission goes on from a checkpoint. */
			const left = m.resume?.spots ?? null;
			if ( left ) alive = left.length;

			const place = () => {

				const spots = left ? [ ...left ] : [];
				// a loop around the tower, one van in each direction
				if ( ! left ) for ( let k = 0; k < 4; k ++ ) { const a = Math.PI / 4 + k * Math.PI / 2; spots.push( places.bay( Math.sin( a ) * 175, Math.cos( a ) * 175, { max: 170, filter: ( p ) => p.district === 'downtown', avoid: spots, gap: 110 } ) ); }
				for ( const s of spots ) {

					const v = m.vehicle( 'veh_van', s, { color: 0x2c2440 } );
					v.locked = true;
					v.group.add( relayMast() );
					v.bay = s;
					vans.push( v );
					let planted = false, fuse = 0;
					v.fuse = ( dt ) => { if ( fuse > 0 && ( fuse -= dt ) <= 0 && ! v.destroyed ) v.damage( 1e5, game.player.character, 'explosion' ); };
					m.point( { x: v.x, z: v.z, radius: 4, hold: 1.6, enabled: () => ! planted && ! v.destroyed && data.hot === true, text: () => game.i18n.t( 'm4.plant' ), onInteract: () => { planted = true; fuse = 3.2; m.toast( 'm4.planted', undefined, 'bad', 3 ); } } );

				}

			};

			const nearest = () => { let best = null, bd = Infinity; for ( const v of vans ) if ( ! v.destroyed && ! v.removed ) { const d = ( v.x - game.player.x ) ** 2 + ( v.z - game.player.z ) ** 2; if ( d < bd ) { bd = d; best = v; } } return best; };
			const count = () => { let n = 0; for ( const v of vans ) if ( ! v.destroyed && ! v.removed ) n ++; return n; };

			return [
				{
					text: 'm4.go',
					enter() { place(); const v = nearest(); m.target( v.x, v.z, { kind: 'arrow', y: 3.6, radius: 2.5 } ); m.say( 'moc', 'm4.a1' ); m.say( 'moc', 'm4.a2' ); },
					update( _, dt ) { if ( ( aim -= dt ) <= 0 ) { aim = 0.5; const v = nearest(); if ( v ) m.moveTarget( v.x, v.z ); } return near( game.player, m.view.target, 50 ) || count() < vans.length; },
					skip() { const v = nearest(); warp( m, v.x, v.z ); }
				},
				{
					text: 'm4.burn', vars: () => ( { n: 4 - alive } ),
					enter() {

						data.hot = true;
						let metres = 0, a = game.player;
						for ( const v of vans ) { metres += places.routeLength( a.x, a.z, v.x, v.z ); a = v; }
						m.timer( Math.max( 60 + 60 * vans.length, timeFor( metres, vans.length ) ) );
						m.rearm(); m.holdTrace( 2 );
						m.say( 'moc', 'm4.b1' );
						m.target( vans[ 0 ].x, vans[ 0 ].z, { kind: 'arrow', y: 3.6, radius: 2.5, color: '#ff5a4d' } );

					},
					update( _, dt ) {

						for ( let i = 0; i < vans.length; i ++ ) vans[ i ].fuse( dt );
						const n = count();
						if ( n !== alive ) {

							alive = n; aim = 0;
							const at = places.pavement( game.player ) ?? game.player, spots = [];
							for ( const v of vans ) if ( ! v.destroyed && ! v.removed ) spots.push( v.bay );
							if ( n > 0 ) { m.objective( 'm4.burn', { n: 4 - n } ); m.checkpoint( { spots }, at ); }
							// what the van carried for its crew
							m.rearm(); m.supplies( at.x, at.z, n % 2 ? [ 'ammo', 'health' ] : [ 'ammo', 'armor' ] );

						}

						if ( n > 0 && ( aim -= dt ) <= 0 ) { aim = 0.5; const v = nearest(); m.moveTarget( v.x, v.z ); }
						return n === 0;

					},
					exit() {

						m.stopTimer(); m.holdTrace( 0 );
						// the Loom has just lost an eye: the chase starts from level 1, not from the full alarm
						game.systems.trace.settle( 1, 4 );
						m.say( 'moc', 'm4.c1' );

					},
					skip() { for ( const v of vans ) if ( ! v.destroyed && ! v.removed ) { v.health = 1; v.damage( 5, null, 'debug' ); } }
				},
				loseTrace( 1 )
			];

		}
	},

	// ---- 5: escort -------------------------------------------------------------------------------------------
	{
		id: 'm5_weavers', kind: 'story', title: 'm5.title', giver: 'sau', reward: 8000, fail: 'm5.f', outro: [ [ 'tu', 'm5.c1' ], [ 'sau', 'm5.c2' ] ],
		steps( m ) {

			const { game, places, data } = m, { city } = game.world, { x, z } = m.origin;
			const lake = city.blocks.find( ( b ) => b.special === 'lake' );
			const pick = data.pick = places.kerb( x, z, { min: 130, max: 520, filter: ( n ) => ! lake || city.blockAt( n.x, n.z ) === lake } );
			const home = data.home = places.door( pick.x, pick.z, { min: 600, max: 1000, district: 'residential', avoid: [ pick ], gap: 300 } );
			let waiting = false, talk = 0;

			return [
				{
					text: 'm5.go',
					enter() {

						const tu = data.tu = m.character( 'char_ped_elder', pick, { health: 260 } );
						data.with = new Companion( game, tu, { seat: 1, reach: 12 } );
						m.on( 'character:die', ( { character } ) => { if ( character === tu ) m.fail( 'tu' ); } );
						if ( ! game.player.vehicle ) data.car = m.ride( 'car', 'veh_hatch', m.origin, 60 );
						m.target( pick.x, pick.z, { radius: 4 } );
						m.say( 'sau', 'm5.a1' ); m.say( 'sau', 'm5.a2' );

					},
					update() {

						const close = near( game.player, pick, 16 );
						if ( close !== waiting ) { waiting = close; m.objective( close ? 'm5.wait' : 'm5.go' ); }
						return data.with.riding;

					},
					skip() {

						if ( ! game.player.vehicle ) { const l = city.nearestLane( pick.x, pick.z ); seat( m, m.vehicle( 'veh_hatch', l ) ); } else warp( m, pick.x, pick.z );
						data.tu.enterVehicle( game.player.vehicle, 1 ); data.with.mode = 'follow';

					}
				},
				{
					text: 'm5.drive',
					enter() {

						m.holdTrace( 4 );
						// a kilometre under fire at level 4: an ordinary car would burn out half way
						const v = game.player.vehicle;
						if ( v && ! v.destroyed ) v.health = Math.max( v.health, v.def.health * 3 );
						m.target( home.x, home.z, { radius: 4 } ); m.say( 'tu', 'm5.b1' ); waiting = false;

					},
					update( _, dt ) {

						const { tu } = data, p = game.player;
						if ( tu.removed ) { m.fail( 'tu' ); return false; }
						talk += dt;
						if ( talk > 14 && talk - dt <= 14 ) m.say( 'tu', 'm5.b2' );
						if ( talk > 32 && talk - dt <= 32 ) m.say( 'tu', 'm5.b3' );
						const lost = ! near( p, tu, 40 );
						if ( lost !== waiting ) { waiting = lost; if ( lost ) m.target( tu.x, tu.z, { kind: 'arrow', y: 2.4, radius: 1 } ); else m.target( home.x, home.z, { radius: 4 } ); m.objective( lost ? 'm5.back' : 'm5.drive' ); }
						if ( lost ) m.moveTarget( tu.x, tu.z );
						return near( p, home, 11 ) && near( tu, home, 14 ) && p.speed < 2.5;

					},
					exit() {

						const { tu } = data;
						data.with.mode = 'out';
						if ( tu.vehicle ) tu.leaveVehicle();
						m.holdTrace( 0 ); m.game.systems.trace.clear();

					},
					skip() { warp( m, home.x, home.z ); if ( ! data.tu.vehicle ) data.tu.teleport( home.x, home.z ); }
				}
			];

		}
	},

	// ---- 6: finale -------------------------------------------------------------------------------------------
	{
		id: 'm6_core', kind: 'story', title: 'm6.title', giver: 'moc', reward: 12000, fail: 'm6.f',
		outro: [ [ 'moc', 'm6.c1' ], [ 'sau', 'm6.c2' ], [ '', 'm6.k0' ], [ '', 'm6.k1' ], [ '', 'm6.k2' ], [ '', 'm6.k3' ] ],
		steps( m ) {

			const { game, places, data } = m, { city } = game.world, { x, z } = m.origin, tower = city.landmarks.coreTower;
			const spots = data.terminals = [], opened = m.resume?.done ?? 0;
			for ( let k = 0; k < 3; k ++ ) {

				// around the foot of the tower, between the planters
				const p = { x: 0, z: 0 };
				for ( let j = 0; j < 12; j ++ ) { const a = k * Math.PI * 2 / 3 + 0.4 + j * 0.13; p.x = tower.x + Math.sin( a ) * ( tower.radius + 7.5 ); p.z = tower.z + Math.cos( a ) * ( tower.radius + 7.5 ); p.heading = a; if ( places.free( p.x, p.z, 0.8 ) && places.free( p.x + Math.sin( a ) * 1.6, p.z + Math.cos( a ) * 1.6, 0.6 ) ) break; }
				spots.push( p );

			}

			/** Where a new try starts: a short run from the terminal that is next, on the side its crew does not come from. */
			const back = ( n ) => {

				const p = spots[ n - 1 ];
				for ( let k = 0; k < 24; k ++ ) {

					const a = p.heading + ( n % 2 ? - 1 : 1 ) * ( 1.15 + ( k % 4 ) * 0.12 ), r = tower.radius + 17 + ( k >> 2 ) * 2, x = tower.x + Math.sin( a ) * r, z = tower.z + Math.cos( a ) * r;
					if ( places.free( x, z, 1 ) ) return { x, z, heading: Math.atan2( p.x - x, p.z - z ) };

				}

				return { x: tower.x + 34, z: tower.z + 34, heading: Math.PI * 1.25 };

			};

			/** Two patrol cars nose to nose on each of the last streets before the plaza. */
			const blockRoads = () => {

				const nodes = places.route( x, z, tower.x, tower.z ).nodes, { edges } = city.net;
				let n = 0;
				for ( let k = nodes.length - 1; k > 0 && n < 3; k -- ) {

					const a = nodes[ k ], b = nodes[ k - 1 ], e = edges.find( ( q ) => ( q.a === a && q.b === b ) || ( q.a === b && q.b === a ) );
					if ( ! e || e.length < 40 ) continue;
					const cx = ( e.x0 + e.x1 ) / 2, cz = ( e.z0 + e.z1 ) / 2, along = e.axis === 'x';
					for ( const s of [ - 1, 1 ] ) {

						const off = s * ( e.half * 0.5 + 0.4 ), p = { x: cx + ( along ? 0 : off ), z: cz + ( along ? off : 0 ), heading: along ? ( s > 0 ? 0 : Math.PI ) : s * Math.PI / 2 };
						if ( ! places.free( p.x, p.z, 2 ) ) continue;
						const v = m.vehicle( 'veh_patrol', p ); v.locked = true; v.sirenOn = true;

					}

					n ++;
					data.blocks.push( { x: cx, z: cz, manned: false } );

				}

			};
			data.blocks = [];

			const terminal = ( n ) => {

				const p = spots[ n - 1 ];
				let done = false, crew = null;
				return {
					text: 'm6.term', vars: { n: n - 1 },
					enter() {

						m.target( p.x, p.z, { radius: 1.8 } );
						const a = p.heading + ( n % 2 ? 0.5 : - 0.5 );
						crew = m.guards( tower.x + Math.sin( a ) * 42, tower.z + Math.cos( a ) * 42, n + 1, { weapon: n > 1 ? 'smg' : 'pistol' } );
						m.point( { x: p.x + Math.sin( p.heading ) * 0.9, z: p.z + Math.cos( p.heading ) * 0.9, radius: 2.8 /* the whole marked circle */, hold: 4, keep: true, enabled: () => ! done && m.step === this, text: () => game.i18n.t( 'm6.hold' ), onInteract: () => { done = true; } } );

					},
					update() {

						// the pursuit never ends, but a terminal has one crew: whoever beats it has the plaza to themselves for a while
						if ( crew !== null && crew.length > 0 && crew.every( isDown ) ) { crew = null; game.systems.enforcers.unravel?.( 16 ); m.toast( 'm6.clear', undefined, 'good', 4 ); }
						return done;

					},
					exit() { data.screens[ n - 1 ].visible = false; game.systems.effects.glitchBurst?.( p.x, 1.2, p.z, 0.8 ); game.events.emit( 'sfx', { id: 'sfx_glitch', x: p.x, y: 1, z: p.z } ); if ( n < 3 ) { m.say( 'moc', n === 1 ? 'm6.b2' : 'm6.b3' ); m.checkpoint( { done: n }, back( n + 1 ) ); m.rearm(); game.systems.enforcers.unravel?.( 9 ); m.supplies( p.x + Math.sin( p.heading ) * 2.4, p.z + Math.cos( p.heading ) * 2.4, [ 'health', 'ammo', 'armor' ] ); } },
					skip() { warp( m, p.x + Math.sin( p.heading ) * 1.4, p.z + Math.cos( p.heading ) * 1.4 ); }
				};

			};

			return [
				{
					text: 'm6.go',
					enter() {

						data.screens = spots.map( ( p ) => {

							const { root, screen } = terminalModel();
							screen.visible = spots.indexOf( p ) >= opened;
							root.position.set( p.x, city.groundHeight( p.x, p.z ), p.z ); root.rotation.y = p.heading;
							game.render.scene.add( root );
							const col = game.physics.statics.addCircle( 'solid', p.x, p.z, 0.42, 0, 1.5 );
							m.undo( () => { root.removeFromParent(); game.physics.statics.remove( col ); } );
							return screen;

						} );
						if ( ! m.resume ) { blockRoads(); if ( ! game.player.vehicle ) m.ride( 'car', 'veh_hatch', m.origin, 60 ); }
						m.rearm(); m.holdTrace( 2 );
						// a new try begins with a quiet moment and full pockets
						if ( m.resume ) { game.systems.enforcers.unravel?.( 14 ); m.supplies( game.player.x, game.player.z, [ 'health', 'armor', 'ammo' ] ); }
						m.target( tower.x + 34, tower.z + 34, { radius: 6 } );
						m.say( 'moc', 'm6.a1' ); m.say( 'moc', 'm6.a2' );

					},
					update() {

						const p = game.player;
						// a kilometre through the whole alarm: an ordinary car would burn out half way
						if ( p.vehicle && p.vehicle !== data.car ) { data.car = p.vehicle; if ( ! p.vehicle.destroyed ) p.vehicle.health = Math.max( p.vehicle.health, p.vehicle.def.health * 2.5 ); }
						for ( let i = 0; i < data.blocks.length; i ++ ) { const b = data.blocks[ i ]; if ( ! b.manned && near( p, b, 90 ) ) { b.manned = true; m.guards( b.x, b.z, 2, { weapon: 'pistol' } ); } }
						// behind the last road block, not at the foot of the tower: the drive is done once, whatever happens on the plaza
						return near( p, tower, 105 );

					},
					exit() { if ( m.resume ) return; m.say( 'moc', 'm6.b1' ); m.checkpoint( { done: 0 }, back( 1 ) ); game.systems.enforcers.unravel?.( 14 ); m.supplies( game.player.x, game.player.z, [ 'health', 'armor', 'ammo', 'ammo' ] ); },
					skip() { if ( game.player.vehicle ) game.player.exit(); warp( m, tower.x + 40, tower.z + 12 ); }
				},
				...[ 1, 2, 3 ].filter( ( n ) => n > opened ).map( terminal ),
				{
					text: 'm6.wave',
					enter() {

						const c = game.player.character, { trace, enforcers } = game.systems;
						m.holdTrace( 0 ); trace.clear(); enforcers.clear?.();
						for ( const e of m._entities ) if ( e.type === 'character' && ! e.removed && ! e.dead ) e.derez(); // the guards unravel
						c.invulnerable = true;
						m.undo( () => { if ( ! c.removed ) c.invulnerable = false; game.systems.postfx.set?.( 'glitch', 0 ); } );
						game.systems.effects.glitchBurst?.( game.player.x, 1, game.player.z, 4 ); // from 3 up: the wave through the whole city
						m.host.hush();
						m.say( 'loom', 'm6.l1' ); m.say( 'loom', 'm6.l2' ); m.say( 'loom', 'm6.l3' );
						data.pulse = 0;

					},
					update( _, dt ) {

						const { systems, player } = game, t = m.elapsed;
						systems.postfx.set?.( 'glitch', t < 7 ? 1 - 0.35 * Math.sin( t * 5 ) ** 2 : Math.max( 0, 1 - ( t - 7 ) / 3 ) );
						if ( ( data.pulse -= dt ) <= 0 && t < 8 ) {

							data.pulse = 0.28;
							const a = game.rng.range( 0, 6.283 ), r = 6 + t * 7;
							systems.effects.glitchBurst?.( player.x + Math.sin( a ) * r, game.rng.range( 1, 6 ), player.z + Math.cos( a ) * r, 1 );

						}

						return t > 10 && ! m.host.speaking;

					},
					exit() { game.profile.stats.finale = true; }
				}
			];

		}
	}
];

const isDown = ( c ) => c.dead || c.removed;

// ---- small models -------------------------------------------------------------------------------------------------

let dark = null, gold = null, glow = null, geo = null;

function shared() {

	if ( geo ) return;
	dark = new MeshStandardNodeMaterial( { name: 'mission_dark', color: 0x2a2140, roughness: 0.5, metalness: 0.4 } );
	gold = new MeshStandardNodeMaterial( { name: 'mission_gold', color: 0xffc24a, emissive: 0xffa21a, emissiveIntensity: 0.6, roughness: 0.35 } );
	glow = new MeshStandardNodeMaterial( { name: 'mission_glow', color: 0x27d9c8, emissive: 0x27d9c8, emissiveIntensity: 1.6 } );
	geo = { pole: new CylinderGeometry( 0.05, 0.05, 1.1, 8 ).translate( 0, 2.7, - 0.8 ), dish: new ConeGeometry( 0.5, 0.35, 18, 1, true ).rotateX( - 1.1 ).translate( 0, 3.2, - 0.8 ), loop: new TorusGeometry( 0.55, 0.035, 6, 24 ).rotateX( Math.PI / 2 ).translate( 0, 3, - 0.8 ),
		foot: new BoxGeometry( 0.7, 0.16, 0.6 ).translate( 0, 0.08, 0 ), post: new BoxGeometry( 0.42, 1, 0.3 ).translate( 0, 0.6, - 0.05 ), head: new BoxGeometry( 0.66, 0.5, 0.12 ).rotateX( - 0.45 ).translate( 0, 1.28, 0.02 ), screen: new BoxGeometry( 0.54, 0.38, 0.03 ).rotateX( - 0.45 ).translate( 0, 1.31, 0.09 ), halo: new TorusGeometry( 0.42, 0.03, 6, 24 ).rotateX( Math.PI / 2 ).translate( 0, 1.85, 0 ) };

}

/** Antenna on the roof of a relay van; goes away with the vehicle's group. */
function relayMast() {

	shared();
	const g = new Group();
	g.add( new Mesh( geo.pole, dark ), new Mesh( geo.dish, gold ), new Mesh( geo.loop, gold ) );
	return g;

}

/** Lock terminal, screen towards +Z. */
function terminalModel() {

	shared();
	const root = new Group(), screen = new Group();
	root.add( new Mesh( geo.foot, dark ), new Mesh( geo.post, dark ), new Mesh( geo.head, dark ), new Mesh( geo.halo, gold ), screen );
	screen.add( new Mesh( geo.screen, glow ) );
	return { root, screen };

}
