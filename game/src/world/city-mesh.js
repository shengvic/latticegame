import { Group, Mesh, BufferGeometry, BufferAttribute, LineSegments, LineBasicNodeMaterial } from 'three/webgpu';
import { smoothstep, positionWorld, cameraPosition } from 'three/tsl';
import { WORLD, FACADES } from '../core/config.js';
import { MeshBuilder } from './mesh-builder.js';
import { meshBuilding } from './building-mesh.js';
import { createLandmarks } from './landmarks.js';
import { createSignAtlas, createSignMaterial } from './signs.js';
import { bakeCityMaps } from './city-light.js';
import { setLightMap } from './tsl/common.js';
import { createFacadeMaterial, createShopfrontMaterial, STYLES } from './tsl/facades.js';
import { createDetailMaterial, PATTERN } from './tsl/detail.js';
import { createRoadMaterial, createBlockMaterial, SURFACE } from './tsl/ground.js';

const CHUNK = 200, HALF = 600, N = HALF * 2 / CHUNK;

/** Array-texture sets per facade style; a style without manifest tiles stays procedural. */
const TILE_SETS = { tube: 'tex_facade_tube_', glass: 'tex_facade_glass_', old: 'tex_facade_old_', apart: 'tex_facade_apart_', warehouse: 'tex_facade_warehouse_' };

/** Static city geometry: a grid of merged chunks (one mesh per material and chunk) plus roads, blocks and landmarks. */
export class CityMesh {

	/** @param facades per building style: 'auto' (textures when the manifest has them) | 'procedural' */
	constructor( game, city, { facades = FACADES } = {} ) {

		this.game = game;
		this.city = city;
		this.group = new Group();
		this.group.name = 'city';
		this.chunks = [];
		const { assets, quality } = game;

		// 1. geometry first: it also reports the light sources for the baked city light
		const atlas = createSignAtlas( assets );
		/** Every lamp and sign of the city; fx/air-lights.js hangs halos on those that know their height. */
		const emitters = this.emitters = [];
		const builders = Array.from( { length: N * N }, () => new Map() );
		const chunkOf = ( x, z ) => builders[ clampI( ( z + HALF ) / CHUNK ) * N + clampI( ( x + HALF ) / CHUNK ) ];
		const getter = ( map ) => ( key ) => { let b = map.get( key ); if ( ! b ) map.set( key, b = new MeshBuilder() ); return b; };
		for ( const b of city.buildings ) meshBuilding( b, getter( chunkOf( b.x, b.z ) ), atlas, emitters );
		for ( const s of city.solids ) {

			const d = getter( chunkOf( s.x, s.z ) )( 'detail' );
			d.setInfo( 0, 0, 0.2, PATTERN.corrugated ).setColor( s.color );
			d.box( s.x - s.w / 2, s.x + s.w / 2, s.y0 + WORLD.kerb, s.y1 + WORLD.kerb, s.z - s.d / 2, s.z + s.d / 2 );

		}

		for ( const p of city.props.list ) {

			if ( p.removed ) continue;
			if ( p.kind === 'prop_lamp' ) emitters.push( { x: p.x + Math.sin( p.yaw ) * 1.5, z: p.z + Math.cos( p.yaw ) * 1.5, color: 0xffb46a, power: 1.15, radius: 12.5 } );
			else if ( p.kind === 'prop_stall' ) emitters.push( { x: p.x, z: p.z, color: 0xffc27a, power: 0.7, radius: 5 } );
			else if ( p.kind === 'prop_vending' ) emitters.push( { x: p.x + Math.sin( p.yaw ), z: p.z + Math.cos( p.yaw ), color: 0x7fe6ff, power: 0.6, radius: 4 } );
			else if ( p.kind === 'prop_booth' ) emitters.push( { x: p.x, z: p.z, color: 0x35e0d0, power: 0.9, radius: 6 } );

		}

		const core = city.landmarks.coreTower;
		if ( core ) emitters.push( { x: core.x, z: core.z, color: 0xffb85a, power: 1, radius: 55 } );

		// 2. materials (the light map must exist before any of them is created)
		const maps = bakeCityMaps( emitters, city, quality.lightMapSize );
		setLightMap( maps.light, maps.city );
		this.materials = { shopfront: createShopfrontMaterial( facades.shopfront !== 'procedural' ? assets.buildTextureArray( assets.textureSet( 'tex_shopfront_' ) ) : null ), detail: createDetailMaterial( { assets } ), signs: createSignMaterial( atlas ) };
		for ( const style of Object.keys( STYLES ) ) this.materials[ style ] = createFacadeMaterial( style, facades[ style ] !== 'procedural' ? assets.buildTextureArray( assets.textureSet( TILE_SETS[ style ] ) ) : null );

		// 3. meshes
		builders.forEach( ( map, k ) => {

			const chunk = { x: ( k % N + 0.5 ) * CHUNK - HALF, z: ( Math.floor( k / N ) + 0.5 ) * CHUNK - HALF, group: new Group() };
			chunk.group.name = `chunk_${ k % N }_${ Math.floor( k / N ) }`;
			for ( const [ key, b ] of map ) {

				if ( b.empty ) continue;
				const mesh = new Mesh( b.build(), this.materials[ key ] );
				mesh.name = key;
				mesh.receiveShadow = true; mesh.castShadow = key !== 'signs';
				chunk.group.add( mesh );

			}

			this.group.add( chunk.group );
			this.chunks.push( chunk );

		} );

		this._ground( assets );
		this._wires();
		this.landmarks = createLandmarks( city, this.materials.detail );
		this.group.add( this.landmarks.group );
		this.group.traverse( ( o ) => { o.matrixAutoUpdate = false; o.updateMatrix(); } );
		this.landmarks.group.traverse( ( o ) => { if ( o.geometry?.type === 'TorusGeometry' ) o.matrixAutoUpdate = true; } );

	}

