import { h, rich, createPointerGrab, num, reducedMotion, touchOnly } from './dom.js';
import { formatMoney } from './i18n.js';
import { logoSvg } from './logo.js';
import { CREDITS } from './credits.js';
import { ACTION_MAP, HOST_CONTROLS, typedInHost } from '../core/input.js';

/** Settings page: rows per section. `get` supplies defaults for keys older saves do not have. */
const SETTINGS = [
	[ 'set.display', [
		{ key: 'quality', label: 'set.quality', options: [ 'auto', 'low', 'medium', 'high', 'ultra' ], name: ( v, t ) => t( 'set.quality.' + v ), note: 'set.qualityNote' },
		{ key: 'renderer', label: 'set.renderer', options: [ 'auto', 'webgl2' ], name: ( v, t ) => t( 'set.renderer.' + v ) },
		{ key: 'language', label: 'set.language', options: [ 'vi', 'en' ], name: ( v ) => ( v === 'vi' ? 'Tiếng Việt' : 'English' ) },
		{ key: 'reduceFlashing', label: 'set.flash', toggle: true, fallback: true, forced: () => ( reducedMotion() ? true : undefined ), forcedNote: 'set.flashForced' },
		{ key: 'minimapRotate', label: 'set.mapRotate', toggle: true, fallback: true },
		{ key: 'hints', label: 'set.hints', toggle: true, fallback: true },
		{ key: 'showFps', label: 'set.fps', toggle: true, fallback: false }
	] ],
	[ 'set.sound', [
		{ key: 'musicVolume', label: 'set.music', min: 0, max: 1, step: 0.05, fallback: 0.6 },
		{ key: 'sfxVolume', label: 'set.sfx', min: 0, max: 1, step: 0.05, fallback: 0.8 }
	] ],
	[ 'set.input', [
		{ key: 'sensitivity', label: 'set.sensitivity', min: 0.2, max: 3, step: 0.1, fallback: 1, name: ( v, t, vi ) => v.toFixed( 1 ).replace( '.', vi ? ',' : '.' ) },
		{ key: 'invertY', label: 'set.invertY', toggle: true, fallback: false },
		{ key: 'cameraShake', label: 'set.shake', min: 0, max: 1, step: 0.1, fallback: 1 }
	] ]
];

/** Controls page: [heading, [label or null (= action name), ...actions]]. Actions missing here end up under 'general'. */
const CONTROLS = [
	[ 'ctl.foot', [ [ 'ctl.move', 'forward', 'left', 'back', 'right' ], [ null, 'sprint' ], [ null, 'jump' ], [ null, 'aim' ], [ null, 'attack' ], [ null, 'reload' ], [ 'ctl.weapons', 'weapon1', 'weapon2', 'weapon3', 'weapon4' ], [ 'ctl.cycle', 'weaponPrev', 'weaponNext' ], [ null, 'dash' ] ] ],
	[ 'ctl.vehicle', [ [ 'ctl.drive', 'forward', 'back' ], [ 'ctl.steer', 'left', 'right' ], [ null, 'handbrake' ], [ null, 'horn' ], [ null, 'lights' ], [ null, 'radio' ] ] ],
	[ 'ctl.general', [ [ null, 'enter' ], [ null, 'interact' ], [ null, 'overclock' ], [ null, 'camera' ], [ null, 'lookBack' ], [ null, 'map' ], [ null, 'pause' ], [ null, 'confirm' ] ] ]
];

/**
 * Loading screen, title, pause menu and their sub-pages. Arrow keys, mouse and gamepad all move the DOM focus.
 * requestLock() and audio.unlock() are called inside the click handlers, as browsers demand.
 */
