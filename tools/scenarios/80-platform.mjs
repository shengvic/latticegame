/**
 * The host page's rules: hot reload hands the progress over, storage / pointer lock / fullscreen may be refused, the host's own controls, key art,
 * lamp anchors, wall texture size, reduced flashing, touch screens. Every part boots its own page with a synthetic manifest, so no real asset matters.
 */
import { deflateSync } from 'node:zlib';

export const options = { width: 960, height: 540 };

function png( w, h, pixel ) {

	const raw = Buffer.alloc( ( w * 3 + 1 ) * h );
	for ( let y = 0; y < h; y ++ ) for ( let x = 0; x < w; x ++ ) raw.set( pixel( x / w, y / h ), y * ( w * 3 + 1 ) + 1 + x * 3 );
	const crc = ( b ) => { let c = ~ 0; for ( const v of b ) { c ^= v; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? ( c >>> 1 ) ^ 0xedb88320 : c >>> 1; } return ~ c >>> 0; };
	const chunk = ( type, data ) => { const o = Buffer.alloc( 12 + data.length ); o.writeUInt32BE( data.length ); o.write( type, 4, 'latin1' ); data.copy( o, 8 ); o.writeUInt32BE( crc( o.subarray( 4, 8 + data.length ) ), 8 + data.length ); return o; };
	const head = Buffer.alloc( 13 ); head.writeUInt32BE( w ); head.writeUInt32BE( h, 4 ); head.set( [ 8, 2, 0, 0, 0 ], 8 );
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', head ), chunk( 'IDAT', deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}

const ART = png( 640, 357, ( u, v ) => { const tower = Math.abs( u - 0.72 ) < 0.02 && v < 0.7, sun = Math.hypot( ( u - 0.6 ) * 1.8, v - 0.55 ); return tower ? [ 40, 20, 60 ] : [ 255 - v * 90, 120 + 90 * Math.max( 0, 0.6 - sun ), 90 + v * 90 ]; } );
const wall = ( c ) => png( 32, 64, ( u, v ) => ( u < 0.06 || v > 0.97 ? [ 20, 20, 20 ] : c ) );

/** Runs before any script of the page. `hot`: data handed over; `claude`: false = no host at all. */
function stubs( { hot = null, claude = true, ready = true, storage = true, refuse = false, controls = false } ) {

	if ( claude ) {

		const api = { data: hot ?? undefined, snapshot( fn ) { window.__snapshot = fn; } };
		if ( ready ) api.ready = ( start ) => { setTimeout( () => start( api.data ), 50 ); };
		window.claude = { hot: api };

	}

	if ( ! storage ) for ( const k of [ 'localStorage', 'sessionStorage', 'indexedDB' ] ) Object.defineProperty( window, k, { get() { throw new DOMException( 'denied', 'SecurityError' ); } } );
	window.__asked = { lock: 0, full: 0 };
	if ( refuse ) {

		Element.prototype.requestPointerLock = function () { window.__asked.lock ++; return Promise.reject( new DOMException( 'denied', 'SecurityError' ) ); };
		Element.prototype.requestFullscreen = function () { window.__asked.full ++; return Promise.reject( new TypeError( 'denied' ) ); };

	}

	if ( controls ) for ( const [ tag, text ] of [ [ 'claude-people', '2' ], [ 'claude-comment', 'Comment' ], [ 'claude-share', 'Share' ] ] ) customElements.define( tag, class extends HTMLElement {

		connectedCallback() { if ( ! this.shadowRoot ) this.attachShadow( { mode: 'open' } ).innerHTML = `<button style="height:var(--claude-height,28px);border:0;padding:0 10px;border-radius:var(--claude-radius,6px);background:var(--claude-background,none);color:var(--claude-color,#000);font:14px var(--claude-font-family,sans-serif)">${ text }</button>`; }

	} );
	// what the city really builds, and flags for the tests
	let g;
	Object.defineProperty( window, '__game', { configurable: true, get: () => g, set( v ) { g = v; window.__arrays = []; const f = v.assets.buildTextureArray; v.assets.buildTextureArray = function ( ...a ) { const r = f.apply( this, a ); if ( r ) window.__arrays.push( { ids: r.ids, size: r.texture.image.width, bytes: r.texture.image.data.length, meters: r.meters } ); return r; }; } } );

}

/** Largest number of rises of at least `step` that begin within any second. */
function risesPerSecond( list, step, hz = 60 ) {

	const at = [];
	let low = list[ 0 ], high = list[ 0 ], up = false;
	list.forEach( ( v, i ) => {

		if ( up ) { if ( v > high ) high = v; else if ( high - v >= step ) { up = false; low = v; } } else if ( v < low ) low = v; else if ( v - low >= step ) { up = true; high = v; at.push( i ); }

	} );
	return Math.max( 0, ...at.map( ( t ) => at.filter( ( q ) => q >= t && q < t + hz ).length ) );

}

export async function run( main, h ) {

	const browser = main.context().browser(), url = main.url().split( '#' )[ 0 ];
	await main.evaluate( () => { window.__game.render.render = () => {}; } ); // leaves the processor to the pages below

	/** Boots a page of its own, runs `test`, and fails on any console warning, error or unhandled rejection that `allow` does not cover. */
	const boot = async ( name, { manifest = {}, files = {}, allow = [], quality = 'low', context = null, view = { width: 960, height: 540 }, keep = false, ...stub }, test ) => {

		const own = context ?? await browser.newContext( { viewport: view, ...( stub.context ?? {} ) } ), page = await own.newPage(), bad = [];
		page.setDefaultTimeout( 300000 );
		const ok = ( t ) => [ /No available adapters/, /GPU stall/, /fallback to software/, /running under WebGL2 backend/, /powerPreference/, ...allow ].some( ( r ) => r.test( t ) );
		page.on( 'console', ( m ) => { if ( [ 'error', 'warning' ].includes( m.type() ) && ! ok( m.text() ) ) bad.push( m.text() ); } );
		page.on( 'pageerror', ( e ) => bad.push( `${ e.name }: ${ e.message }` ) ); // unhandled rejections arrive here too
		await page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { json: { version: 1, ...manifest } } ) );
		await page.route( '**/assets/test/*', async ( r ) => { const f = files[ r.request().url().split( '/' ).pop() ]; if ( typeof f === 'function' ) return f( r ); return f ? r.fulfill( { body: f, contentType: 'image/png' } ) : r.fulfill( { status: 404, body: '' } ); } );
		await page.addInitScript( stubs, stub );
		await page.goto( `${ url }#${ quality }` );
		await page.waitForFunction( () => window.__game?.state === 'menu' || ! document.getElementById( 'fatal' ).hidden, null, { polling: 200 } );
		h.assert( await page.evaluate( () => window.__game?.state === 'menu' ), `${ name }: title screen` );
		const frames = ( n ) => page.evaluate( ( k ) => window.__game.debug.frames( k ), n );
		const result = await test( page, { frames, shot: async ( s ) => { await frames( 3 ); await page.waitForTimeout( 900 ); await page.screenshot( { path: new URL( `../../shots/80-${ h.backend }-${ s }.png`, import.meta.url ).pathname, timeout: 300000 } ); } } );
		await frames( 2 );
		h.assert( ! bad.length, `${ name }: ${ [ ...new Set( bad ) ].slice( 0, 4 ).join( ' | ' ) }` );
		await page.close();
		if ( ! keep && ! context ) await own.close();
		h.log( `${ name }: ok` );
		return result;

	};
	const visible = ( page, sel ) => page.evaluate( ( q ) => { const e = document.querySelector( q ), r = e?.getBoundingClientRect(); return !! r && r.width > 0 && r.height > 0; }, sel );
	const progress = ( page ) => page.evaluate( () => { const g = window.__game; return { cash: g.profile.cash, shards: g.profile.shards, missions: g.profile.missions, x: Math.round( g.player.x ), z: Math.round( g.player.z ), volume: g.settings.musicVolume, weapons: g.systems.combat.owned }; } );
	const play = ( page ) => page.evaluate( () => {

		const g = window.__game, d = g.debug;
		d.startNewGame( { hour: 14 } );
		g.systems.economy.add( 4321, 'test' ); g.profile.missions.m1_last_order = 'done'; g.profile.shards.push( g.world.city.poisOf( 'shard' )[ 3 ].id ); g.systems.combat.give?.( 'pistol', 24 ); g.setSetting( 'musicVolume', 0.35 );
		const n = g.world.city.nearestWalkNode( - 200, 150 ); d.teleport( n.x, n.z, 1 ); d.step( 0.2 );

	} );
	const callSnapshot = ( page ) => page.evaluate( () => {

		const t0 = performance.now(), s = window.__snapshot(), ms = performance.now() - t0, g = window.__game, { economy } = g.systems, real = economy.serialize;
		economy.serialize = () => { throw new Error( 'broken' ); };
		let calm = true; try { JSON.stringify( window.__snapshot() ); } catch { calm = false; }
		economy.serialize = real;
		return { s, same: JSON.stringify( JSON.parse( JSON.stringify( s ) ) ) === JSON.stringify( s ), ms, calm, stored: ( () => { try { return localStorage.getItem( 'lattice:slot1' ); } catch { return null; } } )() };

	} );

	// ---- a, b: hot reload with working and with throwing storage --------------------------------------------------------

	const handed = {};
	for ( const storage of [ true, false ] ) {

		const name = storage ? 'storage works' : 'storage throws';
		await boot( `${ name }, first visit`, { storage }, async ( page ) => {

			const early = await page.evaluate( () => window.__snapshot() );
			h.assert( ! early.playing && ! early.save.data.slot1 && ! await visible( page, '#btn-continue' ), 'nothing to continue on a first visit' );
			await page.click( '#btn-start' );
			await page.waitForFunction( () => window.__game.state === 'playing' );
			await play( page );
			const r = await callSnapshot( page );
			h.assert( r.same && r.s.playing && r.calm && r.ms < 50, `snapshot is plain JSON, cheap and never throws (${ r.ms.toFixed( 1 ) } ms)` );
			h.assert( r.s.save.data.slot1.cash === 4821, `progress of this moment: ${ JSON.stringify( r.s.save.data.slot1 ) }` );
			const kept = await page.evaluate( () => { const e = window.__game.systems.economy; return [ e.saveGame(), e.hasSave() ]; } );
			h.assert( kept[ 0 ] === storage && kept[ 1 ], 'saving works, and says whether it lasts' );
			handed[ storage ] = { data: r.s, want: await progress( page ) };

		} );
		await boot( `${ name }, after the reload`, { storage, hot: handed[ storage ].data, ready: storage, view: storage ? { width: 960, height: 540 } : { width: 640, height: 360 } }, async ( page, { shot } ) => {

			h.assert( await visible( page, '#btn-continue' ) && await page.evaluate( () => window.__game.state === 'menu' ), 'Continue is offered, nothing starts by itself' );
			h.assert( await page.evaluate( () => document.querySelector( '.ask' )?.textContent === window.__game.i18n.t( 'menu.updated' ) ), 'the title says what happened' );
			await shot( storage ? 'updated' : 'updated-small' );
			const out = await page.evaluate( () => [ ...document.querySelectorAll( '.page > *, .item, .ask' ) ].filter( ( e ) => { const r = e.getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight || r.right > innerWidth; } ).map( ( e ) => e.className ) );
			h.assert( ! out.length, `the title fits with the notice: ${ out }` );
			h.assert( await page.evaluate( () => window.__snapshot().playing ), 'a second reload on the title screen keeps the note' );
			await page.click( '#btn-continue' );
			await page.waitForFunction( () => window.__game.state === 'playing' );
			const got = await progress( page ), want = handed[ storage ].want;
			got.x = Math.abs( got.x - want.x ) < 3 ? want.x : got.x; got.z = Math.abs( got.z - want.z ) < 3 ? want.z : got.z;
			h.assert( JSON.stringify( got ) === JSON.stringify( want ), `same progress: ${ JSON.stringify( got ) } / ${ JSON.stringify( want ) }` );
			const lead = await page.evaluate( () => { const g = window.__game, M = g.systems.missions, open = M.list().find( ( m ) => m.kind === 'story' && m.state === 'available' ); g.debug.step( 0.1 ); return { open: open?.id, next: M.next?.id, says: M.next?.objective, line: document.querySelector( '.objective.off' ) ? null : document.querySelector( '.obj-text' ).textContent }; } );
			h.assert( lead.open && lead.next === lead.open && lead.line === lead.says, `the way to the next contact is back: ${ JSON.stringify( lead ) }` );

		} );

	}

	// the same data again must not undo what was played since; broken data and no host at all are fine
	await boot( 'stale and broken data', { claude: false }, async ( page ) => {

		const r = await page.evaluate( async ( snap ) => {

			const { SaveStore } = await import( '/src/core/save.js' ), a = new SaveStore(), out = { first: a.restore( snap.save ) };
			a.set( 'slot1', { ...a.get( 'slot1' ), cash: 9999 } );
			out.again = new SaveStore().restore( snap.save ); out.cash = new SaveStore().get( 'slot1' ).cash;
			out.junk = [ null, undefined, 7, 'x', {}, { at: 'x', data: {} }, { at: 1e15 }, { at: 1e15, data: 3 } ].map( ( j ) => new SaveStore().restore( j ) );
			return out;

		}, handed.true.data );
		h.assert( r.first && ! r.again && r.cash === 9999 && r.junk.every( ( v ) => ! v ), JSON.stringify( r ) );

	} );

	// ---- c: pointer lock and fullscreen refused, storage gone, host controls ---------------------------------------------

	const box = ( page ) => page.evaluate( () => [ ...document.querySelectorAll( '.page > *, .item' ) ].map( ( e ) => [ e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight ] ) ); // without the running focus animation
	const plain = await boot( 'without host controls', { claude: false }, async ( page ) => { await page.waitForTimeout( 500 ); await page.mouse.move( 900, 500 ); return box( page ); } );
	await boot( 'refused lock and fullscreen, host controls', { refuse: true, storage: false, controls: true }, async ( page, { shot } ) => {

		await page.waitForTimeout( 500 );
		h.assert( JSON.stringify( await box( page ) ) === JSON.stringify( plain ), 'the host row moves nothing' );
		h.assert( await visible( page, 'claude-share' ), 'host controls on the title' );
		await shot( 'title-host' );
		await page.click( '#btn-settings' );
		h.assert( ! await visible( page, 'claude-share' ), 'not on the settings page' );
		await page.keyboard.press( 'Escape' );
		await page.click( '#btn-start' );
		await page.waitForFunction( () => window.__game.time > 0.3 );
		h.assert( ! await visible( page, 'claude-share' ), 'never over the game' );
		const a = await page.evaluate( () => { const g = window.__game; return { state: g.state, refused: g.input.lockRefused, lock: window.__asked.lock }; } );
		h.assert( a.state === 'playing' && a.refused && a.lock > 0, JSON.stringify( a ) );
		await page.evaluate( () => document.body.requestFullscreen().catch( () => {} ) );
		const yaw = await page.evaluate( () => window.__game.camera.yaw );
		await page.mouse.move( 500, 250 ); await page.mouse.down(); await page.mouse.move( 640, 250, { steps: 5 } ); await page.mouse.up();
		await page.waitForFunction( ( y ) => Math.abs( window.__game.camera.yaw - y ) > 0.02, yaw );
		await page.keyboard.press( 'Escape' );
		await page.waitForFunction( () => window.__game.state === 'paused' );
		h.assert( await visible( page, 'claude-share' ), 'host controls on the pause page' );
		await shot( 'pause-host' );
		await page.evaluate( () => document.querySelector( 'claude-comment' ).shadowRoot.querySelector( 'button' ).focus() );
		await page.keyboard.press( 'p' ); await page.keyboard.press( 'Space' );
		h.assert( await page.evaluate( () => window.__game.state === 'paused' ), 'keys typed in a host control are not for the game' );
		await page.click( '#btn-resume' );
		h.assert( await page.evaluate( () => window.__game.state === 'playing' ), 'resumes' );

	} );

	// ---- d: key art, there / failing / late ------------------------------------------------------------------------------

	const art = ( f ) => ( { manifest: { images: { ui_keyart: { url: 'assets/test/art.png' } } }, files: f ? { 'art.png': f } : {} } );
	const shown = ( page ) => page.evaluate( () => { const i = document.querySelector( '.art img' ); return { img: !! i, whole: !! i && i.complete && i.naturalWidth > 0, on: getComputedStyle( document.querySelector( '.art' ) ).opacity > 0.9, broken: [ ...document.images ].some( ( q ) => q.complete && ! q.naturalWidth ) }; } );
	await boot( 'key art', art( ART ), async ( page, { shot } ) => {

		await page.waitForTimeout( 900 );
		const s = await shown( page );
		h.assert( s.img && s.whole && s.on, JSON.stringify( s ) );
		await shot( 'keyart-title' );
		await page.evaluate( () => { const r = document.querySelector( '.menus' ); r.dataset.was = r.className; r.className = 'menus shown p-loading has-art'; document.querySelector( '.loading' ).classList.remove( 'off' ); document.querySelector( '.page' ).classList.add( 'off' ); document.querySelector( '.load-fill' ).style.setProperty( '--p', 0.6 ); } );
		await shot( 'keyart-loading' );
		await page.evaluate( () => { const r = document.querySelector( '.menus' ); r.className = r.dataset.was; document.querySelector( '.loading' ).classList.add( 'off' ); document.querySelector( '.page' ).classList.remove( 'off' ); } );
		await page.click( '#btn-start' ); await page.waitForFunction( () => window.__game.time > 0.2 );
		await page.keyboard.press( 'Escape' ); await page.waitForFunction( () => window.__game.state === 'paused' );
		h.assert( ! await visible( page, '.art' ), 'the pause menu keeps the city behind it' );

	} );
	await boot( 'key art fails', { ...art( null ), allow: [ /\[assets\] image/, /Failed to load resource/ ] }, async ( page ) => { const s = await shown( page ); h.assert( ! s.img && ! s.broken && ! s.on && await visible( page, '#btn-start' ), JSON.stringify( s ) ); } );
	let release;
	const wait = new Promise( ( r ) => { release = r; } );
	await boot( 'key art is late', art( async ( r ) => { await wait; await r.fulfill( { body: ART, contentType: 'image/png' } ); } ), async ( page ) => {

		h.assert( ! ( await shown( page ) ).img, 'the title does not wait for it' );
		release();
		await page.waitForFunction( () => document.querySelector( '.art img' ) !== null );

	} );

	// ---- e, f: lamp anchors, wall textures --------------------------------------------------------------------------------

	const tile = ( id, meters ) => ( { url: `assets/test/${ id }.png`, meters } );
	await boot( 'lamps and wall textures', {
		manifest: { textures: { tex_facade_tube_1: tile( 'a', [ 4.39, 6.8 ] ), tex_facade_tube_2: tile( 'b', [ 8, 6.8 ] ), tex_facade_tube_3: tile( 'gone', [ 1, 1 ] ), tex_facade_tube_4: tile( 'c', [ 5, 3.4 ] ), tex_facade_tube_10: tile( 'd', [ 6, 'x' ] ) } },
		files: { 'a.png': wall( [ 220, 60, 50 ] ), 'b.png': wall( [ 60, 200, 80 ] ), 'c.png': wall( [ 60, 90, 220 ] ), 'd.png': wall( [ 230, 210, 60 ] ) },
		allow: [ /\[assets\] texture/, /Failed to load resource/ ]
	}, async ( page ) => {

		const r = await page.evaluate( async () => {

			const { QUALITY } = await import( '/src/core/config.js' ), { Group, Mesh, BoxGeometry, MeshStandardMaterial } = await import( 'three/webgpu' );
			const g = window.__game, a = g.assets, out = { built: window.__arrays.slice(), sizes: {}, colors: [] };
			const set = a.textureSet( 'tex_facade_tube_' ), was = g.quality;
			for ( const q in QUALITY ) { g.quality = QUALITY[ q ]; const t = a.buildTextureArray( set ); out.sizes[ q ] = [ t.texture.image.width, t.texture.image.data.length ]; if ( q === 'low' ) for ( let k = 0; k < t.count; k ++ ) { const s = 512, o = ( k * s * s + s * 256 + 256 ) * 4; out.colors.push( [ ...t.texture.image.data.slice( o, o + 3 ) ] ); } }
			g.quality = was;

			// a stand-in model with its own points; the procedural one keeps the definition
			g.debug.startNewGame( { hour: 22 } );
			const lampsOf = ( id, anchors ) => {

				const root = new Group(); root.add( new Mesh( new BoxGeometry( 1.8, 1.2, 4.4 ), new MeshStandardMaterial() ) ); root.updateMatrixWorld( true );
				a._models.set( id, { root, animations: [], lods: [], mask: null, tints: null, anchors } );
				g.vehicleRenderer.adopt( id );
				return g.vehicleRenderer.lamps( g.entities.vehicles.find( ( v ) => v.def.id === id )?.def ?? { id } );

			};
			const def = ( id ) => g.vehicleRenderer.sets[ id ].lamps;
			out.procedural = def( 'veh_patrol' );
			out.constants = lampsOf( 'veh_patrol', null );
			const A = { head: { x: 0.5, y: 1.11, z: 2.02 }, tail: { x: 0, y: 1.22, z: - 2.03 }, siren: { x: 0.33, y: 2.44, z: 0.1 }, wheels: [] };
			out.anchors = lampsOf( 'veh_patrol', A );
			out.partly = lampsOf( 'veh_taxi', { head: { x: 0.4, y: 0.7, z: 2 }, tail: { x: 1, y: null, z: 0 } } );

			// and what is really drawn: glow sprites in the space of the vehicle
			for ( const v of [ ...g.entities.vehicles ] ) g.entities.remove( v );
			g.entities.flush();
			const p = g.player, v = g.entities.get( g.debug.spawnVehicle( 'veh_patrol', p.x, p.z + 9, 0 ) );
			v.lights = true; v.lightsAuto = false; v.braking = true; v.sirenOn = true;
			g.debug.view( { eye: [ v.x, 2, v.z - 9 ], target: [ v.x, 1, v.z ] } );
			const { glow } = g.vehicleRenderer, m = glow.instanceMatrix.array;
			out.glow = Array.from( { length: glow.count }, ( _, i ) => [ m[ i * 16 + 12 ] - v.render.x, m[ i * 16 + 13 ] - v.render.y, m[ i * 16 + 14 ] - v.render.z ].map( ( q ) => Math.round( q * 100 ) / 100 ) );
			g.debug.view( null );
			return out;

		} );
		h.log( JSON.stringify( { built: r.built, sizes: r.sizes, glow: r.glow } ) );
		const [ b ] = r.built;
		h.assert( b.ids.join() === 'tex_facade_tube_1,tex_facade_tube_2,tex_facade_tube_4,tex_facade_tube_10' && b.size === 512, 'the city builds the set without the gap, at the size of the preset' );
		h.assert( JSON.stringify( b.meters ) === '[[4.39,6.8],[8,6.8],[5,3.4],[4,4]]', `every layer keeps its own metres: ${ JSON.stringify( b.meters ) }` );
		h.assert( [ [ 220, 60, 50 ], [ 60, 200, 80 ], [ 60, 90, 220 ], [ 230, 210, 60 ] ].every( ( c, k ) => c.every( ( q, i ) => Math.abs( q - r.colors[ k ][ i ] ) < 6 ) ), `layers hold the right pictures: ${ JSON.stringify( r.colors ) }` );
		h.assert( r.sizes.low[ 0 ] === 512 && r.sizes.medium[ 0 ] === 512 && r.sizes.high[ 0 ] === 1024 && r.sizes.ultra[ 0 ] === 1024 && r.sizes.high[ 1 ] === 4 * r.sizes.low[ 1 ], JSON.stringify( r.sizes ) );
		h.assert( r.constants.siren && r.constants.head.y !== r.procedural.head.y, 'constants for a real model without anchors' );
		h.assert( r.anchors.head.y === 1.11 && r.anchors.tail.x === 0 && r.anchors.siren.y === 2.44 && r.partly.head.x === 0.4 && r.partly.tail.y > 0.5, `anchors win one by one: ${ JSON.stringify( [ r.anchors, r.partly ] ) }` );
		const has = ( x, y, z ) => r.glow.some( ( q ) => Math.abs( q[ 0 ] - x ) < 0.06 && Math.abs( q[ 1 ] - y ) < 0.06 && Math.abs( q[ 2 ] - z ) < 0.08 );
		h.assert( has( 0.5, 1.11, 2.08 ) && has( - 0.5, 1.11, 2.08 ) && has( 0, 1.22, - 2.08 ) && r.glow.filter( ( q ) => Math.abs( q[ 1 ] - 1.22 ) < 0.03 ).length === 1 && r.glow.some( ( q ) => Math.abs( Math.abs( q[ 0 ] ) - 0.33 ) < 0.06 && Math.abs( q[ 1 ] - 2.44 ) < 0.06 ), 'glows sit on the anchors, a single tail lamp stays single' );

	} );

	// ---- g: flashing in the finale, in a firefight and in a thunderstorm ---------------------------------------------------

	const flashes = ( page, reduce ) => page.evaluate( ( on ) => {

		const g = window.__game, d = g.debug, { postfx, effects, weather } = g.systems;
		g.render.render = () => {};
		if ( on !== null ) g.setSetting( 'reduceFlashing', on );
		const out = { on: g.settings.reduceFlashing };
		const record = ( seconds, each = () => {} ) => {

			const r = { glitch: [], flash: [], hurt: [], tick: [], tear: [], light: [], sky: [] };
			for ( let i = 0; i < seconds * 60; i ++ ) {

				each( i ); d.step( 1 / 60 );
				for ( const k of [ 'glitch', 'flash', 'hurt', 'tick', 'tear' ] ) r[ k ].push( postfx.get( k ) );
				r.light.push( g.render.fxLights.reduce( ( s, l ) => s + l.intensity, 0 ) ); r.sky.push( g.world.env.hemi.intensity );

			}

			return r;

		};
		d.startNewGame( { hour: 21 } );
		d.mission( 'm6_core' ); d.step( 0.2 );
		for ( let n = 0; n < 12 && g.systems.missions.active?.objective !== g.i18n.t( 'm6.wave' ); n ++ ) { g.player.character.health = 100; d.missionSkip(); d.step( 1 / 60 ); }
		out.finale = record( 10 );
		d.startNewGame( { hour: 21 } ); d.step( 2 );
		const p = g.player, c = p.character;
		c.invulnerable = true;
		out.fight = record( 5, ( i ) => {

			if ( i % 6 === 0 ) g.events.emit( 'weapon:fire', { shooter: c, weapon: 'smg', from: { x: p.x, y: 1.4, z: p.z }, to: { x: p.x, y: 1.2, z: p.z + 20 }, hit: null } );
			if ( i % 15 === 0 ) effects.explosion( p.x + 5 * Math.sin( i ), 0.5, p.z + 8, 5 );
			if ( i % 9 === 0 ) postfx.pulse( 'hurt', 0.6 );

		} );
		d.setWeather( 'rain', 0.1 ); d.step( 3 ); weather.strike( 1 );
		out.storm = record( 2 );
		return out;

	}, reduce );
	const judge = ( r ) => ( {
		finale: { glitch: risesPerSecond( r.finale.glitch, 0.1 ), max: Math.max( ...r.finale.glitch ), light: risesPerSecond( r.finale.light, 6 ), tears: Math.round( r.finale.tick.filter( ( v, i, a ) => i && v !== a[ i - 1 ] ).length / 10 ), jump: Math.max( ...r.finale.tear.filter( ( v, i, a ) => i && r.finale.tick[ i ] !== r.finale.tick[ i - 1 ] ) ) },
		fight: { light: risesPerSecond( r.fight.light, 6 ), peak: Math.max( ...r.fight.light ), flash: Math.max( ...r.fight.flash ), hurt: risesPerSecond( r.fight.hurt, 0.1 ) },
		storm: { sky: risesPerSecond( r.storm.sky, 0.1 ), swing: Math.max( ...r.storm.sky ) - Math.min( ...r.storm.sky ) }
	} );
	await boot( 'reduced flashing', { quality: 'medium' }, async ( page ) => {

		h.assert( await page.evaluate( () => window.__game.qualityName === 'medium' && window.__game.settings.reduceFlashing === true ), 'plain #medium picks the preset, the setting is on by default' );
		await page.click( '#btn-settings' );
		h.assert( await visible( page, '[data-key=reduceFlashing]' ), 'the setting is on its page' );
		await page.keyboard.press( 'Escape' );
		const on = judge( await flashes( page, true ) ), off = judge( await flashes( page, false ) );
		h.log( 'on ', JSON.stringify( on ) ); h.log( 'off', JSON.stringify( off ) );
		h.assert( on.finale.max > 0.39 && off.finale.max > 0.9, 'the finale was really running' );
		for ( const v of [ on.finale.glitch, on.finale.light, on.finale.tears, on.fight.light, on.fight.hurt, on.storm.sky ] ) h.assert( v <= 3, `at most three per second: ${ JSON.stringify( on ) }` );
		h.assert( on.finale.jump < 0.02 && on.finale.max <= 0.4 && on.fight.flash <= 0.15 && on.fight.peak < off.fight.peak * 0.6 && on.storm.swing < off.storm.swing * 0.6, 'and weaker; tears change place only while they are invisible' );
		h.assert( off.finale.tears >= 12 && off.fight.light > 3, 'with the setting off everything is as designed' );

	} );
	await boot( 'reduced motion of the system', { quality: 'medium', context: await browser.newContext( { viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' } ) }, async ( page, { shot } ) => {

		await page.evaluate( () => window.__game.setSetting( 'reduceFlashing', false ) );
		const r = judge( await flashes( page, null ) );
		h.assert( r.finale.tears <= 3 && r.fight.light <= 3 && r.finale.max <= 0.4, `the system preference wins: ${ JSON.stringify( r ) }` );
		await page.evaluate( () => window.__game.quitToMenu() );
		await page.click( '#btn-settings' );
		const row = await page.evaluate( () => { const e = document.querySelector( '[data-key=reduceFlashing]' ); e.click(); return [ e.querySelector( '.value' ).textContent, window.__game.i18n.t( 'set.on' ), window.__game.settings.reduceFlashing ]; } );
		h.assert( row[ 0 ] === row[ 1 ] && row[ 2 ] === false, 'the row shows that it is forced on' );
		await shot( 'settings-forced' );

	} );

	// ---- touch screens, and names on the small map --------------------------------------------------------------------------

	for ( const [ w, hgt ] of [ [ 844, 390 ], [ 390, 844 ] ] ) await boot( `touch ${ w }x${ hgt }`, { controls: true, context: await browser.newContext( { viewport: { width: w, height: hgt }, hasTouch: true, isMobile: true } ) }, async ( page, { shot } ) => {

		h.assert( await visible( page, '.touch-note' ), 'notice on the title' );
		const cut = await page.evaluate( () => { const n = document.querySelector( '.touch-note' ).getBoundingClientRect(), hit = ( r ) => Math.min( r.right, n.right ) > Math.max( r.left, n.left ) && Math.min( r.bottom, n.bottom ) > Math.max( r.top, n.top ); return n.bottom > innerHeight || n.right > innerWidth || n.top < 0 || [ ...document.querySelectorAll( '.item, .logo, .subtitle-line, claude-share' ) ].some( ( e ) => hit( e.getBoundingClientRect() ) ); } );
		await shot( `touch-${ w }` );
		h.assert( ! cut, 'the notice is whole and covers nothing' );
		await page.evaluate( () => window.__game.i18n.setLanguage( 'en' ) );
		await shot( `touch-${ w }-en` );
		await page.tap( '#btn-start' );
		await page.waitForFunction( () => window.__game.time > 0.2 );
		h.assert( await visible( page, '.objective' ) && await page.evaluate( () => document.querySelector( '.obj-text' ).textContent === 'Meet Dì Sáu' ), 'the first objective on a phone' );
		await shot( `touch-${ w }-play` );
		await page.tap( '.touch-pause' );
		h.assert( await page.evaluate( () => window.__game.state === 'paused' ), 'a way back without a keyboard' );

	} );
	h.assert( ! await visible( main, '.touch-note' ), 'no notice with a mouse' );
	await boot( 'small map', { view: { width: 640, height: 360 } }, async ( page, { shot } ) => {

		await page.evaluate( () => { const g = window.__game; g.debug.startNewGame( { hour: 12 } ); g.pause(); g.systems.bigmap.openFromMenu(); } );
		for ( const lang of [ 'vi', 'en' ] ) for ( let zoom = 0; zoom < 5; zoom ++ ) {

			if ( lang === 'vi' && zoom === 0 ) await shot( 'map-640' );
			const hit = await page.evaluate( ( l ) => {

				const g = window.__game, m = g.systems.bigmap;
				if ( g.settings.language !== l ) g.i18n.setLanguage( l );
				m.update( 0 );
				for ( const b of document.querySelectorAll( '.map-help, .map-btn' ) ) { const r = b.getBoundingClientRect(); if ( r.width ) for ( const n of m.names ) if ( n.x1 > r.left && n.x0 < r.right && n.y1 > r.top && n.y0 < r.bottom ) return `${ n.text } under ${ b.textContent }`; }
				return null;

			}, lang );
			h.assert( ! hit, `map ${ lang } ${ zoom }: ${ hit }` );
			await page.mouse.move( 420, 200 ); await page.mouse.wheel( 0, zoom < 2 ? 200 : - 150 ); await page.waitForTimeout( 100 );

		}
		await shot( 'map-640-far' );

	} );

}
