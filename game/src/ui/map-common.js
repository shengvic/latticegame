import { WORLD } from '../core/config.js';
import { num } from './dom.js';
import { hypot } from '../systems/enforcer-nav.js';

/**
 * Shared by the minimap and the big map: city drawing, blip glyphs, target lookup and the route over the road graph.
 * All drawing happens in world metres (x right = east, z down = south), so north is up without any flipping.
 */
export const COLORS = {
	ink: '#120c1c', paper: '#f4efe6', amber: '#ffb347', teal: '#27d9c8', magenta: '#ff3d8b', gold: '#ffd24a', danger: '#ff5a4d',
	block: '#2b2239', grass: '#23383a', park: '#1f4a40', concrete: '#312a3a', plaza: '#3a2d49', building: '#40344f', water: '#0f5a66', shore: '#2b8f93',
	avenue: '#a393b8', street: '#7a6b92', alley: '#58496e', void: '#0b0712'
};
const GROUND = { paved: 'block', grass: 'grass', concrete: 'concrete', plaza: 'plaza', park: 'park', dock: 'concrete' };

/** Draws the whole static city in world coordinates. The caller has set the transform. */
export function drawCity( ctx, city ) {

	const C = COLORS, E = WORLD.edge;
	ctx.fillStyle = C.void;
	ctx.fillRect( - 2000, - 2000, 4000, 4000 );

	// the simulation edge: bare warp and weft
	ctx.lineWidth = 1.2;
	ctx.strokeStyle = 'rgba(39,217,200,.2)';
	ctx.beginPath();
	for ( let p = - 960; p <= 960; p += 40 ) { ctx.moveTo( p, - 960 ); ctx.lineTo( p, 960 ); }
	ctx.stroke();
	ctx.strokeStyle = 'rgba(255,61,139,.2)';
	ctx.beginPath();
	for ( let p = - 960; p <= 960; p += 40 ) { ctx.moveTo( - 960, p ); ctx.lineTo( 960, p ); }
	ctx.stroke();

	ctx.fillStyle = C.block;
	ctx.fillRect( - E, - E, E * 2, E * 2 );
	for ( const b of city.blocks ) { ctx.fillStyle = C[ GROUND[ b.ground ] ] ?? C.block; ctx.fillRect( b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0 ); }

	ctx.fillStyle = C.water; ctx.strokeStyle = C.shore; ctx.lineWidth = 5;
	ctx.beginPath();
	for ( const w of city.water ) if ( w.type === 'circle' ) { ctx.moveTo( w.x + w.r, w.z ); ctx.arc( w.x, w.z, w.r, 0, Math.PI * 2 ); } else ctx.rect( w.x - w.hx, w.z - w.hz, w.hx * 2, w.hz * 2 );
	ctx.stroke(); ctx.fill();

	ctx.fillStyle = C.building;
	ctx.beginPath();
	for ( const b of city.buildings ) ctx.rect( b.x - b.w / 2 + 0.3, b.z - b.d / 2 + 0.3, b.w - 0.6, b.d - 0.6 );
	ctx.fill();

	ctx.strokeStyle = C.alley; ctx.lineWidth = 3.4;
	ctx.beginPath();
	for ( const a of city.net.alleys ) { ctx.moveTo( a.x0, a.z0 ); ctx.lineTo( a.x1, a.z1 ); }
	ctx.stroke();

	const { edges, intersections } = city.net;
	ctx.lineCap = 'round';
	for ( const cls of [ 'street', 'avenue' ] ) {

		ctx.strokeStyle = C[ cls ]; ctx.lineWidth = WORLD.roadHalf[ cls ] * 2 - 1;
		ctx.beginPath();
		for ( const e of edges ) if ( e.cls === cls ) { const a = intersections[ e.a ], b = intersections[ e.b ]; ctx.moveTo( a.x, a.z ); ctx.lineTo( b.x, b.z ); }
		ctx.stroke();

	}

	ctx.lineCap = 'butt';
	const { coreTower: t, ship: s } = city.landmarks;
	if ( t ) {

		ctx.fillStyle = C.gold; ctx.strokeStyle = C.gold; ctx.lineWidth = 3;
		ctx.beginPath(); ctx.arc( t.x, t.z, t.radius, 0, Math.PI * 2 ); ctx.fill();
		ctx.beginPath(); ctx.arc( t.x, t.z, t.plazaRadius, 0, Math.PI * 2 ); ctx.stroke();

	}

	if ( s ) {

		const l = s.length / 2, w = s.width / 2;
		ctx.fillStyle = '#c9bfd6';
		ctx.beginPath(); ctx.moveTo( s.x - l, s.z - w ); ctx.lineTo( s.x + l * 0.7, s.z - w ); ctx.lineTo( s.x + l, s.z ); ctx.lineTo( s.x + l * 0.7, s.z + w ); ctx.lineTo( s.x - l, s.z + w ); ctx.fill();

	}

}

