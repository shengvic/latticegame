import { restartOnWebGL } from './backend.js';
import { FIXED_DT, MAX_SUBSTEPS, QUALITY } from './config.js';
import { EventBus } from './events.js';
import { Input } from './input.js';
import { SaveStore, DEFAULT_SETTINGS } from './save.js';
import { Assets } from './assets.js';
import { RenderCore } from './render.js';
import { RNG } from './rng.js';
import { World } from '../world/world.js';
import { Physics } from '../physics/physics.js';
import { Entities } from '../entities/registry.js';
import { CharacterVisuals } from '../entities/character-visual.js';
import { VehicleRenderer } from '../entities/vehicle-renderer.js';
import { Player } from '../entities/player.js';
import { CameraRig } from '../entities/camera.js';
import { createSystems, SYSTEM_ORDER } from '../systems/index.js';
import { rehearse } from '../systems/ambient-rehearsal.js';
import { createI18n } from '../ui/i18n.js';

/** Allowed state transitions of the game. */
const STATES = [ 'boot', 'loading', 'menu', 'playing', 'paused' ];

/**
 * The game context. Every module receives this object and reads what it needs from it:
 *
 *   state, time, timeScale, paused     quality, qualityName, settings, save, profile
 *   events, input, assets, render, rng, i18n
 *   world (city data, env), physics, entities, visuals, vehicleRenderer, player, camera
 *   systems.<name>                     view {x,y,z} = simulation focus point
 */
export class Game {

	/** restored: what snapshot() returned before the host reloaded the page. onLost( text ): the graphics device is gone for good. */
	constructor( { canvas, ui, quality = null, webgl2 = false, restored = null, onLost = () => {} } ) {

		this.canvas = canvas;
		/** Root element for all HUD / menu DOM. */
		this.ui = ui;
		this.state = 'boot';
		this.events = new EventBus();
		this.save = new SaveStore();
		/** True when a game was running at the moment the host reloaded the page: the title screen says so. */
		this.interrupted = this.save.restore( restored?.save ) && restored.playing === true;
		this.settings = { ...DEFAULT_SETTINGS, ...( this.save.get( 'settings' ) ?? {} ) };
		this.qualityName = QUALITY[ quality ] ? quality : QUALITY[ this.settings.quality ] ? this.settings.quality : 'high';
		this.quality = QUALITY[ this.qualityName ];
		/** Settings value 'auto': core/auto-quality.js picks and adjusts the preset. A preset in the URL switches it off. */
		this.autoQuality = ! QUALITY[ quality ] && ! QUALITY[ this.settings.quality ];
		/** WebGL2 even where WebGPU exists: asked for by the link or by the setting, both read once at the start. */
		this.wantWebGL = webgl2 || this.settings.renderer === 'webgl2';
		this._onLost = onLost;
		/** Gameplay randomness (city generation has its own seed). */
		this.rng = new RNG( ( Date.now() ^ 0x5bd1e995 ) >>> 0 );

		/** Simulated seconds since the game started; stops while paused and slows with timeScale. */
		this.time = 0;
		/** Global slow motion, 1 = normal. */
		this.timeScale = 1;
		this.frame = 0;
		this.fps = 60;
		/** Persistent progress, owned by systems/economy.js and systems/missions.js. */
		this.profile = { cash: 0, shards: [], missions: {}, stats: {} };
		this.view = { x: 0, y: 0, z: 0 };

		this.i18n = createI18n( this );
		this.input = new Input( this );
		this.assets = new Assets( this );
		this.render = new RenderCore( this );
		this.world = null; this.physics = null; this.entities = null; this.player = null; this.camera = null;
		this.systems = {};

		/** Tests set this to true and advance with debug.step(); rAF then only draws. */
		this.manual = false;
		this._acc = 0;
		this._last = 0;
		this._alpha = 1;

	}

