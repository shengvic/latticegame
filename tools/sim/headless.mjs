/**
 * The simulation without a browser: city, physics, vehicles, characters, player, camera rig, traffic and pedestrians run in plain
 * Node; drawing, sound, UI, missions and the pursuit are stand-ins. A minute of game time takes a second or two, so handling can be
 * measured and random situations played hundreds of times. Not a test of the real game: that is tools/smoke.mjs.
 *
 *   const sim = await createSim( { tree, seed: 1, hour: 17, quality: 'medium', ambient: true } );
 *   sim.input( { throttle: 1 } ); sim.step( 2 ); sim.game.player.vehicle.speed
 */
const HERE = new URL( '../../', import.meta.url ).pathname;

const deaf = () => {};
/** Answers every property with a function that does nothing: for systems nobody measures here. */
const mute = ( own = {} ) => new Proxy( own, { get: ( o, k ) => k in o ? o[ k ] : typeof k === 'string' ? deaf : undefined } );

globalThis.window ??= globalThis;
globalThis.HTMLInputElement ??= class {};
globalThis.Element ??= class {};
globalThis.matchMedia ??= () => ( { matches: false, addEventListener: deaf } );

/** @param {{ tree?: string, seed?: number, hour?: number, quality?: string, ambient?: boolean, wet?: number }} opts */
export async function createSim( { tree = HERE, seed = 1, hour = 12, quality = 'medium', ambient = false, wet = 0 } = {} ) {

	const src = ( tree.endsWith( '/' ) ? tree : tree + '/' ) + 'game/src/';
	const load = ( p ) => import( 'file://' + src + p );
	const [ THREE, { City }, { Physics }, { Entities }, { Player }, { CameraRig }, { EventBus }, { Input }, { RNG }, config, { createTraffic }, { createPedestrians } ] = await Promise.all( [
		import( 'three/webgpu' ), load( 'world/city.js' ), load( 'physics/physics.js' ), load( 'entities/registry.js' ), load( 'entities/player.js' ), load( 'entities/camera.js' ),
		load( 'core/events.js' ), load( 'core/input.js' ), load( 'core/rng.js' ), load( 'core/config.js' ), load( 'systems/traffic.js' ), load( 'systems/pedestrians.js' ) ] );

	const animator = () => ( { clips: { cower: [], sit: [] }, shot: null, base: null, speed: 1, setBase( n, s = 1 ) { this.base = n; this.speed = s; }, setUpper: deaf, update: deaf, reset() { this.shot = null; }, stopShot() { this.shot = null; }, has: () => true,
		oneShot( name, o ) { this.shot = { name }; o?.onDone?.(); } } );
	const visual = ( kind ) => ( { kind, root: new THREE.Group(), scale: 1, bones: {}, meshes: [], attached: [], animator: animator(), levels: [ [] ], distances: [], shadow: null, lod: 0 } );

	const camera = new THREE.PerspectiveCamera( config.CAMERA.fov, 16 / 9, config.CAMERA.near, 2600 );
	const game = {
		state: 'playing', events: new EventBus(), rng: new RNG( seed ), time: 0, timeScale: 1, manual: true, _alpha: 1,
		settings: { language: 'vi', sensitivity: 1, invertY: false, cameraShake: 1, reduceFlashing: true },
		qualityName: quality, quality: config.QUALITY[ quality ], view: { x: 0, y: 0, z: 0 }, profile: { stats: {} },
		i18n: { t: ( k ) => k, extend: deaf }, assets: { manifest: { models: {} }, getModel: () => null },
		render: { camera, scene: new THREE.Scene(), culler: { sync: deaf }, renderer: null },
		visuals: { acquire: visual, release( v ) { v.root.removeFromParent(); }, refine: () => true },
		systems: { combat: mute( { weapon: 'fists', hipFire: false } ), effects: mute(), trace: mute( { level: 0 } ), audio: mute() },
		debug: {}, setSetting: deaf
	};
	game.input = new Input( game );
	const city = new City(), env = { hour, night: hour > 18.5 || hour < 6 ? 1 : 0, weather: { wet, rain: wet, type: wet ? 'rain' : 'clear' } };
	game.world = { city, env };
	game.entities = new Entities( game );
	game.physics = new Physics( game );
	game.player = new Player( game );
	game.camera = new CameraRig( game );
	const traffic = game.systems.traffic = createTraffic( game ), peds = game.systems.pedestrians = createPedestrians( game );
	traffic.init(); peds.init();

	const DT = config.FIXED_DT, { entities, player, physics } = game;
	/** The order of Game.fixedStep(). */
	const fixedStep = () => {

		game.input.sample();
		game.time += DT; city.time += DT;
		player.fixedUpdate( DT );
		if ( sim.ambient ) { traffic.fixedUpdate( DT ); peds.fixedUpdate( DT ); }
		for ( let i = 0; i < entities.characters.length; i ++ ) if ( ! entities.characters[ i ].removed ) entities.characters[ i ].fixedUpdate( DT );
		entities.flush();
		physics.step( DT );
		for ( let i = 0; i < entities.vehicles.length; i ++ ) entities.vehicles[ i ].fixedUpdate( DT );
		for ( let i = 0; i < entities.characters.length; i ++ ) entities.characters[ i ].lateFixedUpdate( DT );
		entities.flush();
		game.input.endFixedStep();

	};

	const sim = {
		THREE, game, city, env, config, ambient, DT, fixedStep,
		/** One picture: interpolation and the camera. */
		frame( dt = DT, alpha = 1 ) {

			for ( const v of entities.vehicles ) v.syncRender( alpha );
			for ( const c of entities.characters ) c.syncRender( alpha );
			const r = player.vehicle ? player.vehicle.render : player.character.render;
			game.view.x = r.x; game.view.y = r.y; game.view.z = r.z;
			game.camera.update( dt );

		},
		/** @param each called after every step with the seconds since the start; return true to stop. Returns the seconds run. */
		step( seconds, each = null ) {

			const n = Math.max( 1, Math.round( seconds / DT ) );
			for ( let k = 1; k <= n; k ++ ) { fixedStep(); sim.frame(); if ( each && each( k * DT ) === true ) return k * DT; }
			return n * DT;

		},
		input( state ) { game.input.inject( state ); },
		newGame( { x, z, heading = 0 } = {} ) {

			entities.clear(); player.reset(); game.time = 0; physics.reset(); game.camera.reset(); game.input.inject( null ); traffic.reset(); peds.reset();
			const s = city.poisOf( 'spawn' )[ 0 ];
			player.spawn( x ?? s.x, z ?? s.z, heading, 'new' );
			physics.rebuildDynamic();
			game.events.emit( 'game:new', { opts: {} } );
			sim.step( DT );

		},
		/** Seats the player in a fresh vehicle; the old one is taken away. */
		drive( id, x, z, heading ) {

			const c = player.character, old = player.vehicle;
			if ( old ) { c.leaveVehicle( old.x, old.z ); entities.remove( old ); entities.flush(); }
			const v = entities.spawnVehicle( id, { x, z }, heading, { owner: 'player' } );
			physics.rebuildDynamic();
			c.enterVehicle( v, 0 ); player.mode = 'driving'; game.camera.snap( heading );
			sim.step( DT );
			return v;

		}
	};
	sim.newGame();
	return sim;

}
