import { Sight, QuietZones, dayFactor, pickWeighted } from './ambient-util.js';
import { PedBrain } from './ped-brain.js';
import { addPoses } from './ambient-poses.js';

const RADIUS = { low: 85, medium: 95, high: 110, ultra: 125 };
const MIX = {
	downtown: [ [ 'char_ped_office', 6 ], [ 'char_ped_student', 3 ], [ 'char_ped_vendor', 1 ], [ 'char_ped_elder', 1 ] ],
	oldquarter: [ [ 'char_ped_office', 2 ], [ 'char_ped_student', 3 ], [ 'char_ped_vendor', 3 ], [ 'char_ped_elder', 3 ] ],
	other: [ [ 'char_ped_office', 2 ], [ 'char_ped_student', 3 ], [ 'char_ped_vendor', 2 ], [ 'char_ped_elder', 2 ] ]
};
const DISTRICT = { downtown: 1, oldquarter: 1, residential: 0.85, lakeside: 0.75, harbor: 0.5, void: 0.3 };

/**
 * Civilians on the sidewalk graph (the behaviour of one person is in ped-brain.js). Characters have owner 'ped' and faction 'civilian'.
 * Also takes over people who leave vehicles: `adopt(character, { x, z, knocked })`.
 */
export function createPedestrians( game ) {

	const state = { density: NaN, ambient: NaN, bulk: 0, timer: NaN, px: NaN, pz: NaN, dirX: NaN, dirZ: NaN, spawned: 0, despawned: 0, lastShot: NaN, crashT: NaN };
	state.density = state.ambient = 1; state.timer = state.px = state.pz = state.dirX = state.dirZ = 0; state.lastShot = state.crashT = - 9;
	/** @type {PedBrain[]} */
	const people = [];
	const quiet = new QuietZones();
	/** Places to stand at, by id of the closest sidewalk node. */
	const spots = new Map();
	let sight = null, cursor = 0, pick = null, pickN = 0;

	const self = {

		game, people, step: 0, weavers: false,
		get density() { return state.density * state.ambient; },
		get stats() { return { active: people.length, target: target(), spots: spots.size, spawned: state.spawned, despawned: state.despawned }; },

		/** 0..1 multiplier on the preset's number of people. A new game sets it back to 1. */
		setDensity( k ) { state.density = Math.max( 0, k ); },
		setAmbient( k ) { state.ambient = k; if ( k > 0 ) state.bulk = 2; },

		/** Removes civilians around a point; the place stays empty for `seconds`. */
		clearArea( x, z, radius, seconds = 25 ) {

			quiet.add( x, z, radius, game.time + seconds );
			for ( let i = people.length - 1; i >= 0; i -- ) { const c = people[ i ].c; if ( ( c.x - x ) ** 2 + ( c.z - z ) ** 2 < radius * radius ) despawn( i ); }

		},

		/** Something scary happened: 'gunfire' | 'explosion' | 'crash' | 'weaver'. */
		alarm( x, z, radius, kind ) {

			const r2 = radius * radius, seconds = kind === 'crash' ? 3.5 : kind === 'explosion' ? 14 : 10;
			for ( let i = 0; i < people.length; i ++ ) { const b = people[ i ], c = b.c; if ( ( c.x - x ) ** 2 + ( c.z - z ) ** 2 < r2 ) b.scare( x, z, seconds + b.nerve * 5, kind !== 'crash' ); }

		},

		/** Takes over a character that just left a vehicle: runs from (x, z), after lying on the ground when `knocked`. */
		adopt( c, { x = c.x, z = c.z, knocked = false } = {} ) {

			if ( c.removed || c.dead ) return;
			addPoses( c );
			const b = new PedBrain( self, c );
			people.push( b );
			if ( knocked ) b.knock( x, z, true ); else b.scare( x, z, 9, false );

		},

		spotsAt( node ) { return spots.get( node.id ); },
		/** A person that found no way out: replaced as soon as nobody looks. */
		giveUp( b ) { const i = people.indexOf( b ); if ( i >= 0 && ! sight.sees( b.c.x, b.c.z, 0.5 ) ) despawn( i ); },

		init() {

			sight = new Sight( game );
			buildSpots();
			const on = ( name, fn ) => game.events.on( name, fn );
			on( 'game:new', () => { state.bulk = 3; } );
			on( 'player:spawn', () => { state.bulk = Math.max( state.bulk, 2 ); } );
			on( 'weapon:fire', ( { from, to, pellet, weapon } ) => {

				if ( ! from || pellet || weapon === 'fists' || game.time - state.lastShot < 0.3 ) return;
				state.lastShot = game.time;
				self.alarm( from.x, from.z, 45, 'gunfire' );
				if ( to ) self.alarm( to.x, to.z, 14, 'gunfire' );

			} );
			on( 'explosion', ( { x, z, radius } ) => self.alarm( x, z, 55 + ( radius || 5 ) * 3, 'explosion' ) );
			on( 'vehicle:collide', ( { impulse, x, z } ) => { if ( impulse > 6 && game.time - state.crashT > 0.5 ) { state.crashT = game.time; self.alarm( x, z, 13, 'crash' ); } } );
			on( 'vehicle:hitCharacter', ( { vehicle, character, speed } ) => {

				const b = character.controller;
				if ( ! ( b instanceof PedBrain ) ) return;
				b.knock( vehicle.x, vehicle.z, speed > 4.5 );
				if ( speed > 5 ) self.alarm( character.x, character.z, 14, 'crash' );

			} );
			on( 'character:damage', ( { character, source } ) => {

				const b = character.controller;
				if ( ! ( b instanceof PedBrain ) ) return;
				const s = source && source.x !== undefined ? source : character;
				b.scare( s.x, s.z, 12, false );
				self.alarm( character.x, character.z, 12, 'gunfire' );

			} );

		},

		fixedUpdate( dt ) {

			const p = game.player;
			if ( ! p.character ) return;
			self.step ++;
			const mx = p.x - state.px, mz = p.z - state.pz;
			if ( mx * mx + mz * mz > 60 * 60 ) state.bulk = Math.max( state.bulk, 1 );
			else { const k = Math.min( 1, dt * 2 ); state.dirX += ( mx / dt - state.dirX ) * k; state.dirZ += ( mz / dt - state.dirZ ) * k; }
			state.px = p.x; state.pz = p.z;

			for ( let i = people.length - 1; i >= 0; i -- ) { const c = people[ i ].c; if ( c.removed || c.dead || c.vehicle || c.owner !== 'ped' ) forget( i ); }

			if ( state.bulk > 0 && -- state.bulk === 0 ) refill();
			else if ( state.bulk === 0 && ( state.timer -= dt ) <= 0 ) { // nobody appears in the first steps of a new game

				state.timer = 0.12;
				const missing = target() - people.length;
				for ( let k = missing > 5 ? 3 : missing > 0 ? 1 : 0; k > 0; k -- ) trySpawn( false );
				prune();
				self.weavers = false;
				const all = game.entities.characters;
				for ( let i = 0; i < all.length; i ++ ) if ( all[ i ].faction === 'weaver' ) { self.weavers = true; break; }
				threatened( p );

			}

		},

		update() {},

		reset() {

			for ( const b of people ) b.drop();
			people.length = 0;
			quiet.reset(); sight?.reset(); self.step = cursor = 0;
			state.density = 1; state.bulk = 3; state.timer = 0; state.lastShot = state.crashT = - 9; state.dirX = state.dirZ = state.px = state.pz = 0;

		},

		dispose() {}

	};

	const target = () => Math.round( game.quality.pedestrians * self.density * dayFactor( game.world.env.hour, 2 ) * ( DISTRICT[ game.player.district ] ?? 1 ) * ( 1 - 0.55 * game.world.env.weather.rain ) );

	/** The player points a gun at somebody close, or runs into them. */
	function threatened( p ) {

		const me = p.character;
		if ( me.vehicle ) return;
		const armed = me.aiming && game.systems.combat.weapon !== 'fists', rush = me.moveSpeed > 5.5;
		if ( ! armed && ! rush ) return;
		for ( let i = 0; i < people.length; i ++ ) {

			const b = people[ i ], dx = b.c.x - me.x, dz = b.c.z - me.z, d2 = dx * dx + dz * dz;
			if ( armed && d2 < 100 && dx * Math.sin( me.heading ) + dz * Math.cos( me.heading ) > 0.85 * Math.sqrt( d2 ) ) b.scare( me.x, me.z, 6, true );
			else if ( rush && d2 < 0.75 && b.state !== 'stumble' ) b.knock( me.x, me.z, false );

		}

	}

	// ---- population --------------------------------------------------------------------------------------------

	const radius = () => RADIUS[ game.qualityName ] ?? 95;

	function refill() {

		const r = radius() + 20;
		for ( let i = people.length - 1; i >= 0; i -- ) { const c = people[ i ].c; if ( ( c.x - state.px ) ** 2 + ( c.z - state.pz ) ** 2 > r * r ) despawn( i ); }
		const want = target();
		for ( let k = 0; k < want * 6 && people.length < want; k ++ ) trySpawn( true );

	}

	function choose( node ) { if ( node.links.length && game.rng.next() * ++ pickN < 1 ) pick = node; }

	function trySpawn( bulk ) {

		const { rng, physics, world } = game, R = radius();
		const a = rng.next() * Math.PI * 2, r = ( bulk ? 6 : 18 ) + rng.next() * ( R - 14 );
		pick = null; pickN = 0;
		world.city.walkGrid.each( state.px + state.dirX * 2 + Math.sin( a ) * r, state.pz + state.dirZ * 2 + Math.cos( a ) * r, 24, choose );
		if ( ! pick ) return false;
		const node = pick, places = spots.get( node.id );
		let spot = null, link = null, other = null, x, z;
		if ( places && rng.chance( 0.45 ) ) for ( const s of places ) if ( ! s.by && s.prop.alive && ( ! spot || rng.chance( 0.4 ) ) ) spot = s;
		if ( spot ) { x = spot.x; z = spot.z; } else {

			link = rng.pick( node.links );
			if ( link.kind === 'cross' ) return false;
			other = world.city.walkNode( link.to );
			const t = rng.range( 0.05, 0.95 );
			x = node.x + ( other.x - node.x ) * t; z = node.z + ( other.z - node.z ) * t;
			if ( ( Math.abs( x ) > 566 || Math.abs( z ) > 566 ) && rng.chance( 0.75 ) ) return false; // the promenade along the void is quiet

		}

		const d2 = ( x - state.px ) ** 2 + ( z - state.pz ) ** 2;
		if ( d2 < ( bulk ? 64 : 225 ) || d2 > ( R + 20 ) ** 2 || quiet.has( x, z, game.time ) ) return false;
		if ( ! bulk && sight.distSq( x, z ) < ( game.quality.characterDistance + 2 ) ** 2 && sight.sees( x, z, 0.5 ) ) return false;
		if ( ! spot?.sit && ! physics.isFree( x, z, 0.27 ) ) return false;
		for ( const b of people ) if ( ( b.c.x - x ) ** 2 + ( b.c.z - z ) ** 2 < 0.8 ) return false;

		const district = world.city.districtAt( x, z );
		const kind = spot?.vendor ? 'char_ped_vendor' : pickWeighted( rng, MIX[ district ] ?? MIX.other );
		const c = game.entities.spawnCharacter( kind, { x, z }, spot ? spot.heading : Math.atan2( other.x - node.x, other.z - node.z ), { faction: 'civilian' } );
		c.visual.root.scale.multiplyScalar( rng.range( 0.93, 1.06 ) );
		addPoses( c );
		const b = new PedBrain( self, c );
		people.push( b );
		state.spawned ++;
		if ( spot ) b.settle( spot ); else if ( rng.chance( 0.5 ) ) b.go( node, other, link ); else b.go( other, node, other.links.find( ( l ) => l.to === node.id ) );
		return true;

	}

	/** Takes people away that are far off or too many, when nobody sees it. */
	function prune() {

		const surplus = people.length - target(), keep = radius() + 28;
		for ( let k = 0; k < 2 && people.length; k ++ ) {

			const i = cursor ++ % people.length, b = people[ i ], c = b.c;
			const d2 = ( c.x - state.px ) ** 2 + ( c.z - state.pz ) ** 2;
			if ( d2 < keep * keep && ( surplus <= 0 || d2 < 20 * 20 ) ) continue;
			if ( sight.distSq( c.x, c.z ) > ( game.quality.characterDistance + 2 ) ** 2 || ! sight.sees( c.x, c.z, 0.5 ) ) despawn( i );

		}

	}

	function forget( i ) { const b = people[ i ]; b.drop(); people[ i ] = people[ people.length - 1 ]; people.pop(); return b; }
	function despawn( i ) { const c = forget( i ).c; state.despawned ++; game.entities.remove( c ); }

	/** Standing and sitting places from the street furniture. */
	function buildSpots() {

		const { city } = game.world, near = ( n ) => n.kind === 'side' || n.kind === 'corner';
		const add = ( prop, right, front, turn, extra ) => {

			// prop faces +Z in its own frame; its right-hand side is (-cos, sin)
			const s = Math.sin( prop.yaw ), c = Math.cos( prop.yaw );
			const x = prop.x + s * front - c * right, z = prop.z + c * front + s * right;
			if ( ! extra?.sit && ! game.physics.isFree( x, z, 0.24 ) ) return;
			const node = city.nearestWalkNode( x, z, 30, near );
			if ( ! node ) return;
			if ( ! spots.has( node.id ) ) spots.set( node.id, [] );
			spots.get( node.id ).push( { x, z, heading: prop.yaw + turn, node, prop, by: null, sit: false, vendor: false, asNode: null, ...extra } );

		};

		for ( const p of city.props.list ) {

			if ( p.removed ) continue;
			if ( p.kind === 'prop_stall' ) { add( p, 1.6, 0, 0.5, { vendor: true } ); add( p, - 1.6, 0.1, Math.PI * 0.5 ); add( p, 0.45, 0.95, Math.PI ); add( p, - 0.5, 0.95, Math.PI ); }
			else if ( p.kind === 'prop_busstop' ) for ( const x of [ - 2.8, - 2.1, 2.1, 2.9 ] ) add( p, x, 0, 0 );
			else if ( p.kind === 'prop_bench' ) for ( const x of [ - 0.42, 0.42 ] ) add( p, x, 0.06, 0, { sit: true } );
			else if ( p.kind === 'prop_vending' ) add( p, 0, 0.85, Math.PI );

		}

	}

	return self;

}
