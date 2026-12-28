/**
 * node tools/perf.mjs [low medium high ultra] [--backend webgpu|webgl2] [--scenes walk,drive,chase] [--seconds 10]
 *                     [--tree /path/to/lattice] [--parts] [--cpu [n]] [--alloc [n]] [--soft [s]] [--json out.json]
 *
 * What one frame costs on the main thread, per preset, in three scenes that play by themselves:
 *   walk   on foot at the start, 16:00, the streets filled by the game's own traffic and pedestrians
 *   drive  21:00, a hatchback follows the lanes at speed (chunks, detail levels and lights change all the time)
 *   chase  the same drive with TRACE 4 and the enforcers after the car
 * Reported per frame of 1/30 s (two fixed steps and one draw): simulation, the synchronous part of drawing (culling,
 * uniforms, encoding the draw calls, post-processing set-up), draw calls, triangles, what the frame allocates (in all
 * and in the simulation alone; the rest is drawing), how often the heap was collected and what stays on it.
 *   --parts  where the time goes (systems, entities, physics, world, camera) and what the worst frames were made of
 *   --cpu    the n functions with the most time of their own, from the browser's sampling profiler (default 25)
 *   --alloc  the n functions that allocate most, from the browser's sampling heap profiler (default 20)
 *   --soft   the frame rate of the free-running game in software rendering, measured for s seconds (see below)
 *   --tree   measures the game of another checkout (its game/ folder) with these tools
 * --parts puts a stopwatch around every part and so makes the simulation a little slower; compare like with like.
 *
 * There is no GPU on the test machine, so GPU time is NOT measured: the picture is rasterised in software on other
 * threads. `--soft` reports how fast that software renderer gets through the scene at 640x360; it grows with pixels
 * shaded, texture reads and vertices, so a big change between two trees says the picture became cheaper or dearer to
 * shade, but it is not a frame rate anybody will see. Use all numbers to compare two trees on the same machine.
 * Run it alone: other browsers on the machine make the timings noisy.
 */
import { writeFileSync } from 'node:fs';
import { openGame, parseArgs } from './browser.mjs';

const args = parseArgs( process.argv.slice( 2 ) );
const presets = args._.length ? args._ : [ 'low', 'medium', 'high' ];
const scenes = String( args.scenes ?? 'walk,drive,chase' ).split( ',' );
const seconds = Number( args.seconds ?? 10 );
const root = args.tree ? `${ args.tree }/game` : undefined;
const count = ( v, d ) => v === undefined ? 0 : v === true ? d : Number( v );
const cpuTop = count( args.cpu, 25 ), allocTop = count( args.alloc, 20 ), softSeconds = count( args.soft, 6 );

/** Runs in the page: sets the scene up, lets it play for `warm` seconds and leaves `window.__perf.step` behind. */
const prepare = ( { scene, warm } ) => {

	const g = window.__game, d = g.debug, city = g.world.city, p = g.player, FIXED = 1 / 60;
	d.startNewGame( { hour: scene === 'walk' ? 16 : 21 } );
	let drive = null;
	if ( scene !== 'walk' ) {

		const l = city.nearestLane( 76, 330, { heading: Math.PI } );
		d.teleport( l.x, l.z, l.heading ); d.spawnVehicle( 'veh_hatch', l.x, l.z, l.heading ); d.enterNearestVehicle( 5 );
		const v = p.vehicle, pt = { x: 0, z: 0, heading: 0 }, input = { throttle: 0, brake: 0, steer: 0 };
		let lane = l.lane, s = l.s;
		v.controller = null; v.damage = () => {}; // the run must not end in a wreck
		drive = () => {

			city.sampleLane( lane, s, pt );
			while ( Math.hypot( pt.x - v.x, pt.z - v.z ) < 9 ) { s += 1; if ( s > lane.length ) { s = 0; lane = city.lane( lane.next[ g.rng.int( 0, lane.next.length - 1 ) ] ); } city.sampleLane( lane, s, pt ); }
			const a = Math.atan2( pt.x - v.x, pt.z - v.z ) - v.heading, e = Math.atan2( Math.sin( a ), Math.cos( a ) );
			const want = Math.abs( e ) > 0.25 || lane.kind === 'connector' ? 9 : 19;
			input.throttle = v.speed < want ? 1 : 0; input.brake = v.speed > want + 3 ? 1 : 0; input.steer = Math.max( - 1, Math.min( 1, - e * 2.2 ) );
			d.setInput( null ); p.inputEnabled = true; d.setInput( input );
			p.character.health = 1000;

		};
		if ( scene === 'chase' ) d.setTrace( 4 );

	}

	const step = () => { if ( drive ) drive(); g.input.sample(); g.fixedStep(); g._alpha = 1; g.variableUpdate( FIXED ); };
	for ( let k = 0; k < warm * 60; k ++ ) step(); // fill the streets; nothing is drawn in between
	window.__perf = { step };

};

