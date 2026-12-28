import { createInteractionMenu } from './interaction-menu.js';

const PROMPT = 'interact', SCAN = 0.1;

/**
 * World interaction points used with E: stalls, scrub booths, vendors, garages, mission contacts, mission terminals.
 * The nearest enabled point wins; its prompt goes out as 'prompt:set' / 'prompt:clear' with id 'interact'.
 *
 * A point: {
 *   x, z, radius,                 position (may move: the numbers are read again on every scan)
 *   text,                         string or () => string | null; null hides the point
 *   onInteract( game ),
 *   enabled?,                     boolean or () => boolean
 *   where?: 'foot' | 'vehicle' | 'any'   default 'foot'
 *   maxSpeed?                     fastest the vehicle may roll, default 4 m/s
 *   hold?                         seconds E has to stay down (the prompt then carries `hold` and `progress` 0..1)
 *   keep?                         a started hold stays where it was when E is let go (long holds under fire)
 *   first?                        boolean or () => boolean: wins over every other point while true
 *   anywhere?                     no position (taxi duty); any real point in reach is preferred
 * }
 */
export function createInteractions( game ) {

	const points = new Map();
	const menu = createInteractionMenu( game );
	const payload = { id: PROMPT, key: 'E', text: '', hold: 0, progress: 0 };
	let nextId = 1, current = null, shown = null, timer = 0, held = 0, spent = false, tick = 0;

	/** The progress of a point with `keep` lives on the point while another one is nearer. */
	function enterPoint( p ) { if ( current?.keep ) current.held = held; current = p; held = p?.keep ? p.held ?? 0 : 0; tick = 0; spent = false; }
	const isOn = ( p ) => p.enabled === undefined ? true : typeof p.enabled === 'function' ? !! p.enabled() : p.enabled;
	const textOf = ( p ) => typeof p.text === 'function' ? p.text() : p.text;

	function show( text ) {

		if ( text === shown ) return;
		shown = text;
		if ( text === null ) { game.events.emit( 'prompt:clear', { id: PROMPT } ); return; }
		payload.text = text; payload.hold = current?.hold ?? 0;
		payload.progress = payload.hold ? Math.min( 1, held / payload.hold ) : 0;
		// the HUD prints the text only, so the progress of a hold is part of it
		if ( payload.progress > 0.04 ) payload.text = `${ text }  ${ Math.round( payload.progress * 20 ) * 5 }%`;
		game.events.emit( 'prompt:set', payload );

	}

	/** @returns the point E would use right now, or null */
	function find() {

		const pl = game.player, c = pl.character;
		if ( ! c || c.dead || ! pl.inputEnabled || ( pl.mode !== 'foot' && pl.mode !== 'driving' ) ) return null;
		const v = pl.vehicle, x = pl.x, z = pl.z;
		let best = null, bd = Infinity;
		for ( const p of points.values() ) {

			const where = p.where ?? 'foot';
			if ( v ? where === 'foot' : where === 'vehicle' ) continue;
			let d = 1e6;
			if ( ! p.anywhere ) { const dx = p.x - x, dz = p.z - z; d = dx * dx + dz * dz; if ( d > p.radius * p.radius ) continue; }
			if ( p.first !== undefined && ( typeof p.first === 'function' ? p.first() : p.first ) ) d = - 1;
			if ( d >= bd || ( v && v.velocity > ( p.maxSpeed ?? 4 ) ) || ! isOn( p ) || textOf( p ) == null ) continue;
			bd = d; best = p;

		}

		return best;

	}

	function scan() {

		const p = find();
		if ( p !== current ) { enterPoint( p ); shown = undefined; }
		show( p ? textOf( p ) : null );

	}

	return {

		points,
		menu,
		/** The point E would use, or null. */
		get current() { return current; },
		register( point ) { points.set( nextId, point ); return nextId ++; },
		remove( id ) {

			const p = points.get( id );
			if ( ! p ) return;
			points.delete( id );
			if ( p === current ) { current = null; held = 0; show( null ); }

		},

		init() { menu.init(); },

		fixedUpdate( dt ) {

			if ( menu.isOpen ) {

				if ( current ) enterPoint( null );
				show( null );
				menu.fixedUpdate( dt );
				return;

			}

			const { input } = game, press = input.pressed( 'interact' );
			if ( ( timer -= dt ) <= 0 || press ) { timer = SCAN; scan(); }
			const p = current;
			if ( ! p ) return;
			if ( ! p.hold ) { if ( press ) { p.onInteract( game ); timer = 0; } return; }

			if ( ! input.held( 'interact' ) ) { spent = false; if ( ! p.keep ) held = Math.max( 0, held - dt * 2 ); } else if ( ! spent ) {

				held += dt;
				if ( held >= p.hold ) { held = 0; spent = true; p.onInteract( game ); timer = 0; }

			}

			const t = Math.floor( held / p.hold * 20 );
			if ( t !== tick && current ) { tick = t; const text = shown; shown = undefined; show( text ); }

		},
		update( dt ) { menu.update( dt ); },
		reset() { points.clear(); menu.close(); current = null; held = 0; timer = 0; tick = 0; spent = false; shown = null; game.events.emit( 'prompt:clear', { id: PROMPT } ); },
		dispose() { menu.dispose(); }

	};

}
