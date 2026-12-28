import { FIXED_DT } from './config.js';

/**
 * window.__game = game context, window.__game.debug = helpers for headless tests and screenshots.
 * Named viewpoints: { eye, target, hour } or a function of the game returning the same.
 */
const VIEWPOINTS = {
	aerial: { eye: [ 60, 520, 760 ], target: [ 0, 0, 40 ] },
	topdown: { eye: [ 0, 1150, 1 ], target: [ 0, 0, 0 ] },
	skyline: { eye: [ - 330, 46, 330 ], target: [ 0, 80, 0 ] },
	tower: { eye: [ 58, 5, 62 ], target: [ 0, 70, 0 ] },
	avenue: { eye: [ 66.5, 1.9, 205 ], target: [ 72, 14, 0 ] },
	edge: { eye: [ 548, 7, 235 ], target: [ 620, 2, 180 ] },
	edgeHigh: { eye: [ 470, 60, 470 ], target: [ 640, 0, 640 ] },
	lake: { eye: [ 285, 9, - 165 ], target: [ 330, 2, - 330 ] },
	harbor: { eye: [ 330, 30, 545 ], target: [ 470, 4, 455 ] },
	alley: ( g ) => { const a = g.world.city.net.alleys.find( ( q ) => q.x0 === q.x1 && Math.hypot( q.x0 + 300, q.z0 + 300 ) < 260 ) ?? g.world.city.net.alleys[ 0 ]; return { eye: [ a.x0 + 0.3, 1.7, a.z0 - 1 ], target: [ a.x0, 3.2, a.z0 + 30 ] }; },
	street: ( g ) => { const s = g.world.city.poisOf( 'spawn' )[ 0 ]; return { eye: [ s.x + Math.sin( s.heading ) * 1, 1.75, s.z + Math.cos( s.heading ) * 1 - 6 ], target: [ s.x + Math.sin( s.heading ) * 6, 3.4, s.z + 40 ] }; },
	residential: { eye: [ - 453, 2.2, 262 ], target: [ - 455, 6, 330 ] }
};

export function installDebug( game ) {

	const debug = {

		viewpoints: Object.keys( VIEWPOINTS ),

		/** Resolves when the title screen is up. */
		async ready() { while ( game.state === 'boot' || game.state === 'loading' ) await new Promise( ( r ) => setTimeout( r, 50 ) ); return game.state; },

		/** opts: { x, z, heading, hour }. Switches to manual stepping unless opts.manual === false. */
		startNewGame( opts = {} ) { game.manual = opts.manual !== false; game.newGame( opts ); debug.step( FIXED_DT ); },

		/** Runs the simulation for `seconds` in fixed steps, independent of the frame rate. */
		step( seconds ) {

			const n = Math.max( 1, Math.round( seconds / FIXED_DT ) );
			for ( let k = 0; k < n; k ++ ) { game.input.sample(); game.fixedStep(); game._alpha = 1; game.variableUpdate( FIXED_DT ); }
			return game.time;

		},

		teleport( x, z, heading ) {

			const v = game.player.vehicle;
			if ( v ) { v.teleport( x, z, heading ); game.camera.snap( v.heading ); } else game.player.spawn( x, z, heading ?? game.player.heading, 'teleport' );
			debug.step( FIXED_DT );

		},

		setTimeOfDay( h ) { game.world.env.setTimeOfDay( h ); },
		setQuality( name ) { game.setQuality( name ); },
		setWeather( type, seconds = 0.1 ) { game.world.env.setWeather( type, seconds ); },
		spawnVehicle( defId, x, z, heading = 0, opts ) { const v = game.entities.spawnVehicle( defId, { x, z }, heading, opts ); game.physics.rebuildDynamic(); return v.id; },
		spawnCharacter( kind, x, z, heading = 0, opts ) { const c = game.entities.spawnCharacter( kind, { x, z }, heading, opts ); game.physics.rebuildDynamic(); return c.id; },

		/** Seats the player in the closest vehicle at once. Returns its definition id or null. */
		enterNearestVehicle( maxDistance = 200 ) {

			const c = game.player.character;
			let best = null, bd = maxDistance;
			for ( const v of game.entities.vehicles ) { const d = Math.hypot( v.x - c.x, v.z - c.z ); if ( d < bd && ! v.destroyed && ! v.driver ) { bd = d; best = v; } }
			if ( ! best || ! c.enterVehicle( best, 0 ) ) return null;
			best.owner = 'player'; best.controller = null; game.camera.snap( best.heading );
			debug.step( FIXED_DT );
			return best.def.id;

		},

		/** { forward: true, sprint: true, moveX: 0.5 ... } see Input.inject; null releases everything. */
		setInput( state ) { game.input.inject( state ); },

		player() { const p = game.player; return { x: p.x, z: p.z, heading: p.heading, speed: p.speed, mode: p.mode, vehicle: p.vehicle?.def.id ?? null, health: p.character?.health ?? 0 }; },

		/** Freezes the camera at a named viewpoint (or { eye, target }); null gives it back to the player. */
		view( name ) {

			let v = typeof name === 'string' ? VIEWPOINTS[ name ] : name;
			if ( typeof v === 'function' ) v = v( game );
			game.camera.override = v ?? null;
			if ( ! v ) return;
			const cam = game.render.camera;
			cam.position.set( ...v.eye ); cam.fov = v.fov ?? 60; cam.updateProjectionMatrix();
			cam.lookAt( ...v.target ); cam.updateMatrixWorld();
			debug.refresh();

		},

		/** Re-runs the per-frame visuals without advancing time. The focus follows the frozen camera, if any. */
		refresh() {

			game.manual = true;
			for ( const v of game.entities.vehicles ) v.syncRender( 1 );
			game.visuals.begin();
			for ( const c of game.entities.characters ) { c.syncRender( 1 ); c.updateVisual( 0, game.render.camera, game.quality.characterDistance ); }
			const o = game.camera.override;
			if ( o ) { const t = o.target, e = o.eye, d = Math.hypot( t[ 0 ] - e[ 0 ], t[ 2 ] - e[ 2 ] ) || 1, k = Math.min( 1, 40 / d ); game.view.x = e[ 0 ] + ( t[ 0 ] - e[ 0 ] ) * k; game.view.z = e[ 2 ] + ( t[ 2 ] - e[ 2 ] ) * k; game.view.y = 0; }
			game.world.update( 0, game.view );
			game.vehicleRenderer.update( game.entities.vehicles, game.render.camera );

		},

		/** Resolves after `n` more frames were drawn. */
		async frames( n = 2 ) { const end = game.frame + n; while ( game.frame < end ) await new Promise( ( r ) => setTimeout( r, 10 ) ); },

		stats() {

			const s = game.render.stats, m = game.render.renderer.info.memory;
			return { backend: game.render.backendName, quality: game.qualityName, drawCalls: s.drawCalls, triangles: s.triangles, geometries: m.geometries, textures: m.textures,
				vehicles: game.entities.vehicles.length, characters: game.entities.characters.length, looseProps: game.physics.loose.list.length, colliders: game.physics.statics.count,
				frameMs: Math.round( s.frameMs * 10 ) / 10, fps: Math.round( game.fps * 10 ) / 10, simTime: Math.round( game.time * 100 ) / 100, hour: game.world.env.clock() };

		}

	};

	game.debug = debug;
	window.__game = game;

}