/** Runs in the page: the measured stretch. */
const run = async ( { seconds, parts, soft } ) => {

	const g = window.__game, stepOnce = window.__perf.step;

	// ---- where the time goes: every part of the loop gets a stopwatch (the page is cross-origin isolated: 5 µs clock)
	const now = () => performance.now(), acc = {}, undo = [];
	const wrap = ( obj, method, label ) => {

		const f = obj?.[ method ];
		if ( typeof f !== 'function' ) return;
		const own = Object.hasOwn( obj, method );
		let depth = 0; // a part that calls itself (or its super method) counts once
		const w = function ( ...a ) { if ( depth ++ ) { try { return f.apply( this, a ); } finally { depth --; } } const t = now(); try { return f.apply( this, a ); } finally { depth --; acc[ label ] = ( acc[ label ] ?? 0 ) + now() - t; } };
		obj[ method ] = w; undo.push( () => { if ( own ) obj[ method ] = f; else delete obj[ method ]; } );

	};
	const owner = ( o, method ) => { while ( o && ! Object.hasOwn( o, method ) ) o = Object.getPrototypeOf( o ); return o; };
	if ( parts ) {

		wrap( g.world, 'fixedUpdate', 'world.fixedUpdate' ); wrap( g.world, 'update', 'world.update' );
		wrap( g.player, 'fixedUpdate', 'player.fixedUpdate' ); wrap( g.physics, 'step', 'physics.step' );
		wrap( g.camera, 'update', 'camera.update' ); wrap( g.vehicleRenderer, 'update', 'vehicleRenderer.update' ); wrap( g.entities, 'flush', 'entities.flush' );
		for ( const n of Object.keys( g.systems ) ) { wrap( g.systems[ n ], 'fixedUpdate', `sys.${ n }.fixed` ); wrap( g.systems[ n ], 'update', `sys.${ n }.update` ); }
		const seen = new Set();
		for ( const [ list, kind ] of [ [ g.entities.characters, 'characters' ], [ g.entities.vehicles, 'vehicles' ] ] ) for ( const e of list ) for ( const m of [ 'fixedUpdate', 'lateFixedUpdate', 'syncRender', 'updateVisual' ] ) {

			const o = owner( e, m );
			if ( o && ! seen.has( o[ m ] ) ) { wrap( o, m, `${ kind }.${ m }` ); seen.add( o[ m ] ); }

		}

	}

	// One animation frame = two fixed steps (a 30 fps frame), timed, then the frame's draw, timed.
	const sim = [], draw = [], calls = [], tris = [], rows = [], R = g.render, orig = R.render, mem = () => performance.memory?.usedJSHeapSize ?? 0;
	const frames = seconds * 30;
	globalThis.gc?.(); globalThis.gc?.();
	await new Promise( ( r ) => setTimeout( r, 1000 ) ); // the browser follows a forced collection with one of its own: not a frame of the game
	const heap0 = mem();
	let alloc = 0, allocSim = 0, last = heap0, collections = 0;
	await new Promise( ( done ) => {

		let n = 0;
		R.render = function () {

			if ( n >= frames ) { R.render = orig; orig.call( R ); done(); return; }
			for ( const k in acc ) acc[ k ] = 0;
			let t = now(); stepOnce(); stepOnce(); const s = now() - t;
			const mid = mem(); if ( mid >= last ) { alloc += mid - last; allocSim += mid - last; } else collections ++;
			t = now(); orig.call( R ); const dr = now() - t;
			const m = mem(); if ( m >= mid ) alloc += m - mid; else collections ++; last = m;
			sim.push( s ); draw.push( dr ); calls.push( R.stats.drawCalls ); tris.push( R.stats.triangles );
			if ( parts ) rows.push( { n, sim: s, draw: dr, parts: { ...acc } } );
			n ++;

		};

	} );
	for ( const u of undo.reverse() ) u();
	globalThis.gc?.(); globalThis.gc?.();
	const heap1 = mem();

	const sum = ( a ) => { const s = [ ...a ].sort( ( x, y ) => x - y ), at = ( q ) => s[ Math.min( s.length - 1, Math.floor( q * s.length ) ) ]; return { median: at( 0.5 ), mean: s.reduce( ( x, y ) => x + y, 0 ) / s.length, p95: at( 0.95 ), p99: at( 0.99 ), max: s[ s.length - 1 ] }; };
	const avg = ( a ) => Math.round( a.reduce( ( x, y ) => x + y, 0 ) / a.length ), info = R.renderer.info.memory;
	const out = { sim: sum( sim ), draw: sum( draw ), calls: avg( calls ), maxCalls: Math.max( ...calls ), tris: avg( tris ), over8: sim.filter( ( s, i ) => s + draw[ i ] > 8 ).length, over16: sim.filter( ( s, i ) => s + draw[ i ] > 16 ).length, frames,
		heapMB: [ heap0, heap1 ].map( ( b ) => Math.round( b / 104857.6 ) / 10 ), allocKBperFrame: Math.round( alloc / frames / 1024 ), allocSimKB: Math.round( allocSim / frames / 1024 ), collections, isolated: !! globalThis.crossOriginIsolated,
		vehicles: g.entities.vehicles.length, characters: g.entities.characters.length, geometries: info.geometries, textures: info.textures, quality: g.qualityName, backend: R.backendName };
	if ( parts ) {

		const keys = new Set(); for ( const r of rows ) for ( const k in r.parts ) keys.add( k );
		out.parts = [ ...keys ].map( ( k ) => { const v = rows.map( ( r ) => r.parts[ k ] ?? 0 ); return { part: k, mean: v.reduce( ( x, y ) => x + y, 0 ) / v.length, max: Math.max( ...v ) }; } ).sort( ( a, b ) => b.mean - a.mean );
		out.worst = [ ...rows ].sort( ( a, b ) => ( b.sim + b.draw ) - ( a.sim + a.draw ) ).slice( 0, 4 ).map( ( r ) => ( { frame: r.n, sim: r.sim, draw: r.draw, top: Object.entries( r.parts ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 3 ).map( ( [ k, v ] ) => `${ k } ${ v.toFixed( 1 ) }` ) } ) );

	}

	if ( soft ) {

		// the game runs by itself for a moment: frames the software renderer finishes per second
		g.manual = false;
		const f0 = g.frame, t0 = now();
		await new Promise( ( r ) => setTimeout( r, soft * 1000 ) );
		out.softFps = Math.round( ( g.frame - f0 ) / ( now() - t0 ) * 10000 ) / 10;
		g.manual = true;

	}

	return out;

};

