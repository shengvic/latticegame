import { hash2 } from '../core/math.js';
import { WORLD } from '../core/config.js';
import { GROUND } from './tsl/facades.js';
import { PATTERN } from './tsl/detail.js';

const K = WORLD.kerb;
const GF = 4; // ground floor height
const TILE = [ 0x9c4a30, 0x8a4430, 0xa85a3a, 0x7a3f33 ];
const TIN = [ 0x6e7f86, 0x8a5a44, 0x54707c, 0x7d8478 ];

/** Local frame of a facade: `u` runs left to right seen from the street, `o` outwards. */
function frame( t, dir ) {

	const x0 = t.x - t.w / 2, x1 = t.x + t.w / 2, z0 = t.z - t.d / 2, z1 = t.z + t.d / 2;
	switch ( dir ) {

		case 0: return { x: x0, z: z1, rx: 1, rz: 0, nx: 0, nz: 1, W: t.w };
		case 1: return { x: x1, z: z1, rx: 0, rz: - 1, nx: 1, nz: 0, W: t.d };
		case 2: return { x: x1, z: z0, rx: - 1, rz: 0, nx: 0, nz: - 1, W: t.w };
		default: return { x: x0, z: z0, rx: 0, rz: 1, nx: - 1, nz: 0, W: t.d };

	}

}

const at = ( f, u, o ) => [ f.x + f.rx * u + f.nx * o, f.z + f.rz * u + f.nz * o ];

function lbox( mb, f, u0, u1, o0, o1, y0, y1, faces = 63 ) {

	const a = at( f, u0, o0 ), b = at( f, u1, o1 );
	mb.box( Math.min( a[ 0 ], b[ 0 ] ), Math.max( a[ 0 ], b[ 0 ] ), y0, y1, Math.min( a[ 1 ], b[ 1 ] ), Math.max( a[ 1 ], b[ 1 ] ), faces );

}

/** Quad standing parallel to the facade at offset `o`, facing the street. */
function lquad( mb, f, u0, u1, o, y0, y1, r ) {

	const a = at( f, u0, o ), b = at( f, u1, o );
	mb.quad( [ a[ 0 ], y0, a[ 1 ] ], [ b[ 0 ], y0, b[ 1 ] ], [ b[ 0 ], y1, b[ 1 ] ], [ a[ 0 ], y1, a[ 1 ] ], r.u0, r.v0, r.u1, r.v1 );

}

/**
 * Writes one building into the builders of its chunk.
 * @param get (materialKey) => MeshBuilder; keys: facade styles, 'shopfront', 'detail', 'signs'
 * @param emitters receives { x, z, color, power, radius, sharp } for the baked city light; `y` (middle of the sign) is for the halos in fx/air-lights.js
 */
export function meshBuilding( b, get, atlas, emitters ) {

	const rnd = ( k ) => hash2( b.seed * 31 + b.id, k );
	const facade = get( b.style ), shop = get( 'shopfront' ), detail = get( 'detail' ), signs = get( 'signs' );

	b.tiers.forEach( ( t, ti ) => {

		const base = ti === 0 ? GF : t.y0;
		if ( t.shape === 'box' ) {

			for ( let dir = 0; dir < 4; dir ++ ) {

				const f = frame( t, dir ), a = at( f, 0, 0 ), c = at( f, f.W, 0 );
				const win = ( b.windows >> dir ) & 1;
				if ( ti === 0 ) {

					const kind = ! win ? GROUND.blank : b.ground === 'dock' ? ( dir % 2 === b.front % 2 ? GROUND.dock : GROUND.blank ) : b.ground === 'lobby' ? GROUND.lobby
						: b.ground === 'shop' && ( dir === b.front || b.district === 'downtown' || b.style === 'old' ) ? GROUND.shop : GROUND.wall;
					shop.setInfo( b.seed + dir, f.W, GF, kind ).setColor( b.color, 0.92 );
					shop.wall( ...a, ...c, 0, K + GF, - K );

				}

				if ( t.y1 > base ) {

					facade.setInfo( b.seed, f.W, t.y1 - GF, win ).setColor( b.color );
					facade.wall( ...a, ...c, K + base, K + t.y1, base - GF );

				}

			}

		} else polygonTier( facade, b, t, base );

		roofOf( detail, b, t, ti === b.tiers.length - 1, rnd );

	} );

	const front = frame( b.tiers[ 0 ], b.front );
	if ( b.balcony ) balconies( detail, b, front, rnd );
	if ( b.ground === 'shop' ) shopSigns( b, front, get, atlas, emitters, rnd );

	if ( b.billboard ) {

		const t = b.tiers[ 0 ], w = Math.min( front.W * 0.62, 15 ), h = w / 2, y = K + t.y1 + 1.2, u = ( front.W - w ) / 2;
		const ad = atlas.billboard( b.seed );
		detail.setInfo( 0, 0, 0.4, 0 ).setColor( 0x2a2c30 );
		lbox( detail, front, u - 0.2, u + w + 0.2, - 0.9, - 0.62, y - 0.2, y + h + 0.2, 63 );
		for ( const k of [ 0.15, 0.5, 0.85 ] ) lbox( detail, front, u + w * k - 0.12, u + w * k + 0.12, - 1, - 0.7, y - 1.3, y, 15 );
		signs.setInfo( b.seed, 1.5, 0.12, 0 ).setColor( 0xffffff );
		lquad( signs, front, u, u + w, - 0.6, y, y + h, ad );
		const p = at( front, front.W / 2, 7 );
		emitters.push( { x: p[ 0 ], y: y + h / 2, z: p[ 1 ], color: ad.tone, power: 0.55, radius: 13, sharp: 0.6 } );

	}

}

