import { Bone, Skeleton, SkinnedMesh, Uint16BufferAttribute, Float32BufferAttribute, Group, Matrix4 } from 'three/webgpu';
import { MeshBuilder } from '../world/mesh-builder.js';
import { RNG } from '../core/rng.js';

/** Bone table: name, parent, absolute rest position (metres, facing +Z, left = +X). */
const BONES = [
	[ 'root', null, 0, 0, 0 ], [ 'hips', 'root', 0, 0.95, 0 ], [ 'spine', 'hips', 0, 1.06, 0 ], [ 'chest', 'spine', 0, 1.24, 0 ], [ 'neck', 'chest', 0, 1.47, 0 ], [ 'head', 'neck', 0, 1.54, 0 ],
	[ 'upper_arm_L', 'chest', 0.21, 1.42, 0 ], [ 'forearm_L', 'upper_arm_L', 0.22, 1.15, 0 ], [ 'hand_L', 'forearm_L', 0.225, 0.9, 0 ],
	[ 'upper_arm_R', 'chest', - 0.21, 1.42, 0 ], [ 'forearm_R', 'upper_arm_R', - 0.22, 1.15, 0 ], [ 'hand_R', 'forearm_R', - 0.225, 0.9, 0 ],
	[ 'thigh_L', 'hips', 0.1, 0.92, 0 ], [ 'shin_L', 'thigh_L', 0.1, 0.5, 0 ], [ 'foot_L', 'shin_L', 0.1, 0.09, 0 ],
	[ 'thigh_R', 'hips', - 0.1, 0.92, 0 ], [ 'shin_R', 'thigh_R', - 0.1, 0.5, 0 ], [ 'foot_R', 'shin_R', - 0.1, 0.09, 0 ]
];
export const BONE_NAMES = BONES.map( ( b ) => b[ 0 ] );
const INDEX = Object.fromEntries( BONE_NAMES.map( ( n, i ) => [ n, i ] ) );

const SKIN = [ 0xc98d63, 0xb87a52, 0xd9a077, 0xa56a45 ], HAIR = [ 0x17120f, 0x241a14, 0x1b1b20 ];

/** Outfits; arrays are picked from per variant. */
const LOOKS = {
	char_player: { top: [ 0xf0a02c ], sleeve: [ 0x1d2a3a ], pants: [ 0x2a3346 ], shoes: 0xe8e2d2, hair: [ 0x17120f ], helmet: 0x14b8ac, pack: 0x14988f, stripe: 0xff4f8a },
	char_ped_office: { top: [ 0xe8e6de, 0xbcd0dc, 0xd8c8d8 ], pants: [ 0x2b2f3a, 0x4a4238, 0x23364a ], shoes: 0x1c1816, tie: [ 0x7a2230, 0x1f5a6a, null ], bag: 0x3a2a20 },
	char_ped_vendor: { top: [ 0x9a4a6a, 0x4f7f5a, 0x8a6a3a ], pants: [ 0x2a2622, 0x3a2f3c ], shoes: 0x5a4030, nonla: 0xd9bf84, apron: 0xc9c2b0 },
	char_ped_student: { top: [ 0xf2f0ea ], pants: [ 0x1f2f52 ], shoes: 0xd8d8d8, scarf: 0xc8232c, pack: 0x3a5aa0 },
	char_ped_elder: { top: [ 0x7a8478, 0x8a7a6a, 0x6a7488 ], pants: [ 0x4a463e ], shoes: 0x3a2c22, hair: [ 0xb8b4ac ] },
	char_guard: { top: [ 0x3f5a50 ], pants: [ 0x26332f ], shoes: 0x14130f, cap: 0x2a3f38, stripe: 0xd9a13a, belt: 0x14130f },
	char_weaver: { top: [ 0xe9e1cf ], pants: [ 0xd8cfba ], shoes: 0xb9ae95, coat: 0xeee6d4, mask: 0xf7f1e4, gold: 0xffb845, scale: 1.17 }
};
export const VARIANTS = 4;
const _templates = new Map();

