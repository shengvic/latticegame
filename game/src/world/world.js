import { City } from './city.js';
import { CityMesh } from './city-mesh.js';
import { PropRenderer } from './prop-renderer.js';
import { Environment } from './environment.js';
import { U } from './tsl/common.js';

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
		this.mesh = new CityMesh( this.game, this.city );
		scene.add( this.mesh.group );
		this.props = new PropRenderer( this.game, this.city, this.mesh.materials.detail );
		scene.add( this.props.group );

	}

	fixedUpdate( dt ) {

		this.city.time += dt;
		this.env.fixedUpdate( dt );

	}

	/** @param view {x,y,z} focus point (player) */
	update( dt, view ) {

		U.time.value += dt;
		this.env.update( view );
		const cam = this.game.render.camera.position;
		this.mesh.cull( cam.x, cam.z, this.game.quality.drawDistance );
		this.mesh.update( dt );
		this.props.update( cam );

	}

	reset() { this.city.time = 0; this.env.reset(); }

}
