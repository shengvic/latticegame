import { hash2 } from '../core/math.js';
import { PointGrid } from '../world/point-grid.js';

/** Parked vehicles per preset, share of the kerb that is taken, and how far they are streamed. */
const LIMITS = { low: [ 20, 0.13 ], medium: [ 36, 0.2 ], high: [ 52, 0.26 ], ultra: [ 70, 0.32 ] };
const REACH = 150;
/** From here on a car may appear in view: it is a few pixels in the haze. */
const FAR = 125;
/** Seconds a spot stays empty after its car was taken or wrecked, and seconds a moved car is remembered. */
const EMPTY_FOR = 300, REMEMBER = 300;

const CARS = [ 'veh_hatch', 'veh_hatch', 'veh_hatch', 'veh_taxi', 'veh_van', 'veh_van', 'veh_sport', 'veh_hatch' ];

/**
 * Parked cars and scooters. Whether a spot is taken, by what and in which colour is a pure function of the spot, so a car that was streamed
 * out is back, identical, when the player returns. Spots whose car was moved or taken keep a note for a few minutes.
 */
export class ParkedCars {

	constructor( traffic ) {

		this.traffic = traffic; this.game = traffic.game;
		this.live = []; // { spot, vehicle }
		this.taken = new Set(); // spot ids with a live vehicle
		this.notes = new Map(); // spot id -> { until, empty, x, z, heading, health }
		this.grid = null; this.timer = 0; this.cursor = 0;

	}

	init() {

		this.grid = new PointGrid( 40 );
		for ( const p of this.game.world.city.parking ) this.grid.insert( p.x, p.z, p );

	}

	get limit() { return ( LIMITS[ this.game.qualityName ] ?? LIMITS.medium )[ 0 ]; }

	/** Vehicle definition for a spot, or null when it is free. Scooters stand in groups of three to five. */
	_model( spot ) {

		const share = ( LIMITS[ this.game.qualityName ] ?? LIMITS.medium )[ 1 ];
		if ( spot.size === 'car' ) return hash2( spot.id, 11 ) < share ? CARS[ Math.floor( hash2( spot.id, 12 ) * CARS.length ) ] : null;
		// spots of one rack share the rack's roll: neighbours are 1.05 m apart, racks 6.6 m
		return hash2( Math.round( spot.x / 6.6 ) * 977 + Math.round( spot.z / 6.6 ), 13 ) < share * 0.75 && hash2( spot.id, 14 ) < 0.8 ? 'veh_scooter' : null;

	}

	/** One bit of work every few steps; `bulk` fills the neighbourhood at once (new game, teleport). */
	update( dt, bulk ) {

		if ( ( this.timer -= dt ) > 0 && ! bulk ) return;
		this.timer = 0.12;
		const { game, traffic } = this, { x, z } = game.player, now = game.time;

		// --- forget cars that are gone, store away the ones that are far off
		for ( let i = this.live.length - 1; i >= 0; i -- ) {

			const { spot, vehicle: v } = this.live[ i ];
			if ( ! v.removed && v.owner === 'parked' && ! v.destroyed ) continue;
			this._drop( i );
			if ( v.removed && ! v.destroyed ) continue;
			this.notes.set( spot.id, { until: now + EMPTY_FOR, empty: true } );
			traffic.leave( v );

		}

		const n = this.live.length;
		for ( let k = 0; k < ( bulk ? n : Math.min( n, 3 ) ); k ++ ) {

			const i = bulk ? n - 1 - k : this.cursor ++ % this.live.length, r = this.live[ i ];
			if ( ! r ) continue;
			const d2 = ( r.vehicle.x - x ) ** 2 + ( r.vehicle.z - z ) ** 2;
			if ( d2 > ( REACH + 25 ) ** 2 && ( bulk || d2 > 260 * 260 || ! traffic.sight.sees( r.vehicle.x, r.vehicle.z, 2 ) ) ) this._store( i );

		}

		if ( traffic.density <= 0 ) return;
		let budget = bulk ? 200 : 2;
		while ( budget -- > 0 ) { if ( ! this._fill( x, z, now, bulk ) && bulk ) break; }

	}