	/** Boot sequence; reports through 'loading:progress'. */
	async init() {

		const progress = async ( value, key ) => { this.events.emit( 'loading:progress', { value, label: this.i18n.t( key ) } ); await nextFrame(); };
		this.systems = createSystems( this );
		this.systems.menus.init(); // the loading screen lives there, so it starts before the rest
		this.setState( 'loading' );

		await progress( 0.02, 'load.engine' );
		if ( this.autoQuality ) await this.render.detectQuality();
		await this.render.init( this.canvas );
		this.input.attach( this.canvas );

		await progress( 0.08, 'load.assets' );
		await this.assets.loadManifest();
		await this.assets.preload( ( v ) => this.events.emit( 'loading:progress', { value: 0.08 + v * 0.5, label: this.i18n.t( 'load.assets' ) } ) );

		await progress( 0.6, 'load.city' );
		this.world = new World( this );
		this.world.build( this.render.scene );
		await progress( 0.72, 'load.physics' );
		this.entities = new Entities( this );
		this.physics = new Physics( this );
		this.visuals = new CharacterVisuals( this );
		this.vehicleRenderer = new VehicleRenderer( this );
		this.render.scene.add( this.vehicleRenderer.group );
		this.player = new Player( this );
		this.camera = new CameraRig( this );
		for ( const name of SYSTEM_ORDER ) if ( name !== 'menus' ) this.systems[ name ].init();
		// First draw compiles most pipelines behind the loading screen.
		await progress( 0.8, 'load.shaders' );
		this._menuView();
		this.world.update( 0, this.view );
		await this.render.warmUpAll( ( v ) => this.events.emit( 'loading:progress', { value: 0.8 + v * 0.2, label: this.i18n.t( 'load.shaders' ) } ), () => {

			const { state } = this.rng; // how many steps it plays depends on the machine
			this.rehearsal = rehearse( this ); // the first seconds of a game should not be the ones in which its code gets compiled
			this.rng.state = state;
			this._menuView();
			this.world.update( 0, this.view );

		} );
		await progress( 1, 'load.ready' );
		this.setState( 'menu' );
		this._last = performance.now();
		this.render.renderer.setAnimationLoop( ( t ) => this._tick( t ) );

	}

	/**
	 * The graphics device is gone and three.js draws nothing any more. WebGPU that gives up before the game has really
	 * started (loading, first second of the title screen) gets one new start on WebGL2; later the progress is saved and the player told.
	 */
	graphicsLost() {

		if ( this._lost ) return;
		this._lost = true;
		const tell = () => this._onLost( this.i18n.t( 'gpu.lost' ) );
		const playing = this.state === 'playing' || this.state === 'paused';
		if ( ! playing && this.frame < 60 && this.render.renderer.backend.isWebGPUBackend && restartOnWebGL() ) { setTimeout( tell, 8000 ); return; } // still here: the reload was refused
		if ( playing ) try { this.systems.economy.saveGame(); } catch { /* the last save has to do */ }
		if ( this.state === 'playing' ) this.pause();
		tell();

	}

	/**
	 * Plain JSON for the host's hot reload: the stored keys, with the save slot as an autosave would write it right now
	 * when a game is running. Cheap; main.js catches whatever could still go wrong.
	 */
	snapshot() {

		const playing = this.state === 'playing' || this.state === 'paused', save = this.save.snapshot();
		if ( playing ) try { const slot = this.systems.economy.serialize(); if ( slot ) save.data.slot1 = slot; } catch { /* the last save has to do */ }
		save.data.settings = this.settings;
		return JSON.parse( JSON.stringify( { v: 1, playing: playing || this.interrupted, save } ) );

	}

	setState( to ) {

		if ( ! STATES.includes( to ) || to === this.state ) return;
		const from = this.state;
		this.state = to;
		if ( to !== 'playing' ) this.input.releaseLock(); else this.interrupted = false;
		this.events.emit( 'state:change', { from, to } );

	}

	get paused() { return this.state !== 'playing'; }

