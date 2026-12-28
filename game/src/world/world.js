import { BufferAttribute, BufferGeometry, FrontSide, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { City } from './city.js';
import { CityMesh } from './city-mesh.js';
import { PropRenderer } from './prop-renderer.js';
import { Environment } from './environment.js';
import { U } from './tsl/common.js';
import { freeze, SHADOW_LAYER } from '../core/culling.js';

/**
 * The buildings of a chunk are one mesh per facade material, but in the shadow map they all look the same: one mesh with only
 * positions, seen by the sun alone, casts for all of them. `detail` stays by itself, the lowest preset leaves its shadow out.
 */
function mergeCasters( group ) {

	const casters = group.children.filter( ( m ) => m.isMesh && m.castShadow && m.name !== 'detail' && m.material.side === FrontSide );
	if ( casters.length < 2 ) return;
	let points = 0, corners = 0;
	for ( const { geometry: g } of casters ) { points += g.attributes.position.count; corners += g.index.count; }
	const position = new Float32Array( points * 3 ), index = new Uint32Array( corners );
	let p = 0, i = 0;
	for ( const mesh of casters ) {

		const { attributes, index: from } = mesh.geometry;
		position.set( attributes.position.array, p * 3 );
		for ( let k = 0; k < from.count; k ++ ) index[ i ++ ] = from.array[ k ] + p;
		p += attributes.position.count;
		mesh.castShadow = false;

	}

	const g = new BufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( position, 3 ) ); g.setIndex( new BufferAttribute( index, 1 ) );
	const mesh = new Mesh( g, casterMaterial );
	mesh.name = 'city_shadow'; mesh.castShadow = true; mesh.matrixAutoUpdate = false;
	mesh.layers.set( SHADOW_LAYER );
	group.add( mesh );

}

const casterMaterial = new MeshBasicNodeMaterial( { name: 'city_shadow' } );

/**
 * World facade: `city` (data + queries), `mesh` (static geometry), `props` (instanced furniture), `env` (time, light, weather).
 * The physics colliders are built from `city` by physics/static-world.js.
 */
export class World {

	constructor( game ) {

		this.game = game;
		this.city = new City();

	}

	/** Builds everything visual. Split from the constructor so the loading screen can report progress. */
	build( scene ) {

		this.env = new Environment( this.game, scene );
		this.env.dome.renderOrder = 10; // after everything opaque: in a street most of the sky is hidden, and its shader is not cheap
		this.mesh = new CityMesh( this.game, this.city );
		scene.add( this.mesh.group );
		this.props = new PropRenderer( this.game, this.city, this.mesh.materials.detail );
		scene.add( this.props.group );
		for ( const c of this.mesh.chunks ) mergeCasters( c.group );
		this.mesh.group.traverse( ( o ) => { o.static = ! o.matrixAutoUpdate; } ); // see core/static-refresh.js
		freeze( this.mesh.group, this.mesh.landmarks.group ); freeze( this.props.group );

	}

	fixedUpdate( dt ) {

		this.city.time += dt;
		this.env.fixedUpdate( dt );

	}

	/** @param view {x,y,z} focus point (player)  @param rawDt real seconds, for what eases while time is slow */
	update( dt, view, rawDt = dt ) {

		U.time.value += dt;
		this.env.update( view, rawDt );
		const cam = this.game.render.camera.position;
		this.mesh.cull( cam.x, cam.z, this.env.quality.drawDistance );
		this.mesh.update( dt );
		this.props.update( cam );

	}

	reset() { this.city.time = 0; this.env.reset(); }

}