const where = ( f ) => `${ f.functionName || '(anonymous)' } ${ f.url.replace( /^https?:\/\/[^/]+\//, '' ).replace( /^vendor\/three\/build\//, 'three/' ) || '(native)' }${ f.url ? ':' + ( f.lineNumber + 1 ) : '' }`;

/** Self time per function from a CDP CPU profile, in milliseconds per frame. */
function cpuTable( profile, frames, top ) {

	const self = new Map(), dt = profile.timeDeltas, byId = new Map( profile.nodes.map( ( n ) => [ n.id, n ] ) );
	for ( let i = 0; i < profile.samples.length; i ++ ) { const k = where( byId.get( profile.samples[ i ] ).callFrame ); self.set( k, ( self.get( k ) ?? 0 ) + ( dt[ i ] ?? 0 ) / 1000 ); }
	return [ ...self ].filter( ( [ k ] ) => ! /^\((idle|program|root)\)/.test( k ) ).sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, top ).map( ( [ k, ms ] ) => ( { fn: k, msPerFrame: ms / frames } ) );

}

/** Bytes allocated per function (own allocations) from a CDP sampling heap profile, in KB per frame. */
function allocTable( profile, frames, top ) {

	const self = new Map();
	const walk = ( n ) => { if ( n.selfSize ) { const k = where( n.callFrame ); self.set( k, ( self.get( k ) ?? 0 ) + n.selfSize ); } for ( const c of n.children ?? [] ) walk( c ); };
	walk( profile.head );
	return [ ...self ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, top ).map( ( [ k, bytes ] ) => ( { fn: k, kbPerFrame: bytes / 1024 / frames } ) );

}

