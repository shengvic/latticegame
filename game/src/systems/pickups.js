import { InstancedMesh, Matrix4, StreamDrawUsage, Group } from 'three/webgpu';
import { createPickupModels, PICKUP_KINDS } from './pickup-models.js';
import { money, CLIP, MAX_RESERVE } from './economy.js';

const CAPACITY = 64, MAX_DROPS = 40, LIFETIME = 60, BLINK = 8;
const SHARD_CASH = 250, SHARD_BONUS = 5000, HEAL = 35, ARMOR = 50;
const DEFAULT_AMOUNT = { cash: 50, health: HEAL, armor: ARMOR, ammo: 12, shard: SHARD_CASH, data: 1, case: 1 };
const _m = new Matrix4();

/**
 * World pickups (cash, health, armor, ammo, mission items) and the 20 hidden glitch shards at city.poisOf( 'shard' ).
 * One InstancedMesh per kind; collected by walking or driving through. Emits 'pickup:collect'.
 */
export function createPickups( game ) {

	const list = [], meshes = {}, counts = {};
	let group = null, spin = 0, drops = 0;

	const toast = ( text, kind, seconds = 2.5 ) => game.events.emit( 'toast', { text, kind, seconds } );
	const t = ( k, v ) => game.i18n.t( k, v );

	/** Weapon that would use a found clip: the one in hand, otherwise the first gun. */
	function gun() {

		const { combat } = game.systems;
		if ( combat.weapon && combat.weapon !== 'fists' ) return combat.weapon;
		const o = combat.owned;
		if ( o ) for ( let i = 0; i < o.length; i ++ ) if ( o[ i ] !== 'fists' ) return o[ i ];
		return null;

	}

	const hasRoom = ( id ) => id !== null && ! ( id === game.systems.combat.weapon && game.systems.combat.ammo?.reserve >= MAX_RESERVE[ id ] );

	/** Can the player use this right now? */
	function wanted( p, c ) { return p.kind === 'health' ? c.health < c.maxHealth : p.kind === 'armor' ? c.armor < 100 : p.kind === 'ammo' ? hasRoom( gun() ) : true; }

	function collect( p, c ) {

		const { economy, combat, effects } = game.systems, { profile } = game;
		drop( p );
		let n = p.amount;
		if ( p.onCollect ) p.onCollect( p );
		else if ( p.kind === 'cash' ) { economy.add( n, 'pickup' ); toast( t( 'pick.cash', { price: money( n ) } ), 'good' ); }
		else if ( p.kind === 'health' ) { n = Math.min( n, c.maxHealth - c.health ); c.health += n; toast( t( 'pick.health', { n: Math.round( n ) } ), 'good' ); }
		else if ( p.kind === 'armor' ) { n = Math.min( n, 100 - c.armor ); c.armor += n; toast( t( 'pick.armor', { n: Math.round( n ) } ), 'good' ); }
		else if ( p.kind === 'ammo' ) { const id = gun(); n = p.fixed ? n : CLIP[ id ] ?? n; combat.addAmmo?.( id, n ); toast( t( 'pick.ammo', { n } ), 'good' ); }
		game.events.emit( 'pickup:collect', { kind: p.kind, amount: n, x: p.x, z: p.z } );

		if ( p.kind === 'shard' && p.shard && ! profile.shards.includes( p.shard ) ) {

			profile.shards.push( p.shard );
			const total = game.world.city.poisOf( 'shard' ).length, have = profile.shards.length;
			economy.add( SHARD_CASH, 'shard' );
			toast( t( 'pick.shard', { n: have, total, price: money( SHARD_CASH ) } ), 'good', 4 );
			effects.glitchBurst?.( p.x, 1, p.z, 0.8 );
			if ( have === total ) { economy.add( SHARD_BONUS, 'shards' ); toast( t( 'pick.shard.all', { total, price: money( SHARD_BONUS ) } ), 'good', 7 ); }
			economy.saveGame();

		}

	}

	function drop( p ) { if ( p.removed ) return; p.removed = true; const i = list.indexOf( p ); if ( i >= 0 ) { list[ i ] = list[ list.length - 1 ]; list.pop(); } if ( p.life > 0 ) drops --; }

	const api = {

		/** Live pickups: { kind, x, z, amount, life, removed }. */
		list,

		/**
		 * @param kind 'cash' | 'health' | 'armor' | 'ammo' | 'shard' (and the mission items 'data' | 'case')
		 * @param opts { keep: true = never expires, onCollect( pickup ) replaces the normal effect }
		 */
		spawn( kind, x, z, amount = DEFAULT_AMOUNT[ kind ], opts ) {

			if ( ! meshes[ kind ] ) return null;
			const keep = !! opts?.keep;
			if ( ! keep && drops >= MAX_DROPS ) { let old = null; for ( const q of list ) if ( q.life > 0 && ( ! old || q.life < old.life ) ) old = q; if ( old ) drop( old ); }
			const p = { kind, x, z, y: 0, amount, life: keep ? 0 : LIFETIME, phase: ( x * 7 + z * 3 ) % 6.28, removed: false, fixed: arguments.length > 3 && amount !== undefined, shard: opts?.shard ?? null, onCollect: opts?.onCollect ?? null };
			if ( ! opts?.exact ) game.physics.resolveCircle( p, 0.45 );
			p.y = game.world.city.groundHeight( p.x, p.z );
			list.push( p );
			if ( ! keep ) drops ++;
			return p;

		},
		remove( p ) { if ( p ) drop( p ); },

		init() {

			const models = createPickupModels();
			group = new Group(); group.name = 'pickups';
			for ( const kind of PICKUP_KINDS ) {

				const m = new InstancedMesh( models[ kind ].geometry, models[ kind ].material, CAPACITY );
				m.instanceMatrix.setUsage( StreamDrawUsage ); // three.js uploads "dynamic" ones again on every draw
				m.name = 'pickup_' + kind; m.frustumCulled = false; m.matrixAutoUpdate = false;
				// one hidden instance under the ground, so the boot compile covers the material
				m.count = 1; m.setMatrixAt( 0, _m.makeTranslation( 0, - 60, 0 ) );
				meshes[ kind ] = m; counts[ kind ] = 0;
				group.add( m );

			}

			game.render.scene.add( group );

			game.events.on( 'character:die', ( { character: c } ) => {

				if ( c.faction !== 'guard' && c.faction !== 'weaver' ) return;
				const r = game.rng.next();
				if ( c.faction === 'weaver' ) { if ( r < 0.5 ) api.spawn( 'armor', c.x, c.z ); else api.spawn( 'cash', c.x, c.z, game.rng.int( 20, 40 ) * 10 ); } else if ( r < 0.5 && gun() ) api.spawn( 'ammo', c.x, c.z ); else if ( r < 0.85 ) api.spawn( 'cash', c.x, c.z, game.rng.int( 3, 12 ) * 10 );

			} );

		},

		fixedUpdate( dt ) {

			spin += dt;
			const pl = game.player, c = pl.character;
			const v = pl.vehicle, x = pl.x, z = pl.z, reach = v ? v.radius + 0.8 : 1.35, r2 = reach * reach;
			const able = c && ! c.dead && ( pl.mode === 'foot' || pl.mode === 'driving' );
			for ( let i = list.length - 1; i >= 0; i -- ) {

				const p = list[ i ];
				if ( ! p ) continue; // a callback removed several
				if ( p.life > 0 && ( p.life -= dt ) <= 0 ) { p.life = 1e-6; drop( p ); continue; }
				if ( ! able ) continue;
				const dx = p.x - x, dz = p.z - z;
				if ( dx * dx + dz * dz < r2 && wanted( p, c ) ) collect( p, c );

			}

		},

		update() {

			const cam = game.render.camera.position, max = game.quality.propDistance;
			for ( const k in counts ) counts[ k ] = 0;
			for ( let i = 0; i < list.length; i ++ ) {

				const p = list[ i ], n = counts[ p.kind ];
				if ( n >= CAPACITY || ( p.x - cam.x ) ** 2 + ( p.z - cam.z ) ** 2 > max * max ) continue;
				if ( p.life > 0 && p.life < BLINK && ( p.life * 5 ) % 1 < 0.35 ) continue;
				_m.makeRotationY( spin * 1.9 + p.phase ).setPosition( p.x, p.y, p.z );
				meshes[ p.kind ].setMatrixAt( n, _m );
				counts[ p.kind ] = n + 1;

			}

			for ( const k in counts ) { const m = meshes[ k ]; m.count = counts[ k ]; m.visible = counts[ k ] > 0; if ( m.visible ) m.instanceMatrix.needsUpdate = true; }

		},

		reset() {

			for ( const p of list ) p.removed = true;
			list.length = 0; drops = 0;
			for ( const s of game.world.city.poisOf( 'shard' ) ) if ( ! game.profile.shards.includes( s.id ) ) api.spawn( 'shard', s.x, s.z, SHARD_CASH, { keep: true, shard: s.id } );

		},
		dispose() { group?.removeFromParent(); for ( const k in meshes ) meshes[ k ].dispose(); }

	};
	return api;

}
