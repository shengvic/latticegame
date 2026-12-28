/**
 * Synchronous typed event bus.
 *
 * Every event name must be listed in EVENTS (emitting an unknown one warns once in dev), so the
 * catalog below is the documentation. Payload objects are owned by the emitter: copy what you
 * need, never keep the reference.
 */
export const EVENTS = {
	// --- core
	'state:change': '{ from, to } game state machine moved (boot|loading|menu|playing|paused)',
	'game:new': '{ opts } a new game started; every system has been reset',
	'loading:progress': '{ value 0..1, label }',
	'assets:model': '{ id } a model that was still loading when the title screen opened is ready now (getModel(id))',
	'assets:image': '{ id } a picture of the manifest is decoded (getImage(id))',
	'quality:change': '{ name, preset }',
	'settings:change': '{ key, value }',
	'input:action': '{ action, down } raw action edge, fires in menus and while paused too (UI only)',
	'input:locked': '{ locked } pointer lock gained / lost',
	'save:written': '{ slot }',
	// --- world
	'time:hour': '{ hour } the integer in-game hour changed',
	'weather:change': '{ from, to }',
	'district:enter': '{ district, name } the player entered another district',
	'prop:broken': '{ prop, x, z, speed, by } a breakable prop was knocked over',
	// --- entities
	'entity:add': '{ entity }',
	'entity:remove': '{ entity }',
	'character:damage': '{ character, amount, source, kind }',
	'character:die': '{ character, source, kind }',
	'character:derez': '{ character, x, y, z } FX should unravel this body now',
	'character:footstep': '{ character, x, z, running }',
	'vehicle:enter': '{ vehicle, character, seat }',
	'vehicle:exit': '{ vehicle, character, seat }',
	'vehicle:jacked': '{ vehicle, by, driver } the player pulled an NPC driver out',
	'vehicle:collide': '{ vehicle, other, x, z, impulse } impulse is the speed change in m/s; other: Vehicle | static collider',
	'vehicle:hitCharacter': '{ vehicle, character, speed, x, z } speed = what the moving vehicle brings into the hit; nobody is "hit" by a parked one',
	'vehicle:damage': '{ vehicle, amount, source, kind }',
	'vehicle:destroyed': '{ vehicle, source, kind } health reached 0 (combat/effects do the explosion)',
	'vehicle:horn': '{ vehicle, down }',
	'vehicle:skid': '{ vehicle, intensity 0..1 } sent every step while tyres slip',
	// --- player
	'player:spawn': '{ x, z, heading, reason: new|teleport|wasted|caught|load }',
	'player:wasted': '{ source }',
	'player:caught': '{}',
	'player:weapon': '{ id }',
	'player:style': '{ kind: nearmiss|drift|air, amount 0..1, x, z } something daring that worked',
	// --- UI hooks
	'prompt:set': '{ id, key, text } show an interaction prompt',
	'prompt:clear': '{ id }',
	'toast': '{ text, kind: info|good|bad, seconds }',
	'subtitle': '{ speaker, text, seconds }',
	// --- pursuit
	'crime': '{ kind, x, z, severity, witnesses }',
	'trace:change': '{ level, previous, escaped } escaped: the player stayed out of sight until it was over',
	'trace:cooldown': '{ active, remaining, total }',
	'seam:open': '{ x, y, z, heading, seconds, kind } a seam tears open there, facing `heading`, fully open after `seconds`; a Weaver steps out of it',
	// --- combat / fx
	'weapon:fire': '{ shooter, weapon, from, to, hit, pellet, head } head: the player hit a head',
	'weapon:reload': '{ shooter, weapon }',
	'explosion': '{ x, y, z, radius, source }',
	'ability:start': '{ id }',
	'ability:end': '{ id }',
	// --- progress
	'cash:change': '{ cash, delta, reason }',
	'pickup:collect': '{ kind, amount, x, z }',
	'mission:start': '{ id }',
	'mission:objective': '{ id, text, target: {x,z}|null }',
	'mission:end': '{ id, result: pass|fail, reason }',
	// --- audio / ui
	'sfx': '{ id, x, y, z, volume, rate } request a one-shot; omit the position for a UI sound',
	'radio:change': '{ station }'
};

export class EventBus {

	constructor() {

		this._handlers = new Map();
		this._warned = new Set();

	}

	/** Subscribes; returns an unsubscribe function. */
	on( name, fn ) {

		this._check( name );
		let list = this._handlers.get( name );
		if ( ! list ) this._handlers.set( name, list = [] );
		list.push( fn );
		return () => this.off( name, fn );

	}

	once( name, fn ) {

		const off = this.on( name, ( payload ) => { off(); fn( payload ); } );
		return off;

	}

	off( name, fn ) {

		const list = this._handlers.get( name );
		if ( ! list ) return;
		const next = list.filter( ( f ) => f !== fn );
		this._handlers.set( name, next ); // replaced, so an emit in progress is not disturbed

	}

	/** Calls every handler in subscription order. One failing handler does not stop the others. */
	emit( name, payload ) {

		this._check( name );
		const list = this._handlers.get( name );
		if ( ! list ) return;
		for ( let i = 0; i < list.length; i ++ ) {

			try { list[ i ]( payload ); } catch ( err ) { console.error( `[events] handler of "${ name }" failed`, err ); }

		}

	}

	_check( name ) {

		if ( name in EVENTS || this._warned.has( name ) ) return;
		this._warned.add( name );
		console.warn( `[events] "${ name }" is not in the catalog (core/events.js)` );

	}

}