const f = ( n ) => n.toFixed( 2 ).padStart( 6 ), out = [];
console.log( `${ args.tree ?? 'this tree' }, ${ seconds } s per scene; milliseconds on the main thread per frame of two steps and one draw: median / p95 / max` );
for ( const quality of presets ) for ( const scene of scenes ) {

	const g = await openGame( { backend: args.backend ?? 'webgpu', quality, width: 640, height: 360, root, isolate: true, flags: [ '--enable-precise-memory-info', '--js-flags=--expose-gc' ] } );
	try {

		await g.helpers.debug( 'ready' );
		await g.page.evaluate( prepare, { scene, warm: 6 } );
		const cdp = cpuTop || allocTop ? await g.page.context().newCDPSession( g.page ) : null;
		if ( cpuTop ) { await cdp.send( 'Profiler.enable' ); await cdp.send( 'Profiler.setSamplingInterval', { interval: 200 } ); await cdp.send( 'Profiler.start' ); }
		if ( allocTop ) { await cdp.send( 'HeapProfiler.enable' ); await cdp.send( 'HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } ); }
		const r = await g.page.evaluate( run, { seconds, parts: !! args.parts, soft: 0 } );
		if ( allocTop ) r.alloc = allocTable( ( await cdp.send( 'HeapProfiler.stopSampling' ) ).profile, r.frames, allocTop );
		if ( cpuTop ) r.cpu = cpuTable( ( await cdp.send( 'Profiler.stop' ) ).profile, r.frames, cpuTop );
		if ( softSeconds ) r.softFps = ( await g.page.evaluate( async ( s ) => { const g = window.__game, f0 = g.frame, t0 = performance.now(); g.manual = false; await new Promise( ( r ) => setTimeout( r, s * 1000 ) ); g.manual = true; return Math.round( ( g.frame - f0 ) / ( performance.now() - t0 ) * 10000 ) / 10; }, softSeconds ) );
		out.push( { preset: quality, scene, ...r } );
		console.log( `${ r.backend.padEnd( 7 ) }${ quality.padEnd( 7 ) }${ scene.padEnd( 6 ) } sim ${ f( r.sim.median ) } /${ f( r.sim.p95 ) } /${ f( r.sim.max ) }   draw ${ f( r.draw.median ) } /${ f( r.draw.p95 ) } /${ f( r.draw.max ) }   >8ms ${ String( r.over8 ).padStart( 3 ) } >16ms ${ String( r.over16 ).padStart( 2 ) } of ${ r.frames }  calls ${ String( r.calls ).padStart( 4 ) } (max ${ r.maxCalls })  tris ${ String( Math.round( r.tris / 1000 ) ).padStart( 4 ) }k  veh ${ r.vehicles } chr ${ r.characters }  alloc ${ r.allocKBperFrame } KB/frame (sim ${ r.allocSimKB }), ${ r.collections } collections, heap ${ r.heapMB[ 0 ] } -> ${ r.heapMB[ 1 ] } MB${ r.softFps !== undefined ? `  soft ${ r.softFps } fps` : '' }${ r.isolated ? '' : '  (coarse clock)' }` );
		if ( r.parts ) {

			console.log( '    parts, mean (max) ms per frame: ' + r.parts.filter( ( p ) => p.mean >= 0.02 || p.max >= 2 ).slice( 0, 16 ).map( ( p ) => `${ p.part } ${ p.mean.toFixed( 2 ) } (${ p.max.toFixed( 1 ) })` ).join( ', ' ) );
			for ( const w of r.worst ) console.log( `    worst: frame ${ String( w.frame ).padStart( 3 ) } sim ${ w.sim.toFixed( 1 ) } draw ${ w.draw.toFixed( 1 ) }: ${ w.top.join( ', ' ) }` );

		}

		if ( r.cpu ) { console.log( '    own time, ms per frame:' ); for ( const c of r.cpu ) console.log( `      ${ c.msPerFrame.toFixed( 3 ).padStart( 7 ) }  ${ c.fn }` ); }
		if ( r.alloc ) { console.log( '    own allocations, KB per frame:' ); for ( const c of r.alloc ) console.log( `      ${ c.kbPerFrame.toFixed( 1 ).padStart( 7 ) }  ${ c.fn }` ); }
		if ( g.errors.length ) console.log( '    page errors:', [ ...new Set( g.errors ) ].slice( 0, 3 ).join( ' | ' ).slice( 0, 600 ) );

	} catch ( e ) { console.log( quality, scene, 'FAILED', e.message.slice( 0, 400 ) ); }
	await g.close();

}

if ( args.json ) writeFileSync( args.json, JSON.stringify( out, null, 1 ) );
