import { Group, InstancedMesh, InstancedBufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3, SphereGeometry, PlaneGeometry, MeshBasicNodeMaterial, Color, AdditiveBlending, FrontSide, DoubleSide } from 'three/webgpu';
import { Fn, uv, vec3, vec4, smoothstep, materialEmissive, diffuseColor } from 'three/tsl';
import { PROP_DEFS } from './prop-defs.js';
import { buildPropGeometry } from './prop-models.js';
import { upgradeMaterial, cityLight, U } from './tsl/common.js';
import { shareNodes } from '../core/share-nodes.js';
import { SHADOW_LAYER, pickLod, uploadRange, INSTANCE_USAGE } from '../core/culling.js';

/** The instances are refilled when the camera moved this far (m) or turned this much (cosine); the culling margins cover the difference. */
const REFRESH_DISTANCE = 1.2, REFRESH_COS = Math.cos( 3.5 * Math.PI / 180 );
const MARGIN = 1.6, MARGIN_ANGLE = 0.075;
const _m = new Matrix4(), _w = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _y = new Vector3( 0, 1, 0 );

/** Brightness of emissive maps: [ at night, always ]. Street lamps are off by day. */
const EMISSIVE = { prop_lamp: [ 3, 0 ] }, EMISSIVE_DEFAULT = [ 1.1, 0.3 ];

const shadowMaterials = { [ FrontSide ]: new MeshBasicNodeMaterial( { name: 'prop_shadow' } ), [ DoubleSide ]: new MeshBasicNodeMaterial( { name: 'prop_shadow_2s', side: DoubleSide } ) };

/**
 * One InstancedMesh per prop kind, detail level and sub-mesh, refilled with the props the camera sees whenever it moved
 * or turned far enough. Shadows come from separate meshes with the coarsest level, limited to `quality.propShadow` metres.
 * Knocked-over props take their matrix from physics.loose every frame.
 *
 * `kinds[id] = { levels: part[][], shadow: part[], distances, counts: number[], shadowCount, ... }`, part = { mesh, local }
 */
export class PropRenderer {

	constructor( game, city, detailMaterial ) {

		this.game = game;
		this.city = city;
		this.group = new Group();
		this.group.name = 'props';
		this.kinds = {};
		this._detail = detailMaterial;
		this._last = { x: 1e9, y: 0, z: 1e9, version: - 1, quality: null, dir: new Vector3(), proj: 0, light: 0 };
		this._dir = new Vector3();

		const { list } = city.props;
		/** World matrix of every placed prop; they never move while they stand. */
		this.matrices = new Float32Array( list.length * 16 );
		this._lod = new Uint8Array( list.length );
		const totals = {};
		for ( const p of list ) {

			if ( p.removed ) continue;
			totals[ p.kind ] = ( totals[ p.kind ] ?? 0 ) + 1;
			_m.compose( _p.set( p.x, p.y ?? city.groundHeight( p.x, p.z ), p.z ), _q.setFromAxisAngle( _y, p.yaw ), _s.setScalar( p.scale ) );
			_m.toArray( this.matrices, p.id * 16 );

		}

		for ( const kind of Object.keys( PROP_DEFS ) ) if ( totals[ kind ] ) this.kinds[ kind ] = this._build( kind, totals[ kind ] );
		this._list = Object.values( this.kinds );

		this.signals = new SignalLights( game, city, this );
		this.lamps = new LampGlow( game, this );
		this.group.add( this.signals.mesh, this.lamps.mesh );
		game.render.culler.attach( game.world.env.sun );
		game.events.on( 'assets:model', ( { id } ) => this.adopt( id ) );

	}

	/** Replaces the procedural stand-in of a kind once its real model has arrived. */
	adopt( kind ) {

		const old = this.kinds[ kind ];
		if ( ! old || ! this.game.assets.getModel( kind ) ) return;
		for ( const part of [ ...old.levels.flat(), ...old.shadow ] ) { part.mesh.removeFromParent(); part.mesh.dispose(); }
		this.kinds[ kind ] = this._build( kind, old.cap );
		this._list = Object.values( this.kinds );
		this.signals.place(); this.lamps.place();
		this._last.version = - 1;
		this.game.render.warmUp( this.kinds[ kind ].levels.flat().map( ( p ) => p.mesh ) );

	}

