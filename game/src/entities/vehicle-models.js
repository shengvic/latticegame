import { MeshBuilder } from '../world/mesh-builder.js';

/**
 * Procedural vehicles. aInfo.x is the surface kind read by the vehicle material:
 */
export const PART = { plain: 0, paint: 1, glass: 2, head: 3, tail: 4, sirenA: 5, sirenB: 6, sign: 7, metal: 8, rubber: 9 };

const part = ( m, p, color = 0xffffff ) => m.setInfo( p, 0, 0, 0 ).setColor( color );

/** Skins mirrored cross-sections. sections: [{ z, pts: [[x, y], ...] }] ordered rear to front, points from the sill up to the centre line. */
function loft( m, sections, caps = true ) {

	for ( let s = 0; s < sections.length - 1; s ++ ) {

		const a = sections[ s ], b = sections[ s + 1 ];
		for ( let k = 0; k < a.pts.length - 1; k ++ ) {

			const [ x0, y0 ] = a.pts[ k ], [ x1, y1 ] = a.pts[ k + 1 ], [ X0, Y0 ] = b.pts[ k ], [ X1, Y1 ] = b.pts[ k + 1 ];
			m.quad( [ X0, Y0, b.z ], [ x0, y0, a.z ], [ x1, y1, a.z ], [ X1, Y1, b.z ] );
			m.quad( [ - x0, y0, a.z ], [ - X0, Y0, b.z ], [ - X1, Y1, b.z ], [ - x1, y1, a.z ] );

		}

	}

	if ( ! caps ) return;
	const f = sections[ sections.length - 1 ], r = sections[ 0 ];
	for ( let k = 0; k < f.pts.length - 1; k ++ ) {

		const [ x0, y0 ] = f.pts[ k ], [ x1, y1 ] = f.pts[ k + 1 ];
		m.quad( [ - x0, y0, f.z ], [ x0, y0, f.z ], [ x1, y1, f.z ], [ - x1, y1, f.z ] );
		const [ q0, w0 ] = r.pts[ k ], [ q1, w1 ] = r.pts[ k + 1 ];
		m.quad( [ q0, w0, r.z ], [ - q0, w0, r.z ], [ - q1, w1, r.z ], [ q1, w1, r.z ] );

	}

}

