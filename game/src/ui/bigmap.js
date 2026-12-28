import { h, createPointerGrab } from './dom.js';
import { WORLD } from '../core/config.js';
import { COLORS, distanceText, drawCity, drawGlyph, eachPursuer, missionBlips, missionTarget, serviceBlips } from './map-common.js';
import { hypot } from '../systems/enforcer-nav.js';

const LEGEND = [ 'player', 'target', 'waypoint', 'story', 'courier', 'taxi', 'clinic', 'vendor', 'scrub', 'garage', 'enforcer', 'weaver' ];
const MIN_SPAN = 180, MARGIN = 640;

/**
 * Full-screen map. Opening it pauses the simulation (state 'paused', but the pause menu stays hidden while `open`),
 * so the pointer is free. It is redrawn only when something on it changes.
 */
export function createBigmap( game ) {

	let root, canvas, ctx, tip, legend, help, buttons, clearBtn, grab, observer;
	let open = false, fromMenu = false, marker = null, dirty = false;
	let w = 0, hgt = 0, dpr = 1, services = [], labels = [];
	const view = { x: 0, z: 0, k: 1 }; // k = css pixels per metre
	const missions = [], hits = [], names = [];
	const drag = { on: false, moved: false, x: 0, y: 0 };
	const held = new Set();
	const pinch = new Map();
	const t = ( k, v ) => game.i18n.t( k, v );

	const minK = () => Math.min( w, hgt ) / ( MARGIN * 2 );
	const maxK = () => Math.max( minK() * 2, Math.min( w, hgt ) / MIN_SPAN );
	const sx = ( x ) => ( x - view.x ) * view.k + w / 2, sy = ( z ) => ( z - view.z ) * view.k + hgt / 2;

	function clampView() {

		view.k = Math.min( maxK(), Math.max( minK(), view.k ) );
		// keep the city in the frame; an axis on which all of it fits is centred
		const lx = Math.max( 0, MARGIN - w / 2 / view.k ), lz = Math.max( 0, MARGIN - hgt / 2 / view.k );
		// ... with some slack on the sides that the legend and the buttons cover
		const side = lx > 0 ? w * 0.24 / view.k : 0, foot = lz > 0 ? hgt * 0.14 / view.k : 0;
		view.x = Math.min( lx, Math.max( - lx - side, view.x ) );
		view.z = Math.min( lz + foot, Math.max( - lz, view.z ) );
		if ( tip ) tip.style.display = 'none';
		dirty = true;

	}

	function zoomAt( px, py, f ) {

		const x = ( px - w / 2 ) / view.k + view.x, z = ( py - hgt / 2 ) / view.k + view.z;
		view.k = Math.min( maxK(), Math.max( minK(), view.k * f ) );
		view.x = x - ( px - w / 2 ) / view.k; view.z = z - ( py - hgt / 2 ) / view.k;
		clampView();

	}

	function resize() {

		w = canvas.clientWidth; hgt = canvas.clientHeight;
		if ( ! w || ! hgt ) return;
		dpr = Math.min( 2, window.devicePixelRatio || 1 );
		canvas.width = Math.round( w * dpr ); canvas.height = Math.round( hgt * dpr );
		clampView();
		if ( open ) draw(); // resizing clears the canvas

	}

	/** Centres of the districts, from the blocks; labels must not sit on the edge of the world. */
	function districtLabels() {

		const sum = new Map(), { city } = game.world;
		for ( const b of city.blocks ) {

			const a = ( b.x1 - b.x0 ) * ( b.z1 - b.z0 ), s = sum.get( b.district ) ?? { id: b.district, x: 0, z: 0, a: 0 };
			s.x += ( b.x0 + b.x1 ) / 2 * a; s.z += ( b.z0 + b.z1 ) / 2 * a; s.a += a;
			sum.set( b.district, s );

		}

		labels = [ ...sum.values() ].map( ( s ) => ( { id: s.id, x: s.x / s.a, z: s.z / s.a } ) );
		// the residential blocks form two clusters, so their centre of mass lies downtown
		const r = labels.find( ( l ) => l.id === 'residential' );
		if ( r ) { r.x = - 330; r.z = 330; }

	}

	function blip( kind, x, z, size, name, rotation = 0 ) {

		const px = sx( x ), py = sy( z );
		if ( px < - 20 || py < - 20 || px > w + 20 || py > hgt + 20 ) return;
		drawGlyph( ctx, kind, px, py, size, rotation );
		if ( name ) hits.push( { x: px, y: py, wx: x, wz: z, r: size * 0.7, name, kind } );

	}

	function label( text, x, z, px, color, weight = 600 ) {

		ctx.font = `${ weight } ${ px }px system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif`;
		ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
		ctx.lineWidth = px * 0.32; ctx.strokeStyle = 'rgba(18,12,28,.88)';
		ctx.strokeText( text, sx( x ), sy( z ) );
		ctx.fillStyle = color; ctx.fillText( text, sx( x ), sy( z ) );

	}

	function draw() {

		dirty = false;
		hits.length = 0;
		const { city } = game.world, rem = parseFloat( getComputedStyle( document.documentElement ).fontSize ) || 12;
		ctx.setTransform( dpr, 0, 0, dpr, 0, 0 );
		ctx.fillStyle = COLORS.void; ctx.fillRect( 0, 0, w, hgt );
		ctx.save();
		ctx.translate( w / 2, hgt / 2 ); ctx.scale( view.k, view.k ); ctx.translate( - view.x, - view.z );
		drawCity( ctx, city );
		const map = game.systems.minimap;
		if ( map?.route?.count ) map.route.stroke( ctx, 0.42 * rem / view.k, map.routeKind === 'target' ? COLORS.gold : COLORS.magenta );
		ctx.restore();

		const big = Math.min( 2.6 * rem, Math.max( 1.25 * rem, 62 * view.k ) );
		missionBlips( game, missions );
		const target = missionTarget( game ), places = [ ...services, ...missions, game.player, target, marker ];
		// the help line and the buttons at the bottom, in canvas pixels
		const box = canvas.getBoundingClientRect(), bars = [ help, ...buttons ].map( ( e ) => e.getBoundingClientRect() ).filter( ( r ) => r.width ).map( ( r ) => ( { x0: r.left - box.left, x1: r.right - box.left, y: r.top - box.top } ) );
		names.length = 0;
		for ( const l of labels ) {

			const i = city.districtInfo( l.id ), text = i[ game.settings.language ] ?? i.vi, half = big * 0.29 * text.length;
			// a name that the legend would cut in two starts next to it
			const side = legend.parentNode, edge = side.offsetLeft + side.offsetWidth;
			const beside = ( at ) => ( sx( l.x ) - half < edge && sx( l.x ) + half > edge && sy( at ) < side.offsetTop + side.offsetHeight + big * 0.6 ? l.x + ( edge + half + rem - sx( l.x ) ) / view.k : l.x );
			/** Highest free line above the bottom bar, where the bar is below the name. */
			const floor = ( at ) => Math.min( ...bars.filter( ( b ) => sx( at ) + half > b.x0 && sx( at ) - half < b.x1 ).map( ( b ) => b.y ) ) - big * 0.6 - rem * 0.4;
			// the first of a few heights at which neither a blip nor the bar covers the name
			let z = l.z, x = l.x;
			for ( let k = 0; k < 9; k ++ ) { z = l.z + ( k % 2 ? - 1 : 1 ) * Math.ceil( k / 2 ) * big * 1.1 / view.k; x = beside( z ); if ( sy( z ) <= floor( x ) && ! places.some( ( p ) => p && Math.abs( sx( p.x ) - sx( x ) ) < half + rem && Math.abs( sy( p.z ) - sy( z ) ) < big * 0.6 + rem * 0.8 ) ) break; }
			if ( sy( z ) > floor( x ) && sy( z ) < hgt + big ) z += ( floor( x ) - sy( z ) ) / view.k;
			label( text, x, z, big, 'rgba(244,239,230,.92)', 700 );
			names.push( { text, x0: sx( x ) - half, x1: sx( x ) + half, y0: sy( z ) - big / 2, y1: sy( z ) + big / 2 } );

		}


		if ( view.k > minK() * 1.35 ) {

			const L = city.landmarks;
			if ( L.coreTower ) label( t( 'map.core' ), L.coreTower.x, L.coreTower.z + L.coreTower.plazaRadius + 1.4 * rem / view.k, 1.2 * rem, COLORS.gold );
			if ( L.lake ) label( t( 'map.lake' ), L.lake.x, L.lake.z + 12, 1.2 * rem, '#9fe9e4' );
			if ( L.dock?.basin ) label( t( 'map.dock' ), ( L.dock.basin.x0 + L.dock.basin.x1 ) / 2, ( L.dock.basin.z0 + L.dock.basin.z1 ) / 2, 1.2 * rem, '#9fe9e4' );

		}

		const u = 1.7 * rem;
		for ( const s of services ) blip( s.kind, s.x, s.z, u * 0.9, t( 'map.' + s.kind ) );
		for ( const m of missions ) blip( m.kind, m.x, m.z, u, m.title || t( 'map.' + m.kind ) );
		eachPursuer( game, ( e, weaver ) => blip( weaver ? 'weaver' : 'enforcer', e.x, e.z, u * 0.75, t( weaver ? 'map.weaver' : 'map.enforcer' ) ) );
		if ( marker ) blip( 'waypoint', marker.x, marker.z, u, t( 'map.waypoint' ) );
		if ( target && game.systems.missions.active ) blip( 'target', target.x, target.z, u * 1.15, game.systems.missions.active.objective || t( 'map.target' ) );
		if ( game.player.character ) blip( 'player', game.player.x, game.player.z, u * 1.2, t( 'map.player' ), Math.PI - game.player.heading );

	}

	function hitAt( px, py ) { for ( let i = hits.length - 1; i >= 0; i -- ) if ( hypot( hits[ i ].x - px, hits[ i ].y - py ) < Math.max( 11, hits[ i ].r ) ) return hits[ i ]; return null; }

	function showTip( px, py ) {

		const hit = hitAt( px, py );
		canvas.style.cursor = drag.moved ? 'grabbing' : hit ? 'pointer' : 'crosshair';
		if ( ! hit || drag.moved ) { tip.style.display = 'none'; return; }
		const p = game.player;
		tip.textContent = hit.kind === 'player' ? hit.name : `${ hit.name } · ${ distanceText( game, hypot( hit.wx - p.x, hit.wz - p.z ) ) }`;
		tip.style.display = 'block';
		const left = Math.min( w - tip.offsetWidth - 8, Math.max( 8, hit.x - tip.offsetWidth / 2 ) );
		tip.style.transform = `translate(${ Math.round( left ) }px, ${ Math.round( hit.y > hgt * 0.2 ? hit.y - hit.r - tip.offsetHeight - 8 : hit.y + hit.r + 8 ) }px)`;

	}

	function setWaypoint( p ) {

		marker = p;
		if ( clearBtn ) clearBtn.disabled = ! p;
		if ( open ) { game.systems.minimap.refreshRoute?.(); dirty = true; game.events.emit( 'sfx', { id: 'sfx_ui_click' } ); }

	}

	function click( px, py ) {

		const hit = hitAt( px, py );
		if ( hit?.kind === 'waypoint' ) { setWaypoint( null ); return; }
		if ( hit && hit.kind !== 'player' ) { setWaypoint( { x: hit.wx, z: hit.wz } ); return; }
		const x = ( px - w / 2 ) / view.k + view.x, z = ( py - hgt / 2 ) / view.k + view.z, E = WORLD.edge;
		setWaypoint( { x: Math.min( E, Math.max( - E, x ) ), z: Math.min( E, Math.max( - E, z ) ) } );

	}

	function centre() { view.x = game.player.x; view.z = game.player.z; view.k = Math.max( view.k, minK() * 2.1 ); clampView(); }

	function texts() {

		root.querySelector( '.map-title' ).textContent = t( 'map.title' );
		help.textContent = t( 'map.help' );
		legend.textContent = '';
		for ( const kind of LEGEND ) {

			const c = h( 'canvas' ), px = 44;
			c.width = c.height = px;
			drawGlyph( c.getContext( '2d' ), kind, px / 2, px / 2, px * 0.74 );
			legend.append( h( 'li', null, c, h( 'span', { text: t( 'map.' + kind ) } ) ) );

		}

		for ( const b of buttons ) { b.title = t( b.dataset.label ); b.setAttribute( 'aria-label', b.title ); if ( b.dataset.text ) b.textContent = b.title; }

	}

	function show( menu = false ) {

		if ( open || ! game.player?.character ) return;
		if ( menu ? game.state !== 'paused' : game.state !== 'playing' ) return;
		open = true; fromMenu = menu;
		root.style.display = 'block';
		game.systems.menus.refresh?.();
		if ( ! menu ) game.pause();
		texts();
		resize();
		centre();
		game.systems.minimap.refreshRoute?.();
		clearBtn.disabled = ! marker;
		draw();
		game.events.emit( 'sfx', { id: 'sfx_ui_open' } );

	}

	function hide( resume = true ) {

		if ( ! open ) return;
		open = false; drag.on = drag.moved = false; held.clear(); pinch.clear();
		root.style.display = 'none'; tip.style.display = 'none';
		if ( resume && ! fromMenu ) { game.resume(); grab(); }
		game.systems.menus.refresh?.();

	}

	function build() {

		canvas = h( 'canvas.map-canvas' );
		ctx = canvas.getContext( '2d', { alpha: false } );
		tip = h( 'div.map-tip' );
		legend = h( 'ul.map-legend' );
		help = h( 'div.map-help' );
		const btn = ( label, text, fn ) => h( 'button.map-btn', { type: 'button', 'data-label': label, 'data-text': text ? null : '1', text, on: { click: ( e ) => { e.currentTarget.blur(); fn(); } } } );
		clearBtn = btn( 'map.clear', '', () => setWaypoint( null ) );
		buttons = [ btn( 'map.zoomIn', '+', () => zoomAt( w / 2, hgt / 2, 1.4 ) ), btn( 'map.zoomOut', '−', () => zoomAt( w / 2, hgt / 2, 1 / 1.4 ) ), btn( 'map.center', '', centre ), clearBtn, btn( 'map.close', '', () => hide() ) ];
		root = h( 'div.bigmap', null, canvas, h( 'div.map-side', null, h( 'h2.map-title' ), legend ), h( 'div.map-bar', null, help, h( 'div.map-buttons', null, ...buttons ) ), tip );
		game.ui.append( root );

		canvas.addEventListener( 'pointerdown', ( e ) => {

			pinch.set( e.pointerId, { x: e.offsetX, y: e.offsetY } );
			drag.on = true; drag.moved = pinch.size > 1; drag.x = e.offsetX; drag.y = e.offsetY;
			try { canvas.setPointerCapture( e.pointerId ); } catch { /* ignore */ }

		} );
		canvas.addEventListener( 'pointermove', ( e ) => {

			const p = pinch.get( e.pointerId );
			if ( p && pinch.size === 2 ) {

				const [ a, b ] = pinch.values(), before = hypot( a.x - b.x, a.y - b.y );
				p.x = e.offsetX; p.y = e.offsetY;
				const after = hypot( a.x - b.x, a.y - b.y );
				if ( before > 4 && after > 4 ) zoomAt( ( a.x + b.x ) / 2, ( a.y + b.y ) / 2, after / before );
				return;

			}

			if ( p ) { p.x = e.offsetX; p.y = e.offsetY; }
			if ( drag.on ) {

				const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
				if ( ! drag.moved && hypot( dx, dy ) < 5 ) return;
				drag.moved = true; drag.x = e.offsetX; drag.y = e.offsetY;
				view.x -= dx / view.k; view.z -= dy / view.k;
				clampView();

			}

			showTip( e.offsetX, e.offsetY );

		} );
		const up = ( e ) => {

			pinch.delete( e.pointerId );
			if ( e.type === 'pointerup' && drag.on && ! drag.moved && e.button === 0 ) click( e.offsetX, e.offsetY );
			if ( pinch.size === 0 ) drag.on = drag.moved = false;

		};
		canvas.addEventListener( 'pointerup', up );
		canvas.addEventListener( 'pointercancel', up );
		canvas.addEventListener( 'pointerleave', () => { tip.style.display = 'none'; } );
		canvas.addEventListener( 'wheel', ( e ) => { e.preventDefault(); zoomAt( e.offsetX, e.offsetY, Math.exp( - Math.max( - 120, Math.min( 120, e.deltaY ) ) * 0.0022 ) ); }, { passive: false } );
		canvas.addEventListener( 'contextmenu', ( e ) => e.preventDefault() );
		window.addEventListener( 'keydown', ( e ) => {

			if ( ! open || e.ctrlKey || e.metaKey ) return;
			if ( e.code === 'Equal' || e.code === 'NumpadAdd' ) zoomAt( w / 2, hgt / 2, 1.25 );
			else if ( e.code === 'Minus' || e.code === 'NumpadSubtract' ) zoomAt( w / 2, hgt / 2, 0.8 );
			else if ( e.code === 'Delete' || e.code === 'Backspace' ) setWaypoint( null );

		} );
		observer = new ResizeObserver( () => { if ( open ) resize(); } );
		observer.observe( root );

	}

	return {

		get open() { return open; },
		toggle() { if ( open ) hide(); else show(); },
		/** Opens on top of the pause menu; closing returns there. */
		openFromMenu() { show( true ); },
		close: hide,
		/** Boxes of the district names as drawn last, in canvas pixels (tests). */
		get names() { return names; },
		/** { x, z } or null */
		get waypoint() { return marker; },
		set waypoint( p ) { setWaypoint( p && Number.isFinite( p.x ) && Number.isFinite( p.z ) ? { x: p.x, z: p.z } : null ); },
		init() {

			grab = createPointerGrab( game );
			services = serviceBlips( game.world.city );
			districtLabels();
			build();
			game.events.on( 'input:action', ( { action, down } ) => {

				if ( open && ( action === 'forward' || action === 'back' || action === 'left' || action === 'right' ) ) { if ( down ) held.add( action ); else held.delete( action ); }
				if ( down && action === 'map' ) this.toggle();

			} );
			game.events.on( 'state:change', ( { to } ) => { if ( open && to !== 'paused' ) hide( false ); } );
			game.events.on( 'settings:change', () => { if ( open ) { texts(); dirty = true; } } );

		},
		update( dt, rawDt = dt ) {

			if ( ! open ) return;
			if ( held.size ) {

				const d = 620 * rawDt / view.k;
				view.x += ( ( held.has( 'right' ) ? 1 : 0 ) - ( held.has( 'left' ) ? 1 : 0 ) ) * d;
				view.z += ( ( held.has( 'back' ) ? 1 : 0 ) - ( held.has( 'forward' ) ? 1 : 0 ) ) * d;
				clampView();

			}

			if ( dirty ) draw();

		},
		reset() { hide( false ); marker = null; },
		dispose() { observer?.disconnect(); root?.remove(); }

	};

}