function polygonTier( mb, b, t, base ) {

	const pts = [];
	if ( t.shape === 'chamfer' ) {

		const c = Math.min( t.w, t.d ) * 0.2, hx = t.w / 2, hz = t.d / 2;
		pts.push( [ - hx + c, hz ], [ hx - c, hz ], [ hx, hz - c ], [ hx, - hz + c ], [ hx - c, - hz ], [ - hx + c, - hz ], [ - hx, - hz + c ], [ - hx, hz - c ] );
		for ( let k = 0; k < 8; k ++ ) {

			const p = pts[ k ], q = pts[ ( k + 1 ) % 8 ];
			mb.setInfo( b.seed, Math.hypot( q[ 0 ] - p[ 0 ], q[ 1 ] - p[ 1 ] ), t.y1 - GF, 1 ).setColor( b.color );
			mb.wall( t.x + p[ 0 ], t.z + p[ 1 ], t.x + q[ 0 ], t.z + q[ 1 ], K + base, K + t.y1, base - GF );

		}

	} else {

		const n = 20, r = Math.min( t.w, t.d ) / 2, seg = 2 * r * Math.sin( Math.PI / n );
		mb.setInfo( b.seed, seg * n, t.y1 - GF, 1 ).setColor( b.color );
		for ( let k = 0; k < n; k ++ ) {

			const p = [ Math.sin( k / n * Math.PI * 2 ) * r, Math.cos( k / n * Math.PI * 2 ) * r ], q = [ Math.sin( ( k + 1 ) / n * Math.PI * 2 ) * r, Math.cos( ( k + 1 ) / n * Math.PI * 2 ) * r ];
			mb.quad( [ t.x + p[ 0 ], K + base, t.z + p[ 1 ] ], [ t.x + q[ 0 ], K + base, t.z + q[ 1 ] ], [ t.x + q[ 0 ], K + t.y1, t.z + q[ 1 ] ], [ t.x + p[ 0 ], K + t.y1, t.z + p[ 1 ] ], k * seg, base - GF, ( k + 1 ) * seg, t.y1 - GF );
			pts.push( p );

		}

	}

	t.outline = pts;

}

