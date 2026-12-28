import { DataTexture, RGBAFormat, FloatType, Group, Mesh, InstancedBufferGeometry, InstancedBufferAttribute, Matrix4, MeshBasicNodeMaterial, DoubleSide } from 'three/webgpu';
import { Fn, attribute, texture, ivec2, int, vec3, vec4, dot, positionGeometry, normalGeometry, normalLocal, varyingProperty } from 'three/tsl';
import { SHADOW_LAYER, freeze, uploadRange, INSTANCE_USAGE } from '../core/culling.js';
import { Rig } from './animator.js';

/**
 * Draws all people with instancing: one draw call per model, detail level and part instead of one (with its own bone
 * texture) per person and pass. Every person in view owns one row of a shared float texture:
 *
 *   texel 0..2  body -> world, as three rows of a 3x4 matrix      texel 3  x = derez amount 0..1
 *   then three texels per joint: bind pose -> posed body, 3x4
 *
 * and the instances of a mesh only carry the number of their row. The shadow pass uses the same rows.
 */
const HEAD = 4, FIRST_ROWS = 32, FIRST_JOINTS = 20, FIRST_INSTANCES = 32;

/** Per fragment: position on the posed body (metres, feet at 0, before it is placed in the world) and derez amount. */
export const body = varyingProperty( 'vec4', 'vBody' );

const _m = new Matrix4();
/** World matrices of the nodes of one rig, 12 numbers each (3x4 by rows). */
let _world = new Float64Array( 64 * 12 );

export class Crowd {

	constructor() {

		this.group = new Group();
		this.group.name = 'people';
		freeze( this.group );
		this.models = [];
		this.rows = FIRST_ROWS;
		this.width = HEAD + FIRST_JOINTS * 3;
		this.texture = table( this.width, this.rows );
		/** Every material reads through this one node, so growing means exchanging its texture. */
		this.table = texture( this.texture );
		this.used = 0;
		this._place = [ this._position( 0, true ) ];
		this._shadow = [];

	}

	/** Vertex stage for a skin whose joints start at `first`: bends, places and lights the body. */
	_position( first, lit ) {

		return Fn( ( _, builder ) => {

			const row = int( attribute( 'iRow', 'float' ) ).toVar(), index = attribute( 'skinIndex', 'uvec4' ), weight = attribute( 'skinWeight', 'vec4' );
			const at = ( x ) => this.table.load( ivec2( x, row ) );
			const blend = ( line ) => {

				const one = ( k ) => at( int( index[ k ] ).mul( 3 ).add( HEAD + first * 3 + line ) ).mul( weight[ k ] );
				return one( 'x' ).add( one( 'y' ) ).add( one( 'z' ) ).add( one( 'w' ) ).toVar();

			};
			const a = blend( 0 ), b = blend( 1 ), c = blend( 2 ), p = vec4( positionGeometry, 1 ).toVar();
			const posed = vec3( dot( a, p ), dot( b, p ), dot( c, p ) ).toVar(), q = vec4( posed, 1 ).toVar();
			const u = at( 0 ).toVar(), v = at( 1 ).toVar(), w = at( 2 ).toVar();
			if ( lit ) {

				body.assign( vec4( posed, at( 3 ).x ) );
				if ( builder.hasGeometryAttribute( 'normal' ) ) {

					const n = vec3( dot( a.xyz, normalGeometry ), dot( b.xyz, normalGeometry ), dot( c.xyz, normalGeometry ) ).toVar();
					normalLocal.assign( vec3( dot( u.xyz, n ), dot( v.xyz, n ), dot( w.xyz, n ) ).normalize() );

				}

			}

			return vec3( dot( u, q ), dot( v, q ), dot( w, q ) );

		} )();

	}

	/** Node for `material.positionNode` of a body. */
	place( first ) { return this._place[ first ] ??= this._position( first, true ); }

	_shadowMaterial( first ) {

		let m = this._shadow[ first ];
		if ( ! m ) { m = this._shadow[ first ] = new MeshBasicNodeMaterial( { name: 'actor_shadow', side: DoubleSide } ); m.positionNode = this._position( first, false ); }
		return m;

	}

	/** One drawn mesh of a model: shares the vertices of `geometry`, owns the list of rows. */
	_part( name, geometry, material, shadow ) {

		const g = new InstancedBufferGeometry();
		g.index = geometry.index;
		for ( const k in geometry.attributes ) if ( ! shadow || /^(position|skinIndex|skinWeight)$/.test( k ) ) g.setAttribute( k, geometry.attributes[ k ] );
		g.boundingSphere = geometry.boundingSphere ?? ( geometry.computeBoundingSphere(), geometry.boundingSphere );
		g.instanceCount = 0;
		const mesh = new Mesh( g, material );
		mesh.name = name; mesh.visible = false; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
		if ( shadow ) { mesh.layers.set( SHADOW_LAYER ); mesh.castShadow = true; } else mesh.receiveShadow = true;
		this.group.add( mesh );
		const part = { mesh, n: 0, sent: 0, rows: null };
		grow( part, FIRST_INSTANCES );
		return part;

	}

