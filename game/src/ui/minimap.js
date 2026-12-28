import { h } from './dom.js';
import { damp } from '../core/math.js';
import { COLORS, Route, distanceText, drawCity, drawGlyph, eachPursuer, missionBlips, missionTarget, serviceBlips, waypoint } from './map-common.js';
import { hypot } from '../systems/enforcer-nav.js';

/** Half extent in metres of the pre-rendered city image, and its size in pixels. */
const EXTENT = 640, LAYER = 2048;
const ARRIVE = 14;
/** Shortest time between two redraws: 30 a second look the same on a patch this small and cost half. */
const REDRAW = 1 / 32;

/**
 * Minimap: a woven patch in the HUD's top-left slot. The city is rendered once into an offscreen canvas and only
 * transformed per frame; blips and the route are drawn on top.
 */
export function createMinimap( game ) {

	let canvas, ctx, layer, route, observer, services = [];
	let size = 0, dpr = 1;
	const missions = [];
	/** kind -> size in pixels -> glyph drawn once on its own small canvas. */
	const sprites = new Map();
	const s = { radius: 85, x: NaN, z: NaN, yaw: NaN, idle: 0, slow: 0, routeTimer: 0, targetKind: null, dirty: true };
	// transform of the current frame, used by put()
	const T = { cos: 1, sin: 0, k: 1, cx: 0, cy: 0, x: 0, z: 0 };

	function renderLayer() {

		layer = document.createElement( 'canvas' );
		layer.width = layer.height = LAYER;
		const c = layer.getContext( '2d', { alpha: false } );
		const k = LAYER / ( EXTENT * 2 );
		c.setTransform( k, 0, 0, k, LAYER / 2, LAYER / 2 );
		drawCity( c, game.world.city );

	}

	function resize() {

		const w = canvas.clientWidth;
		dpr = Math.min( 2, window.devicePixelRatio || 1 );
		size = Math.round( w * dpr );
		if ( size > 0 && canvas.width !== size ) { canvas.width = canvas.height = size; sprites.clear(); }
		s.dirty = true;

	}

	function sprite( kind, px ) {

		let sizes = sprites.get( kind );
		if ( ! sizes ) sprites.set( kind, sizes = new Map() );
		let c = sizes.get( px );
		if ( ! c ) {

			c = document.createElement( 'canvas' );
			c.width = c.height = Math.ceil( px * 1.6 ) + 2;
			drawGlyph( c.getContext( '2d' ), kind, c.width / 2, c.height / 2, px );
			sizes.set( px, c );

		}

		return c;

	}

	function glyph( kind, x, y, px, rotation ) {

		const c = sprite( kind, px ), o = c.width / 2;
		if ( ! rotation ) { ctx.drawImage( c, x - o, y - o ); return; }
		const k = Math.cos( rotation ), q = Math.sin( rotation );
		ctx.setTransform( k, q, - q, k, x, y );
		ctx.drawImage( c, - o, - o );
		ctx.setTransform( 1, 0, 0, 1, 0, 0 );

	}

	/** Blip at world (x, z). `clamp`: stay on the rim with a pointer when out of range; otherwise it is skipped. */
	function put( kind, x, z, px, clamp, rotation = 0 ) {

		const dx = x - T.x, dz = z - T.z;
		let sx = T.cx + ( dx * T.cos - dz * T.sin ) * T.k, sy = T.cy + ( dx * T.sin + dz * T.cos ) * T.k;
		const m = px * 0.72;
		if ( sx < m || sy < m || sx > size - m || sy > size - m ) {

			if ( ! clamp ) return;
			// intersection of the ray from the player with the inset rim
			const vx = sx - T.cx, vy = sy - T.cy, inset = m + 5 * dpr;
			const kx = vx > 0 ? ( size - inset - T.cx ) / vx : vx < 0 ? ( inset - T.cx ) / vx : Infinity;
			const ky = vy > 0 ? ( size - inset - T.cy ) / vy : vy < 0 ? ( inset - T.cy ) / vy : Infinity;
			const k = Math.min( kx, ky );
			sx = T.cx + vx * k; sy = T.cy + vy * k;
			pointer( sx, sy, Math.atan2( vy, vx ), px * 0.5, kind );

		}

		glyph( kind, sx, sy, px, rotation );

	}

	function pointer( x, y, a, r, kind ) {

		ctx.save();
		ctx.translate( x, y ); ctx.rotate( a );
		ctx.fillStyle = kind === 'waypoint' ? COLORS.magenta : kind === 'target' ? COLORS.gold : kind === 'enforcer' || kind === 'weaver' ? COLORS.danger : COLORS.amber;
		ctx.beginPath(); ctx.moveTo( r + 7 * dpr, 0 ); ctx.lineTo( r, - 5 * dpr ); ctx.lineTo( r, 5 * dpr ); ctx.closePath(); ctx.fill();
		ctx.restore();

	}

	const pursuerBlip = ( e, weaver ) => {

		const d = hypot( e.x - T.x, e.z - T.z );
		if ( d < 170 ) put( weaver ? 'weaver' : 'enforcer', e.x, e.z, ( e.type === 'vehicle' ? 13 : 10 ) * dpr * T.ui, true );

	};

	function draw() {

		const p = game.player, r = p.vehicle ? p.vehicle.render : p.character.render;
		const rotate = game.settings.minimapRotate !== false, yaw = game.camera.yaw;
		const theta = rotate ? yaw + Math.PI : 0;
		T.x = r.x; T.z = r.z; T.cos = Math.cos( theta ); T.sin = Math.sin( theta );
		T.k = size / 2 / s.radius; T.cx = size / 2; T.cy = rotate ? size * 0.6 : size / 2;
		T.ui = Math.max( 0.85, size / dpr / 165 );
		const ui = dpr * T.ui;

		ctx.setTransform( 1, 0, 0, 1, 0, 0 );
		ctx.fillStyle = COLORS.void; ctx.fillRect( 0, 0, size, size );
		ctx.setTransform( T.cos * T.k, T.sin * T.k, - T.sin * T.k, T.cos * T.k, T.cx, T.cy );
		ctx.translate( - r.x, - r.z );
		ctx.drawImage( layer, - EXTENT, - EXTENT, EXTENT * 2, EXTENT * 2 );
		if ( route.count ) route.stroke( ctx, 4.5 * ui / T.k, s.targetKind === 'target' ? COLORS.gold : COLORS.magenta );
		ctx.setTransform( 1, 0, 0, 1, 0, 0 );

		for ( let i = 0; i < services.length; i ++ ) put( services[ i ].kind, services[ i ].x, services[ i ].z, 15 * ui, false );
		// only the closest startable story mission is worth a pointer on the rim
		const busy = !! game.systems.missions?.active;
		if ( ! busy ) for ( let i = 0; i < missions.length; i ++ ) put( missions[ i ].kind, missions[ i ].x, missions[ i ].z, 17 * ui, missions[ i ].kind === 'story' );
		// (a contact keeps its own diamond)
		const w = waypoint( game ), t = missionTarget( game );
		if ( w ) put( 'waypoint', w.x, w.z, 15 * ui, true );
		if ( t && busy ) put( 'target', t.x, t.z, 18 * ui, true );
		eachPursuer( game, pursuerBlip );
		glyph( 'player', T.cx, T.cy, 19 * ui, Math.PI - r.heading + theta );

		// north mark
		const nx = T.sin, ny = - T.cos, m = 9 * ui, k = Math.min( nx > 0 ? ( size - m - T.cx ) / nx : nx < 0 ? ( m - T.cx ) / nx : Infinity, ny > 0 ? ( size - m - T.cy ) / ny : ny < 0 ? ( m - T.cy ) / ny : Infinity );
		const x = T.cx + nx * k, y = T.cy + ny * k;
		ctx.fillStyle = COLORS.ink; ctx.beginPath(); ctx.arc( x, y, 7.5 * ui, 0, Math.PI * 2 ); ctx.fill();
		ctx.fillStyle = COLORS.paper; ctx.font = s.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
		ctx.fillText( s.north, x, y + 0.5 * dpr );

	}

	function slowUpdate() {

		missionBlips( game, missions );
		s.north = game.i18n.t( 'hud.north' );
		s.font = `700 ${ Math.round( 11 * dpr * Math.max( 0.85, size / dpr / 165 ) ) }px system-ui, sans-serif`;

	}

	function routeUpdate() {

		const { x, z } = game.player, w = waypoint( game ), t = missionTarget( game );
		if ( w && hypot( w.x - x, w.z - z ) < ARRIVE ) {

			game.systems.bigmap.waypoint = null;
			game.events.emit( 'toast', { text: game.i18n.t( 'hud.waypointReached' ), kind: 'good', seconds: 2.5 } );

		}

		// a waypoint the player set on purpose wins over the mission target
		const goal = waypoint( game ) ?? t;
		s.targetKind = goal === t ? 'target' : 'waypoint';
		if ( goal && hypot( goal.x - x, goal.z - z ) > 25 ) route.compute( x, z, goal.x, goal.z ); else route.clear();
		s.dirty = true;

	}

	return {

		/** The current route (shared with the big map) or null. */
		get route() { return route ?? null; },
		/** 'target' | 'waypoint': what the route leads to. */
		get routeKind() { return s.targetKind; },
		refreshRoute: routeUpdate,
		init() {

			canvas = h( 'canvas.minimap-canvas' );
			ctx = canvas.getContext( '2d', { alpha: false } );
			( game.systems.hud.slots?.minimap ?? game.ui ).append( canvas );
			route = new Route( game.world.city );
			services = serviceBlips( game.world.city );
			renderLayer();
			observer = new ResizeObserver( resize );
			observer.observe( canvas );
			game.events.on( 'settings:change', () => { slowUpdate(); s.dirty = true; } );
			for ( const e of [ 'mission:start', 'mission:end', 'mission:objective' ] ) game.events.on( e, () => { s.slow = s.routeTimer = 0; } );

		},
		update( dt, rawDt = dt ) {

			const p = game.player;
			if ( game.state !== 'playing' || ! p.character ) return;
			if ( size === 0 ) { resize(); if ( size <= 0 ) return; }
			if ( ( s.slow -= rawDt ) <= 0 ) { s.slow = 1; slowUpdate(); }
			if ( ( s.routeTimer -= rawDt ) <= 0 ) { s.routeTimer = 0.5; routeUpdate(); }

			const want = p.vehicle ? 120 + Math.min( 70, p.vehicle.velocity * 2.6 ) : 80;
			s.radius = damp( s.radius, want, 2, rawDt );
			const r = p.vehicle ? p.vehicle.render : p.character.render, yaw = game.camera.yaw;
			s.idle += rawDt;
			if ( s.idle < REDRAW && ! s.dirty ) return;
			if ( s.dirty || s.idle > 0.2 || Math.abs( r.x - s.x ) + Math.abs( r.z - s.z ) > 0.05 || Math.abs( yaw - s.yaw ) > 0.002 || Math.abs( want - s.radius ) > 0.5 ) {

				s.dirty = false; s.idle = 0; s.x = r.x; s.z = r.z; s.yaw = yaw;
				draw();

			}

		},
		reset() { route?.clear(); s.radius = 80; s.slow = s.routeTimer = 0; s.dirty = true; },
		dispose() { observer?.disconnect(); canvas?.remove(); },
		distanceText: ( m ) => distanceText( game, m )

	};

}
