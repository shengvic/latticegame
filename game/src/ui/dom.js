/** Small DOM helpers shared by the UI modules. */

/** h('div.row.big', { id, text, on: { click } }, ...children). Unknown props become attributes. */
export function h( spec, props = null, ...children ) {

	const [ tag, ...classes ] = spec.split( '.' );
	const e = document.createElement( tag || 'div' );
	if ( classes.length ) e.className = classes.join( ' ' );
	if ( props ) for ( const k in props ) {

		const v = props[ k ];
		if ( v === undefined || v === null ) continue;
		if ( k === 'text' ) e.textContent = v;
		else if ( k === 'html' ) e.innerHTML = v; // only ever called with constants of this folder
		else if ( k === 'on' ) for ( const type in v ) e.addEventListener( type, v[ type ] );
		else e.setAttribute( k, v );

	}

	for ( const c of children ) if ( c !== null && c !== undefined ) e.append( c );
	return e;

}

/** Replaces the content of `e` with text in which every `[X]` becomes a key cap. */
export function rich( e, text ) {

	e.textContent = '';
	for ( const part of String( text ).split( /(\[[^\]]+\])/ ) ) {

		if ( ! part ) continue;
		if ( part.length > 2 && part[ 0 ] === '[' ) e.append( h( 'kbd', { text: part.slice( 1, - 1 ) } ) );
		else e.append( part );

	}

	return e;

}

const media = window.matchMedia?.( '(prefers-reduced-motion: reduce)' );
export const reducedMotion = () => !! media?.matches;

/** Phones and tablets: a touch screen and nothing that points precisely. Unknown answers count as a normal computer. */
export const touchOnly = () => !! window.matchMedia?.( '(any-pointer: coarse)' ).matches && ! window.matchMedia( '(any-pointer: fine)' ).matches;

/** One-shot Web Animations call; with reduced motion only the opacity part is kept. */
export function animate( e, frames, options ) {

	if ( ! e.animate ) return null;
	if ( reducedMotion() ) frames = frames.map( ( { opacity = 1, offset } ) => ( offset === undefined ? { opacity } : { opacity, offset } ) );
	return e.animate( frames, options );

}

/**
 * Grabs the pointer from inside a user gesture. Browsers refuse for about a second after Esc; that refusal must not
 * switch to drag-look for good when locking has worked before in this session.
 */
export function createPointerGrab( game ) {

	let worked = false, timer = 0;
	const { events, input } = game;
	events.on( 'input:locked', ( { locked } ) => { if ( locked ) worked = true; } );
	return () => {

		clearTimeout( timer );
		if ( worked ) input.lockRefused = false;
		input.requestLock();
		if ( worked ) timer = setTimeout( () => { if ( ! input.locked ) input.lockRefused = false; }, 400 );

	};

}

/** Finite-number guard for values read from other systems. */
export const num = ( v, fallback = 0 ) => ( typeof v === 'number' && Number.isFinite( v ) ? v : fallback );