	/** Puts a car on the closest empty spot that should have one. */
	_fill( x, z, now, bulk ) {

		_q.x = x; _q.z = z; _q.now = now; _bulk = bulk; _me = this; _phase = ( _phase + 1 ) % 8; _best = null; _q.bd = REACH * REACH;
		this.grid.each( x, z, REACH, consider );
		const spot = _best;
		if ( ! spot ) return false;
		if ( this.live.length >= this.limit ) {

			// full: trade the farthest unseen car for one that is clearly closer
			let far = - 1, fd = _q.bd * 1.7 + 900;
			for ( let i = 0; i < this.live.length; i ++ ) { const v = this.live[ i ].vehicle, d2 = ( v.x - x ) ** 2 + ( v.z - z ) ** 2; if ( d2 > fd ) { fd = d2; far = i; } }
			if ( far < 0 || this.traffic.sight.sees( this.live[ far ].vehicle.x, this.live[ far ].vehicle.z, 2 ) ) return false;
			this._store( far );

		}

		const note = this.notes.get( spot.id ), id = this._model( spot );
		const px = note?.x ?? spot.x, pz = note?.z ?? spot.z;
		if ( ! this.game.physics.isFree( px, pz, id === 'veh_scooter' ? 0.3 : 1 ) ) { this.notes.set( spot.id, { until: now + 20, empty: true } ); return true; }
		const colors = this.traffic.colors( id );
		const jitter = ( hash2( spot.id, 15 ) - 0.5 ) * 0.12;
		const v = this.game.entities.spawnVehicle( id, { x: px, z: pz }, note?.heading ?? spot.heading + jitter, { owner: 'parked', color: colors[ Math.floor( hash2( spot.id, 16 ) * colors.length ) ] } );
		if ( note?.health ) v.health = note.health;
		v.asleep = true;
		this.notes.delete( spot.id );
		this.live.push( { spot, vehicle: v } );
		this.taken.add( spot.id );
		return true;

	}

	/** Streams a car out; a moved or damaged one is remembered. */
	_store( i ) {

		const { spot, vehicle: v } = this.live[ i ];
		if ( ( v.x - spot.x ) ** 2 + ( v.z - spot.z ) ** 2 > 0.1 || v.health < v.def.health ) this.notes.set( spot.id, { until: this.game.time + REMEMBER, empty: false, x: v.x, z: v.z, heading: v.heading, health: v.health } );
		this._drop( i );
		this.game.entities.remove( v );

	}

	_drop( i ) { const r = this.live[ i ]; this.taken.delete( r.spot.id ); this.live[ i ] = this.live[ this.live.length - 1 ]; this.live.pop(); }

	clearArea( x, z, r, until ) {

		for ( let i = this.live.length - 1; i >= 0; i -- ) {

			const { spot, vehicle: v } = this.live[ i ];
			if ( ( v.x - x ) ** 2 + ( v.z - z ) ** 2 > r * r || v.owner !== 'parked' || v.driver ) continue;
			this._drop( i ); this.game.entities.remove( v );
			this.notes.set( spot.id, { until, empty: true } );

		}

	}

	/** Expired notes are thrown away so the map cannot grow for ever. */
	tidy( now ) { for ( const [ id, n ] of this.notes ) if ( n.until < now ) this.notes.delete( id ); }

	reset() { this.cursor = 0; _phase = 0; this.live.length = 0; this.taken.clear(); this.notes.clear(); this.timer = 0; }

}

/** Centre, time and best distance of the search, off the heap. */
const _q = { x: NaN, z: NaN, now: NaN, bd: NaN };
let _phase = 0, _bulk = false, _me = null, _best = null;

function consider( spot ) {

	// a different eighth of the spots each time keeps the view tests cheap
	if ( ! _bulk && spot.id % 8 !== _phase ) return;
	const d2 = ( spot.x - _q.x ) ** 2 + ( spot.z - _q.z ) ** 2;
	if ( d2 >= _q.bd || _me.taken.has( spot.id ) || ! _me._model( spot ) ) return;
	const note = _me.notes.get( spot.id );
	if ( note && note.empty && note.until > _q.now ) return;
	if ( _me.traffic.quiet.has( spot.x, spot.z, _q.now ) ) return;
	if ( _bulk ? d2 < 8 * 8 : d2 < 20 * 20 || ( d2 < FAR * FAR && _me.traffic.sight.sees( spot.x, spot.z, spot.size === 'car' ? 2 : 1 ) ) ) return;
	_q.bd = d2; _best = spot;

}