export function createMenus( game ) {

	let root, art, grab, fill, loadLabel, pages = {}, page = 'loading', unlocked = false, expectUnlock = false, confirming = false, notice = '', touchPause = null;
	const stack = [], rendererAtBoot = game.settings.renderer === 'webgl2';
	const pad = { ready: false, down: new Set(), repeat: 0 };
	const t = ( k, v ) => game.i18n.t( k, v );
	const sfx = ( id ) => game.events.emit( 'sfx', { id } );

	// ---- building blocks -------------------------------------------------------------------------------------

	/** Focus follows a pointer that really moves; one that merely rests under a new page must not steal it. */
	const hover = ( e ) => { if ( ( e.movementX || e.movementY ) && document.activeElement !== e.currentTarget ) e.currentTarget.focus( { preventScroll: true } ); };

	/** One line of a menu; a thread runs in from the screen edge to the focused one. */
	function item( label, fn, props = {} ) {

		return h( 'button.item', { type: 'button', ...props, on: { click: () => { sfx( 'sfx_ui_click' ); fn(); }, pointermove: hover } }, h( 'span', { text: label } ) );

	}

	const keyName = ( code ) => {

		if ( code === 'Space' ) return t( 'key.space' );
		if ( code === 'Mouse0' ) return t( 'key.mouse0' );
		if ( code === 'Mouse2' ) return t( 'key.mouse2' );
		if ( code === 'WheelUp' || code === 'WheelDown' ) return t( 'key.wheel' );
		if ( code === 'Escape' ) return 'Esc';
		const arrow = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }[ code ];
		return arrow ?? code.replace( /^(Key|Digit)/, '' ).replace( /(Left|Right)$/, '' );

	};

	function choice( row, changed = () => {} ) {

		const list = row.toggle ? [ false, true ] : row.options;
		const read = () => { const v = row.forced?.() ?? ( row.key === 'quality' ? ( game.render.auto.enabled ? 'auto' : game.qualityName ) : game.settings[ row.key ] ); return list.includes( v ) ? v : row.fallback ?? list[ 0 ]; };
		const label = ( v ) => ( row.toggle ? t( v ? 'set.on' : 'set.off' ) : row.name( v, t ) );
		const value = h( 'span.value' );
		const apply = ( v ) => { if ( row.forced?.() !== undefined ) return; if ( row.key === 'quality' ) game.setQuality( v ); else if ( row.key === 'language' ) game.i18n.setLanguage( v ); else game.setSetting( row.key, v ); paint(); changed(); };
		const paint = () => { value.textContent = label( read() ); };
		const move = ( d, wrap = false ) => { const i = list.indexOf( read() ) + d; if ( wrap || ( i >= 0 && i < list.length ) ) { sfx( 'sfx_ui_click' ); apply( list[ ( i + list.length ) % list.length ] ); } };
		const arrow = ( d ) => h( 'span.step', { 'aria-hidden': 'true', text: d < 0 ? '‹' : '›', on: { click: ( e ) => { e.stopPropagation(); move( d, true ); } } } );
		const e = h( 'button.row', { type: 'button', 'data-key': row.key, on: { click: () => move( 1, true ), pointermove: hover } }, h( 'span.row-label', { text: t( row.label ) } ), h( 'span.pick', null, arrow( - 1 ), value, arrow( 1 ) ) );
		e.adjust = move;
		paint();
		return e;

	}

	/** The renderer is chosen at boot: says what is in use, and offers the reload once the setting differs from it. */
	function rendererRow( row ) {

		const { render } = game, note = h( 'p.note', { 'data-renderer': render.backendName } );
		const reload = item( t( 'set.reload' ), () => {

			if ( game.state === 'playing' || game.state === 'paused' ) try { game.systems.economy.saveGame(); } catch { /* the last save has to do */ }
			try { window.location.reload(); } catch { /* the note stays */ }

		}, { id: 'btn-reload' } );
		const box = h( 'div', null, note );
		const paint = () => {

			const other = ( game.settings.renderer === 'webgl2' ) !== rendererAtBoot;
			note.textContent = [ t( 'set.rendererUsed', { name: render.backendName === 'webgpu' ? 'WebGPU' : 'WebGL2' } ), render.webgpuFailed && t( 'set.rendererFailed' ), other && t( 'set.rendererReload' ) ].filter( Boolean ).join( ' ' );
			if ( other ) box.append( reload ); else reload.remove();

		};
		paint();
		return [ choice( row, paint ), box ];

	}

	function slider( row ) {

		const vi = game.settings.language === 'vi';
		const read = () => Math.min( row.max, Math.max( row.min, num( game.settings[ row.key ], row.fallback ) ) );
		const value = h( 'span.value' ), track = h( 'span.track', null, h( 'i' ) );
		const e = h( 'div.row.slide', { tabindex: '0', role: 'slider', 'data-key': row.key, 'aria-label': t( row.label ), 'aria-valuemin': row.min, 'aria-valuemax': row.max, on: { pointermove: hover } }, h( 'span.row-label', { text: t( row.label ) } ), h( 'span.pick', null, track, value ) );
		const paint = () => {

			const v = read();
			track.style.setProperty( '--p', ( v - row.min ) / ( row.max - row.min ) );
			value.textContent = row.name ? row.name( v, t, vi ) : `${ Math.round( v * 100 ) }%`;
			e.setAttribute( 'aria-valuenow', v );

		};
		const set = ( v ) => { const q = Math.round( Math.min( row.max, Math.max( row.min, v ) ) / row.step ) * row.step; const clean = Math.round( q * 100 ) / 100; if ( clean !== read() ) { game.setSetting( row.key, clean ); paint(); } };
		const at = ( ev ) => { const r = track.getBoundingClientRect(); set( row.min + ( ev.clientX - r.left ) / r.width * ( row.max - row.min ) ); };
		track.addEventListener( 'pointerdown', ( ev ) => { ev.preventDefault(); e.focus( { preventScroll: true } ); track.setPointerCapture( ev.pointerId ); at( ev ); } );
		track.addEventListener( 'pointermove', ( ev ) => { if ( track.hasPointerCapture( ev.pointerId ) ) at( ev ); } );
		track.addEventListener( 'pointerup', () => sfx( 'sfx_ui_click' ) );
		e.adjust = ( d ) => { set( read() + d * row.step ); sfx( 'sfx_ui_click' ); };
		paint();
		return e;

	}

	// ---- pages -----------------------------------------------------------------------------------------------

	const back = () => item( t( 'menu.back' ), goBack, { 'data-back': '1' } );
	const heading = ( key ) => h( 'h2.page-title', { text: t( key ) } );
	const nav = () => rich( h( 'div.nav-help' ), t( 'menu.nav' ) );

	const BUILD = {

		title() {

			const save = hasSave(), list = h( 'nav.items' );
			if ( confirming ) {

				list.append( h( 'p.ask', { text: t( 'menu.overwrite' ) } ), item( t( 'menu.overwriteYes' ), startNew, { id: 'btn-start-over' } ), item( t( 'menu.back' ), goBack, { 'data-back': '1' } ) );

			} else {

				if ( save ) list.append( item( t( 'menu.continue' ), continueGame, { id: 'btn-continue' } ) );
				list.append( item( t( 'menu.start' ), () => { if ( hasSave() ) { confirming = true; render(); } else startNew(); }, { id: 'btn-start' } ),
					item( t( 'menu.settings' ), () => go( 'settings' ), { id: 'btn-settings' } ), item( t( 'menu.controls' ), () => go( 'controls' ), { id: 'btn-controls' } ), item( t( 'menu.credits' ), () => go( 'credits' ), { id: 'btn-credits' } ) );
				if ( notice ) list.append( h( 'p.ask', { text: notice } ) );

			}

			const touch = touchOnly();
			return [ h( 'div.logo', { html: logoSvg() } ), h( 'p.subtitle-line', { text: t( 'title.subtitle' ) } ), list, touch ? h( 'p.touch-note', { role: 'note', text: t( 'menu.touch' ) } ) : nav() ];

		},

		paused() {

			const p = game.profile, shards = Array.isArray( p.shards ) ? p.shards.length : num( p.shards );
			const total = game.world.city.poisOf( 'shard' ).length, active = game.systems.missions?.active;
			let done = 0;
			for ( const m of Object.values( p.missions ?? {} ) ) if ( m === true || m === 'done' || m?.done === true || m?.state === 'done' ) done ++;
			const list = safeList();
			if ( list.length ) done = list.filter( ( m ) => m?.state === 'done' && m.kind !== 'courier' && m.kind !== 'taxi' ).length;
			const stat = ( k, v ) => h( 'div.stat', null, h( 'dt', { text: t( k ) } ), h( 'dd', { text: v } ) );
			const items = h( 'nav.items', null, item( t( 'menu.resume' ), resume, { id: 'btn-resume' } ), item( t( 'menu.map' ), () => game.systems.bigmap.openFromMenu?.(), { id: 'btn-map' } ) );
			if ( active && typeof game.systems.missions.abort === 'function' ) items.append( item( t( 'menu.abort' ), () => { game.systems.missions.abort(); resume(); }, { id: 'btn-abort' } ) );
			items.append( item( t( 'menu.settings' ), () => go( 'settings' ), { id: 'btn-settings' } ), item( t( 'menu.controls' ), () => go( 'controls' ), { id: 'btn-controls' } ), item( t( 'menu.quit' ), () => game.quitToMenu(), { id: 'btn-quit' } ) );
			return [ heading( 'menu.paused' ), items, h( 'dl.stats', null, stat( 'pause.cash', formatMoney( game.systems.economy?.cash ?? p.cash ) ), stat( 'pause.shards', `${ shards } / ${ total }` ), stat( 'pause.missions', String( done ) ), stat( 'pause.time', game.world.env.clock() ) ), nav() ];

		},

		settings() {

			const body = h( 'div.scroll.cols.two' );
			for ( const [ title, rows ] of SETTINGS ) {

				const sec = h( 'section', null, h( 'h3', { text: t( title ) } ) );
				for ( const r of rows ) { if ( r.key === 'renderer' ) { sec.append( ...rendererRow( r ) ); continue; } sec.append( r.toggle || r.options ? choice( r ) : slider( r ) ); const note = r.forced?.() !== undefined ? r.forcedNote : r.note; if ( note ) sec.append( h( 'p.note', { text: t( note ) } ) ); }
				body.append( sec );

			}

			return [ heading( 'menu.settings' ), body, back() ];

		},

		controls() {

			const body = h( 'div.scroll.cols', { tabindex: '0' } ), listed = new Set();
			const row = ( label, actions ) => {

				const keys = h( 'span.keys' );
				// several actions in one row show their first key each, a single action shows all of its keys
				const codes = actions.length > 1 ? actions.map( ( a ) => ACTION_MAP[ a ][ 0 ] ) : ACTION_MAP[ actions[ 0 ] ];
				for ( const a of actions ) listed.add( a );
				for ( const name of new Set( codes.map( keyName ) ) ) keys.append( h( 'kbd', { text: name } ) );
				return h( 'div.ctl', null, h( 'span', { text: label ? t( label ) : t( 'ctl.' + actions[ 0 ] ) } ), keys );

			};
			for ( const [ title, rows ] of CONTROLS ) {

				const sec = h( 'section', null, h( 'h3', { text: t( title ) } ) );
				for ( const [ label, ...actions ] of rows ) if ( actions.every( ( a ) => ACTION_MAP[ a ] ) ) sec.append( row( label, actions ) );
				if ( title === 'ctl.general' ) {

					for ( const a in ACTION_MAP ) if ( ! listed.has( a ) ) sec.append( row( null, [ a ] ) );
					sec.append( h( 'div.ctl', null, h( 'span', { text: t( 'ctl.look' ) } ), h( 'span.keys', null, h( 'kbd', { text: t( 'ctl.mouse' ) } ) ) ), h( 'p.note', { text: t( 'ctl.pad' ) } ) );

				}

				body.append( sec );

			}

			return [ heading( 'menu.controls' ), body, back() ];

		},

		credits() {

			const body = h( 'div.scroll.credits', { tabindex: '0' } );
			for ( const [ what, who ] of CREDITS[ game.settings.language ] ?? CREDITS.vi ) body.append( h( 'div.credit', null, h( 'h3', { text: what } ), h( 'p', { text: who } ) ) );
			return [ heading( 'menu.credits' ), body, back() ];

		}

	};

	function safeList() { try { const l = game.systems.missions?.list?.(); return Array.isArray( l ) ? l : []; } catch { return []; } }
	function hasSave() { try { return game.systems.economy?.hasSave?.() === true; } catch { return false; } }

	/** Key art of the manifest behind the loading screen and the title, as soon as it is decoded; without it both look as before. */
	function showArt() {

		const image = game.assets.getImage( 'ui_keyart' );
		if ( ! image || art.firstChild ) return;
		image.alt = ''; image.draggable = false;
		art.append( image );
		root.classList.add( 'has-art' );

	}

	/** Draws the current page. `keep`: focus the same row again (after a language change). */
	function render( keep = false ) {

		const loading = page === 'loading', mapOpen = game.systems.bigmap?.open === true;
		const visible = game.state !== 'playing' && ! mapOpen;
		root.className = `menus ${ visible ? 'shown' : '' } p-${ page } ${ game.state === 'paused' ? 'over' : '' } ${ art.firstChild ? 'has-art' : '' }`;
		pages.loading.classList.toggle( 'off', ! loading );
		pages.page.classList.toggle( 'off', loading );
		if ( loading || ! visible ) { if ( ! visible ) pages.page.textContent = ''; return; }
		const at = keep ? focusables().indexOf( document.activeElement ) : - 1, scroll = keep ? pages.page.querySelector( '.scroll' )?.scrollTop ?? 0 : 0;
		pages.page.textContent = '';
		pages.page.append( ...BUILD[ page ]() );
		const box = pages.page.querySelector( '.scroll' );
		if ( box ) {

			box.scrollTop = scroll;
			const more = () => box.classList.toggle( 'more', box.scrollTop + box.clientHeight < box.scrollHeight - 4 );
			box.addEventListener( 'scroll', more, { passive: true } );
			new ResizeObserver( more ).observe( box );

		}

		const list = focusables();
		( at >= 0 ? list[ Math.min( at, list.length - 1 ) ] : list[ 0 ] )?.focus( { preventScroll: true } );

	}

	const focusables = () => [ ...pages.page.querySelectorAll( 'button, [tabindex="0"]' ) ];

	function go( to ) { stack.push( page ); page = to; notice = ''; render(); }

	function goBack() {

		if ( confirming ) { confirming = false; render(); return; }
		if ( stack.length ) { const from = page; page = stack.pop(); render(); pages.page.querySelector( `#btn-${ from }` )?.focus( { preventScroll: true } ); return; }
		if ( game.state === 'paused' ) resume();

	}

	// ---- actions (all of them run inside a click or key press) ------------------------------------------------

	function unlock() { if ( unlocked ) return; unlocked = true; try { game.systems.audio.unlock?.(); } catch ( e ) { console.warn( '[menus] audio unlock', e ); } }

	function startNew() { unlock(); confirming = false; game.newGame(); grab(); }

	function continueGame() {

		unlock();
		let ok = false;
		try { ok = game.systems.economy.loadGame() !== false; } catch ( e ) { console.warn( '[menus] load', e ); }
		if ( ok && game.state === 'playing' ) { grab(); return; }
		notice = t( 'menu.loadFailed' );
		render();

	}

	function resume() { unlock(); game.resume(); grab(); }

	// ---- input -----------------------------------------------------------------------------------------------

	const active = () => root.classList.contains( 'shown' ) && page !== 'loading';

	/** what: up down left right ok back */
	function command( what ) {

		if ( ! active() ) return;
		const list = focusables(), cur = document.activeElement, i = list.indexOf( cur );
		if ( what === 'back' ) { sfx( 'sfx_ui_click' ); goBack(); return; }
		if ( what === 'ok' ) { if ( i >= 0 && cur.tagName === 'BUTTON' ) cur.click(); return; }
		if ( what === 'left' || what === 'right' ) { cur?.adjust?.( what === 'left' ? - 1 : 1 ); return; }
		const d = what === 'up' ? - 1 : 1;
		// a scrollable text scrolls first, then hands the focus on
		if ( i >= 0 && cur.classList.contains( 'scroll' ) ) { const y = cur.scrollTop; cur.scrollTop += d * cur.clientHeight * 0.4; if ( Math.abs( cur.scrollTop - y ) > 1 ) return; }
		const next = list[ i < 0 ? 0 : ( i + d + list.length ) % list.length ];
		next?.focus( { preventScroll: true } );
		if ( next?.closest( '.scroll' ) && next !== next.closest( '.scroll' ) ) next.scrollIntoView( { block: 'nearest' } );

	}

	const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Space: 'ok' };

	function onKey( e ) {

		if ( ! active() || e.ctrlKey || e.metaKey || e.altKey || typedInHost( e ) ) return;
		if ( ! unlocked ) unlock();
		// Enter clicks the focused button by itself
		const what = KEYS[ e.code ];
		if ( what && ! ( what === 'ok' && e.repeat ) ) { e.preventDefault(); if ( what === 'ok' ) e.stopImmediatePropagation(); command( what ); } // no jump on resume

	}

	function onKeyUp( e ) { if ( e.code === 'Space' && active() ) e.preventDefault(); }

	const PAD = { 0: 'ok', 1: 'back', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };

	/** The game polls the pad only while playing, so menus do it themselves. */
	function pollPad( dt ) {

		let list;
		try { list = navigator.getGamepads?.(); } catch { return; }
		if ( ! list ) return;
		let p = null;
		for ( let i = 0; i < list.length; i ++ ) if ( list[ i ]?.connected && list[ i ].mapping === 'standard' ) { p = list[ i ]; break; }
		if ( ! p ) return;
		pad.repeat -= dt;
		for ( const k in PAD ) {

			const what = PAD[ k ], y = p.axes[ 1 ] ?? 0;
			const on = p.buttons[ k ]?.pressed || ( what === 'up' && y < - 0.6 ) || ( what === 'down' && y > 0.6 );
			const was = pad.down.has( k );
			if ( on ) pad.down.add( k ); else pad.down.delete( k );
			if ( ! on || ! pad.ready ) continue;
			const moving = k > 11;
			if ( was && ! ( moving && pad.repeat <= 0 ) ) continue;
			pad.repeat = was ? 0.12 : 0.4;
			if ( what === 'start' ) { if ( game.state === 'paused' ) resume(); } else command( what );

		}

		pad.ready = true; // buttons that were already down when the menu opened do not count

	}

	return {

		/** Redraws after another module changed what should be visible (the big map). */
		refresh() { render(); },

		init() {

			grab = createPointerGrab( game );
			fill = h( 'div.load-fill', { html: logoSvg( { loose: false } ) } );
			loadLabel = h( 'p.load-label', { role: 'status' } );
			pages = { loading: h( 'div.loading', null, h( 'div.load-logo', null, h( 'div.load-base', { html: logoSvg( { loose: false } ) } ), fill ), loadLabel ), page: h( 'div.page' ) };
			art = h( 'div.art', { 'aria-hidden': 'true' } );
			// drawn by the host page, unknown and empty elsewhere; ui.css shows the row on the title and the pause page only
			const host = h( 'div.host-row', null, ...HOST_CONTROLS.map( ( tag ) => h( tag ) ) );
			root = h( 'div.menus', null, art, h( 'div.warp' ), pages.loading, pages.page, host );
			game.ui.append( root );
			if ( touchOnly() ) game.ui.append( touchPause = h( 'button.touch-pause.off', { type: 'button', 'aria-label': t( 'ctl.pause' ), on: { click: () => game.pause() } } ) );
			document.documentElement.lang = game.settings.language;

			window.addEventListener( 'keydown', onKey );
			window.addEventListener( 'keyup', onKeyUp ); // some browsers click a focused button when Space is released
			root.addEventListener( 'pointerdown', unlock );
			// a hidden tab stops drawing anyway; pausing avoids a surprise on return
			document.addEventListener( 'visibilitychange', () => { if ( document.hidden && game.state === 'playing' && ! game.manual ) game.pause(); } );

			const on = ( n, fn ) => game.events.on( n, fn );
			on( 'assets:image', ( { id } ) => { if ( id === 'ui_keyart' ) showArt(); } );
			on( 'loading:progress', ( { value, label } ) => { fill.style.setProperty( '--p', num( value ) ); loadLabel.textContent = label; } );
			on( 'state:change', ( { from, to } ) => {

				if ( to !== 'playing' && game.input.locked ) expectUnlock = true;
				if ( to === 'boot' || to === 'loading' ) page = 'loading';
				else if ( to === 'menu' ) page = 'title';
				else if ( to === 'paused' ) { page = 'paused'; if ( from === 'playing' && ! game.systems.bigmap?.open ) sfx( 'sfx_ui_open' ); }
				stack.length = 0; confirming = false; pad.ready = false;
				notice = to === 'menu' && game.interrupted && hasSave() ? t( 'menu.updated' ) : '';
				touchPause?.classList.toggle( 'off', to !== 'playing' );
				render();
				if ( to === 'playing' ) { document.activeElement?.blur?.(); game.canvas.focus?.( { preventScroll: true } ); }

			} );
			// Esc releases the pointer lock before the page sees the key, so losing the lock pauses too -
			// unless the game released it itself a moment ago.
			on( 'input:locked', ( { locked } ) => { if ( locked ) { expectUnlock = false; return; } if ( expectUnlock ) { expectUnlock = false; return; } game.pause(); } );
			on( 'input:action', ( { action, down } ) => {

				if ( ! down || action !== 'pause' ) return;
				if ( game.systems.bigmap?.open ) game.systems.bigmap.close();
				else if ( game.state === 'playing' ) game.pause();
				else goBack();

			} );
			on( 'settings:change', ( { key } ) => { if ( key === 'language' ) { document.documentElement.lang = game.settings.language; render( true ); } } );
			render();

		},
		update( dt, rawDt = dt ) { if ( game.state !== 'playing' ) pollPad( rawDt ); },
		reset() {},
		dispose() { window.removeEventListener( 'keydown', onKey ); window.removeEventListener( 'keyup', onKeyUp ); root?.remove(); touchPause?.remove(); }

	};

}
