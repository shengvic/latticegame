import { touchOnly } from '../ui/dom.js';

/**
 * Keyboard + mouse + gamepad -> actions.
 *
 * - `held(action)` / `axis.moveX` ... : level state, read anywhere.
 * - `pressed(action)` / `released(action)` : edges. They stay latched until the next fixed step has
 *   consumed them, so read them from `fixedUpdate` ONLY (every system sees them for one step).
 * - UI code listens to the 'input:action' event instead: it also fires in menus and while paused.
 * - `inject(state)` merges synthetic input for tests.
 */

/** action -> physical codes (KeyboardEvent.code, Mouse0..2, WheelUp/WheelDown). See DESIGN.md section 2. */
export const ACTION_MAP = {
	forward: [ 'KeyW', 'ArrowUp' ], back: [ 'KeyS', 'ArrowDown' ], left: [ 'KeyA', 'ArrowLeft' ], right: [ 'KeyD', 'ArrowRight' ],
	sprint: [ 'ShiftLeft', 'ShiftRight' ], jump: [ 'Space' ], handbrake: [ 'Space' ],
	aim: [ 'Mouse2' ], attack: [ 'Mouse0' ], reload: [ 'KeyR' ],
	weapon1: [ 'Digit1' ], weapon2: [ 'Digit2' ], weapon3: [ 'Digit3' ], weapon4: [ 'Digit4' ],
	weaponNext: [ 'WheelDown' ], weaponPrev: [ 'WheelUp' ],
	enter: [ 'KeyF' ], interact: [ 'KeyE' ], dash: [ 'KeyQ' ], overclock: [ 'KeyC' ],
	map: [ 'KeyM' ], pause: [ 'Escape', 'KeyP' ], horn: [ 'KeyH' ], camera: [ 'KeyV' ], lookBack: [ 'KeyB' ],
	radio: [ 'KeyT' ], lights: [ 'KeyL' ], confirm: [ 'Enter' ]
};

const PAD_BUTTONS = {
	0: [ 'jump', 'handbrake' ], 1: [ 'reload' ], 2: [ 'interact' ], 3: [ 'enter' ], 4: [ 'dash' ], 5: [ 'overclock' ],
	8: [ 'map' ], 9: [ 'pause' ], 10: [ 'sprint' ], 11: [ 'horn' ], 12: [ 'lights' ], 13: [ 'camera' ], 14: [ 'weaponPrev' ], 15: [ 'weaponNext' ]
};

export const ACTIONS = Object.keys( ACTION_MAP );

/** Controls the host page draws into our menus (share, comments, who is here). Keys typed there are not for the game. */
export const HOST_CONTROLS = [ 'claude-people', 'claude-comment', 'claude-share' ];
export const typedInHost = ( e ) => e.target instanceof Element && e.target.closest( HOST_CONTROLS.join() ) !== null;

export class Input {

	/** @param {import('./game.js').Game} game */
	constructor( game ) {

		this.game = game;
		this.canvas = null;
		this.enabled = true;
		/** Movement / driving axes in -1..1. moveX: +right, moveY: +forward. */
		this.axis = { moveX: 0, moveY: 0, throttle: 0, brake: 0, steer: 0 };
		/** Accumulated look deltas in radians-ish mouse units; the camera calls takeLook(). */
		this.lookX = 0;
		this.lookY = 0;
		this.locked = false;
		this.dragging = false;
		this.lockRefused = false;
		this.padActive = false;

		this._byCode = new Map();
		for ( const [ action, codes ] of Object.entries( ACTION_MAP ) ) {

			for ( const c of codes ) this._byCode.set( c, [ ...( this._byCode.get( c ) ?? [] ), action ] );

		}

		this._codes = new Set();
		this._held = {}; this._pressed = {}; this._released = {}; this._injected = {}; this._pad = {};
		for ( const a of ACTIONS ) { this._held[ a ] = 0; this._pressed[ a ] = false; this._released[ a ] = false; this._injected[ a ] = false; this._pad[ a ] = false; }
		this._injectedAxis = null;
		this._unbind = [];

	}