// ---- glyphs ------------------------------------------------------------------------------------------------

/** 24 x 24 units, centred on 12,12. `plate` glyphs sit on a dark patch, the others are free shapes with an ink edge. */
const GLYPHS = {
	player: { color: COLORS.paper, d: 'M12 2L20 21L12 16.5L4 21Z' },
	target: { color: COLORS.gold, d: 'M12 1L23 12L12 23L1 12ZM12 8L16 12L12 16L8 12Z' },
	waypoint: { color: COLORS.magenta, d: 'M12 1A11 11 0 1 1 11.9 1ZM12 6A6 6 0 1 0 12.1 6ZM12 9.4A2.6 2.6 0 1 1 11.9 9.4Z' },
	enforcer: { color: COLORS.danger, d: 'M12 22L3 5H21Z' },
	weaver: { color: '#fff6da', d: 'M12 0L17 12L12 24L7 12Z' },
	story: { color: COLORS.gold, plate: true, d: 'M12 3L21 12L12 21L3 12ZM12 8.2L15.8 12L12 15.8L8.2 12Z' },
	courier: { color: COLORS.amber, plate: true, d: 'M4 6H20V9.2H4ZM5 10.8H10.4V15H13.6V10.8H19V19H5Z' },
	taxi: { color: COLORS.amber, plate: true, d: 'M3 17V12.5L6 11L8 7H16L18 11L21 12.5V17H18.5A2 2 0 0 1 14.5 17H9.5A2 2 0 0 1 5.5 17Z' },
	clinic: { color: COLORS.teal, plate: true, d: 'M3 12H21A9 8 0 0 1 3 12ZM7.2 4H9V10H7.2ZM11.1 4H12.9V10H11.1ZM15 4H16.8V10H15Z' },
	vendor: { color: COLORS.teal, plate: true, d: 'M6 20V10Q6 6 8.5 3.5Q11 6 11 10V20ZM13 20V10Q13 6 15.5 3.5Q18 6 18 10V20Z' },
	scrub: { color: COLORS.teal, plate: true, d: 'M3 6Q7.5 2 12 6T21 6V9Q16.5 13 12 9T3 9ZM3 14.500Q7.5 10.5 12 14.500T21 14.500V17.500Q16.5 21.5 12 17.500T3 17.500Z' },
	garage: { color: COLORS.teal, plate: true, d: 'M8 4.500H16L20.5 12L16 19.500H8L3.5 12ZM12 8.300A3.7 3.7 0 1 0 12.1 8.300Z' }
};
const paths = new Map();
const PLATE = 'M5 -1H19Q25 -1 25 5V19Q25 25 19 25H5Q-1 25 -1 19V5Q-1 -1 5 -1Z';
const path = ( d ) => { let p = paths.get( d ); if ( ! p ) paths.set( d, p = new Path2D( d ) ); return p; };