	_build( kind, cap ) {

		const def = PROP_DEFS[ kind ], model = this.game.assets.getModel( kind );
		const distances = [];
		let levels = [];
		if ( model ) {

			const main = meshes( model.root ).map( ( o ) => ( { name: o.name, geometry: o.geometry, material: propMaterial( kind, o.material ), local: localMatrix( o ) } ) );
			if ( main.length ) levels.push( main );
			for ( const l of main.length ? model.lods : [] ) {

				const parts = meshes( l.root ).map( ( o, i ) => ( { geometry: o.geometry, material: ( main.find( ( p ) => p.name === o.name ) ?? main[ i ] ?? main[ 0 ] ).material, local: localMatrix( o ) } ) );
				if ( parts.length ) { levels.push( parts ); distances.push( l.distance ); }

			}

		}

		if ( ! levels.length ) levels = [ [ { geometry: buildPropGeometry( kind ), material: this._detail, local: null } ] ];

		// bounding sphere around the vertical axis, so the yaw does not matter
		let top = 0, reach = 0, bottom = 1e9;
		for ( const part of levels[ 0 ] ) {

			part.geometry.computeBoundingBox();
			const b = part.geometry.boundingBox.clone();
			if ( part.local ) b.applyMatrix4( part.local );
			top = Math.max( top, b.max.y ); bottom = Math.min( bottom, b.min.y );
			reach = Math.max( reach, Math.hypot( Math.max( - b.min.x, b.max.x ), Math.max( - b.min.z, b.max.z ) ) );

		}

		const size = def.h;
		return {
			cap, distances, levels: levels.map( ( parts ) => parts.map( ( p ) => ( { local: p.local, mesh: this._mesh( p.geometry, p.material, cap, kind ) } ) ) ),
			// nobody sees the shadows of rooftop units from the street
			shadow: def.roof || kind === 'prop_bollard' ? [] : levels[ levels.length - 1 ].map( ( p ) => ( { local: p.local, mesh: this._shadowMesh( p, cap ) } ) ),
			cy: ( top + bottom ) / 2, radius: Math.hypot( reach, ( top - bottom ) / 2 ), top,
			/** Small things disappear earlier. */
			far: size < 1.3 ? 0.5 : size < 2.6 ? 0.8 : 1, shadowFar: size < 1.3 ? 0.6 : 1,
			counts: levels.map( () => 0 ), shadowCount: 0, loose: 0
		};

	}

	_mesh( geometry, material, cap, name ) {

		const mesh = new InstancedMesh( geometry, material, cap );
		mesh.instanceMatrix.setUsage( INSTANCE_USAGE );
		mesh.name = name; mesh.count = 0; mesh.frustumCulled = false; mesh.visible = false; mesh.static = true;
		mesh.castShadow = false; mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false;
		this.group.add( mesh );
		return mesh;

	}

	_shadowMesh( { geometry, material }, cap ) {

		const g = new BufferGeometry();
		g.index = geometry.index;
		g.setAttribute( 'position', geometry.attributes.position );
		g.boundingSphere = geometry.boundingSphere;
		const mesh = this._mesh( g, shadowMaterials[ material.side ] ?? shadowMaterials[ FrontSide ], cap, 'prop_shadow' );
		mesh.layers.set( SHADOW_LAYER ); mesh.castShadow = true; mesh.receiveShadow = false;
		return mesh;

	}

