/**
 * The way back from WebGPU: `#webgl2`, the stored setting with its reload button, and WebGPU that fails while starting (rejected
 * device, canvas already taken, device lost while loading) all end on a playable WebGL2 game. A device lost in play stops with a message.
 * Every part boots a page of its own without real models. In a browser without WebGPU only the link and the setting can be checked.
 */
export const options = { width: 960, height: 540 };

/** Runs before the page's scripts. fail: 'device' | 'canvas' | 'loading' | 'later'; settings: stored beforehand; storage: false = blocked. */
function stubs( { fail = null, settings = null, storage = true } ) {

	if ( settings ) try { if ( ! localStorage.getItem( 'lattice:settings' ) ) localStorage.setItem( 'lattice:settings', JSON.stringify( settings ) ); } catch { /* blocked */ }
	if ( ! storage ) for ( const k of [ 'localStorage', 'sessionStorage' ] ) Object.defineProperty( window, k, { get() { throw new DOMException( 'denied', 'SecurityError' ); } } );
	if ( ! fail || ! navigator.gpu ) return;
	const ask = navigator.gpu.requestAdapter.bind( navigator.gpu );
	navigator.gpu.requestAdapter = async ( o ) => {

		const adapter = await ask( o );
		if ( ! adapter ) return adapter;
		const device = adapter.requestDevice.bind( adapter );
		adapter.requestDevice = async ( d ) => {

			if ( fail === 'canvas' ) document.getElementById( 'view' ).getContext( 'webgpu' );
			if ( fail === 'canvas' || fail === 'device' ) throw new DOMException( 'simulated: no device', 'OperationError' );
			const real = await device( d );
			// device.destroy() would count as intended, so the loss itself is simulated
			Object.defineProperty( real, 'lost', { value: new Promise( ( r ) => { window.__lose = () => r( { reason: 'unknown', message: 'simulated loss' } ); } ) } );
			if ( fail === 'loading' ) setTimeout( window.__lose, 300 );
			return real;

		};
		return adapter;

	};

}