/** o: sill, belt[], stations... see calls below */
function carBody( def, o ) {

	const m = new MeshBuilder();
	const [ L, W, H ] = def.size, hw = W / 2, { wheels: w } = def;
	const y0 = o.sill;

	// lower body: [z, top height, width factor, bottom height]
	part( m, PART.paint );
	loft( m, o.deck.map( ( [ z, top, k, lift = 0 ] ) => ( { z, pts: [ [ hw * k * 0.9, y0 + lift ], [ hw * k, y0 + 0.16 + lift ], [ hw * k, top - 0.16 ], [ hw * k * 0.9, top ], [ 0, top + 0.03 ] ] } ) ) );
	part( m, PART.plain, 0x15171a );
	m.box( - hw * 0.86, hw * 0.86, y0 - 0.05, y0 + 0.08, - L / 2 + 0.25, L / 2 - 0.25, 47 );
	// sills and bumpers
	m.box( - hw * 0.8, hw * 0.8, y0 + 0.02, y0 + 0.2, L / 2 - 0.08, L / 2 + 0.03, 63 );
	m.box( - hw * 0.8, hw * 0.8, y0 + 0.02, y0 + 0.2, - L / 2 - 0.03, - L / 2 + 0.08, 63 );

	// greenhouse: rear base, rear roof edge, front roof edge, windscreen base
	const [ zb, zr, zf, zs ] = o.cabin, belt = o.belt, roof = H - 0.02, wb = hw * 0.89, wr = hw * o.tumble;
	const P = ( z, x, y ) => [ x, y, z ];
	part( m, PART.glass );
	m.quad( P( zs, - wb, belt ), P( zs, wb, belt ), P( zf, wr, roof - 0.05 ), P( zf, - wr, roof - 0.05 ) ); // windscreen
	if ( o.rearGlass !== false ) m.quad( P( zb, wb, belt ), P( zb, - wb, belt ), P( zr, - wr, roof - 0.05 ), P( zr, wr, roof - 0.05 ) );
	else { part( m, PART.paint ); m.quad( P( zb, wb, belt ), P( zb, - wb, belt ), P( zr, - wr, roof - 0.05 ), P( zr, wr, roof - 0.05 ) ); part( m, PART.glass ); }
	const split = o.windowsFrom ?? zb;
	const lerpZ = ( t, a, b ) => a + ( b - a ) * t;
	const side = ( za0, za1, zc0, zc1 ) => { // bottom from za0..za1, top from zc0..zc1
		m.quad( P( za1, wb, belt ), P( za0, wb, belt ), P( zc0, wr, roof - 0.05 ), P( zc1, wr, roof - 0.05 ) );
		m.quad( P( za0, - wb, belt ), P( za1, - wb, belt ), P( zc1, - wr, roof - 0.05 ), P( zc0, - wr, roof - 0.05 ) );
	};
	if ( split > zb ) { part( m, PART.paint ); side( zb, split, zr, Math.max( split, zr ) ); part( m, PART.glass ); side( split, zs, Math.max( split, zr ), zf ); } else side( zb, zs, zr, zf );
	part( m, PART.paint );
	m.quad( P( zf, - wr, roof - 0.05 ), P( zf, wr, roof - 0.05 ), P( zf - 0.12, wr * 0.92, roof ), P( zf - 0.12, - wr * 0.92, roof ) );
	loft( m, [ { z: zr + 0.08, pts: [ [ wr, roof - 0.05 ], [ wr * 0.92, roof ], [ 0, roof + 0.02 ] ] }, { z: zf - 0.1, pts: [ [ wr, roof - 0.05 ], [ wr * 0.92, roof ], [ 0, roof + 0.02 ] ] } ], false );
	m.quad( P( zr, wr, roof - 0.05 ), P( zr, - wr, roof - 0.05 ), P( zr + 0.08, - wr * 0.92, roof ), P( zr + 0.08, wr * 0.92, roof ) );
	// pillars
	part( m, PART.paint );
	for ( const s of [ - 1, 1 ] ) {

		const beam = ( za, zc, t = 0.035 ) => m.beam( [ s * wb, belt, za ], [ s * wr, roof - 0.04, zc ], t );
		beam( zs, zf ); beam( zb, zr, 0.05 );
		const mid = o.pillar ?? ( zs + zb ) / 2;
		beam( mid, lerpZ( 0.5, zr, zf ) + ( mid - ( zs + zb ) / 2 ), 0.045 );
		m.beam( [ s * wr, roof - 0.04, zr ], [ s * wr, roof - 0.04, zf ], 0.03 );
		// mirrors, handles
		part( m, PART.plain, 0x1b1d20 ).box( s * ( hw + 0.02 ) - 0.09, s * ( hw + 0.02 ) + 0.09, belt + 0.02, belt + 0.16, zs - 0.42, zs - 0.3, 63 );
		m.box( s * hw - 0.012, s * hw + 0.012, belt - 0.26, belt - 0.22, mid + 0.12, mid + 0.3, 63 );
		// wheel wells: dark discs just outside the paint, the tyre sits in front of them
		for ( const z of [ w.zf, w.zr ] ) disc( m, s * ( hw + 0.004 ), w.r + 0.01, z, w.r + 0.075, s );
		part( m, PART.paint );

	}

	// lights, grille, plates
	const hl = def.lamps.head, tl = def.lamps.tail;
	for ( const s of [ - 1, 1 ] ) {

		part( m, PART.head, 0xfff2d8 ).box( s * hl.x - 0.17, s * hl.x + 0.17, hl.y - 0.065, hl.y + 0.065, L / 2 - 0.16, L / 2 + 0.012, 63 );
		part( m, PART.tail, 0xff2015 ).box( s * tl.x - 0.15, s * tl.x + 0.15, tl.y - 0.07, tl.y + 0.07, - L / 2 - 0.012, - L / 2 + 0.16, 63 );

	}

	part( m, PART.plain, 0x0e0f11 ).box( - hw * 0.42, hw * 0.42, hl.y - 0.09, hl.y + 0.05, L / 2 - 0.05, L / 2 + 0.008, 63 );
	part( m, PART.plain, 0xe8e2cc ).box( - 0.24, 0.24, y0 + 0.24, y0 + 0.36, - L / 2 - 0.02, - L / 2 + 0.05, 63 ).box( - 0.24, 0.24, y0 + 0.06, y0 + 0.17, L / 2, L / 2 + 0.045, 63 );
	return m;

}