	/** opts: { x, z, heading, hour, keepProfile }. Resets everything and starts playing. */
	newGame( opts = {} ) {

		this.entities.clear();
		this.player.reset();
		this.time = 0; this.timeScale = 1; this._acc = 0;
		this.world.reset(); this.physics.reset(); this.camera.reset();
		this.input.inject( null );
		if ( ! opts.keepProfile ) this.profile = { cash: 0, shards: [], missions: {}, stats: {} };
		for ( const name of SYSTEM_ORDER ) this.systems[ name ].reset();
		if ( opts.hour !== undefined ) this.world.env.setTimeOfDay( opts.hour );

		const s = this.world.city.poisOf( 'spawn' )[ 0 ];
		const x = opts.x ?? s.x, z = opts.z ?? s.z, h = opts.heading ?? s.heading - Math.PI / 2; // look along the street
		this.player.spawn( x, z, h, 'new' );
		this._starterVehicles( x, z );
		this.physics.rebuildDynamic();
		this.setState( 'playing' );
		this.events.emit( 'game:new', { opts } );

	}

	/** One of each vehicle parked close to the start. */
	_starterVehicles( x, z ) {

		const want = { scooter: [ 'veh_scooter' ], car: [ 'veh_hatch', 'veh_sport', 'veh_taxi', 'veh_van', 'veh_patrol' ] };
		const spots = this.world.city.parking.filter( ( p ) => Math.hypot( p.x - x, p.z - z ) < 120 ).sort( ( a, b ) => Math.hypot( a.x - x, a.z - z ) - Math.hypot( b.x - x, b.z - z ) );
		for ( const p of spots ) {

			const id = want[ p.size ].shift();
			if ( id && this.physics.isFree( p.x, p.z, 1 ) ) { this.entities.spawnVehicle( id, p, p.heading, { owner: 'parked' } ); this.physics.rebuildDynamic(); }
			if ( ! want.car.length && ! want.scooter.length ) break;

		}

	}

	pause() { if ( this.state === 'playing' ) this.setState( 'paused' ); }
	resume() { if ( this.state === 'paused' ) { this._last = performance.now(); this.setState( 'playing' ); } }
	quitToMenu() { if ( this.state === 'paused' || this.state === 'playing' ) { this.setState( 'menu' ); this._menuView(); } }

	/** The player's choice: a preset (switches the automatic off) or 'auto'. */
	setQuality( name ) {

		if ( name !== 'auto' && ! QUALITY[ name ] ) return;
		this.setSetting( 'quality', name );
		const { auto } = this.render;
		auto.enabled = name === 'auto';
		this.render.resolutionScale = 1;
		if ( name === 'auto' ) auto.begin( this.qualityName );
		this.applyQuality( name === 'auto' ? this.qualityName : name );
		this.render.switchOff();

	}

	/** While playing the picture follows when its shaders are ready, see variableUpdate(). Does not touch the setting. */
	applyQuality( name ) {

		this.qualityName = name; this.quality = QUALITY[ name ];
		if ( this.render.renderer ) this.render.applyQuality( this.quality );
		this.events.emit( 'quality:change', { name, preset: this.quality } );

	}

	setSetting( key, value ) {

		this.settings[ key ] = value;
		this.save.set( 'settings', this.settings );
		this.events.emit( 'settings:change', { key, value } );

	}

	// ---- loop ------------------------------------------------------------------------------------------------

	_tick( now ) {

		const raw = Math.min( 0.25, Math.max( 0, ( now - this._last ) / 1000 ) );
		this._last = now;
		if ( raw > 0 ) this.fps += ( 1 / raw - this.fps ) * 0.05;
		this.render.stats.frameMs = raw * 1000;

		if ( ! this.manual ) {

			if ( this.state === 'playing' ) {

				this._acc += raw * this.timeScale;
				let n = 0;
				if ( this._acc >= FIXED_DT ) this.input.sample();
				while ( this._acc >= FIXED_DT && n < MAX_SUBSTEPS ) { this.fixedStep(); this._acc -= FIXED_DT; n ++; }
				if ( n === MAX_SUBSTEPS ) this._acc = Math.min( this._acc, FIXED_DT ); // drop time instead of spiralling
				this._alpha = Math.min( 1, this._acc / FIXED_DT );

			}

			this.variableUpdate( this.state === 'playing' ? raw * this.timeScale : 0, raw );

		}

		this.render.render();
		this.frame ++;

	}