function roofOf( mb, b, t, top, rnd ) {

	const y = K + t.y1, x0 = t.x - t.w / 2, x1 = t.x + t.w / 2, z0 = t.z - t.d / 2, z1 = t.z + t.d / 2;

	if ( top && b.roof === 'pitch' ) { gable( mb, b, t, y, rnd ); return; }

	mb.setInfo( 0, 0, 0, PATTERN.flatroof ).setColor( b.style === 'glass' ? 0x5a5d60 : 0x7a6d60 );
	if ( t.outline ) {

		const p = t.outline;
		for ( let k = 0; k < p.length; k ++ ) { const q = p[ ( k + 1 ) % p.length ]; mb.tri( [ t.x, y, t.z ], [ t.x + p[ k ][ 0 ], y, t.z + p[ k ][ 1 ] ], [ t.x + q[ 0 ], y, t.z + q[ 1 ] ] ); }

	} else {

		mb.flat( x0, x1, z0, z1, y );
		// parapet
		const h = b.style === 'tube' ? 0.85 : 1.1, w = 0.18;
		mb.setInfo( 0, 0, 0, 0 ).setColor( b.color, 0.85 );
		mb.box( x0, x1, y, y + h, z1 - w, z1, 21 ); mb.box( x0, x1, y, y + h, z0, z0 + w, 21 );
		mb.box( x0, x0 + w, y, y + h, z0 + w, z1 - w, 26 ); mb.box( x1 - w, x1, y, y + h, z0 + w, z1 - w, 26 );

	}

	if ( ! top ) return;

	if ( b.style === 'tube' ) {

		const f = frame( t, b.front ), D = b.front % 2 === 0 ? t.d : t.w;
		mb.setInfo( 0, 0, 0, 0 ).setColor( b.color, 0.75 );
		if ( b.roof === 'terrace' && D > 9 ) {

			lbox( mb, f, 0.3, f.W - 0.3, - D + 0.3, - D * 0.55, y, y + 2.6, 15 );
			mb.setInfo( 0, 0, 0.2, PATTERN.corrugated ).setColor( TIN[ Math.floor( rnd( 4 ) * 4 ) ] );
			lbox( mb, f, 0.05, f.W - 0.05, - D + 0.1, - D * 0.42, y + 2.6, y + 2.72, 63 );

		}

		if ( rnd( 6 ) < 0.45 ) { // roof garden

			mb.setInfo( 0, 0, 0, PATTERN.foliage ).setColor( 0x4f7a35 );
			for ( let k = 0; k < 3; k ++ ) { const u = 0.7 + rnd( 7 + k ) * ( f.W - 1.4 ); lbox( mb, f, u - 0.35, u + 0.35, - 0.95, - 0.3, y + 0.2, y + 0.9 + rnd( 17 + k ) * 0.7, 31 ); }

		}

		return;

	}

	const cw = Math.min( t.w, t.d );
	mb.setInfo( 0, 0, 0, 0 ).setColor( 0x8a8782 );
	if ( cw > 12 ) mb.box( t.x - cw * 0.18, t.x + cw * 0.18, y, y + 3.4, t.z - cw * 0.14, t.z + cw * 0.14, 31 );
	if ( b.roof === 'antenna' ) {

		mb.setInfo( 0, 0, 0.6, 0 ).setColor( 0xb8bcc0 ).cylinder( t.x, t.z, 0.7, 0.12, y + 3, y + 26, 6 );
		mb.setInfo( 4, 0.4, 0, 0 ).setColor( 0xff2418 ).cylinder( t.x, t.z, 0.35, 0.35, y + 26, y + 26.7, 6 );

	} else if ( b.roof === 'crown' ) {

		const c = [ 0xffb14a, 0x3ad8d0, 0xff4f9a ][ b.seed % 3 ];
		mb.setInfo( 2.4, 0.05, 0, 0 ).setColor( c );
		const m = t.outline ? 0.72 : 1;
		mb.box( t.x - t.w / 2 * m, t.x + t.w / 2 * m, y + 1.6, y + 2.1, t.z - t.d / 2 * m, t.z + t.d / 2 * m, 63 );
		mb.box( t.x - t.w * 0.3 * m, t.x + t.w * 0.3 * m, y + 5, y + 5.5, t.z - t.d * 0.3 * m, t.z + t.d * 0.3 * m, 63 );
		mb.setInfo( 0, 0, 0.3, 0 ).setColor( 0x4a5058 ).box( t.x - t.w * 0.28 * m, t.x + t.w * 0.28 * m, y, y + 5, t.z - t.d * 0.28 * m, t.z + t.d * 0.28 * m, 15 );

	} else if ( b.roof === 'helipad' ) {

		mb.setInfo( 0, 0, 0, 0 ).setColor( 0x3c4248 ).cylinder( t.x, t.z, cw * 0.4, cw * 0.42, y + 3.4, y + 4, 18 );
		mb.setInfo( 1.6, 0.2, 0, 0 ).setColor( 0xffd24a );
		mb.box( t.x - 2, t.x - 1.4, y + 4, y + 4.03, t.z - 2.4, t.z + 2.4, 16 ); mb.box( t.x + 1.4, t.x + 2, y + 4, y + 4.03, t.z - 2.4, t.z + 2.4, 16 ); mb.box( t.x - 1.4, t.x + 1.4, y + 4, y + 4.03, t.z - 0.3, t.z + 0.3, 16 );

	}

}

