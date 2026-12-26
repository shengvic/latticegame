import { WebGPURenderer, Scene, PerspectiveCamera, ACESFilmicToneMapping, SRGBColorSpace, PCFShadowMap, SpotLight, PointLight } from 'three/webgpu';
import { QUALITY, CAMERA } from './config.js';
import { ViewCuller } from './culling.js';
import { AutoQuality, guessPreset, readMachine } from './auto-quality.js';
import { hasAdapter, rememberWebGL, sessionWebGL } from './backend.js';

/**
 * Owns the renderer, scene and main camera.
 *
 * Post-processing hook: `setPipeline(obj)` where obj has `render()` and optional `setSize(w,h)` /
 * `dispose()`. While no pipeline is set the scene is rendered directly. fx/postfx.js uses it.
 */
export class RenderCore {

	constructor( game ) {

		this.game = game;
		this.scene = new Scene();
		this.camera = new PerspectiveCamera( CAMERA.fov, 1, CAMERA.near, 2600 );
		this.camera.position.set( 0, 40, 120 );
		this.renderer = null;
		this.pipeline = null;
		this.width = 1; this.height = 1;
		this.baseExposure = 1;
		/** Extra exposure multiplier for FX (flash, overclock...). */
		this.exposureScale = 1;
		this.stats = { drawCalls: 0, triangles: 0, frameMs: 16 };
		/** Shared visibility tests for everything that is instanced or has detail levels. */
		this.culler = new ViewCuller( game );
		/** Multiplies the pixel ratio of the preset; automatic quality lowers it before it lowers the preset. */
		this.resolutionScale = 1;
		/** Automatic quality, on while the setting `quality` is 'auto'. */
		this.auto = new AutoQuality( ( preset, scale ) => {

			this.resolutionScale = scale;
			if ( preset !== game.qualityName ) game.applyQuality( preset ); else this.resize();

		} );
		this._warm = [];
		this._lastFrame = 0;

	}

	/** Picks the starting preset from the hardware. Runs before anything reads the preset. */
	async detectQuality() {

		const machine = this.machine = await readMachine(), name = guessPreset( machine );
		this.auto.begin( name );
		this.auto.enabled = true;
		this.game.applyQuality( name );

	}

	async init( canvas ) {

		const preset = this.game.quality;
		const create = ( target, forceWebGL ) => new WebGPURenderer( { canvas: target, antialias: preset.antialias, alpha: false, powerPreference: 'high-performance', forceWebGL } );
		const force = this.game.wantWebGL || sessionWebGL();
		let renderer = create( canvas, force );
		try { await renderer.init(); } catch ( err ) {

			// three.js tries WebGL2 by itself, but not on a canvas that already belongs to WebGPU: once more with a new one
			if ( force ) throw err;
			console.warn( '[render] starting again on WebGL2:', err?.message ?? err );
			const fresh = canvas.cloneNode();
			canvas.replaceWith( fresh );
			this.game.canvas = canvas = fresh;
			renderer = create( canvas, true );
			await renderer.init();

		}

		this.renderer = renderer;
		const lost = renderer.onDeviceLost;
		renderer.onDeviceLost = ( info ) => { lost.call( renderer, info ); this.game.graphicsLost(); };
		renderer.outputColorSpace = SRGBColorSpace;
		renderer.toneMapping = ACESFilmicToneMapping;
		renderer.shadowMap.enabled = preset.shadows;
		renderer.shadowMap.type = PCFShadowMap;
		renderer.info.autoReset = false; // a frame has several passes; reset once per frame
		this.backendName = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
		/** WebGPU is there but did not work, now or earlier in this session. */
		this.webgpuFailed = this.backendName === 'webgl2' && ! this.game.wantWebGL && ( force || await hasAdapter() );
		if ( this.webgpuFailed ) rememberWebGL();

		// Fixed light set: adding/removing lights later would recompile every lit material.
		const spot = this.headlight = new SpotLight( 0xfff0d0, 0, 60, 0.5, 0.65, 1.4 );
		spot.position.set( 0, - 50, 0 );
		this.scene.add( spot, spot.target );
		/** Pool of point lights for FX (muzzle flashes, explosions). Set intensity/position; 0 = off. */
		this.fxLights = [];
		for ( let i = 0; i < preset.extraLights; i ++ ) {

			const l = new PointLight( 0xffffff, 0, 30, 1.8 );
			l.position.set( 0, - 50, 0 );
			this.fxLights.push( l );
			this.scene.add( l );

		}

		this._observer = new ResizeObserver( () => this.resize() );
		this._observer.observe( canvas.parentElement );
		this.resize();

	}