function buildGeometry( kind, variant ) {

	const L = LOOKS[ kind ] ?? LOOKS.char_ped_office, r = new RNG( 77 + variant * 131 + kind.length * 17 );
	const pick = ( v ) => Array.isArray( v ) ? v[ ( variant + r.int( 0, 3 ) ) % v.length ] : v;
	const m = new MeshBuilder(), skin = [];
	const skinTone = pick( SKIN ), top = pick( L.top ), sleeve = L.sleeve ? pick( L.sleeve ) : top, pants = pick( L.pants ), hair = pick( L.hair ?? HAIR );
	const mark = ( bone, n0 ) => { for ( let k = n0; k < m.pos.length / 3; k ++ ) skin.push( INDEX[ bone ] ); };

	/** Tapered box: bottom (w0, d0) at y0, top (w1, d1) at y1. */
	const box = ( bone, color, x, z, y0, y1, w0, d0, w1 = w0, d1 = d0, glow = 0 ) => {

		const n0 = m.pos.length / 3;
		m.setInfo( glow, glow * 0.4, 0, 0 ).setColor( color );
		const a = [ - 1, 1, 1, - 1 ], b = [ 1, 1, - 1, - 1 ];
		const p = ( k, up ) => [ x + a[ k % 4 ] * ( up ? w1 : w0 ) / 2, up ? y1 : y0, z + b[ k % 4 ] * ( up ? d1 : d0 ) / 2 ];
		for ( let k = 0; k < 4; k ++ ) m.quad( p( k ), p( k + 1 ), p( k + 1, 1 ), p( k, 1 ) );
		m.quad( p( 0, 1 ), p( 1, 1 ), p( 2, 1 ), p( 3, 1 ) ); m.quad( p( 3 ), p( 2 ), p( 1 ), p( 0 ) );
		mark( bone, n0 );

	};

	const cone = ( bone, color, y0, y1, r0, r1, z = 0 ) => { const n0 = m.pos.length / 3; m.setInfo( 0, 0, 0, 0 ).setColor( color ).cylinder( 0, z, r0, r1, y0, y1, 12 ); m.cylinder( 0, z, 0.001, r0, y0 - 0.002, y0, 12, false ); mark( bone, n0 ); };

	// torso
	box( 'hips', pants, 0, 0, 0.84, 1.04, 0.3, 0.19, 0.31, 0.2 );
	box( 'spine', top, 0, 0, 1.0, 1.26, 0.31, 0.19, 0.35, 0.21 );
	box( 'chest', top, 0, 0, 1.22, 1.46, 0.36, 0.22, 0.4, 0.2 );
	box( 'chest', top, 0, 0, 1.46, 1.5, 0.36, 0.18, 0.16, 0.14 );
	box( 'neck', skinTone, 0, 0, 1.47, 1.57, 0.11, 0.11 );
	// head
	const face = L.mask ?? skinTone;
	box( 'head', face, 0, 0.005, 1.54, 1.62, 0.15, 0.18, 0.17, 0.2 );
	box( 'head', face, 0, 0.005, 1.62, 1.75, 0.17, 0.2, 0.165, 0.18 );
	if ( ! L.mask ) {

		for ( const s of [ - 1, 1 ] ) box( 'head', 0x14100e, s * 0.042, 0.107, 1.652, 1.672, 0.026, 0.012 );
		box( 'head', skinTone, 0, 0.115, 1.61, 1.645, 0.03, 0.03, 0.02, 0.015 );
		if ( ! L.helmet && ! L.cap ) { box( 'head', hair, 0, - 0.015, 1.7, 1.79, 0.19, 0.21, 0.15, 0.16 ); box( 'head', hair, 0, - 0.09, 1.58, 1.74, 0.18, 0.05 ); }

	} else {

		box( 'head', L.mask, 0, - 0.03, 1.6, 1.8, 0.18, 0.2, 0.13, 0.13 );
		for ( const x of [ - 0.045, 0, 0.045 ] ) box( 'head', L.gold, x, 0.108, 1.56, 1.76, 0.005, 0.008, 0.005, 0.004, 2.4 );

	}

	// limbs
	for ( const [ sd, s ] of [ [ 'L', 1 ], [ 'R', - 1 ] ] ) {

		box( 'upper_arm_' + sd, sleeve, s * 0.225, 0, 1.14, 1.45, 0.09, 0.1, 0.12, 0.13 );
		box( 'forearm_' + sd, L.sleeve || L.coat || kind === 'char_guard' ? sleeve : skinTone, s * 0.225, 0, 0.9, 1.16, 0.07, 0.075, 0.085, 0.095 );
		box( 'hand_' + sd, L.coat ? L.mask : skinTone, s * 0.225, 0.01, 0.8, 0.91, 0.045, 0.08, 0.06, 0.075 );
		box( 'thigh_' + sd, pants, s * 0.09, 0, 0.48, 0.9, 0.12, 0.13, 0.155, 0.17 );
		box( 'shin_' + sd, pants, s * 0.095, 0, 0.09, 0.51, 0.095, 0.1, 0.12, 0.13 );
		box( 'foot_' + sd, pick( L.shoes ), s * 0.095, 0.035, 0, 0.1, 0.095, 0.25, 0.09, 0.15 );

	}

	// accessories
	if ( L.helmet ) {

		box( 'head', L.helmet, 0, - 0.01, 1.68, 1.8, 0.23, 0.25, 0.23, 0.25 ); box( 'head', L.helmet, 0, - 0.01, 1.8, 1.86, 0.23, 0.25, 0.14, 0.15 );
		box( 'head', L.helmet, 0, - 0.1, 1.58, 1.7, 0.22, 0.07 ); box( 'head', 0x101216, 0, 0.13, 1.705, 1.735, 0.2, 0.07 );
		box( 'head', L.stripe, 0, - 0.01, 1.76, 1.775, 0.236, 0.256, 0.236, 0.256, 0.5 );

	}

	if ( L.pack ) {

		const big = kind === 'char_player';
		box( 'chest', L.pack, 0, big ? - 0.25 : - 0.18, big ? 1.04 : 1.1, big ? 1.5 : 1.42, big ? 0.38 : 0.28, big ? 0.28 : 0.14 );
		if ( big ) { box( 'chest', L.stripe, 0, - 0.25, 1.28, 1.31, 0.386, 0.286, 0.386, 0.286, 0.6 ); box( 'chest', 0xf4ead8, 0, - 0.392, 1.12, 1.24, 0.2, 0.006 ); }
		for ( const s of [ - 1, 1 ] ) box( 'chest', 0x14181c, s * 0.12, 0.112, 1.2, 1.47, 0.035, 0.015 );

	}

	if ( L.tie ) { const t = pick( L.tie ); if ( t ) box( 'chest', t, 0, 0.114, 1.12, 1.46, 0.05, 0.01, 0.03, 0.01 ); }
	if ( L.bag && variant % 2 ) box( 'hand_L', L.bag, 0.235, 0.02, 0.5, 0.78, 0.09, 0.34 );
	if ( L.scarf ) { box( 'chest', L.scarf, 0, 0.1, 1.38, 1.49, 0.05, 0.03, 0.16, 0.06 ); box( 'chest', L.scarf, 0, - 0.09, 1.4, 1.49, 0.12, 0.02, 0.2, 0.03 ); }
	if ( L.apron ) box( 'spine', L.apron, 0, 0.115, 0.82, 1.3, 0.26, 0.012 );
	if ( L.nonla && variant !== 3 ) cone( 'head', L.nonla, 1.72, 1.93, 0.27, 0.008 );
	if ( L.cap ) { box( 'head', L.cap, 0, - 0.01, 1.71, 1.8, 0.2, 0.22, 0.23, 0.25 ); box( 'head', 0x10120f, 0, 0.13, 1.71, 1.725, 0.17, 0.09 ); box( 'head', L.stripe, 0, 0.112, 1.745, 1.775, 0.05, 0.01 ); }
	if ( L.stripe && kind === 'char_guard' ) for ( const s of [ - 1, 1 ] ) box( 'upper_arm_' + ( s > 0 ? 'L' : 'R' ), L.stripe, s * 0.227, 0, 1.34, 1.37, 0.12, 0.13 );
	if ( L.belt ) box( 'hips', L.belt, 0, 0, 0.99, 1.04, 0.33, 0.22 );
	if ( L.coat ) {

		for ( const s of [ - 1, 1 ] ) box( s > 0 ? 'thigh_L' : 'thigh_R', L.coat, s * 0.1, - 0.01, 0.34, 0.98, 0.24, 0.27, 0.18, 0.22 );
		box( 'chest', L.coat, 0, 0, 1.44, 1.54, 0.42, 0.22, 0.2, 0.2 );
		for ( const x of [ - 0.12, - 0.06, 0.06, 0.12 ] ) box( 'spine', L.gold, x, 0.108, 1.02, 1.42, 0.006, 0.012, 0.006, 0.014, 2.2 );
		for ( const s of [ - 1, 1 ] ) box( s > 0 ? 'thigh_L' : 'thigh_R', L.gold, s * 0.14, 0.115, 0.36, 0.95, 0.007, 0.05, 0.007, 0.012, 1.8 );

	}

	const g = m.build();
	g.deleteAttribute( 'uv' );
	const n = skin.length, idx = new Uint16Array( n * 4 ), w = new Float32Array( n * 4 );
	skin.forEach( ( b, k ) => { idx[ k * 4 ] = b; w[ k * 4 ] = 1; } );
	g.setAttribute( 'skinIndex', new Uint16BufferAttribute( idx, 4 ) );
	g.setAttribute( 'skinWeight', new Float32BufferAttribute( w, 4 ) );
	return g;

}

/**
 * Builds a blocky skinned character with the DESIGN.md bone names.
 * @returns {Group} group containing the bone hierarchy and one SkinnedMesh
 */
export function buildBlocky( kind, variant, material ) {

	const key = kind + ( variant % VARIANTS );
	let geometry = _templates.get( key );
	if ( ! geometry ) _templates.set( key, geometry = buildGeometry( kind, variant % VARIANTS ) );

	const bones = BONES.map( ( [ name ] ) => { const b = new Bone(); b.name = name; return b; } );
	BONES.forEach( ( [ , parent, x, y, z ], i ) => {

		if ( parent === null ) return;
		const p = BONES[ INDEX[ parent ] ];
		bones[ i ].position.set( x - p[ 2 ], y - p[ 3 ], z - p[ 4 ] );
		bones[ INDEX[ parent ] ].add( bones[ i ] );

	} );
	const group = new Group();
	group.add( bones[ 0 ] );
	group.updateMatrixWorld( true );
	const mesh = new SkinnedMesh( geometry, material );
	mesh.name = kind;
	mesh.bind( new Skeleton( bones ), new Matrix4() );
	group.add( mesh );
	group.userData.scale = LOOKS[ kind ]?.scale ?? 1;
	return group;

}