	/**
	 * @param {string} name for the profiler  @param {import('three').Object3D[]} nodes see Rig
	 * @param {{ skeleton, bindMatrix, geometry, material }[][]} levels skinned parts per detail level; the coarsest also casts the shadow
	 * @returns {CrowdModel}
	 */
	addModel( name, nodes, levels ) {

		const model = { name, rig: new Rig( nodes ), skins: [], joints: 0, levels: [], shadow: [] };
		const skin = ( part ) => {

			let s = model.skins.find( ( q ) => q.skeleton === part.skeleton && q.bindMatrix.equals( part.bindMatrix ) );
			if ( s ) return s;
			const { bones, boneInverses } = part.skeleton;
			s = { skeleton: part.skeleton, bindMatrix: part.bindMatrix, first: model.joints, node: Int16Array.from( bones, ( b ) => nodes.indexOf( b ) ), inverse: new Float32Array( bones.length * 12 ) };
			boneInverses.forEach( ( inv, j ) => rowsOf( _m.multiplyMatrices( inv, part.bindMatrix ).elements, s.inverse, j * 12 ) );
			model.skins.push( s );
			model.joints += bones.length;
			return s;

		};

		model.levels = levels.map( ( parts ) => parts.map( ( p ) => this._part( name, p.geometry, p.material( skin( p ).first ), false ) ) );
		model.shadow = levels.at( - 1 ).map( ( p ) => this._part( name, p.geometry, this._shadowMaterial( skin( p ).first ), true ) );
		if ( HEAD + model.joints * 3 > this.width ) this._resize( HEAD + model.joints * 3, this.rows );
		this.models.push( model );
		return model;

	}

	/** Meshes of a model, for warming up. */
	meshes( model ) { return [ ...model.levels.flat(), ...model.shadow ].map( ( p ) => p.mesh ); }

	_resize( width, rows ) {

		const old = this.texture, data = old.image.data, next = table( width, rows ), out = next.image.data;
		for ( let r = 0; r < Math.min( rows, this.rows ); r ++ ) out.set( data.subarray( r * this.width * 4, ( r + 1 ) * this.width * 4 ), r * width * 4 );
		this.width = width; this.rows = rows; this.texture = next;
		this.table.value = next;
		old.dispose();

	}

	/**
	 * Takes over the people of this frame.
	 * @param {object[]} list visuals (see character-visual.js) with `seen`, `casts`, `lod`, `derez`, `posed` / `animator.fresh` (bones changed), `skin` (cached joint rows)
	 */
	commit( list ) {

		for ( let i = 0; i < this.models.length; i ++ ) {

			const m = this.models[ i ];
			for ( let l = 0; l < m.levels.length; l ++ ) for ( let k = 0; k < m.levels[ l ].length; k ++ ) m.levels[ l ][ k ].n = 0;
			for ( let k = 0; k < m.shadow.length; k ++ ) m.shadow[ k ].n = 0;

		}

		let n = 0;
		for ( let i = 0; i < list.length; i ++ ) if ( drawn( list[ i ] ) ) n ++;
		if ( n > this.rows ) this._resize( this.width, Math.ceil( n / 32 + 0.5 ) * 32 );
		const data = this.texture.image.data, stride = this.width * 4;
		let row = 0;
		for ( let i = 0; i < list.length; i ++ ) {

			const v = list[ i ];
			if ( ! drawn( v ) ) continue;
			if ( v.posed || v.animator.fresh ) { bend( v ); v.posed = v.animator.fresh = false; }
			const o = row * stride, root = v.root;
			placeRoot( root, data, o );
			data[ o + 12 ] = v.derez;
			data.set( v.skin, o + HEAD * 4 );
			if ( v.seen ) { const parts = v.model.levels[ v.lod ]; for ( let k = 0; k < parts.length; k ++ ) add( parts[ k ], row ); }
			if ( v.casts ) { const parts = v.model.shadow; for ( let k = 0; k < parts.length; k ++ ) add( parts[ k ], row ); }
			row ++;

		}

		if ( row ) this.texture.needsUpdate = true;
		this.used = row;
		for ( let i = 0; i < this.models.length; i ++ ) {

			const m = this.models[ i ];
			for ( let l = 0; l < m.levels.length; l ++ ) for ( let k = 0; k < m.levels[ l ].length; k ++ ) send( m.levels[ l ][ k ] );
			for ( let k = 0; k < m.shadow.length; k ++ ) send( m.shadow[ k ] );

		}

	}

}