	/** @param {object|null} pipeline see class doc */
	setPipeline( pipeline ) {

		if ( this.pipeline && this.pipeline !== pipeline ) this.pipeline.dispose?.();
		this.pipeline = pipeline;
		this.pipeline?.setSize?.( this.width, this.height );

	}

	applyQuality( preset ) {

		this.renderer.shadowMap.enabled = preset.shadows;
		const shadow = this.game.world?.env?.sun.shadow;
		if ( shadow ) { // the shadow map is resized by three.js on its next update

			const cam = shadow.camera, r = preset.shadowRange;
			shadow.mapSize.set( preset.shadowSize, preset.shadowSize );
			cam.left = cam.bottom = - r; cam.right = cam.top = r; cam.updateProjectionMatrix();
			shadow.normalBias = 0.015 + r / preset.shadowSize * 0.6;
			this._cityShadows( preset );

		}

		this.resize();

	}

	resize() {

		const el = this.renderer.domElement.parentElement;
		const w = Math.max( 1, el.clientWidth ), h = Math.max( 1, el.clientHeight );
		this.width = w; this.height = h;
		this.renderer.setPixelRatio( Math.min( window.devicePixelRatio || 1, this.game.quality.pixelRatio ) * this.resolutionScale );
		this.renderer.setSize( w, h, false );
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.pipeline?.setSize?.( w, h );

	}

	/** Balconies, awnings and window boxes are a large part of the shadow pass; the lowest preset keeps only the building shells. */
	_cityShadows( preset ) { for ( const c of this.game.world.mesh.chunks ) for ( const m of c.group.children ) if ( m.name === 'detail' ) m.castShadow = preset.detailShadows; }

	/**
	 * Draws the given meshes once, invisibly, so their shaders and textures are ready before they are needed.
	 * One mesh per frame; `root` (a detached parent, e.g. a character) is added to the scene for that frame.
	 */
	warmUp( meshes, root = null ) { for ( const mesh of meshes ) this._warm.push( { mesh, root } ); }

	/** Loading screen: compiles the scene plus one of everything that may appear later. */
	async warmUpAll() {

		const g = this.game, list = [ ...g.world.props.group.children, ...g.vehicleRenderer.group.children ].filter( ( o ) => o.isInstancedMesh );
		this._cityShadows( g.quality );
		const undo = list.map( reveal ), people = g.visuals.warmUpSet();
		for ( const v of people ) { v.root.position.set( 0, - 500, 0 ); this.scene.add( v.root ); for ( const m of v.meshes ) m.visible = true; }
		try {

			// with post-processing the scene is drawn into another target, only a real frame builds the right pipelines
			if ( this.pipeline?.compileAsync ) await this.pipeline.compileAsync(); else if ( ! this.pipeline ) await this.renderer.compileAsync( this.scene, this.camera );
			this.render(); // shadow pass, textures and whatever is left

		} catch ( err ) { console.error( '[render] warm-up failed', err ); }

		for ( const f of undo ) f();
		for ( const v of people ) g.visuals.release( v );

	}

	/** Feeds the automatic quality with real frame times; only while the game itself is running. */
	_measure() {

		const g = this.game, now = g._last, ms = now - this._lastFrame;
		this._lastFrame = now;
		if ( ! this.auto.enabled ) return;
		if ( g.state !== 'playing' || g.manual || document.hidden ) { this.auto.restart(); return; }
		this.auto.frame( ms, performance.now() - now );

	}

	render() {

		const warm = this._warm.shift();
		if ( warm ) {

			const undo = reveal( warm.mesh ), { root } = warm, add = root && ! root.parent;
			if ( add ) { root.position.set( 0, - 500, 0 ); this.scene.add( root ); }
			this._draw(); undo();
			if ( add ) root.removeFromParent();

		} else this._draw();
		this._measure();

	}

	_draw() {

		const r = this.renderer;
		r.toneMappingExposure = this.baseExposure * this.exposureScale;
		r.info.reset();
		if ( this.pipeline ) this.pipeline.render(); else r.render( this.scene, this.camera );
		this.stats.drawCalls = r.info.render.drawCalls;
		this.stats.triangles = Math.round( r.info.render.triangles );

	}

}

/** Makes a mesh drawable for one frame (instances collapse to a point); returns the undo function. */
function reveal( mesh ) {

	const { visible, count } = mesh;
	mesh.visible = true;
	if ( mesh.isInstancedMesh ) mesh.count = Math.max( 1, count );
	return () => { mesh.visible = visible; if ( mesh.isInstancedMesh ) mesh.count = count; };

}

export const qualityPreset = ( name ) => QUALITY[ name ] ?? QUALITY.high;