	attach( canvas ) {

		this.canvas = canvas;
		const on = ( target, type, fn, opts ) => { target.addEventListener( type, fn, opts ); this._unbind.push( () => target.removeEventListener( type, fn, opts ) ); };

		on( window, 'keydown', ( e ) => {

			if ( e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || typedInHost( e ) ) return;
			if ( ! this._byCode.has( e.code ) ) return;
			if ( this.game.state === 'playing' || e.code === 'Space' || e.code.startsWith( 'Arrow' ) ) e.preventDefault();
			if ( ! e.repeat ) this._down( e.code );

		} );
		on( window, 'keyup', ( e ) => this._up( e.code ) );
		on( window, 'blur', () => this.releaseAll() );
		on( canvas, 'contextmenu', ( e ) => e.preventDefault() );

		on( canvas, 'pointerdown', ( e ) => {

			canvas.focus( { preventScroll: true } );
			if ( this.game.state !== 'playing' ) return;
			// The click that grabs the pointer must not fire a shot.
			if ( ! this.locked && ! this.lockRefused ) { this.requestLock(); return; }
			if ( ! this.locked ) { this.dragging = true; try { canvas.setPointerCapture( e.pointerId ); } catch { /* ignore */ } }
			this._down( 'Mouse' + e.button );

		} );
		on( window, 'pointerup', ( e ) => { this.dragging = false; this._up( 'Mouse' + e.button ); } );
		on( window, 'pointermove', ( e ) => {

			if ( ! this.locked && ! this.dragging ) return;
			// Chrome occasionally reports a huge jump right after locking.
			if ( Math.abs( e.movementX ) > 400 || Math.abs( e.movementY ) > 400 ) return;
			this.lookX += e.movementX; this.lookY += e.movementY;

		} );
		on( canvas, 'wheel', ( e ) => {

			e.preventDefault();
			if ( this.game.state !== 'playing' || e.deltaY === 0 ) return;
			const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
			this._down( code ); this._up( code );

		}, { passive: false } );

		on( document, 'pointerlockchange', () => {

			const locked = document.pointerLockElement === canvas;
			if ( locked === this.locked ) return;
			this.locked = locked;
			this.game.events.emit( 'input:locked', { locked } );

		} );
		on( document, 'pointerlockerror', () => { this.lockRefused = true; } );

	}

	/** Call from a click or key handler. A refusal switches to hold-and-drag look. */
	requestLock() {

		// resumed with the gamepad: that is no user gesture for the browser, the next click on the picture locks
		if ( navigator.userActivation && ! navigator.userActivation.isActive ) return;
		if ( ! this.canvas?.requestPointerLock || touchOnly() ) { this.lockRefused = true; return; }
		try {

			const p = this.canvas.requestPointerLock();
			p?.catch?.( ( err ) => { if ( err?.name !== 'AbortError' ) this.lockRefused = true; } );

		} catch { this.lockRefused = true; }

	}

	releaseLock() { try { if ( document.pointerLockElement ) document.exitPointerLock(); } catch { /* ignore */ } }

	held( action ) { return this.enabled && ( this._held[ action ] > 0 || this._injected[ action ] || this._pad[ action ] ); }

	/** Edge, valid inside fixedUpdate only. */
	pressed( action ) { return this.enabled && this._pressed[ action ]; }
	released( action ) { return this._released[ action ]; }
	/** Hides an edge from the systems that run later in this step (an open shop list uses the weapon keys). */
	consume( action ) { this._pressed[ action ] = false; }

	/** Consumes the look delta since the last call into `out` ({x,y}). */
	takeLook( out ) { out.x = this.lookX; out.y = this.lookY; this.lookX = this.lookY = 0; return out; }