	/** @param view camera position */
	update( view ) {

		const last = this._last, { props } = this.city, { quality, render, physics } = this.game, cull = render.culler, cam = render.camera;
		const loose = physics.loose.list, list = this._list, dir = this._dir.setFromMatrixColumn( cam.matrixWorld, 2 );
		cull.sync();
		const moved = ( view.x - last.x ) ** 2 + ( view.y - last.y ) ** 2 + ( view.z - last.z ) ** 2 > REFRESH_DISTANCE ** 2 || dir.dot( last.dir ) < REFRESH_COS
			|| last.version !== props.version || last.quality !== quality || Math.abs( cam.projectionMatrix.elements[ 5 ] / last.proj - 1 ) > 0.03 || Math.abs( cam.aspect / last.aspect - 1 ) > 0.001 || Math.abs( cull.sunX - last.light ) > 0.06;
		if ( moved ) {

			last.x = view.x; last.y = view.y; last.z = view.z; last.version = props.version; last.quality = quality; last.dir.copy( dir );
			last.proj = cam.projectionMatrix.elements[ 5 ]; last.aspect = cam.aspect; last.light = cull.sunX;
			for ( let i = 0; i < list.length; i ++ ) { const e = list[ i ]; e.counts.fill( 0 ); e.shadowCount = 0; }
			this._cull = cull; this._quality = quality;
			props.query( view.x, view.z, quality.propDistance, this._place );
			this.signals.refresh( cull, quality.propDistance ); this.lamps.refresh( cull, cam, quality.propDistance );

		}

		let active = false;
		for ( let i = 0; i < loose.length; i ++ ) if ( ! loose[ i ].rest ) { active = true; break; }
		if ( moved || active || this._hadLoose ) {

			for ( let i = 0; i < list.length; i ++ ) list[ i ].loose = 0;
			for ( let i = 0; i < loose.length; i ++ ) {

				const b = loose[ i ], e = this.kinds[ b.prop.kind ], r = e.radius * b.prop.scale + e.top;
				if ( ! cull.sees( b.x, b.y, b.z, r + MARGIN * 3 ) ) continue;
				write( e.levels[ 0 ], e.counts[ 0 ] + e.loose, b.matrix );
				write( e.shadow, e.shadowCount + e.loose, b.matrix );
				e.loose ++;

			}

			for ( let i = 0; i < list.length; i ++ ) {

				const e = list[ i ];
				if ( ! moved && e.loose === 0 && ! e.hadLoose ) continue;
				e.hadLoose = e.loose > 0;
				for ( let l = 0; l < e.levels.length; l ++ ) if ( moved || l === 0 ) commit( e.levels[ l ], e.counts[ l ] + ( l === 0 ? e.loose : 0 ) );
				commit( e.shadow, e.shadowCount + e.loose );

			}

			this._hadLoose = active;

		}

		this.signals.update();
		this.lamps.update();

	}

	_place = ( p ) => {

		if ( ! p.alive ) return;
		const e = this.kinds[ p.kind ], c = this._cull, q = this._quality, o = p.id * 16, s = p.scale;
		const y = this.matrices[ o + 13 ], cy = y + e.cy * s, r = e.radius * s, dx = p.x - c.x, dz = p.z - c.z, d = Math.sqrt( dx * dx + dz * dz );
		if ( d < q.propDistance * e.far && c.sees( p.x, cy, p.z, r + MARGIN + d * MARGIN_ANGLE ) ) {

			const l = e.distances.length ? this._lod[ p.id ] = pickLod( e.distances, c.distance( p.x, cy, p.z ), this._lod[ p.id ], q.lodScale ) : 0;
			this._copy( e.levels[ l ], e.counts[ l ] ++, o );

		}

		if ( e.shadow.length && c.casts( p.x, cy, p.z, r + MARGIN + d * MARGIN_ANGLE, y + e.top * s, q.propShadow * e.shadowFar ) ) this._copy( e.shadow, e.shadowCount ++, o );

	};

	_copy( parts, i, o ) {

		const src = this.matrices;
		for ( let k = 0; k < parts.length; k ++ ) {

			const part = parts[ k ], out = part.mesh.instanceMatrix.array;
			if ( part.local ) _w.fromArray( src, o ).multiply( part.local ).toArray( out, i * 16 );
			else for ( let n = 0, at = i * 16; n < 16; n ++ ) out[ at + n ] = src[ o + n ];

		}

	}

}

function write( parts, i, matrix ) {

	for ( let k = 0; k < parts.length; k ++ ) {

		const part = parts[ k ];
		if ( part.local ) _w.multiplyMatrices( matrix, part.local ).toArray( part.mesh.instanceMatrix.array, i * 16 );
		else matrix.toArray( part.mesh.instanceMatrix.array, i * 16 );

	}

}

function commit( parts, n ) {

	for ( let k = 0; k < parts.length; k ++ ) { const { mesh } = parts[ k ]; mesh.count = n; mesh.visible = n > 0; if ( n > 0 ) uploadRange( mesh.instanceMatrix, n ); }

}

