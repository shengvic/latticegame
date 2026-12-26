import { BoxGeometry, CylinderGeometry, OctahedronGeometry, SphereGeometry, TorusGeometry, BufferAttribute, Color, MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, mix, normalWorld, sin } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, TEAL, MAGENTA, GOLD } from '../world/tsl/common.js';

const _c = new Color();

/** Part of a pickup: non-indexed geometry with one flat vertex colour. */
function part( geometry, color, x = 0, y = 0, z = 0 ) {

	const g = geometry.index ? geometry.toNonIndexed() : geometry;
	g.translate( x, y, z );
	g.deleteAttribute( 'uv' );
	const n = g.attributes.position.count, data = new Float32Array( n * 3 );
	_c.set( color );
	for ( let i = 0; i < n; i ++ ) { data[ i * 3 ] = _c.r; data[ i * 3 + 1 ] = _c.g; data[ i * 3 + 2 ] = _c.b; }
	g.setAttribute( 'color', new BufferAttribute( data, 3 ) );
	return g;

}

/** Ring on the ground: same axis as the spin, so it can live in the same mesh. */
const ring = ( color, r = 0.55 ) => part( new TorusGeometry( r, 0.028, 5, 28 ).rotateX( Math.PI / 2 ), color, 0, 0.04, 0 );
const plus = ( color, y, s = 1 ) => [ part( new BoxGeometry( 0.36 * s, 0.12 * s, 0.1 * s ), color, 0, y, 0 ), part( new BoxGeometry( 0.12 * s, 0.36 * s, 0.1 * s ), color, 0, y, 0 ) ];

/** Item floats around y = 0.7 and spins about Y. */
const BUILD = {
	// a banded bundle of notes with a coin above it
	cash: () => [ ring( '#ffb347' ), ...[ 0, 1, 2 ].map( ( k ) => part( new BoxGeometry( 0.46, 0.055, 0.24 ).rotateY( k * 0.12 - 0.12 ), k === 1 ? '#f7dc9a' : '#e9a63a', 0, 0.56 + k * 0.066, 0 ) ),
		part( new BoxGeometry( 0.1, 0.22, 0.26 ), '#b5303a', 0, 0.626, 0 ), part( new CylinderGeometry( 0.13, 0.13, 0.035, 18 ).rotateX( Math.PI / 2 ), '#ffd24a', 0, 0.92, 0 ) ],
	// a bowl of pho under a plus
	health: () => [ ring( '#ff5a4d' ), part( new CylinderGeometry( 0.27, 0.13, 0.19, 18 ), '#f4efe6', 0, 0.55, 0 ), part( new CylinderGeometry( 0.285, 0.275, 0.035, 18 ), '#c8352e', 0, 0.645, 0 ),
		part( new CylinderGeometry( 0.24, 0.24, 0.02, 18 ), '#e8b45a', 0, 0.67, 0 ), ...plus( '#ff5a4d', 0.95 ) ],
	// chest plate with shoulder straps
	armor: () => [ ring( '#27d9c8' ), part( new BoxGeometry( 0.44, 0.4, 0.16 ), '#1f8f88', 0, 0.68, 0 ), part( new BoxGeometry( 0.34, 0.12, 0.17 ), '#1f8f88', 0, 0.43, 0 ),
		part( new BoxGeometry( 0.1, 0.2, 0.15 ), '#27d9c8', - 0.15, 0.96, 0 ), part( new BoxGeometry( 0.1, 0.2, 0.15 ), '#27d9c8', 0.15, 0.96, 0 ), part( new BoxGeometry( 0.2, 0.2, 0.2 ), '#ffd24a', 0, 0.7, 0 ) ],
	// open box with three pulse cells
	ammo: () => [ ring( '#ff3d8b' ), part( new BoxGeometry( 0.46, 0.2, 0.26 ), '#3a2d52', 0, 0.52, 0 ), part( new BoxGeometry( 0.47, 0.05, 0.27 ), '#ff3d8b', 0, 0.52, 0 ),
		...[ - 0.14, 0, 0.14 ].flatMap( ( x ) => [ part( new CylinderGeometry( 0.048, 0.048, 0.22, 10 ), '#e6b450', x, 0.7, 0 ), part( new SphereGeometry( 0.048, 8, 5 ), '#ff8fbd', x, 0.81, 0 ) ] ) ],
	// tall crystal with two chips
	shard: () => [ part( new OctahedronGeometry( 0.26 ).scale( 0.75, 1.7, 0.75 ), '#ffffff', 0, 0.8, 0 ), part( new OctahedronGeometry( 0.1 ).scale( 0.8, 1.5, 0.8 ), '#ffffff', 0.32, 0.6, 0.05 ), part( new OctahedronGeometry( 0.08 ).scale( 0.8, 1.5, 0.8 ), '#ffffff', - 0.28, 1.02, - 0.06 ), ring( '#ffffff', 0.5 ) ],
	// mission items: a memory tile and the Loom's thread spool
	data: () => [ ring( '#27d9c8', 0.7 ), part( new BoxGeometry( 0.4, 0.4, 0.07 ).rotateZ( Math.PI / 4 ), '#0e6f78', 0, 0.8, 0 ), part( new BoxGeometry( 0.2, 0.2, 0.1 ).rotateZ( Math.PI / 4 ), '#7df5e6', 0, 0.8, 0 ), part( new TorusGeometry( 0.36, 0.02, 5, 24 ), '#27d9c8', 0, 0.8, 0 ) ],
	case: () => [ ring( '#ffd24a', 0.7 ), part( new CylinderGeometry( 0.15, 0.15, 0.36, 18 ), '#ffd24a', 0, 0.75, 0 ), part( new CylinderGeometry( 0.25, 0.25, 0.05, 18 ), '#f4efe6', 0, 0.95, 0 ), part( new CylinderGeometry( 0.25, 0.25, 0.05, 18 ), '#f4efe6', 0, 0.55, 0 ), ...[ 0.65, 0.75, 0.85 ].map( ( y ) => part( new TorusGeometry( 0.16, 0.02, 5, 20 ).rotateX( Math.PI / 2 ), '#c98a1e', 0, y, 0 ) ) ]
};

export const PICKUP_KINDS = Object.keys( BUILD );

/** @returns {Record<string, { geometry, material }>} two shared materials: glowing vertex colours, and prismatic for shards */
export function createPickupModels() {

	const pulse = sin( U.time.mul( 3.5 ) ).mul( 0.12 ).add( 0.5 );
	const color = attribute( 'color', 'vec3' );
	const solid = new MeshStandardNodeMaterial( { name: 'pickup', roughness: 0.45 } );
	solid.colorNode = color;
	solid.emissiveNode = color.mul( pulse );

	const prism = new MeshStandardNodeMaterial( { name: 'pickup_shard', roughness: 0.15, flatShading: true } );
	const a = sin( normalWorld.x.mul( 4 ).add( normalWorld.y.mul( 3 ) ).add( U.time.mul( 1.7 ) ) ).mul( 0.5 ).add( 0.5 );
	const b = sin( normalWorld.z.mul( 5 ).sub( U.time.mul( 1.1 ) ) ).mul( 0.5 ).add( 0.5 );
	const hue = mix( mix( TEAL, MAGENTA, a ), GOLD, b.mul( b ) );
	prism.colorNode = hue;
	prism.emissiveNode = hue.mul( pulse.mul( 0.9 ) );

	const out = {};
	for ( const kind of PICKUP_KINDS ) out[ kind ] = { geometry: mergeGeometries( BUILD[ kind ]() ), material: kind === 'shard' ? prism : solid };
	return out;

}