function disc( m, x, y, z, r, s ) {

	part( m, PART.plain, 0x0a0a0b );
	const n = 12;
	for ( let k = 0; k < n; k ++ ) {

		const a = k / n * Math.PI * 2, b = ( k + 1 ) / n * Math.PI * 2;
		const p = [ x, y + Math.cos( a ) * r, z + Math.sin( a ) * r ], q = [ x, y + Math.cos( b ) * r, z + Math.sin( b ) * r ];
		if ( p[ 1 ] < 0.02 ) p[ 1 ] = 0.02;
		if ( q[ 1 ] < 0.02 ) q[ 1 ] = 0.02;
		if ( s > 0 ) m.tri( [ x, y, z ], p, q ); else m.tri( [ x, y, z ], q, p );

	}

}

const BODIES = {

	veh_hatch( d ) {

		return carBody( d, { sill: 0.2, belt: 0.92, tumble: 0.72, cabin: [ - 1.86, - 1.45, 0.25, 0.95 ], deck: [ [ - 1.95, 0.86, 0.93, 0.08 ], [ - 1.7, 0.95, 0.99 ], [ - 0.6, 0.95, 1 ], [ 0.8, 0.94, 1 ], [ 1.6, 0.8, 0.98 ], [ 1.95, 0.66, 0.9, 0.05 ] ] } );

	},

	veh_taxi( d ) {

		const m = carBody( d, { sill: 0.19, belt: 0.9, tumble: 0.72, cabin: [ - 1.62, - 0.98, 0.35, 1.08 ], deck: [ [ - 2.3, 0.82, 0.92, 0.08 ], [ - 2.05, 0.92, 0.98 ], [ - 1.3, 0.93, 1 ], [ 0.9, 0.92, 1 ], [ 1.9, 0.78, 0.98 ], [ 2.3, 0.66, 0.9, 0.05 ] ] } );
		part( m, PART.sign, 0xffc23a ).box( - 0.34, 0.34, 1.45, 1.61, - 0.35, - 0.12, 31 );
		part( m, PART.plain, 0xf2b632 ).box( - 0.905, - 0.9, 0.52, 0.62, - 1.6, 1.5, 63 ).box( 0.9, 0.905, 0.52, 0.62, - 1.6, 1.5, 63 );
		return m;

	},

	veh_sport( d ) {

		const m = carBody( d, { sill: 0.15, belt: 0.78, tumble: 0.66, pillar: - 0.72, cabin: [ - 1.78, - 0.72, - 0.02, 0.86 ], deck: [ [ - 2.2, 0.78, 0.93, 0.1 ], [ - 1.95, 0.86, 1 ], [ - 1.2, 0.84, 1 ], [ 0.6, 0.78, 0.97 ], [ 1.5, 0.7, 1 ], [ 2.2, 0.5, 0.88, 0.04 ] ] } );
		part( m, PART.paint ).box( - 0.82, 0.82, 1.0, 1.04, - 2.2, - 1.92, 63 );
		part( m, PART.plain, 0x15171a ).box( - 0.6, - 0.54, 0.84, 1.0, - 2.1, - 2.0, 63 ).box( 0.54, 0.6, 0.84, 1.0, - 2.1, - 2.0, 63 );
		part( m, PART.metal, 0x9a9da0 ).box( - 0.5, - 0.34, 0.2, 0.3, - 2.26, - 2.1, 63 ).box( 0.34, 0.5, 0.2, 0.3, - 2.26, - 2.1, 63 );
		return m;

	},

	veh_van( d ) {

		const m = carBody( d, { sill: 0.26, belt: 1.18, tumble: 0.84, rearGlass: false, windowsFrom: 0.7, pillar: 0.78, cabin: [ - 2.58, - 2.52, 1.35, 2.05 ], deck: [ [ - 2.6, 1.2, 0.99, 0.05 ], [ - 1.5, 1.2, 1 ], [ 1.6, 1.2, 1 ], [ 2.2, 1.08, 0.98 ], [ 2.6, 0.92, 0.93, 0.05 ] ] } );
		part( m, PART.plain, 0x2c2f33 );
		for ( const x of [ - 0.7, 0.7 ] ) m.box( x - 0.03, x + 0.03, 2.2, 2.3, - 2.2, 1, 63 );
		for ( const z of [ - 2, - 1, 0, 0.9 ] ) m.box( - 0.7, 0.7, 2.27, 2.31, z - 0.03, z + 0.03, 63 );
		part( m, PART.plain, 0x9a7446 ).box( - 0.55, 0.3, 2.31, 2.68, - 1.7, - 0.7, 31 );
		return m;

	},

	veh_patrol( d ) {

		const m = carBody( d, { sill: 0.32, belt: 1.1, tumble: 0.78, cabin: [ - 2.22, - 1.95, 0.4, 1.05 ], deck: [ [ - 2.35, 1.05, 0.95, 0.06 ], [ - 2.1, 1.12, 1 ], [ 0.9, 1.12, 1 ], [ 1.9, 1.02, 0.99 ], [ 2.35, 0.9, 0.93, 0.04 ] ] } );
		part( m, PART.plain, 0x1d3a52 ).box( 0.951, 0.957, 0.62, 0.86, - 2.1, 1.9, 63 ).box( - 0.957, - 0.951, 0.62, 0.86, - 2.1, 1.9, 63 );
		part( m, PART.plain, 0xd9a13a ).box( 0.953, 0.96, 0.57, 0.61, - 2.1, 1.9, 63 ).box( - 0.96, - 0.953, 0.57, 0.61, - 2.1, 1.9, 63 );
		part( m, PART.plain, 0x15171a ).box( - 0.62, 0.62, 1.7, 1.75, - 0.2, 0.12, 63 ).box( - 0.55, 0.55, 0.55, 0.95, 2.36, 2.44, 63 );
		part( m, PART.sirenA, 0xffa028 ).box( - 0.6, - 0.08, 1.75, 1.87, - 0.17, 0.09, 31 );
		part( m, PART.sirenB, 0x28d8ff ).box( 0.08, 0.6, 1.75, 1.87, - 0.17, 0.09, 31 );
		return m;

	},

	veh_scooter() {

		const m = new MeshBuilder();
		part( m, PART.paint );
		loft( m, [ { z: - 0.92, pts: [ [ 0.05, 0.56 ], [ 0.1, 0.66 ], [ 0, 0.74 ] ] }, { z: - 0.6, pts: [ [ 0.13, 0.4 ], [ 0.19, 0.6 ], [ 0, 0.76 ] ] }, { z: - 0.2, pts: [ [ 0.14, 0.32 ], [ 0.18, 0.58 ], [ 0, 0.72 ] ] }, { z: - 0.02, pts: [ [ 0.13, 0.26 ], [ 0.15, 0.4 ], [ 0, 0.6 ] ] } ] );
		m.box( - 0.17, 0.17, 0.24, 0.33, - 0.1, 0.36, 63 );
		loft( m, [ { z: 0.3, pts: [ [ 0.17, 0.3 ], [ 0.22, 0.5 ], [ 0.19, 0.78 ], [ 0, 0.86 ] ] }, { z: 0.42, pts: [ [ 0.14, 0.3 ], [ 0.17, 0.5 ], [ 0.15, 0.8 ], [ 0, 0.9 ] ] }, { z: 0.5, pts: [ [ 0.04, 0.36 ], [ 0.06, 0.52 ], [ 0.05, 0.8 ], [ 0, 0.88 ] ] } ] );
		part( m, PART.plain, 0x1b1a1c );
		loft( m, [ { z: - 0.86, pts: [ [ 0.1, 0.74 ], [ 0.12, 0.79 ], [ 0, 0.83 ] ] }, { z: - 0.4, pts: [ [ 0.14, 0.72 ], [ 0.16, 0.77 ], [ 0, 0.8 ] ] }, { z: 0, pts: [ [ 0.1, 0.66 ], [ 0.12, 0.72 ], [ 0, 0.75 ] ] } ] );
		m.box( - 0.11, 0.11, 0.3, 0.42, - 0.8, - 0.35, 63 );
		part( m, PART.metal, 0x9a9da0 ).beam( [ - 0.13, 0.3, - 0.4 ], [ - 0.15, 0.36, - 0.95 ], 0.045 );
		part( m, PART.tail, 0xff2015 ).box( - 0.07, 0.07, 0.62, 0.7, - 0.95, - 0.9, 63 );
		part( m, PART.plain, 0xe8e2cc ).box( - 0.1, 0.1, 0.44, 0.56, - 0.93, - 0.91, 63 );
		return m;

	}
};

