import { Vehicle } from './vehicle.js';
import { Character } from './character.js';

/** All dynamic entities. `game.entities.vehicles` and `.characters` are plain arrays: iterate them, never edit them. */
export class Entities {

	constructor( game ) {

		this.game = game;
		this.vehicles = [];
		this.characters = [];
		this.byId = new Map();
		this._nextId = 1;

	}

	/**
	 * @param {string} defId see entities/vehicle-defs.js
	 * @param {{x:number, z:number}} pos
	 * @param {object} [opts] { owner, color }
	 */
	spawnVehicle( defId, pos, heading = 0, opts ) { return this.add( new Vehicle( this.game, defId, pos.x, pos.z, heading, opts ) ); }

	/** @param {string} kind manifest id (char_*). opts: { faction, health, armor } */
	spawnCharacter( kind, pos, heading = 0, opts ) { return this.add( new Character( this.game, kind, pos.x, pos.z, heading, opts ) ); }

	add( e ) {

		e.id = this._nextId ++;
		this.byId.set( e.id, e );
		( e.type === 'vehicle' ? this.vehicles : this.characters ).push( e );
		if ( e.type === 'vehicle' ) this._show( e );
		this.game.events.emit( 'entity:add', { entity: e } );
		return e;

	}

	/** The group of a vehicle is in the scene only while something hangs on it: three.js visits every object twice per frame. */
	_show( { group } ) {

		const { scene } = this.game.render;
		if ( group.children.length ) scene.add( group );
		group.addEventListener( 'childadded', () => { if ( ! group.parent ) scene.add( group ); } );
		group.addEventListener( 'childremoved', () => { if ( ! group.children.length ) group.removeFromParent(); } );

	}

	/** Safe to call from inside update loops and event handlers: the lists are compacted at the end of the step. */
	remove( e ) {

		if ( e.removed ) return;
		e.removed = true;
		this._dirty = true;
		this.byId.delete( e.id );
		if ( e.type === 'vehicle' ) for ( const c of e.occupants ) if ( c ) { if ( c === this.game.player?.character ) c.leaveVehicle(); else this.remove( c ); }
		this.game.events.emit( 'entity:remove', { entity: e } );
		e.dispose();

	}

	get( id ) { return this.byId.get( id ) ?? null; }

	/** Called by the game at the end of each fixed step. */
	flush() {

		if ( ! this._dirty ) return;
		this._dirty = false;
		compact( this.vehicles ); compact( this.characters );

	}

	clear() { for ( const e of [ ...this.characters, ...this.vehicles ] ) this.remove( e ); this.flush(); }

}

function compact( list ) {

	let n = 0;
	for ( let i = 0; i < list.length; i ++ ) if ( ! list[ i ].removed ) list[ n ++ ] = list[ i ];
	list.length = n;

}
