import { MeshBuilder } from './mesh-builder.js';
import { PATTERN } from './tsl/detail.js';

/** Procedural stand-ins for the DESIGN.md 4.3 props: vertex-coloured, origin at ground centre, front facing +Z. */

const STEEL = 0x4b5257, DARK = 0x23272b;

function blob( mb, x, y, z, r, sy = 0.8, seed = 1 ) { // lumpy low-poly sphere

	const A = 7, B = 4;
	const p = ( a, b ) => {
		const th = b / B * Math.PI, ph = ( a % A ) / A * Math.PI * 2;
		const k = r * ( 0.86 + 0.24 * Math.abs( Math.sin( ( a % A ) * 2.3 + b * 1.7 + seed * 3.1 ) ) );
		return [ x + Math.sin( th ) * Math.sin( ph ) * k, y - Math.cos( th ) * k * sy, z + Math.sin( th ) * Math.cos( ph ) * k ];
	};
	for ( let b = 0; b < B; b ++ ) for ( let a = 0; a < A; a ++ ) {

		if ( b === 0 ) mb.tri( p( a, 0 ), p( a + 1, 1 ), p( a, 1 ) );
		else if ( b === B - 1 ) mb.tri( p( a, b ), p( a + 1, b ), p( a, B ) );
		else mb.quad( p( a, b ), p( a + 1, b ), p( a + 1, b + 1 ), p( a, b + 1 ) );

	}

}