/** Handlebar assembly of the scooter, origin on the steering axis at (0, 0, 0.5). */
function scooterFork() {

	const m = new MeshBuilder();
	part( m, PART.metal, 0x8d9194 );
	for ( const x of [ - 0.075, 0.075 ] ) m.beam( [ x, 0.22, 0.15 ], [ x * 0.6, 0.78, - 0.05 ], 0.022 );
	m.beam( [ - 0.33, 0.99, - 0.13 ], [ 0.33, 0.99, - 0.13 ], 0.018 );
	part( m, PART.plain, 0x18181a ).beam( [ - 0.35, 0.99, - 0.13 ], [ - 0.23, 0.99, - 0.13 ], 0.028 ).beam( [ 0.23, 0.99, - 0.13 ], [ 0.35, 0.99, - 0.13 ], 0.028 );
	part( m, PART.paint ).box( - 0.13, 0.13, 0.8, 0.96, - 0.12, 0.08, 63 );
	loft( m, [ { z: - 0.12, pts: [ [ 0.07, 0.42 ], [ 0.08, 0.5 ], [ 0, 0.54 ] ] }, { z: 0.14, pts: [ [ 0.07, 0.48 ], [ 0.08, 0.54 ], [ 0, 0.57 ] ] }, { z: 0.38, pts: [ [ 0.05, 0.38 ], [ 0.06, 0.44 ], [ 0, 0.47 ] ] } ] );
	part( m, PART.head, 0xfff2d8 ).box( - 0.075, 0.075, 0.81, 0.92, 0.07, 0.12, 63 );
	part( m, PART.metal, 0x9a9da0 );
	for ( const s of [ - 1, 1 ] ) { m.beam( [ s * 0.24, 1, - 0.12 ], [ s * 0.3, 1.13, - 0.1 ], 0.01 ); m.box( s * 0.3 - 0.06, s * 0.3 + 0.06, 1.1, 1.18, - 0.11, - 0.08, 63 ); }
	return m;

}