	/**
	 * Synthetic input for tests: `{ forward: true, moveX: 0.5, throttle: 1 }`. Keys that are actions
	 * act as held buttons, axis names override the axes. Call with `null` to clear.
	 */
	inject( state ) {

		for ( const a of ACTIONS ) this._setSource( this._injected, a, !! state?.[ a ] );
		this._injectedAxis = null;
		for ( const k of Object.keys( this.axis ) ) if ( typeof state?.[ k ] === 'number' ) ( this._injectedAxis ??= {} )[ k ] = state[ k ];

	}

	/** Called by the game before the fixed steps of a frame. */
	sample() {

		this._pollGamepad();
		const a = this.axis;
		const pad = this._padAxes;
		const h = ( n ) => ( this.held( n ) ? 1 : 0 );
		const on = this.enabled ? 1 : 0;
		a.moveX = clamp1( h( 'right' ) - h( 'left' ) + pad.x * on );
		a.moveY = clamp1( h( 'forward' ) - h( 'back' ) + pad.y * on );
		a.steer = a.moveX;
		a.throttle = clamp1( h( 'forward' ) + pad.rt * on );
		a.brake = clamp1( h( 'back' ) + pad.lt * on );
		if ( this._injectedAxis ) Object.assign( a, this._injectedAxis );

	}

	/** Called by the game after each fixed step. */
	endFixedStep() { for ( const a of ACTIONS ) { this._pressed[ a ] = false; this._released[ a ] = false; } }

	releaseAll() {

		for ( const c of [ ...this._codes ] ) this._up( c );
		this.dragging = false;

	}

	dispose() { this._unbind.forEach( ( f ) => f() ); this._unbind.length = 0; }

	_down( code ) {

		if ( this._codes.has( code ) ) return;
		this._codes.add( code );
		for ( const a of this._byCode.get( code ) ?? [] ) if ( ++ this._held[ a ] === 1 ) this._edge( a, true );

	}

	_up( code ) {

		if ( ! this._codes.delete( code ) ) return;
		for ( const a of this._byCode.get( code ) ?? [] ) if ( -- this._held[ a ] === 0 ) this._edge( a, false );

	}

	_edge( action, down ) {

		if ( down ) this._pressed[ action ] = true; else this._released[ action ] = true;
		this.game.events.emit( 'input:action', { action, down } );

	}

	_setSource( table, action, down ) {

		if ( table[ action ] === down ) return;
		table[ action ] = down;
		this._edge( action, down );

	}

	_padAxes = { x: 0, y: 0, lt: 0, rt: 0 };

	_pollGamepad() {

		const out = this._padAxes;
		out.x = out.y = out.lt = out.rt = 0;
		let pads;
		try { pads = navigator.getGamepads?.() ?? []; } catch { return; }
		let pad = null;
		for ( const p of pads ) if ( p?.connected && p.mapping === 'standard' ) { pad = p; break; }
		if ( ! pad ) return;
		const dz = ( v ) => Math.abs( v ) < 0.16 ? 0 : ( v - Math.sign( v ) * 0.16 ) / 0.84;
		out.x = dz( pad.axes[ 0 ] ); out.y = - dz( pad.axes[ 1 ] );
		const lx = dz( pad.axes[ 2 ] ), ly = dz( pad.axes[ 3 ] );
		this.lookX += lx * 18; this.lookY += ly * 12;
		out.lt = pad.buttons[ 6 ]?.value ?? 0; out.rt = pad.buttons[ 7 ]?.value ?? 0;
		for ( const [ i, actions ] of Object.entries( PAD_BUTTONS ) ) for ( const a of actions ) this._setSource( this._pad, a, !! pad.buttons[ i ]?.pressed );
		const onFoot = ! this.game.player?.vehicle;
		this._setSource( this._pad, 'aim', onFoot && out.lt > 0.4 );
		this._setSource( this._pad, 'attack', onFoot && out.rt > 0.4 );

	}

}

const clamp1 = ( v ) => v < - 1 ? - 1 : v > 1 ? 1 : v;