	_ground( assets ) {

		const { net, blocks, landmarks } = this.city;
		const r = new MeshBuilder();
		for ( const e of net.edges ) {

			const h = e.half;
			const cross = ( id ) => net.intersections[ id ].degree >= 3;
			r.setInfo( e.cls === 'avenue' ? 1 : 0, h, e.length, ( cross( e.a ) ? 1 : 0 ) + ( cross( e.b ) ? 2 : 0 ) );
			// uv.x is measured to the left of the direction a -> b, so the shader knows which side arrives
			if ( e.axis === 'z' ) r.quad( [ e.x0 - h, 0, e.z1 ], [ e.x0 + h, 0, e.z1 ], [ e.x0 + h, 0, e.z0 ], [ e.x0 - h, 0, e.z0 ], - h, e.length, h, 0 );
			else quadUv( r, [ [ e.x0, 0, e.z0 + h ], [ e.x1, 0, e.z0 + h ], [ e.x1, 0, e.z0 - h ], [ e.x0, 0, e.z0 - h ] ], [ [ - h, 0 ], [ - h, e.length ], [ h, e.length ], [ h, 0 ] ] );

		}

		for ( const n of net.intersections ) if ( n.degree > 0 ) { r.setInfo( 2, n.hx, n.hz * 2, 0 ); r.flat( n.x - n.hx, n.x + n.hx, n.z - n.hz, n.z + n.hz, 0 ); }
		const road = new Mesh( r.build(), createRoadMaterial( assets ) );
		road.name = 'roads'; road.receiveShadow = true;

		const b = new MeshBuilder(), k = WORLD.kerb;
		for ( const bl of blocks ) {

			b.setInfo( SURFACE[ bl.ground ] ?? 0, ( bl.x1 - bl.x0 ) / 2, ( bl.z1 - bl.z0 ) / 2, bl.id );
			b.flat( bl.x0, bl.x1, bl.z0, bl.z1, k );
			// kerb faces: uv at the border so they shade as kerb stone
			const side = ( x0, z0, x1, z1 ) => b.quad( [ x0, 0, z0 ], [ x1, 0, z1 ], [ x1, k, z1 ], [ x0, k, z0 ], ( bl.x1 - bl.x0 ) / 2 - 0.1, 0, ( bl.x1 - bl.x0 ) / 2 - 0.1, 0 );
			side( bl.x0, bl.z1, bl.x1, bl.z1 ); side( bl.x1, bl.z1, bl.x1, bl.z0 ); side( bl.x1, bl.z0, bl.x0, bl.z0 ); side( bl.x0, bl.z0, bl.x0, bl.z1 );

		}

		const block = new Mesh( b.build(), createBlockMaterial( assets, landmarks.lake?.circles, landmarks.dock?.basin ) );
		block.name = 'blocks'; block.receiveShadow = true;
		this.group.add( road, block );

	}

	/** Tangled power lines: three sagging wires per pole span. */
	_wires() {

		const pts = [];
		this.city.wires.forEach( ( [ x0, z0, x1, z1 ], w ) => {

			const l = Math.hypot( x1 - x0, z1 - z0 ), nx = - ( z1 - z0 ) / l, nz = ( x1 - x0 ) / l;
			for ( let k = 0; k < 5; k ++ ) {

				const o = [ - 0.7, 0, 0.7, 0.35, - 0.25 ][ k ], y = [ 7.55, 7.55, 7.55, 6.4, 6.1 ][ k ], sag = 0.55 + ( ( w * 7 + k * 3 ) % 5 ) * 0.14;
				let px = 0, py = 0, pz = 0;
				for ( let s = 0; s <= 7; s ++ ) {

					const t = s / 7, x = x0 + ( x1 - x0 ) * t + nx * o, z = z0 + ( z1 - z0 ) * t + nz * o, yy = y - sag * 4 * t * ( 1 - t );
					if ( s ) pts.push( px, py, pz, x, yy, z );
					px = x; py = yy; pz = z;

				}

			}

		} );
		const g = new BufferGeometry();
		g.setAttribute( 'position', new BufferAttribute( new Float32Array( pts ), 3 ) );
		// one pixel wide lines get too heavy far away, so they fade out instead of taking part in the fog
		const wire = new LineBasicNodeMaterial( { name: 'wires', color: 0x0b0b0d, transparent: true, fog: false, depthWrite: false } );
		wire.opacityNode = smoothstep( 170, 25, positionWorld.sub( cameraPosition ).length() ).mul( 0.85 );
		const lines = new LineSegments( g, wire );
		lines.name = 'wires';
		this.group.add( lines );

	}

	/** Distance culling of whole chunks around the camera (three.js does the frustum part). */
	cull( x, z, drawDistance ) {

		const max = drawDistance + CHUNK * 0.75;
		for ( let i = 0; i < this.chunks.length; i ++ ) { const c = this.chunks[ i ], dx = c.x - x, dz = c.z - z; c.group.visible = dx * dx + dz * dz < max * max; }

	}

	update( dt ) { this.landmarks.update( dt ); }

}

const clampI = ( v ) => Math.min( N - 1, Math.max( 0, Math.floor( v ) ) );

function quadUv( mb, p, uv ) {

	const n = mb.uvs.length;
	mb.quad( ...p );
	uv.forEach( ( [ u, v ], k ) => { mb.uvs[ n + k * 2 ] = u; mb.uvs[ n + k * 2 + 1 ] = v; } );

}