const _identity = new Matrix4();
/** null for an identity transform, which most props have. */
const localMatrix = ( o ) => o.matrixWorld.equals( _identity ) ? null : o.matrixWorld.clone();
function meshes( root ) { const out = []; root.traverse( ( o ) => { if ( o.isMesh ) out.push( o ); } ); return out; }

function propMaterial( kind, source ) {

	const m = upgradeMaterial( source );
	if ( source.emissiveMap && ! m.userData.lampLight ) {

		const [ night, always ] = EMISSIVE[ kind ] ?? EMISSIVE_DEFAULT;
		m.userData.lampLight = true;
		m.emissiveNode = materialEmissive.mul( U.lamp.mul( night ).add( always ) ).add( diffuseColor.rgb.mul( cityLight() ) );
		shareNodes( m, `lamp ${ night } ${ always }` );

	} else if ( ! m.userData.lampLight ) shareNodes( m, 'model' );

	return m;

}

/** Without a real model: lens positions of the procedural traffic light (prop-models.js). */
const LENSES = [ [ 0, 4.55, 0.17 ], [ 0, 4.2, 0.17 ], [ 0, 3.85, 0.17 ] ], LENS_NAMES = [ 'red', 'amber', 'green' ];
const ON = [ new Color( 1.5, 0.04, 0.03 ), new Color( 1.4, 0.5, 0.02 ), new Color( 0.02, 0.75, 0.26 ) ];
const OFF = [ new Color( 0.09, 0.01, 0.01 ), new Color( 0.08, 0.05, 0.005 ), new Color( 0.005, 0.07, 0.03 ) ];
const LIT = { red: 0, yellow: 1, green: 2 };

/** The glowing lenses of the traffic lights in view: three instances per head, recoloured only when a phase changes. */
class SignalLights {

	constructor( game, city, props ) {

		this.game = game; this.city = city; this.props = props;
		this.heads = city.signalHeads;
		const n = Math.max( 1, this.heads.length * 3 );
		this.mesh = new InstancedMesh( new SphereGeometry( 1, 14, 6 ), new MeshBasicNodeMaterial( { name: 'signal_lens' } ), n );
		this.mesh.name = 'signals'; this.mesh.static = true; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false;
		this.mesh.instanceMatrix.setUsage( INSTANCE_USAGE );
		this.mesh.instanceColor = new InstancedBufferAttribute( new Float32Array( n * 3 ), 3 ).setUsage( INSTANCE_USAGE );
		this.mesh.count = 0; this.mesh.visible = false;
		this.matrices = new Float32Array( n * 16 );
		/** Indices of the heads that are drawn now. */
		this.shown = [];
		this.state = new Int8Array( this.heads.length ).fill( - 1 );
		this.place();

	}

	/** Lens matrices from the manifest anchors of the real model or the constants of the procedural one. */
	place() {

		const { assets } = this.game, r = assets.anchor( 'prop_trafficlight', 'lensRadius' ) ?? 0.115;
		this.heads.forEach( ( h, i ) => { for ( let k = 0; k < 3; k ++ ) {

			const a = assets.anchor( 'prop_trafficlight', LENS_NAMES[ k ] ) ?? LENSES[ k ];
			// flat domes, so they fill the lens without sticking out of the hood
			_m.fromArray( this.props.matrices, h.prop.id * 16 ).multiply( _w.makeTranslation( a[ 0 ], a[ 1 ], a[ 2 ] ) ).multiply( _w.makeScale( r, r, r * 0.45 ) );
			_m.toArray( this.matrices, ( i * 3 + k ) * 16 );

		} } );

	}

	refresh( cull, max ) {

		this.shown.length = 0;
		const out = this.mesh.instanceMatrix.array;
		for ( let i = 0; i < this.heads.length; i ++ ) {

			const h = this.heads[ i ], dx = h.x - cull.x, dz = h.z - cull.z, d = Math.sqrt( dx * dx + dz * dz );
			if ( ! h.prop.alive || d > max || ! cull.sees( h.x, 4.2, h.z, 1 + MARGIN + d * MARGIN_ANGLE ) ) continue;
			for ( let k = 0, a = i * 48, b = this.shown.length * 48; k < 48; k ++ ) out[ b + k ] = this.matrices[ a + k ];
			this.shown.push( i );

		}

		this.mesh.count = this.shown.length * 3; this.mesh.visible = this.shown.length > 0;
		if ( this.shown.length ) uploadRange( this.mesh.instanceMatrix, this.shown.length * 3 );
		this._colour = true;

	}