export async function run( main, h ) {

	const browser = main.context().browser(), url = main.url().split( '#' )[ 0 ], gpu = h.backend === 'webgpu';
	await main.evaluate( () => { window.__game.render.render = () => {}; } ); // leaves the processor to the pages below

	const boot = async ( name, { hash = '', allow = [], ...stub }, test ) => {

		const context = await browser.newContext( { viewport: { width: 960, height: 540 } } ), page = await context.newPage(), bad = [];
		page.setDefaultTimeout( 300000 );
		const ok = ( t ) => [ /No available adapters/, /GPU stall/, /GL Driver Message \(OpenGL, Performance/, /fallback to software/, /running under WebGL2 backend/, /powerPreference/, ...allow ].some( ( r ) => r.test( t ) );
		page.on( 'console', ( m ) => { if ( [ 'error', 'warning' ].includes( m.type() ) && ! ok( m.text() ) ) bad.push( m.text() ); } );
		page.on( 'pageerror', ( e ) => bad.push( `${ e.name }: ${ e.message }` ) );
		let loads = 0;
		page.on( 'domcontentloaded', () => { loads ++; } );
		await page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { json: { version: 1 } } ) );
		await page.addInitScript( stubs, stub );
		await page.goto( `${ url }${ hash }` );
		const ready = async ( n ) => {

			for ( const end = Date.now() + 240000; Date.now() < end; await page.waitForTimeout( 250 ) ) {

				// a reload throws the page away under a running evaluate
				if ( loads >= n && await page.evaluate( () => window.__game?.state === 'menu' && window.__game.frame > 2 || ! document.getElementById( 'fatal' ).hidden ).catch( () => false ) ) return;

			}
			throw new Error( `${ name }: page load ${ n } did not get to the title (${ loads } loads)` );

		};
		const state = () => page.evaluate( () => { const g = window.__game, f = document.getElementById( 'fatal' ); return { state: g.state, backend: g.render.backendName, isWebGPU: !! g.render.renderer?.backend.isWebGPUBackend, failed: g.render.webgpuFailed, quality: g.qualityName, auto: g.render.auto.enabled, fatal: f.hidden ? null : f.textContent, canvases: document.querySelectorAll( 'canvas#view' ).length }; } );
		const playable = async () => {

			const r = await page.evaluate( async () => { const g = window.__game; g.debug.startNewGame( { hour: 12 } ); g.debug.setAmbient( 0 ); const x = g.player.x, z = g.player.z; g.debug.setInput( { forward: true } ); g.debug.step( 1 ); g.debug.setInput( null ); await g.debug.frames( 3 ); return { moved: Math.hypot( g.player.x - x, g.player.z - z ), state: g.state, calls: g.render.stats.drawCalls }; } );
			h.assert( r.state === 'playing' && r.moved > 0.5 && r.calls > 10, `${ name }: playable (${ JSON.stringify( r ) })` );

		};
		const openSettings = async () => { await page.click( '#btn-settings' ); await page.waitForSelector( '[data-renderer]' ); return page.evaluate( () => ( { text: document.querySelector( '[data-renderer]' ).textContent, value: document.querySelector( '[data-key="renderer"] .value' ).textContent, reload: !! document.getElementById( 'btn-reload' ) } ) ); };
		await test( { page, ready, state, playable, openSettings, loads: () => loads } );
		h.assert( ! bad.length, `${ name }: ${ [ ...new Set( bad ) ].slice( 0, 4 ).join( ' | ' ) }` );
		await context.close();
		h.log( `${ name }: ok` );

	};
	const usual = gpu ? 'webgpu' : 'webgl2';

	await boot( '#low', { hash: '#low' }, async ( p ) => {

		await p.ready( 1 ); const s = await p.state();
		h.assert( s.backend === usual && s.quality === 'low' && ! s.auto && ! s.fatal && ! s.failed, `#low picks the preset only ${ JSON.stringify( s ) }` );

	} );
	await boot( '#webgl2', { hash: '#webgl2' }, async ( p ) => {

		await p.ready( 1 ); const s = await p.state();
		h.assert( s.backend === 'webgl2' && ! s.isWebGPU && s.auto && ! s.failed && ! s.fatal, `#webgl2 ${ JSON.stringify( s ) }` );
		await p.playable();

	} );
	await boot( '#low,webgl2', { hash: '#low,webgl2' }, async ( p ) => {

		await p.ready( 1 ); const s = await p.state();
		h.assert( s.backend === 'webgl2' && s.quality === 'low', `both words ${ JSON.stringify( s ) }` );

	} );
	await boot( 'setting', { hash: '#low' }, async ( p ) => {

		await p.ready( 1 );
		let s = await p.openSettings();
		h.assert( s.text.includes( gpu ? 'WebGPU' : 'WebGL2' ) && /Tự động/.test( s.value ) && ! s.reload, `settings name the backend ${ JSON.stringify( s ) }` );
		await p.page.click( '[data-key="renderer"]' );
		h.assert( await p.page.evaluate( () => !! document.getElementById( 'btn-reload' ) && /tải lại/.test( document.querySelector( '[data-renderer]' ).textContent ) ), 'the change asks for a reload' );
		await p.page.screenshot( { path: new URL( `../../shots/82-${ h.backend }-settings.png`, import.meta.url ).pathname, timeout: 300000 } );
		await p.page.click( '#btn-reload' );
		await p.ready( 2 );
		const b = await p.state();
		h.assert( b.backend === 'webgl2' && ! b.failed, `the stored setting is used after the reload ${ JSON.stringify( b ) }` );
		s = await p.openSettings();
		h.assert( /WebGL2/.test( s.value ) && /WebGL2/.test( s.text ) && ! s.reload, `settings after the reload ${ JSON.stringify( s ) }` );

	} );
	if ( ! gpu ) { h.log( 'no WebGPU in this browser: failures of it are not simulated' ); return; }

	for ( const fail of [ 'device', 'canvas' ] ) await boot( `init failure: ${ fail }`, { hash: '#low', fail, allow: [ /starting again on WebGL2/ ] }, async ( p ) => {

		await p.ready( 1 ); const s = await p.state();
		h.assert( s.backend === 'webgl2' && s.failed && ! s.fatal && s.canvases === 1, `${ fail } ${ JSON.stringify( s ) }` );
		const q = await p.openSettings();
		h.assert( /WebGPU không chạy được/.test( q.text ), `settings say why (${ q.text })` );
		await p.page.keyboard.press( 'Escape' );
		await p.playable();

	} );
	for ( const storage of [ true, false ] ) await boot( `device lost while loading, ${ storage ? 'with' : 'without' } storage`, { hash: '#low', fail: 'loading', storage, allow: [ /Device Lost/, /simulated loss/ ] }, async ( p ) => {

		await p.ready( 2 ); const s = await p.state();
		h.assert( s.backend === 'webgl2' && ! s.fatal && p.loads() === 2, `one new start ${ JSON.stringify( s ) } after ${ p.loads() } loads` );
		h.assert( s.failed === storage, 'remembered for the session' );
		await p.playable();

	} );
	await boot( 'device lost in play', { hash: '#low', fail: 'later', allow: [ /Device Lost/, /simulated loss/ ] }, async ( p ) => {

		await p.ready( 1 ); await p.playable();
		await p.page.evaluate( () => { window.__game.systems.economy.add( 77, 'test' ); window.__lose(); } );
		await p.page.waitForFunction( () => ! document.getElementById( 'fatal' ).hidden );
		const s = await p.state(), slot = await p.page.evaluate( () => JSON.parse( localStorage.getItem( 'lattice:slot1' ) )?.cash );
		h.assert( s.state === 'paused' && /tải lại trang/.test( s.fatal ) && slot === 577 && p.loads() === 1, `message instead of a frozen picture ${ JSON.stringify( s ) }, saved ${ slot }` );
		await p.page.screenshot( { path: new URL( '../../shots/82-lost.png', import.meta.url ).pathname, timeout: 300000 } );

	} );

}