const drawn = ( v ) => ( v.seen || v.casts ) && v.root.visible;

function table( width, rows ) {

	const t = new DataTexture( new Float32Array( width * rows * 4 ), width, rows, RGBAFormat, FloatType );
	t.name = 'crowd'; t.needsUpdate = true;
	return t;

}

/** Room for `capacity` instances. */
function grow( part, capacity ) {

	const old = part.rows, rows = part.rows = new InstancedBufferAttribute( new Float32Array( capacity ), 1 ).setUsage( INSTANCE_USAGE );
	if ( old ) rows.array.set( old.array );
	part.mesh.geometry.setAttribute( 'iRow', rows );
	part.dirty = true;

}

function add( part, row ) {

	const i = part.n ++;
	if ( i >= part.rows.count ) grow( part, part.rows.count * 2 );
	const a = part.rows.array;
	if ( a[ i ] !== row ) { a[ i ] = row; part.dirty = true; }

}

function send( part ) {

	const { n, mesh } = part;
	if ( mesh.geometry.instanceCount !== n ) mesh.geometry.instanceCount = n;
	mesh.visible = n > 0;
	if ( part.dirty || n > part.sent ) { uploadRange( part.rows, Math.max( n, 1 ) ); part.dirty = false; part.sent = n; }

}

/** Column-major 4x4 -> three rows of four. */
function rowsOf( e, out, o ) { for ( let r = 0; r < 3; r ++ ) for ( let c = 0; c < 4; c ++ ) out[ o + r * 4 + c ] = e[ c * 4 + r ]; }

/** 3x4 matrix of a transform, by rows. */
function compose( out, o, q, p, s ) {

	const x = q._x, y = q._y, z = q._z, w = q._w, x2 = x + x, y2 = y + y, z2 = z + z;
	const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2, sx = s.x, sy = s.y, sz = s.z;
	out[ o ] = ( 1 - ( yy + zz ) ) * sx; out[ o + 1 ] = ( xy - wz ) * sy; out[ o + 2 ] = ( xz + wy ) * sz; out[ o + 3 ] = p.x;
	out[ o + 4 ] = ( xy + wz ) * sx; out[ o + 5 ] = ( 1 - ( xx + zz ) ) * sy; out[ o + 6 ] = ( yz - wx ) * sz; out[ o + 7 ] = p.y;
	out[ o + 8 ] = ( xz - wy ) * sx; out[ o + 9 ] = ( yz + wx ) * sy; out[ o + 10 ] = ( 1 - ( xx + yy ) ) * sz; out[ o + 11 ] = p.z;

}

/** The root of a character hangs directly in the scene, so its transform is its world matrix. */
function placeRoot( root, out, o ) { compose( out, o, root.quaternion, root.position, root.scale ); }

/** out[o] = a[i] * b[j], all 3x4 by rows. */
function multiply( out, o, a, i, b, j ) {

	const b0 = b[ j ], b1 = b[ j + 1 ], b2 = b[ j + 2 ], b3 = b[ j + 3 ], b4 = b[ j + 4 ], b5 = b[ j + 5 ], b6 = b[ j + 6 ], b7 = b[ j + 7 ], b8 = b[ j + 8 ], b9 = b[ j + 9 ], b10 = b[ j + 10 ], b11 = b[ j + 11 ];
	for ( let r = 0; r < 12; r += 4 ) {

		const x = a[ i + r ], y = a[ i + r + 1 ], z = a[ i + r + 2 ];
		out[ o + r ] = x * b0 + y * b4 + z * b8;
		out[ o + r + 1 ] = x * b1 + y * b5 + z * b9;
		out[ o + r + 2 ] = x * b2 + y * b6 + z * b10;
		out[ o + r + 3 ] = x * b3 + y * b7 + z * b11 + a[ i + r + 3 ];

	}

}

/** Joint rows of a person from the bones as they are now. */
function bend( v ) {

	const { nodes, model } = v, { parent, count } = model.rig;
	if ( _world.length < count * 12 + 12 ) _world = new Float64Array( count * 12 + 12 );
	const w = _world, tmp = count * 12;
	for ( let i = 0; i < count; i ++ ) {

		const n = nodes[ i ], p = parent[ i ];
		if ( p < 0 ) compose( w, i * 12, n.quaternion, n.position, n.scale );
		else { compose( w, tmp, n.quaternion, n.position, n.scale ); multiply( w, i * 12, w, p * 12, w, tmp ); }

	}

	for ( let k = 0; k < model.skins.length; k ++ ) {

		const s = model.skins[ k ];
		for ( let j = 0; j < s.node.length; j ++ ) multiply( v.skin, ( s.first + j ) * 12, w, s.node[ j ] * 12, s.inverse, j * 12 );

	}

}