	update() {

		let dirty = this._colour;
		for ( let n = 0; n < this.shown.length; n ++ ) {

			const i = this.shown[ n ], h = this.heads[ i ], s = LIT[ this.city.signal( h.inter, h.axis ) ] ?? 0;
			if ( s !== this.state[ i ] ) { this.state[ i ] = s; dirty = true; }

		}

		if ( ! dirty || ! this.shown.length ) return;
		this._colour = false;
		const c = this.mesh.instanceColor;
		for ( let n = 0; n < this.shown.length; n ++ ) for ( let k = 0; k < 3; k ++ ) { const q = k === this.state[ this.shown[ n ] ] ? ON[ k ] : OFF[ k ]; c.setXYZ( n * 3 + k, q.r, q.g, q.b ); }
		uploadRange( c, this.shown.length * 3 );

	}

}

/** Soft halo around the lit head of every street lamp in view, at the `light` anchor of the model. */
class LampGlow {

	constructor( game, props ) {

		this.game = game; this.props = props;
		this.list = props.city.props.list.filter( ( p ) => p.kind === 'prop_lamp' && ! p.removed );
		const mat = new MeshBasicNodeMaterial( { name: 'lamp_glow', transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false } );
		const colour = new Color( game.assets.anchor( 'prop_lamp', 'color' ) ?? 0xffd9a0 );
		mat.colorNode = Fn( () => {

			const r = uv().sub( 0.5 ).mul( 2 ).length();
			return vec4( vec3( colour.r, colour.g, colour.b ).mul( smoothstep( 1, 0, r ).pow( 3 ).mul( 0.55 ).add( smoothstep( 0.3, 0.05, r ).mul( 0.5 ) ) ).mul( U.lamp ), 1 );

		} )();
		this.mesh = new InstancedMesh( new PlaneGeometry( 1, 1 ), mat, Math.max( 1, this.list.length ) );
		this.mesh.instanceMatrix.setUsage( INSTANCE_USAGE );
		this.mesh.name = 'lamp_glow'; this.mesh.static = true; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.count = 0; this.mesh.visible = false;
		this.points = new Float32Array( this.list.length * 3 );
		this.place();

	}

	place() {

		const a = this.game.assets.anchor( 'prop_lamp', 'light' ) ?? [ 0, 5.86, 1.45 ];
		this.list.forEach( ( p, i ) => _p.set( a[ 0 ], a[ 1 ], a[ 2 ] ).applyMatrix4( _m.fromArray( this.props.matrices, p.id * 16 ) ).toArray( this.points, i * 3 ) );

	}

	refresh( cull, camera, max ) {

		let n = 0;
		const p = this.points;
		_q.setFromRotationMatrix( camera.matrixWorld );
		for ( let i = 0; i < this.list.length; i ++ ) {

			if ( ! this.list[ i ].alive ) continue;
			const x = p[ i * 3 ], y = p[ i * 3 + 1 ], z = p[ i * 3 + 2 ], dx = x - cull.x, dy = y - cull.y, dz = z - cull.z, d = Math.sqrt( dx * dx + dy * dy + dz * dz );
			if ( d > max || ! cull.sees( x, y, z, 1 + MARGIN + d * MARGIN_ANGLE ) ) continue;
			// a little towards the camera, so the lamp head does not cut the halo in half
			const k = Math.min( 0.3, d * 0.5 ) / Math.max( d, 0.01 ), size = 1.1 + Math.min( 1, d / 90 );
			_m.compose( _p.set( x + ( cull.x - x ) * k, y + ( cull.y - y ) * k, z + ( cull.z - z ) * k ), _q, _s.setScalar( size ) ).toArray( this.mesh.instanceMatrix.array, n ++ * 16 );

		}

		this.mesh.count = n;
		if ( n ) uploadRange( this.mesh.instanceMatrix, n );

	}

	update() { this.mesh.visible = this.mesh.count > 0 && U.lamp.value > 0.03; }

}