	/** Advances the simulation by exactly FIXED_DT. Order documented in docs/ARCHITECTURE.md. */
	fixedStep() {

		const dt = FIXED_DT, { systems, entities } = this;
		this.time += dt;
		this.world.fixedUpdate( dt );
		this.player.fixedUpdate( dt );
		for ( let i = 0; i < SYSTEM_ORDER.length; i ++ ) systems[ SYSTEM_ORDER[ i ] ].fixedUpdate?.( dt );
		const { characters, vehicles } = entities;
		for ( let i = 0; i < characters.length; i ++ ) if ( ! characters[ i ].removed ) characters[ i ].fixedUpdate( dt );
		entities.flush();
		this.physics.step( dt );
		for ( let i = 0; i < vehicles.length; i ++ ) vehicles[ i ].fixedUpdate( dt );
		for ( let i = 0; i < characters.length; i ++ ) characters[ i ].lateFixedUpdate( dt );
		entities.flush();
		this.input.endFixedStep();

	}

	/**
	 * Per rendered frame: interpolation, camera, visuals, systems.
	 * After a change of quality the old picture stays until the new one is ready (core/render.js). As long as it does, the frame is put
	 * together with the preset on the screen; everywhere else `quality` is what was chosen.
	 * @param dt scaled game seconds (0 while paused), rawDt real seconds
	 */
	variableUpdate( dt, rawDt = dt ) {

		const { render, quality, qualityName } = this;
		render.takeOver();
		if ( render.shown === null || render.shown === quality ) { this._updateFrame( dt, rawDt ); return; }
		this.quality = render.shown; this.qualityName = render.shownName;
		try { this._updateFrame( dt, rawDt ); } finally { this.quality = quality; this.qualityName = qualityName; }

	}

	_updateFrame( dt, rawDt ) {

		const { entities, player, render, systems } = this;
		const { vehicles, characters } = entities;
		for ( let i = 0; i < vehicles.length; i ++ ) vehicles[ i ].syncRender( this._alpha );
		for ( let i = 0; i < characters.length; i ++ ) characters[ i ].syncRender( this._alpha );

		if ( player.character && this.state !== 'menu' ) {

			const r = player.vehicle ? player.vehicle.render : player.character.render;
			this.view.x = r.x; this.view.y = r.y; this.view.z = r.z;
			this.camera.update( this.state === 'playing' ? rawDt : 0 );

		} else if ( this.state === 'menu' && ! this.manual ) this._menuView( rawDt );

		this.visuals.begin();
		for ( let i = 0; i < characters.length; i ++ ) characters[ i ].updateVisual( dt, render.camera, this.quality.characterDistance );
		this._headlight();
		this.world.update( dt, this.view, rawDt );
		this.vehicleRenderer.update( vehicles, render.camera );
		for ( let i = 0; i < SYSTEM_ORDER.length; i ++ ) systems[ SYSTEM_ORDER[ i ] ].update( dt, rawDt );

	}

	/** The one real headlight: follows the player's vehicle. */
	_headlight() {

		const v = this.player.vehicle, l = this.render.headlight;
		if ( ! v || ! v.lights ) { l.intensity = 0; return; }
		const r = v.render, s = Math.sin( r.heading ), c = Math.cos( r.heading ), { head } = this.vehicleRenderer.lamps( v.def ), z = head.z;
		l.position.set( r.x + s * z, r.y + head.y + 0.25, r.z + c * z );
		l.target.position.set( r.x + s * ( z + 14 ), r.y + 0.1, r.z + c * ( z + 14 ) );
		l.target.updateMatrixWorld();
		l.intensity = 2.2 * this.world.env.night;

	}

	/** Slow orbit around the Core Tower behind the title screen. */
	_menuView( dt = 0 ) {

		this._menuAngle = ( this._menuAngle ?? 3.75 ) + dt * 0.012;
		const a = this._menuAngle, cam = this.render.camera;
		cam.position.set( Math.sin( a ) * 300, 62, Math.cos( a ) * 300 );
		cam.lookAt( 0, 78, 0 );
		cam.updateMatrixWorld();
		this.view.x = Math.sin( a ) * 250; this.view.z = Math.cos( a ) * 250; this.view.y = 0;

	}

}

const nextFrame = () => new Promise( ( r ) => { let done = false; const f = () => { if ( ! done ) { done = true; r(); } }; requestAnimationFrame( f ); setTimeout( f, 60 ); } );
