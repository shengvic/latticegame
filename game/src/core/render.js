import { WebGPURenderer, Scene, PerspectiveCamera, ACESFilmicToneMapping, SRGBColorSpace, PCFShadowMap, SpotLight, PointLight, Group } from 'three/webgpu';
import { upgradeMaterial, isLite } from '../world/tsl/common.js';
import { shareNodes } from './share-nodes.js';
import { QUALITY, CAMERA } from './config.js';
import { refreshStatics } from './static-refresh.js';
import { leanRenderer } from './lean.js';
import { ViewCuller } from './culling.js';
import { AutoQuality, SWITCHES, guessPreset, readMachine } from './auto-quality.js';
import { hasAdapter, rememberWebGL, sessionWebGL } from './backend.js';

/** Milliseconds per frame for writing the shaders of another preset while playing. */
const BUDGET = 10;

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
		this.scene.matrixAutoUpdate = false; // or three.js multiplies the matrix of every object again, moved or not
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
		this.auto = new AutoQuality( ( preset, scale, { off } ) => {

			const resized = scale !== this.resolutionScale;
			this.resolutionScale = scale;
			if ( preset !== game.qualityName ) game.applyQuality( preset ); else if ( resized ) this.resize();
			this.switchOff( off );

		}, ( preset ) => Math.min( window.devicePixelRatio || 1, QUALITY[ preset ].pixelRatio ) );
		let fight = - 100;
		const noise = () => { fight = game.time; };
		game.events.on( 'weapon:fire', noise ); game.events.on( 'explosion', noise );
		this.auto.busy = () => game.time - fight < 3 && game.time >= fight;
		this._warm = [];
		this._lastFrame = 0;
		/** What is drawn until the new pipeline is compiled: { pipeline }, see setPipeline(). */
		this._old = null;
		/** Programs that must not be thrown away yet, see _hold(). */
		this._held = null;
		/** The preset whose picture is on the screen: `game.quality` a moment later, see takeOver(). null while loading. */
		this.shown = null;
		this.shownName = null;
		/** `game.quality` is not on the screen yet. */
		this._pending = false;
		this._changed = false;
		this._off = [];
		/** What _walk() has done so far for the new picture. */
		this._plan = null;
		/** Shader programs that are being compiled while this is an array, see _walk(). */
		this._compiling = null;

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
		const create = ( target, forceWebGL ) => new WebGPURenderer( { canvas: target, antialias: preset.antialias && ! preset.postfx, alpha: false, powerPreference: 'high-performance', forceWebGL } );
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
		leanRenderer( renderer );
		this._collectPipelines();
		this._splitBuilds();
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
		const spot = this.headlight = new SpotLight( 0xfff0d0, 0, 50, 0.5, 0.65, 0 );
		spot.position.set( 0, - 50, 0 );
		this.scene.add( spot, spot.target );
		/** Pool of point lights for FX (muzzle flashes, explosions). Set intensity/position; 0 = off. Every lit pixel pays for them: low does not draw them, see Environment.build(). */
		this.fxLights = [];
		for ( let i = 0; i < Math.max( 2, preset.extraLights ); i ++ ) {

			const l = new PointLight( 0xffffff, 0, 30, 1.8 );
			l.position.set( 0, - 50, 0 );
			this.fxLights.push( l );
			this.scene.add( l );

		}

		this._observer = new ResizeObserver( () => this.resize() );
		this._observer.observe( canvas.parentElement );
		this.resize();

	}

	/**
	 * While playing, the new pipeline starts all its shader programs at once and the old one goes on drawing until they are ready,
	 * so a change of quality neither blocks a frame nor leaves one empty.
	 * @param {object|null} pipeline see class doc
	 */
	setPipeline( pipeline ) {

		if ( this.pipeline === pipeline ) return;
		// one that is still being compiled must not be disposed before that has ended
		if ( ! this._loaded ) this.pipeline?.dispose?.(); else if ( this._old ) this._old.unused.push( this.pipeline ); else this._old = { pipeline: this.pipeline, unused: [], compiling: 0 };
		this.pipeline = pipeline;
		this.pipeline?.setSize?.( this.width, this.height );
		this._fresh = true; // _draw() starts the compilation with the next frame

	}

	applyQuality( preset ) {

		this.renderer.shadowMap.enabled = preset.shadows;
		if ( this._loaded ) this._pending = true; else this._sizeShadow( preset );
		refreshStatics();
		this.resize();

	}

	/**
	 * Parts of the picture the automatic quality can do without, see LADDER; everything else comes back on. Together with a change of
	 * preset (call it after that) they wait for the new picture; only msaa is part of its pipeline and has to be known now.
	 */
	switchOff( off = [] ) {

		const { postfx, effects } = this.game.systems ?? {}, wait = this._pending;
		this._off = off;
		for ( const name of SWITCHES ) if ( name !== 'air' && ( name === 'msaa' || ! wait ) ) postfx?.toggle( name, ! off.includes( name ) );
		if ( effects?.air && ! wait ) effects.air.on = ! off.includes( 'air' );

	}

	resize() {

		const el = this.renderer.domElement.parentElement;
		const w = Math.max( 1, el.clientWidth ), h = Math.max( 1, el.clientHeight );
		this.width = w; this.height = h;
		// the old picture keeps its resolution until the new one takes over
		if ( ! this._pending ) this.renderer.setPixelRatio( Math.min( window.devicePixelRatio || 1, this.game.quality.pixelRatio ) * this.resolutionScale );
		this.renderer.setSize( w, h, false );
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.pipeline?.setSize?.( w, h ); this._old?.pipeline?.setSize?.( w, h );

	}

	_sizeShadow( preset ) {

		const shadow = this.game.world?.env?.sun.shadow;
		if ( ! shadow ) return; // the shadow map is resized by three.js on its next update
		const cam = shadow.camera, r = preset.shadowRange;
		shadow.mapSize.set( preset.shadowSize, preset.shadowSize );
		cam.left = cam.bottom = - r; cam.right = cam.top = r; cam.updateProjectionMatrix();
		shadow.normalBias = 0.015 + r / preset.shadowSize * 0.6;
		refreshStatics();

	}

	/** Balconies, awnings and window boxes are a large part of the shadow pass; the lowest preset keeps only the building shells. */
	_cityShadows( preset ) { for ( const c of this.game.world.mesh.chunks ) for ( const m of c.group.children ) if ( m.name === 'detail' ) m.castShadow = preset.detailShadows; }

	/**
	 * Draws the given meshes once, invisibly, so their shaders and textures are ready before they are needed.
	 * One mesh per frame; `root` (a detached parent, e.g. a character) is added to the scene for that frame.
	 */
	warmUp( meshes, root = null ) { for ( const mesh of meshes ) this._warm.push( { mesh, root } ); }

	/** Makes one of everything that may appear later drawable; returns the undo function. */
	_showAll() {

		const g = this.game, { mesh } = g.world, undo = [];
		for ( const o of [ ...g.world.props.group.children, ...g.vehicleRenderer.group.children ] ) if ( o.isInstancedMesh ) undo.push( reveal( o ) );
		// effects and pickups that nothing uses at the moment
		for ( const c of this.scene.children ) for ( const o of c.isMesh ? [ c ] : c.children ) if ( o.isInstancedMesh || o.geometry?.isInstancedBufferGeometry ) undo.push( reveal( o ) );
		for ( const o of g.visuals.warmUpSet() ) undo.push( reveal( o ) );
		// perhaps nobody carries a weapon yet: show one of each under the ground
		if ( ! this._weapons ) {

			this._weapons = new Group();
			this._weapons.position.y = - 50;
			for ( const id in g.assets.manifest.models ) if ( id.startsWith( 'wpn_' ) ) { const model = g.assets.getModel( id ); if ( model ) this._weapons.add( model.root.clone( true ) ); }
			this._weapons.traverse( ( o ) => { if ( o.isMesh ) { o.material = shareNodes( upgradeMaterial( o.material ), 'model' ); o.castShadow = true; o.frustumCulled = false; } } );

		}

		this.scene.add( this._weapons ); undo.push( () => this._weapons.removeFromParent() );
		// every chunk of the city goes to the GPU now, not while the player drives towards it
		for ( const { group } of mesh.chunks ) { const { visible } = group; group.visible = true; undo.push( () => { group.visible = visible; } ); }
		mesh.group.traverse( ( o ) => { if ( o.geometry && o.frustumCulled ) { o.frustumCulled = false; undo.push( () => { o.frustumCulled = true; } ); } } );
		return () => { for ( const f of undo ) f(); };

	}

	/**
	 * three.js compiles what a frame needs in the middle of that frame, one program after the other, unless it is given a list for
	 * promises. While `_compiling` is a list every program goes there and nothing is drawn, so all of them are built at the same time.
	 * WebGL2 without KHR_parallel_shader_compile has no promises: there the question whether a program is ready, which waits for
	 * the answer, is put off until the last one has been handed over; the driver works on them in the meantime.
	 */
	_collectPipelines() {

		const { _pipelines: p, backend } = this.renderer, { getForRender, isReady } = p, complete = backend._completeCompile;
		if ( complete && ! backend.parallel ) backend._completeCompile = ( object, pipeline ) => {

			if ( this._compiling ) this._compiling.push( () => complete.call( backend, object, pipeline ) ); else complete.call( backend, object, pipeline );

		};
		p.getForRender = ( object, promises = this._compiling ) => getForRender.call( p, object, promises );
		p.isReady = ( object ) => this._compiling === null && isReady.call( p, object );

	}

	/**
	 * The old and the new pipeline can share the objects three.js keeps per target format; each would then throw away the programs
	 * of the other whenever it draws. Counting one more user keeps all of them until the change is over.
	 */
	_hold() {

		this._held ??= new Set();
		for ( const p of this.renderer._pipelines.caches.values() ) if ( ! this._held.has( p ) && p.vertexProgram ) { this._held.add( p ); p.usedTimes ++; p.vertexProgram.usedTimes ++; p.fragmentProgram.usedTimes ++; }

	}

	_letGo() {

		const all = this.renderer._pipelines, held = this._held;
		this._held = null;
		for ( const p of held ) {

			const { vertexProgram: v, fragmentProgram: f } = p;
			if ( -- p.usedTimes === 0 ) all._releasePipeline( p );
			if ( -- v.usedTimes === 0 ) all._releaseProgram( v );
			if ( -- f.usedTimes === 0 ) all._releaseProgram( f );

		}

	}

	/**
	 * The shaders of the world exist in two builds, with and without what low leaves out (`setLite` in world/tsl/common.js). The same
	 * meshes and materials serve both: what three.js keeps per drawn object is kept once per build.
	 */
	_splitBuilds() {

		const { _objects: objects, _nodes: nodes } = this.renderer, { get } = objects, { getForRenderCacheKey } = nodes;
		const LITE = { undefined: 'lite', lite: 'lite', backSide: 'backSide lite', 'backSide lite': 'backSide lite' };
		objects.get = ( object, material, scene, camera, lights, context, clipping, pass ) => {

			const lite = isLite() && scene === this.scene && camera === this.camera, o = get.call( objects, object, material, scene, camera, lights, context, clipping, lite ? LITE[ pass ] : pass );
			o.lite = lite;
			return o;

		};
		nodes.getForRenderCacheKey = ( o ) => { const key = getForRenderCacheKey.call( nodes, o ); return o.lite ? 'lite ' + key : key; };

	}

	/** Forgets what three.js keeps for the build that is not drawn any more. */
	_dropBuild() {

		const lite = isLite();
		for ( const o of [ ...this.renderer._objects._renderObjects ] ) if ( o.scene === this.scene && o.camera === this.camera && o.lite !== lite ) o.dispose();

	}

	/**
	 * Goes through one frame of the new picture - scene, shadow map, every pass - without drawing, so that all its programs are started.
	 * Writing the shaders takes time of its own: after `budget` ms the rest is left for the next call.
	 * @returns {boolean} true when nothing is left
	 */
	_walk( plan, budget = Infinity ) {

		const { renderer } = this, direct = renderer._renderObjectDirect, { env } = this.game.world, was = isLite(), hide = this._showAll(), until = performance.now() + budget;
		let left = false;
		renderer._renderObjectDirect = ( object, material, scene, camera, lights, group, clipping, pass ) => {

			let set = plan.seen.get( object );
			if ( ! set ) plan.seen.set( object, set = new Map() );
			const passes = set.get( material );
			if ( passes?.includes( pass ) ) return;
			if ( performance.now() > until ) { left = true; return; }
			if ( passes ) passes.push( pass ); else set.set( material, [ pass ] );
			direct.call( renderer, object, material, scene, camera, lights, group, clipping, pass );

		};
		this._compiling = plan.list;
		env.build( this.game.quality.detail === 0 );
		try { if ( this.pipeline ) this.pipeline.render(); else renderer.render( this.scene, this.camera ); } catch ( err ) { console.error( '[render] warm-up failed', err ); }
		delete renderer._renderObjectDirect;
		this._compiling = null;
		if ( this._loaded ) { env.build( was ); this._hold(); }
		hide();
		return ! left;

	}

	/** Waits for the programs that _walk() started. `meanwhile` is work that fits into the wait, if there is one: resolves with false if it was not done. */
	async _ready( { list }, progress = null, meanwhile = null ) {

		const { renderer } = this, { compileAsync } = renderer;
		await null; // the caller may have to draw this frame with another pipeline
		// passes that are switched off at the moment; the scene itself has just been done
		this._compiling = list;
		renderer.compileAsync = async () => {};
		try { await this.pipeline?.compileAsync?.(); } catch ( err ) { console.error( '[render] warm-up failed', err ); } finally { renderer.compileAsync = compileAsync; this._compiling = null; }
		if ( this._loaded ) this._hold();

		const waits = ! list.some( ( f ) => typeof f === 'function' );
		if ( waits ) meanwhile?.();
		let done = 0, t = performance.now();
		const count = () => progress?.( ++ done / list.length );
		await Promise.all( list.map( ( p ) => p.then?.( count ) ) );
		for ( const f of list ) {

			if ( typeof f !== 'function' ) continue;
			f(); count();
			if ( performance.now() - t > 30 ) { await new Promise( ( r ) => setTimeout( r ) ); t = performance.now(); } // shows the progress, keeps the game going

		}

		return waits;

	}

	/** Loading screen: compiles the scene plus one of everything that may appear later. `progress`: called with 0..1. `meanwhile`: see _ready(). */
	async warmUpAll( progress = null, meanwhile = null ) {

		const plan = { list: [], seen: new Map() };
		this._cityShadows( this.game.quality );
		this._walk( plan );
		const done = await this._ready( plan, progress, meanwhile );
		const hide = this._showAll();
		try { this.render(); } catch ( err ) { console.error( '[render] first frame failed', err ); } // uploads buffers and textures
		hide();
		if ( ! done ) meanwhile?.(); // the graphics process is busy with the first frame for longer than this takes
		this._dropCopies( this.game.world.mesh.group );
		this.shown = this.game.quality; this.shownName = this.game.qualityName;
		this._loaded = true;

	}

	/** One frame of a change of quality: the new picture's programs are made bit by bit while the old one is drawn. */
	_change( old ) {

		if ( this._fresh ) {

			// changed again before everything was started: somebody still has to finish what was, or it is never drawn
			this._fresh = false;
			this._plan = { list: this._plan && ! this._plan.walked ? this._plan.list : [], seen: new Map() };
			this._hold();

		}

		const plan = this._plan;
		if ( plan.walked || ! this._walk( plan, BUDGET ) ) return;
		plan.walked = true;
		old.compiling ++;
		this._ready( plan ).then( () => {

			if ( -- old.compiling > 0 || this._fresh || ! this._plan.walked ) return; // changed again in the meantime
			this._old = this._plan = null;
			for ( const p of [ old.pipeline, ...old.unused ] ) p?.dispose?.();

		} );

	}

	/** The new picture takes over when its programs are ready: everything that belongs to the preset and not to the pipeline changes in this frame. Called before the frame is put together, so that nothing in it is still from the old preset. */
	takeOver() {

		if ( this._old || ! this._pending ) return;
		const { world, view, quality } = this.game;
		this._changed = true;
		this._pending = false;
		this.shown = quality; this.shownName = this.game.qualityName;
		this.resize(); this.switchOff( this._off );
		this._sizeShadow( quality ); this._cityShadows( quality );
		world.env.build( quality.detail === 0 ); world.env.skyLight.invalidate();
		world.update( 0, view );
		refreshStatics();

	}

	/** The vertices of the city live on the GPU now and nobody reads them again: frees the copies in main memory (20 to 40 MB). */
	_dropCopies( group ) {

		const sent = this.renderer._attributes;
		if ( ! sent ) return;
		group.traverse( ( { geometry: g } ) => {

			if ( ! g ) return;
			if ( g.boundingSphere === null ) g.computeBoundingSphere();
			for ( const a of [ g.index, ...Object.values( g.attributes ) ] ) if ( a?.isBufferAttribute && sent.has( a ) && sent.get( a ).version === a.version ) a.array = new a.array.constructor( 0 );

		} );

	}

	/** Feeds the automatic quality with real frame times; only while the game itself is running. */
	_measure() {

		const g = this.game, now = g._last, ms = now - this._lastFrame;
		this._lastFrame = now;
		if ( ! this.auto.enabled ) return;
		if ( g.state !== 'playing' || g.manual || document.hidden ) { this.auto.restart(); return; }
		if ( this._old ) { this.auto.restart( 1000 ); return; } // the new pipelines are being made
		this.auto.frame( ms, performance.now() - now );

	}

	render() {

		this.game.visuals?.commit();
		const warm = this._warm.length ? this._warm.shift() : null;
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
		const old = this._old;
		if ( old ) this._change( old ); else this.takeOver(); // done already, unless the picture is drawn without an update
		const pipeline = old ? old.pipeline : this.pipeline;
		if ( pipeline ) pipeline.render(); else r.render( this.scene, this.camera );
		if ( ! old && this._held ) this._letGo();
		if ( this._changed ) { this._changed = false; this._dropBuild(); }
		this.stats.drawCalls = r.info.render.drawCalls;
		this.stats.triangles = Math.round( r.info.render.triangles );

	}

}

/** Makes a mesh drawable for one frame (instances collapse to a point); returns the undo function. */
function reveal( mesh ) {

	const { visible, count, geometry } = mesh, crowd = geometry.isInstancedBufferGeometry ? geometry : null, instances = crowd?.instanceCount;
	mesh.visible = true;
	if ( mesh.isInstancedMesh ) mesh.count = Math.max( 1, count );
	if ( crowd ) crowd.instanceCount = Math.max( 1, instances );
	return () => { mesh.visible = visible; if ( mesh.isInstancedMesh ) mesh.count = count; if ( crowd ) crowd.instanceCount = instances; };

}

export const qualityPreset = ( name ) => QUALITY[ name ] ?? QUALITY.high;
