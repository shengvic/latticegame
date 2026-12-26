import { Game } from './core/game.js';
import { QUALITY } from './core/config.js';
import { installDebug } from './core/debug.js';

/**
 * `#low`, `#high` ... pick a preset, `#webgl2` the compatible renderer (only a plain `#name` survives on the host page); both together
 * as `#low,webgl2`. `#quality=low` and `?quality=low` are for local use.
 */
function bootOptions() {

	const words = location.hash.slice( 1 ).split( /[,+&]/ ), read = ( s ) => new URLSearchParams( s.replace( /^[#?]/, '' ) ).get( 'quality' );
	return { quality: words.find( ( w ) => Object.hasOwn( QUALITY, w ) ) ?? read( location.hash ) ?? read( location.search ), webgl2: words.includes( 'webgl2' ) };

}

/** Hot reload of the host page: a new published version reloads the page and hands back what snapshot() returned. Absent when run locally. */
const hot = window.claude?.hot;
let game = null, handed = hot?.data;

function start( data ) {

	if ( game ) return;
	handed = data ?? handed;
	game = new Game( { canvas: document.getElementById( 'view' ), ui: document.getElementById( 'ui' ), restored: handed, onLost: show, ...bootOptions() } );
	installDebug( game );
	game.init().catch( fatal );

}

function fatal( err ) {

	console.error( err );
	show( `LATTICE không khởi động được.\n${ err?.message ?? err }` );

}

function show( text ) {

	const box = document.getElementById( 'fatal' );
	box.hidden = false;
	box.textContent = text;

}

hot?.snapshot?.( () => { try { return game ? game.snapshot() : handed ?? {}; } catch { return {}; } } );
if ( hot?.ready ) hot.ready( start ); else start( hot?.data ?? {} );