function wheel( r, w, scooter ) {

	const m = new MeshBuilder(), n = 14, h = w / 2;
	const ring = ( r0, x0, r1, x1 ) => {
		for ( let k = 0; k < n; k ++ ) {

			const a = k / n * Math.PI * 2, b = ( k + 1 ) / n * Math.PI * 2;
			const p = ( rr, x, t ) => [ x, Math.cos( t ) * rr, Math.sin( t ) * rr ];
			m.quad( p( r0, x0, a ), p( r0, x0, b ), p( r1, x1, b ), p( r1, x1, a ) );

		}
	};
	part( m, PART.rubber, 0x17171a );
	ring( r, - h * 0.8, r, h * 0.8 ); ring( r, h * 0.8, r * 0.93, h ); ring( r * 0.93, h, r * 0.64, h );
	ring( r * 0.93, - h, r, - h * 0.8 ); ring( r * 0.64, - h, r * 0.93, - h );
	part( m, PART.metal, 0x8b8f93 );
	ring( r * 0.64, h, r * 0.55, h * 0.6 ); ring( r * 0.55, - h * 0.6, r * 0.64, - h );
	part( m, PART.plain, 0x2a2c2f ); ring( r * 0.55, h * 0.6, 0.001, h * 0.6 ); ring( 0.001, - h * 0.6, r * 0.55, - h * 0.6 );
	part( m, PART.metal, 0xa9adb0 );
	const spokes = scooter ? 3 : 5;
	for ( let k = 0; k < spokes; k ++ ) {

		const a = k / spokes * Math.PI * 2, c = Math.cos( a ), s = Math.sin( a ), t = r * 0.09;
		for ( const e of [ - 1, 1 ] ) {

			const x = e * h * 0.78, q = ( rr, o ) => [ x, c * rr - s * o, s * rr + c * o ];
			if ( e > 0 ) m.quad( q( 0, - t ), q( r * 0.6, - t ), q( r * 0.6, t ), q( 0, t ) ); else m.quad( q( 0, t ), q( r * 0.6, t ), q( r * 0.6, - t ), q( 0, - t ) );

		}

	}

	return m;

}

/** @returns {{ body, fork?, wheel }} BufferGeometries without uv (not needed, saves a vertex buffer) */
export function buildVehicleGeometry( def ) {

	const strip = ( m ) => { const g = m.build(); g.deleteAttribute( 'uv' ); return g; };
	const out = { body: strip( BODIES[ def.id ]( def ) ), wheel: strip( wheel( def.wheels.r, def.wheels.w, def.kind === 'scooter' ) ) };
	if ( def.kind === 'scooter' ) out.fork = strip( scooterFork() );
	return out;

}