function gable( mb, b, t, y, rnd ) {

	const wh = b.style === 'warehouse';
	const alongX = t.w >= t.d;
	const L = ( alongX ? t.w : t.d ) / 2, S = ( alongX ? t.d : t.w ) / 2;
	const o = wh ? 0.3 : 0.55, rise = S * ( wh ? 0.24 : 0.5 );
	const p = ( l, s, yy ) => alongX ? [ t.x + l, yy, t.z + s ] : [ t.x + s, yy, t.z - l ];
	const drop = rise * o / S, slope = Math.hypot( S + o, rise + drop );
	mb.setInfo( 0, 0, wh ? 0.25 : 0, wh ? PATTERN.corrugated : PATTERN.tiles ).setColor( ( wh ? TIN : TILE )[ Math.floor( rnd( 2 ) * 4 ) ] );
	mb.quad( p( - L - o, S + o, y - drop ), p( L + o, S + o, y - drop ), p( L + o, 0, y + rise ), p( - L - o, 0, y + rise ), 0, 0, 2 * ( L + o ), slope );
	mb.quad( p( L + o, - S - o, y - drop ), p( - L - o, - S - o, y - drop ), p( - L - o, 0, y + rise ), p( L + o, 0, y + rise ), 0, 0, 2 * ( L + o ), slope );
	mb.setInfo( 0, 0, 0, 0 ).setColor( 0x4a3a30 ); // soffits
	mb.quad( p( - L - o, 0, y + rise - 0.05 ), p( L + o, 0, y + rise - 0.05 ), p( L + o, S + o, y - drop - 0.05 ), p( - L - o, S + o, y - drop - 0.05 ) );
	mb.quad( p( L + o, 0, y + rise - 0.05 ), p( - L - o, 0, y + rise - 0.05 ), p( - L - o, - S - o, y - drop - 0.05 ), p( L + o, - S - o, y - drop - 0.05 ) );
	mb.setColor( b.color, 0.9 );
	mb.tri( p( L, S, y ), p( L, - S, y ), p( L, 0, y + rise ) );
	mb.tri( p( - L, - S, y ), p( - L, S, y ), p( - L, 0, y + rise ) );

}

function balconies( mb, b, f, rnd ) {

	const floors = Math.round( ( b.tiers[ 0 ].y1 - GF ) / b.floorH );
	if ( b.style === 'apart' ) { // continuous access balconies every floor on the front

		for ( let k = 1; k < floors; k ++ ) {

			const y = K + GF + k * b.floorH;
			mb.setInfo( 0, 0, 0, 0 ).setColor( b.color, 0.9 );
			lbox( mb, f, 0.4, f.W - 0.4, 0, 1.15, y - 0.14, y, 63 );
			mb.setColor( b.trim, 1.2 );
			lbox( mb, f, 0.4, f.W - 0.4, 1.05, 1.15, y, y + 0.95, 31 );

		}

		return;

	}

	for ( let k = 0; k < floors; k ++ ) {

		if ( rnd( 20 + k ) < 0.2 ) continue;
		const y = K + GF + k * b.floorH;
		const m = 0.25;
		mb.setInfo( 0, 0, 0, 0 ).setColor( b.color, 1.05 );
		lbox( mb, f, m, f.W - m, 0, 0.95, y - 0.12, y + 0.06, 63 );
		mb.setInfo( 0, 0, 0.3, 0 ).setColor( b.trim );
		lbox( mb, f, m, f.W - m, 0.88, 0.94, y + 0.9, y + 0.97, 63 );
		const bars = Math.round( ( f.W - 2 * m ) / 0.42 );
		for ( let q = 0; q <= bars; q ++ ) { const u = m + 0.03 + ( f.W - 2 * m - 0.06 ) * q / bars; lbox( mb, f, u - 0.02, u + 0.02, 0.89, 0.93, y + 0.06, y + 0.9, 15 ); }
		if ( rnd( 40 + k ) < 0.5 ) {

			mb.setInfo( 0, 0, 0, PATTERN.foliage ).setColor( 0x4d7d33 );
			const u = m + 0.5 + rnd( 50 + k ) * ( f.W - 2 * m - 1.2 );
			lbox( mb, f, u, u + 0.7, 0.45, 0.85, y + 0.1, y + 0.75 + rnd( 60 + k ) * 0.6, 31 );

		}

	}

}