const MODELS = {

	prop_lamp( m ) {

		m.setInfo( 0, 0, 0.4, 0 ).setColor( 0x2c3a3c );
		m.cylinder( 0, 0, 0.16, 0.12, 0, 0.7, 8 ).cylinder( 0, 0, 0.075, 0.055, 0.7, 5.6, 6 );
		m.beam( [ 0, 5.4, 0 ], [ 0, 5.95, 1.35 ], 0.045 ); m.beam( [ 0, 4.7, 0 ], [ 0, 5.72, 0.8 ], 0.025 );
		m.box( - 0.16, 0.16, 5.88, 6.02, 1.05, 1.85, 31 );
		m.setInfo( 9, 0.15, 0, 0 ).setColor( 0xffc27c ).box( - 0.13, 0.13, 5.83, 5.89, 1.1, 1.8, 63 );

	},

	prop_trafficlight( m ) {

		m.setInfo( 0, 0, 0.4, 0 ).setColor( 0x39423f );
		m.cylinder( 0, 0, 0.14, 0.1, 0, 0.5, 8 ).cylinder( 0, 0, 0.07, 0.06, 0.5, 4.95, 6 );
		m.setColor( 0x15181a ).box( - 0.2, 0.2, 3.62, 4.8, - 0.02, 0.18, 63 );
		for ( const y of [ 4.55, 4.2, 3.85 ] ) { m.box( - 0.15, 0.15, y + 0.13, y + 0.16, 0.18, 0.36, 63 ); }
		m.setInfo( 0, 0, 0, 0 ).setColor( 0xd9d2c0 ).box( - 0.16, 0.16, 2.2, 2.6, 0.06, 0.1, 63 );

	},

	prop_tree_a( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x5b4632 );
		m.cylinder( 0, 0, 0.26, 0.15, 0, 3, 7 );
		m.beam( [ 0, 2.4, 0 ], [ 1.1, 4.4, 0.5 ], 0.08 ); m.beam( [ 0, 2.6, 0 ], [ - 0.9, 4.5, - 0.7 ], 0.07 );
		m.setInfo( 0, 0, 0, PATTERN.foliage );
		m.setColor( 0x5f8a3a ); blob( m, 0, 5.2, 0, 1.9, 0.85, 1 );
		m.setColor( 0x4f7a34 ); blob( m, 1.35, 4.5, 0.6, 1.3, 0.8, 2 ); blob( m, - 1.2, 4.6, - 0.8, 1.35, 0.8, 3 );
		m.setColor( 0x6f9a42 ); blob( m, - 0.4, 4.3, 1.25, 1.1, 0.8, 4 ); blob( m, 0.3, 6.2, - 0.3, 1.1, 0.75, 5 );

	},

	prop_tree_palm( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x7a6850 );
		let px = 0;
		for ( let k = 0; k < 6; k ++ ) { const y0 = k * 1.3, x1 = 0.55 * ( ( k + 1 ) / 6 ) ** 2; m.beam( [ px, y0, 0 ], [ x1, y0 + 1.32, 0 ], 0.17 - k * 0.013 ); px = x1; }
		m.setInfo( 0, 0, 0, PATTERN.foliage );
		for ( let k = 0; k < 11; k ++ ) {

			const a = k / 11 * Math.PI * 2 + ( k % 2 ) * 0.15, up = k % 2 ? 0.9 : 0.35, s = Math.sin( a ), c = Math.cos( a );
			m.setColor( k % 2 ? 0x6d9a3c : 0x557f33 );
			let r0 = 0, y0 = 7.85, w0 = 0.12;
			for ( let q = 1; q <= 4; q ++ ) {

				const r1 = q * 0.78, y1 = 7.85 + up * Math.sin( q / 4 * 2.2 ) * 1.1 - ( q / 4 ) ** 2 * 1.9, w1 = [ 0, 0.42, 0.46, 0.34, 0.03 ][ q ];
				const L = ( r, y, w ) => [ px + s * r - c * w, y, c * r + s * w ], R = ( r, y, w ) => [ px + s * r + c * w, y, c * r - s * w ];
				m.quad( L( r0, y0, w0 ), L( r1, y1, w1 ), R( r1, y1, w1 ), R( r0, y0, w0 ) );
				m.quad( R( r0, y0 - 0.01, w0 ), R( r1, y1 - 0.01, w1 ), L( r1, y1 - 0.01, w1 ), L( r0, y0 - 0.01, w0 ) );
				r0 = r1; y0 = y1; w0 = w1;

			}

		}

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x8a6a2c ); blob( m, px, 7.6, 0, 0.32, 1, 2 );

	},

	prop_bench( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x8a5c34 );
		for ( const z of [ - 0.1, 0.06, 0.22 ] ) m.box( - 0.85, 0.85, 0.42, 0.47, z - 0.065, z + 0.065, 63 );
		for ( const y of [ 0.6, 0.76 ] ) m.box( - 0.85, 0.85, y, y + 0.12, - 0.26, - 0.21, 63 );
		m.setInfo( 0, 0, 0.4, 0 ).setColor( DARK );
		for ( const x of [ - 0.65, 0.65 ] ) { m.box( x - 0.04, x + 0.04, 0, 0.42, - 0.2, 0.25, 63 ); m.box( x - 0.04, x + 0.04, 0.42, 0.88, - 0.3, - 0.26, 63 ); }

	},

	prop_bin( m ) {

		m.setInfo( 0, 0, 0.1, 0 ).setColor( 0x2f7a52 ).cylinder( 0, 0, 0.24, 0.3, 0, 0.82, 10 );
		m.setColor( 0x245c40 ).cylinder( 0, 0, 0.33, 0.2, 0.82, 0.95, 10 );

	},

	prop_stall( m ) {

		m.setInfo( 0, 0, 0.35, 0 ).setColor( 0xb9bec0 ).box( - 1.05, 1.05, 0.12, 0.92, - 0.45, 0.35, 31 );
		m.setInfo( 0, 0, 0, 0 ).setColor( 0xb03326 ).box( - 1.07, 1.07, 0.35, 0.8, 0.35, 0.38, 63 );
		m.setInfo( 1.6, 0.05, 0, 0 ).setColor( 0xffcf83 ).box( - 1.0, - 0.1, 0.94, 1.45, - 0.35, 0.1, 31 );
		m.setInfo( 0, 0, 0.5, 0 ).setColor( 0x9a9c9e ).cylinder( 0.55, - 0.05, 0.28, 0.28, 0.92, 1.35, 10 );
		for ( const [ x, z ] of [ [ - 1.05, - 0.5 ], [ 1.05, - 0.5 ], [ - 1.05, 0.55 ], [ 1.05, 0.55 ] ] ) m.cylinder( x, z, 0.025, 0.025, 0, 2.15, 5 );
		m.setInfo( 0.35, 0, 0, PATTERN.stripes ).setColor( 0xc23b2b );
		m.quad( [ - 1.3, 2.05, 0.95 ], [ 1.3, 2.05, 0.95 ], [ 1.3, 2.35, - 0.7 ], [ - 1.3, 2.35, - 0.7 ], 0, 0, 2.6, 1.6 );
		m.quad( [ - 1.3, 2.33, - 0.7 ], [ 1.3, 2.33, - 0.7 ], [ 1.3, 2.03, 0.95 ], [ - 1.3, 2.03, 0.95 ], 0, 0, 2.6, 1.6 );
		m.setInfo( 8, 0.2, 0, 0 ).setColor( 0xffd9a0 ).cylinder( 0, 0.25, 0.07, 0.07, 1.85, 2.0, 6 );
		m.setInfo( 0, 0, 0, 0 ); // plastic stools
		for ( const [ x, z, c ] of [ [ - 0.7, 0.85, 0x2f63b5 ], [ 0.1, 0.95, 0xc23b2b ], [ 0.8, 0.8, 0x2f63b5 ] ] ) m.setColor( c ).cylinder( x, z, 0.17, 0.13, 0, 0.3, 6 );

	},

	prop_booth( m ) {

		m.setInfo( 0, 0, 0.3, 0 ).setColor( 0x1f3540 );
		m.box( - 0.6, 0.6, 0, 0.12, - 0.6, 0.6 ); m.box( - 0.6, 0.6, 2.2, 2.4, - 0.6, 0.6, 63 );
		m.box( - 0.6, 0.6, 0.12, 2.2, - 0.6, - 0.52, 63 );
		for ( const x of [ - 0.56, 0.56 ] ) for ( const z of [ - 0.56, 0.56 ] ) m.box( x - 0.04, x + 0.04, 0.12, 2.2, z - 0.04, z + 0.04, 15 );
		m.setInfo( 1.6, 0.35, 0, 0 ).setColor( 0x25c9bf );
		m.box( - 0.52, 0.52, 2.22, 2.36, 0.6, 0.63, 63 ); m.box( - 0.4, 0.4, 0.9, 1.7, - 0.52, - 0.48, 1 );
		m.setInfo( 2.4, 0.5, 0, 0 ).setColor( 0xffb347 ).box( - 0.62, - 0.58, 0.2, 2.1, 0.58, 0.62, 63 ).box( 0.58, 0.62, 0.2, 2.1, 0.58, 0.62, 63 );

	},

	prop_pole( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x8b8880 ).cylinder( 0, 0, 0.17, 0.11, 0, 8, 7 );
		m.setInfo( 0, 0, 0.3, 0 ).setColor( DARK );
		m.box( - 0.06, 0.06, 7.4, 7.52, - 0.9, 0.9, 63 ); m.box( - 0.05, 0.05, 6.3, 6.4, - 0.5, 0.5, 63 );
		for ( const z of [ - 0.7, 0.7 ] ) m.cylinder( 0, z, 0.05, 0.05, 7.52, 7.66, 5 );
		m.setColor( 0x5f6a6c ).cylinder( 0.32, 0, 0.24, 0.24, 5.2, 6.1, 8 ).setColor( 0x202326 ).box( - 0.26, - 0.12, 2.2, 2.9, - 0.18, 0.18, 63 );

	},

	prop_hydrant( m ) {

		m.setInfo( 0, 0, 0.2, 0 ).setColor( 0xc0392b ).cylinder( 0, 0, 0.14, 0.12, 0, 0.55, 8 ).cylinder( 0, 0, 0.15, 0.03, 0.55, 0.74, 8 );
		m.box( - 0.22, 0.22, 0.36, 0.48, - 0.06, 0.06, 63 );

	},

	prop_cone( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0xe0591f ).box( - 0.2, 0.2, 0, 0.04, - 0.2, 0.2 ).cylinder( 0, 0, 0.14, 0.09, 0.04, 0.34, 8, false );
		m.setColor( 0xf2efe6 ).cylinder( 0, 0, 0.09, 0.065, 0.34, 0.5, 8, false ).setColor( 0xe0591f ).cylinder( 0, 0, 0.065, 0.025, 0.5, 0.7, 8 );

	},

	prop_crate( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x9a7446 ).box( - 0.46, 0.46, 0.04, 0.96, - 0.46, 0.46, 63 );
		m.setColor( 0x7a5a34 );
		for ( const x of [ - 0.47, 0.47 ] ) for ( const z of [ - 0.47, 0.47 ] ) m.box( x - 0.05, x + 0.05, 0, 1, z - 0.05, z + 0.05, 31 );
		for ( const y of [ 0, 0.9 ] ) for ( const s of [ - 0.48, 0.48 ] ) { m.box( - 0.45, 0.45, y, y + 0.1, s - 0.03, s + 0.03, 63 ); m.box( s - 0.03, s + 0.03, y, y + 0.1, - 0.45, 0.45, 63 ); }

	},

	prop_vending( m ) {

		m.setInfo( 0, 0, 0.3, 0 ).setColor( 0xa8322d ).box( - 0.5, 0.5, 0.05, 1.9, - 0.4, 0.38 );
		m.setInfo( 1.1, 0.1, 0, 0 ).setColor( 0x9fe9ff ).box( - 0.42, 0.24, 0.75, 1.78, 0.38, 0.4, 1 );
		m.setInfo( 0.5, 0.05, 0, 0 );
		const c = [ 0xd8482f, 0xe8b23a, 0x3f9f6a, 0x3a7fc0 ];
		for ( let r = 0; r < 4; r ++ ) for ( let k = 0; k < 5; k ++ ) m.setColor( c[ ( r + k ) % 4 ] ).box( - 0.38 + k * 0.12, - 0.3 + k * 0.12, 0.8 + r * 0.25, 0.97 + r * 0.25, 0.4, 0.43, 31 );
		m.setInfo( 0, 0, 0.2, 0 ).setColor( DARK ).box( 0.3, 0.44, 1.0, 1.5, 0.38, 0.41, 31 ).box( - 0.4, 0.2, 0.25, 0.5, 0.38, 0.4, 31 );

	},

	prop_busstop( m ) {

		m.setInfo( 0, 0, 0.4, 0 ).setColor( 0x33474c );
		for ( const x of [ - 1.6, 1.6 ] ) m.box( x - 0.05, x + 0.05, 0, 2.4, - 0.35, - 0.25, 15 );
		m.box( - 1.8, 1.8, 2.36, 2.48, - 0.45, 0.9, 63 );
		m.setInfo( 0, 0, 0.5, 0 ).setColor( 0x6f8c92 ).box( - 1.5, 0.5, 0.5, 2.1, - 0.32, - 0.29, 63 );
		m.setInfo( 1.2, 0.1, 0, 0 ).setColor( 0xffe3b0 ).box( 0.6, 1.5, 0.5, 2.1, - 0.33, - 0.25, 63 );
		m.setInfo( 0, 0, 0, 0 ).setColor( 0x8a5c34 ).box( - 1.4, 0.4, 0.42, 0.48, - 0.2, 0.15, 63 );
		m.setInfo( 3.5, 0.1, 0, 0 ).setColor( 0xfff0d0 ).box( - 1.5, 1.5, 2.33, 2.36, 0.1, 0.2, 63 );

	},

	prop_planter( m ) {

		m.setInfo( 0, 0, 0, 0 ).setColor( 0x8d8578 ).box( - 0.7, 0.7, 0, 0.45, - 0.35, 0.35 );
		m.setInfo( 0, 0, 0, PATTERN.foliage ).setColor( 0x587f36 );
		blob( m, - 0.35, 0.6, 0, 0.36, 0.8, 1 ); blob( m, 0.3, 0.62, 0.02, 0.4, 0.8, 2 );
		m.setInfo( 0, 0, 0, 0 ).setColor( 0xd8467a ); blob( m, 0, 0.78, 0.12, 0.13, 1, 3 ); blob( m, 0.42, 0.9, - 0.05, 0.1, 1, 4 );

	},

	prop_bollard( m ) {

		m.setInfo( 0, 0, 0.3, 0 ).setColor( 0x3a3f42 ).cylinder( 0, 0, 0.1, 0.1, 0, 0.85, 8 );
		m.setInfo( 0.6, 0.02, 0, 0 ).setColor( 0xe8c23a ).cylinder( 0, 0, 0.105, 0.105, 0.62, 0.74, 8, false );

	},

	prop_watertank( m ) {

		m.setInfo( 0, 0, 0.3, 0 ).setColor( STEEL );
		for ( const x of [ - 0.45, 0.45 ] ) for ( const z of [ - 0.45, 0.45 ] ) m.box( x - 0.04, x + 0.04, 0, 0.7, z - 0.04, z + 0.04, 15 );
		m.setInfo( 0, 0, 0.8, 0 ).setColor( 0xaeb6ba ).cylinder( 0, 0, 0.62, 0.62, 0.7, 1.95, 12 ).cylinder( 0, 0, 0.62, 0.1, 1.95, 2.2, 12 );

	},

	prop_ac( m ) {

		m.setInfo( 0, 0, 0.2, 0 ).setColor( 0xb7b6ae ).box( - 0.7, 0.7, 0.15, 1.15, - 0.45, 0.45, 63 );
		m.setColor( DARK ).cylinder( 0, 0, 0.36, 0.36, 1.15, 1.2, 10 ).box( - 0.6, 0.6, 0.3, 1, 0.45, 0.47, 1 );

	}

};

/** @returns {import('three').BufferGeometry} geometry for the detail material */
export function buildPropGeometry( kind ) {

	const mb = new MeshBuilder();
	MODELS[ kind ]( mb );
	return mb.build();

}