/** Draws a glyph of `size` pixels centred on (x, y); the current transform is kept. */
export function drawGlyph( ctx, kind, x, y, size, rotation = 0 ) {

	const g = GLYPHS[ kind ] ?? GLYPHS.story;
	ctx.save();
	ctx.translate( x, y );
	if ( rotation ) ctx.rotate( rotation );
	const k = size / 24;
	ctx.scale( k, k );
	ctx.translate( - 12, - 12 );
	if ( g.plate ) {

		ctx.fillStyle = 'rgba(18,12,28,.92)'; ctx.fill( path( PLATE ) );
		ctx.strokeStyle = g.color; ctx.lineWidth = 1.6; ctx.stroke( path( PLATE ) );
		ctx.translate( 12, 12 ); ctx.scale( 0.8, 0.8 ); ctx.translate( - 12, - 12 );

	} else {

		ctx.lineJoin = 'round'; ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 6; ctx.stroke( path( g.d ) );

	}

	ctx.fillStyle = g.color;
	ctx.fill( path( g.d ), 'evenodd' );
	ctx.restore();

}

export const glyphColor = ( kind ) => ( GLYPHS[ kind ] ?? GLYPHS.story ).color;

// ---- places and targets ------------------------------------------------------------------------------------

const SERVICES = [ 'clinic', 'vendor', 'scrub', 'garage' ];

/** Fixed service blips: [{ kind, x, z }]. */
export function serviceBlips( city ) {

	return city.pois.filter( ( p ) => SERVICES.includes( p.kind ) ).map( ( p ) => ( { kind: p.kind, x: p.x, z: p.z } ) );

}

/** Refills `out` with the missions and jobs that can be started. Safe against unfinished data. */
export function missionBlips( game, out ) {

	out.length = 0;
	let list = null;
	try { list = game.systems.missions?.list?.(); } catch { /* not ready */ }
	if ( Array.isArray( list ) ) for ( const m of list ) {

		if ( m && m.state === 'available' && Number.isFinite( m.x ) && Number.isFinite( m.z ) ) out.push( { kind: GLYPHS[ m.kind ] ? m.kind : 'story', x: m.x, z: m.z, title: m.title ? game.i18n.t( m.title ) : '' } );

	}

	return out;

}

const valid = ( p ) => p && Number.isFinite( p.x ) && Number.isFinite( p.z );
/** Where the running mission leads, or the next story contact while the player is free. */
export const missionTarget = ( game ) => { const m = game.systems.missions, t = ( m?.active ?? m?.next )?.target; return valid( t ) ? t : null; };
export const waypoint = ( game ) => { const t = game.systems.bigmap?.waypoint; return valid( t ) ? t : null; };

/** Live pursuers: calls fn(entity, isWeaver). */
export function eachPursuer( game, fn ) {

	const list = game.systems.enforcers?.list;
	if ( ! Array.isArray( list ) ) return;
	for ( let i = 0; i < list.length; i ++ ) { const e = list[ i ]; if ( e && ! e.removed && ! e.dead && ! e.destroyed && Number.isFinite( e.x ) ) fn( e, e.faction === 'weaver' || e.kind === 'char_weaver' ); }

}

// ---- route -------------------------------------------------------------------------------------------------

/** Shortest way along the road centre lines. Everything is preallocated; Dijkstra only runs when the target moves. */
export class Route {

	constructor( city ) {

		this.city = city;
		const n = city.net.intersections.length;
		this.cost = new Float32Array( n );
		this.next = new Int16Array( n );
		this.done = new Uint8Array( n );
		this.pts = new Float32Array( ( n + 6 ) * 2 );
		/** Number of points in `pts` (x, z pairs), 0 = no route. */
		this.count = 0;
		this.length = 0;
		this._tx = NaN; this._tz = NaN;
		this._from = { edge: null, x: 0, z: 0 }; this._to = { edge: null, x: 0, z: 0 };

	}

	clear() { this.count = 0; this.length = 0; }

	/** Projects a point onto the nearest road edge. */
	_project( x, z, out ) {

		const { edges, intersections } = this.city.net;
		let bd = Infinity;
		out.edge = null;
		for ( let i = 0; i < edges.length; i ++ ) {

			const e = edges[ i ], a = intersections[ e.a ], b = intersections[ e.b ];
			const px = e.axis === 'x' ? Math.min( Math.max( x, a.x ), b.x ) : a.x, pz = e.axis === 'x' ? a.z : Math.min( Math.max( z, a.z ), b.z );
			const d = ( px - x ) * ( px - x ) + ( pz - z ) * ( pz - z );
			if ( d < bd ) { bd = d; out.edge = e; out.x = px; out.z = pz; }

		}

		return out.edge !== null;

	}

