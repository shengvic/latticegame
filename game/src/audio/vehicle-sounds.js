import { Loop } from './voices.js';
import { clamp, damp } from '../core/math.js';

/** Upper end of each gear as a fraction of the top speed. */
const GEARS = [ 0.15, 0.31, 0.52, 0.76, 1.08 ];
const NPC_ENGINES = 4, SIRENS = 3, SKIDS = 3, HORNS = 4;
const ENGINE_RANGE = 55, SIREN_RANGE = 230, SKID_RANGE = 80, HORN_RANGE = 120;
/** A forgotten horn (driver removed, controller swapped) falls silent after this many game seconds. */
const NPC_HORN_MAX = 4;

class Slot {

	constructor( mixer, bank ) { this.loop = new Loop( mixer, bank, mixer.world ); this.vehicle = null; this.keep = false; this.since = 0; this.stamp = 0; this.level = 0; this.rpm = 0; this.gear = 0; this.tone = 1; }

	free( fade = 0.05 ) { this.loop.stop( fade ); this.vehicle = null; this.keep = false; this.rpm = 0; this.gear = 0; }

}

/** Engines, sirens, skids and horns. All of them are loops that follow a vehicle. */
export class VehicleSounds {

	constructor( game, mixer, bank, listener ) {

		this.game = game; this.listener = listener;
		const make = ( n ) => Array.from( { length: n }, () => new Slot( mixer, bank ) );
		this.player = make( 1 )[ 0 ];
		this.engines = make( NPC_ENGINES ); this.sirens = make( SIRENS ); this.skids = make( SKIDS ); this.horns = make( HORNS );
		this.all = [ this.player, ...this.engines, ...this.sirens, ...this.skids, ...this.horns ];
		this._near = new Array( NPC_ENGINES ).fill( null ); this._nearD = new Float64Array( NPC_ENGINES );
		this._scan = 0;

	}

	reset() { for ( const s of this.all ) s.free(); this._scan = 0; }

	forget( vehicle ) { for ( const s of this.all ) if ( s.vehicle === vehicle ) s.free(); }

	horn( vehicle, down ) {

		let slot = null;
		for ( const s of this.horns ) if ( s.vehicle === vehicle ) slot = s;
		if ( ! down ) { slot?.free( 0.02 ); return; }
		if ( slot ) return;
		const mine = vehicle === this.game.player.vehicle;
		const l = this.listener.locate( vehicle.x, 1, vehicle.z, 9, HORN_RANGE );
		if ( ! mine && l.gain < 0.02 ) return;
		for ( const s of this.horns ) if ( ! s.vehicle ) { slot = s; break; }
		if ( ! slot && mine ) { slot = this.horns[ 0 ]; slot.free( 0.02 ); }
		if ( ! slot ) return;
		slot.vehicle = vehicle; slot.since = this.game.time;
		slot.tone = mine ? 1 : 0.94 + ( vehicle.id * 7 % 13 ) / 100;
		if ( ! slot.loop.start( vehicle.def?.sfx?.horn ?? 'sfx_horn_car', mine ? 0.8 : l.gain, mine ? 0 : l.pan, slot.tone, 0.004 ) ) slot.vehicle = null;

	}

	skid( vehicle, intensity ) {

		let slot = null, spare = null;
		for ( const s of this.skids ) { if ( s.vehicle === vehicle ) slot = s; else if ( ! s.vehicle ) spare ??= s; }
		if ( ! slot ) {

			const mine = vehicle === this.game.player.vehicle;
			if ( ! mine && ( vehicle.x - this.listener.x ) ** 2 + ( vehicle.z - this.listener.z ) ** 2 > SKID_RANGE * SKID_RANGE ) return;
			slot = spare ?? ( mine ? this.skids[ 0 ] : null );
			if ( ! slot ) return;
			if ( slot.vehicle ) slot.free();
			slot.vehicle = vehicle; slot.level = 0;

		}

		slot.level = clamp( intensity, 0, 1 ); slot.stamp = this.game.time;

	}