function shopSigns( b, f, get, atlas, emitters, rnd ) {

	const detail = get( 'detail' ), signs = get( 'signs' );
	const n = Math.max( Math.floor( f.W / 4.4 + 0.35 ), 1 ), cw = f.W / n;
	for ( let k = 0; k < n; k ++ ) {

		if ( rnd( 80 + k ) < 0.12 ) continue;
		const w = Math.min( cw - 0.35, 4.3 ), h = w / 4, u = cw * ( k + 0.5 ) - w / 2, y = K + 2.98;
		const cell = atlas.shop( Math.floor( rnd( 90 + k ) * 997 ) );
		detail.setInfo( 0, 0, 0, 0 ).setColor( 0x24211f );
		lbox( detail, f, u - 0.05, u + w + 0.05, 0, 0.16, y - 0.05, y + h + 0.05, 63 );
		signs.setInfo( b.seed + k, 1.25, 0.03, rnd( 100 + k ) < 0.06 ? 1 : 0 ).setColor( 0xffffff );
		lquad( signs, f, u, u + w, 0.18, y, y + h, cell );
		const p = at( f, cw * ( k + 0.5 ), 1.6 );
		emitters.push( { x: p[ 0 ], y: y + h / 2, z: p[ 1 ], color: cell.tone, power: 0.5, radius: 6, sharp: 0.9 } );

		if ( rnd( 110 + k ) < 0.55 ) { // awning

			const o = 1.35, a = at( f, u, 0.05 ), c = at( f, u + w, 0.05 ), d = at( f, u + w, o ), e = at( f, u, o );
			const y0 = K + 2.45, y1 = K + 2.92;
			detail.setInfo( 0.12, 0, 0, PATTERN.stripes ).setColor( [ 0xb23a2e, 0x2f7d6b, 0x2c5f94, 0xc98a2b ][ Math.floor( rnd( 120 + k ) * 4 ) ] );
			detail.quad( [ e[ 0 ], y0, e[ 1 ] ], [ d[ 0 ], y0, d[ 1 ] ], [ c[ 0 ], y1, c[ 1 ] ], [ a[ 0 ], y1, a[ 1 ] ], 0, 0, w, 1.4 );
			detail.quad( [ a[ 0 ], y1 - 0.02, a[ 1 ] ], [ c[ 0 ], y1 - 0.02, c[ 1 ] ], [ d[ 0 ], y0 - 0.02, d[ 1 ] ], [ e[ 0 ], y0 - 0.02, e[ 1 ] ], 0, 0, w, 1.4 );

		}

	}

	if ( b.h > 9 && rnd( 130 ) < ( b.district === 'oldquarter' ? 0.42 : 0.3 ) ) { // neon blade sticking out over the pavement

		const h = Math.min( 4.2, b.h - GF - 0.6 ), w = h / 4, u = rnd( 131 ) < 0.5 ? 0.25 : f.W - 0.25, y = K + GF + 0.4, o = b.balcony ? 1.05 : 0.2;
		const cell = atlas.blade( Math.floor( rnd( 132 ) * 997 ) );
		const a = at( f, u, o ), c = at( f, u, o + w ), tx = f.rx * 0.07, tz = f.rz * 0.07;
		signs.setInfo( b.seed, 1.7, 0.04, rnd( 133 ) < 0.12 ? 1 : 0 ).setColor( 0xffffff );
		const q = ( p, r, s ) => signs.quad( [ p[ 0 ] + tx * s, y, p[ 1 ] + tz * s ], [ r[ 0 ] + tx * s, y, r[ 1 ] + tz * s ], [ r[ 0 ] + tx * s, y + h, r[ 1 ] + tz * s ], [ p[ 0 ] + tx * s, y + h, p[ 1 ] + tz * s ], cell.u0, cell.v0, cell.u1, cell.v1 );
		q( a, c, - 1 ); q( c, a, 1 );
		detail.setInfo( 0, 0, 0.3, 0 ).setColor( 0x1c1b1e );
		lbox( detail, f, u - 0.065, u + 0.065, o - 0.04, o + w + 0.04, y - 0.05, y + h + 0.05, 63 );
		lbox( detail, f, u - 0.03, u + 0.03, 0, o, y + h * 0.8, y + h * 0.8 + 0.06, 63 );
		const p = at( f, u, 1.5 );
		emitters.push( { x: p[ 0 ], y: y + h / 2, z: p[ 1 ], color: cell.tone, power: 0.75, radius: 8, sharp: 1.6 } );

	}

}