	_solve() {

		const { cost, next, done, _to: t } = this, { edges, intersections } = this.city.net;
		cost.fill( Infinity ); next.fill( - 1 ); done.fill( 0 );
		for ( let k = 0; k < 2; k ++ ) { const n = intersections[ k ? t.edge.b : t.edge.a ]; cost[ n.id ] = Math.abs( n.x - t.x ) + Math.abs( n.z - t.z ); }
		for ( ;; ) {

			let best = - 1;
			for ( let i = 0; i < cost.length; i ++ ) if ( ! done[ i ] && cost[ i ] < Infinity && ( best < 0 || cost[ i ] < cost[ best ] ) ) best = i;
			if ( best < 0 ) return;
			done[ best ] = 1;
			const n = intersections[ best ];
			for ( let k = 0; k < 4; k ++ ) {

				if ( n.edges[ k ] < 0 ) continue;
				const e = edges[ n.edges[ k ] ], o = e.a === best ? e.b : e.a, q = intersections[ o ];
				const c = cost[ best ] + ( Math.abs( q.x - n.x ) + Math.abs( q.z - n.z ) ) * ( e.cls === 'avenue' ? 0.9 : 1 );
				if ( c < cost[ o ] ) { cost[ o ] = c; next[ o ] = best; }

			}

		}

	}

	_push( x, z ) {

		const i = this.count * 2;
		if ( i ) this.length += hypot( x - this.pts[ i - 2 ], z - this.pts[ i - 1 ] );
		this.pts[ i ] = x; this.pts[ i + 1 ] = z;
		this.count ++;

	}

	compute( x, z, tx, tz ) {

		this.clear();
		const f = this._from, t = this._to;
		if ( ! this._project( x, z, f ) ) return;
		if ( tx !== this._tx || tz !== this._tz ) { this._tx = tx; this._tz = tz; this._project( tx, tz, t ); this._solve(); }

		this._push( x, z );
		this._push( f.x, f.z );
		if ( f.edge !== t.edge ) {

			const { intersections } = this.city.net, a = intersections[ f.edge.a ], b = intersections[ f.edge.b ];
			const ca = this.cost[ a.id ] + Math.abs( a.x - f.x ) + Math.abs( a.z - f.z ), cb = this.cost[ b.id ] + Math.abs( b.x - f.x ) + Math.abs( b.z - f.z );
			if ( ! ( Math.min( ca, cb ) < Infinity ) ) { this.clear(); return; }
			for ( let n = ca < cb ? a.id : b.id, guard = 0; n >= 0 && guard < 144; n = this.next[ n ], guard ++ ) this._push( intersections[ n ].x, intersections[ n ].z );

		}

		this._push( t.x, t.z );
		this._push( tx, tz );

	}

	/** Strokes the route; `width` in the units of the current transform. */
	stroke( ctx, width, color ) {

		if ( this.count < 2 ) return;
		ctx.beginPath();
		ctx.moveTo( this.pts[ 0 ], this.pts[ 1 ] );
		for ( let i = 1; i < this.count; i ++ ) ctx.lineTo( this.pts[ i * 2 ], this.pts[ i * 2 + 1 ] );
		ctx.lineJoin = 'round'; ctx.lineCap = 'round';
		ctx.strokeStyle = COLORS.ink; ctx.lineWidth = width * 1.8; ctx.stroke();
		ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
		ctx.lineCap = 'butt';

	}

}

/** Distance label like '340 m' or '1,2 km'. */
export function distanceText( game, metres ) {

	const m = num( metres );
	if ( m < 1000 ) return game.i18n.t( 'hud.meters', { n: Math.round( m / 10 ) * 10 } );
	const km = ( m / 1000 ).toFixed( 1 );
	return game.i18n.t( 'hud.km', { n: game.settings.language === 'vi' ? km.replace( '.', ',' ) : km } );

}