	update( dt ) {

		const { game } = this, mine = game.player.vehicle;
		if ( ( this._scan -= dt ) <= 0 ) {

			this._scan = 0.2;
			this._assign( this.engines, game.qualityName === 'low' ? 2 : NPC_ENGINES, ENGINE_RANGE, hasEngine, mine );
			this._assign( this.sirens, SIRENS, SIREN_RANGE, hasSiren, null );

		}

		this._player( mine, dt );
		const l = this.listener;
		for ( let i = 0; i < this.engines.length; i ++ ) {

			const s = this.engines[ i ], v = s.vehicle;
			if ( ! v ) continue;
			if ( v.removed || v === mine || ! hasEngine( v ) ) { s.free(); continue; }
			l.locate( v.x, 0.8, v.z, 5, ENGINE_RANGE );
			const g = ( 0.3 + 0.25 * Math.max( 0, v.controls.throttle ) ) * l.gain, r = this._rate( s, v, dt ) * l.doppler( v.x, v.z, v.vx, v.vz );
			if ( s.loop.playing ) s.loop.set( g, l.pan, r ); else s.loop.start( engineId( v ), g, l.pan, r, 0.12 );

		}

		for ( let i = 0; i < this.sirens.length; i ++ ) {

			const s = this.sirens[ i ], v = s.vehicle;
			if ( ! v ) continue;
			if ( v.removed || ! hasSiren( v ) ) { s.free( 0.08 ); continue; }
			l.locate( v.x, 1.5, v.z, 12, SIREN_RANGE );
			const g = 0.7 * l.gain, r = ( 0.97 + ( v.id % 5 ) * 0.015 ) * l.doppler( v.x, v.z, v.vx, v.vz );
			if ( s.loop.playing ) s.loop.set( g, l.pan, r ); else s.loop.start( 'sfx_siren', g, l.pan, r, 0.1 );

		}

		for ( let i = 0; i < this.skids.length; i ++ ) {

			const s = this.skids[ i ], v = s.vehicle;
			if ( ! v ) continue;
			if ( v.removed || game.time - s.stamp > 0.09 || game.time < s.stamp ) { s.free( 0.04 ); continue; }
			l.locate( v.x, 0.2, v.z, 7, SKID_RANGE );
			const g = s.level * ( v === mine ? 0.9 : l.gain * 0.8 ), p = v === mine ? 0 : l.pan, r = 0.84 + s.level * 0.26;
			if ( s.loop.playing ) s.loop.set( g, p, r ); else s.loop.start( 'sfx_skid', g, p, r, 0.03 );

		}

		for ( let i = 0; i < this.horns.length; i ++ ) {

			const s = this.horns[ i ], v = s.vehicle;
			if ( ! v ) continue;
			if ( v.removed || v.destroyed || ( v !== mine && game.time - s.since > NPC_HORN_MAX ) ) { s.free( 0.02 ); continue; }
			l.locate( v.x, 1, v.z, 9, HORN_RANGE );
			if ( v === mine ) s.loop.set( 0.8, 0, s.tone ); else s.loop.set( l.gain, l.pan, s.tone * l.doppler( v.x, v.z, v.vx, v.vz ) );

		}

	}

	_player( v, dt ) {

		const s = this.player;
		if ( s.vehicle !== v ) { if ( s.vehicle ) s.free( 0.12 ); s.vehicle = v; }
		if ( ! v ) return;
		if ( ! hasEngine( v ) ) { s.loop.stop( 0.1 ); return; }
		const throttle = Math.abs( v.controls.throttle ), r = this._rate( s, v, dt );
		const g = 0.3 + 0.28 * throttle + 0.12 * s.rpm;
		if ( s.loop.playing ) s.loop.set( g, 0, r ); else s.loop.start( engineId( v ), g, 0, r, 0.1 );

	}

	/** Playback rate from speed and throttle: gears for cars, one stepless climb for the scooter. */
	_rate( s, v, dt ) {

		const sp = Math.abs( v.speed ) / v.def.top, throttle = Math.max( 0, v.controls.throttle * ( v.speed < - 0.5 ? - 1 : 1 ) );
		let rpm;
		if ( v.def.kind === 'scooter' ) rpm = sp * 0.85 + throttle * 0.25;
		else {

			while ( s.gear < GEARS.length - 1 && sp > GEARS[ s.gear ] ) s.gear ++;
			while ( s.gear > 0 && sp < GEARS[ s.gear - 1 ] * 0.82 ) s.gear --;
			rpm = sp / GEARS[ s.gear ] * 0.85 + throttle * 0.15;

		}

		s.rpm = damp( s.rpm, clamp( rpm, 0, 1.1 ), 9, dt );
		return v.def.kind === 'scooter' ? 0.6 + s.rpm * 1.15 : ( 0.62 + s.rpm * 1.2 ) * ( v.def.id === 'veh_sport' ? 1.18 : v.def.id === 'veh_van' ? 0.85 : 1 );

	}

	/** Gives the `n` nearest matching vehicles a slot. Current holders are favoured a little so that slots do not flicker. */
	_assign( slots, n, range, match, except ) {

		const { vehicles } = this.game.entities, near = this._near, dist = this._nearD, l = this.listener;
		for ( let i = 0; i < n; i ++ ) { near[ i ] = null; dist[ i ] = range; }
		for ( let i = 0; i < vehicles.length; i ++ ) {

			const v = vehicles[ i ];
			if ( v === except || v.removed || ! match( v ) ) continue;
			let d = Math.sqrt( ( v.x - l.x ) ** 2 + ( v.z - l.z ) ** 2 );
			for ( let k = 0; k < slots.length; k ++ ) if ( slots[ k ].vehicle === v ) d *= 0.85;
			if ( d >= dist[ n - 1 ] ) continue;
			let k = n - 1;
			for ( ; k > 0 && dist[ k - 1 ] > d; k -- ) { dist[ k ] = dist[ k - 1 ]; near[ k ] = near[ k - 1 ]; }
			dist[ k ] = d; near[ k ] = v;

		}

		for ( let k = 0; k < slots.length; k ++ ) {

			const s = slots[ k ];
			s.keep = false;
			for ( let i = 0; i < n; i ++ ) if ( s.vehicle && near[ i ] === s.vehicle ) { s.keep = true; near[ i ] = null; }
			if ( s.vehicle && ! s.keep ) s.free( 0.1 );

		}

		for ( let i = 0; i < n; i ++ ) if ( near[ i ] ) for ( let k = 0; k < slots.length; k ++ ) if ( ! slots[ k ].vehicle ) { slots[ k ].vehicle = near[ i ]; break; }

	}

}

/** A car somebody left keeps `engineOn`; it counts as running only while someone or something drives it. */
const hasEngine = ( v ) => ! v.destroyed && ( v.controller !== null || ( v.engineOn && v.driver !== null ) );
const hasSiren = ( v ) => v.sirenOn && ! v.destroyed;
const engineId = ( v ) => v.def.sfx?.engine ?? 'sfx_engine_car_loop';
