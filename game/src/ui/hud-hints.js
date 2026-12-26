import { h, rich, animate } from './dom.js';

const SECONDS = 10, GAP = 6;

/**
 * First-time hints. Each is shown once per browser (save slot 'hints'), one at a time, and leaves after a few seconds,
 * with Enter, or as soon as the player does what it says. The 'hints' setting turns them off.
 */
export function createHints( game, box ) {

	const text = h( 'div.hint-text' ), foot = h( 'div.hint-foot' );
	box.append( text, foot );
	let seen = new Set( Array.isArray( game.save.get( 'hints' ) ) ? game.save.get( 'hints' ) : [] );
	const queue = [];
	/** Most urgent first: whoever breaks the law wants to know what the bars mean, everybody else learns to walk before anything. */
	const ORDER = [ 'trace', 'move', 'vehicle', 'drive', 'weapon', 'abilities', 'map' ];
	/** Nothing is going on: on foot, no mission or job, nobody after the player. */
	const free = () => { const p = game.player, S = game.systems; return p.mode === 'foot' && ! p.character?.dead && p.inputEnabled && ! S.missions?.active && ! ( S.trace?.level > 0 ); };
	/** A hint waits until it fits the moment. */
	const FITS = { move: () => ! game.player.vehicle, vehicle: () => game.player.mode === 'foot' && !! game.player.nearVehicle, drive: () => !! game.player.vehicle, abilities: free };
	const next = () => { for ( const id of ORDER ) if ( queue.includes( id ) && ( ! FITS[ id ] || FITS[ id ]() ) ) return id; return null; };
	const s = { id: null, left: 0, gap: 2, clock: 0, wait: false };
	/** input action -> hint it answers */
	const ANSWERS = { enter: 'vehicle', map: 'map', aim: 'weapon', dash: 'abilities', overclock: 'abilities' };

	function want( id ) { if ( game.settings.hints !== false && ! seen.has( id ) && s.id !== id && ! queue.includes( id ) ) queue.push( id ); }

	function mark( id ) { if ( seen.has( id ) ) return; seen.add( id ); game.save.set( 'hints', [ ...seen ] ); }

	function hide() { if ( ! s.id ) return; s.id = null; s.gap = GAP; box.classList.add( 'off' ); }

	function fill() { rich( text, game.i18n.t( 'hint.' + s.id ) ); rich( foot, game.i18n.t( 'hint.dismiss' ) ); }

	function show( id ) {

		s.id = id; s.left = SECONDS;
		mark( id );
		fill();
		box.classList.remove( 'off' );
		animate( box, [ { opacity: 0, transform: 'translateX(-1.5rem)' }, { opacity: 1, transform: 'none' } ], { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' } );

	}

	const on = ( n, fn ) => game.events.on( n, fn );
	on( 'vehicle:enter', ( { character } ) => { if ( character !== game.player.character ) return; if ( s.id === 'vehicle' ) { hide(); s.gap = 1; } mark( 'vehicle' ); want( 'drive' ); } );
	on( 'player:weapon', ( p ) => { if ( p?.id && p.id !== 'fists' ) want( 'weapon' ); } );
	on( 'trace:change', ( { level, previous } ) => { if ( level > previous ) want( 'trace' ); } );
	on( 'input:action', ( { action, down } ) => {

		if ( ! down || game.state !== 'playing' ) return;
		if ( action === 'confirm' ) hide();
		const id = ANSWERS[ action ];
		if ( id && s.id === id && s.left < SECONDS - 1 ) hide();

	} );
	on( 'settings:change', ( { key, value } ) => { if ( key === 'hints' ) { if ( value ) { seen = new Set(); game.save.set( 'hints', [] ); } else { queue.length = 0; hide(); } } } );

	return {

		refresh() { if ( s.id ) fill(); },
		/** `wait`: dialogue or a full-screen moment has the floor; the hint steps aside and keeps its time. */
		update( dt, wait = false ) {

			if ( s.wait !== wait ) { s.wait = wait; box.classList.toggle( 'waiting', wait ); }
			if ( wait ) return;
			s.clock += dt;
			if ( s.clock > 2.5 ) { want( 'move' ); want( 'vehicle' ); want( 'abilities' ); }
			if ( s.clock > 45 ) want( 'map' );
			if ( s.id ) { if ( ( s.left -= dt ) <= 0 ) hide(); } else if ( s.gap > 0 ) s.gap -= dt; else if ( queue.length ) { const id = next(); if ( id ) { queue.splice( queue.indexOf( id ), 1 ); show( id ); } }

		},
		reset() { queue.length = 0; s.id = null; s.gap = 0; s.clock = 0; box.classList.add( 'off' ); }

	};

}
