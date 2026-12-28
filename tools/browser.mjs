import { chromium } from '/opt/node-tools/node_modules/playwright/index.mjs';
import { serve } from './serve.mjs';
import { mkdir } from 'node:fs/promises';
import { mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';

export const SHOTS = new URL( '../shots/', import.meta.url ).pathname;
// Without the Vulkan + ANGLE switches this Chromium loses the WebGPU device on the first canvas present, even for a trivial scene.
const ARGS = { webgpu: [ '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--use-vulkan=swiftshader', '--enable-features=Vulkan,WebGPU', '--disable-vulkan-surface' ], webgl2: [] };

// Several programmers test in parallel on one small machine: at most SLOTS browsers run at once, the rest queue here.
const LOCKS = new URL( '../.locks/', import.meta.url ).pathname;
const SLOTS = Number( process.env.LATTICE_SLOTS ?? 4 );
const held = new Set();
process.on( 'exit', () => { for ( const dir of held ) try { rmSync( dir, { recursive: true, force: true } ); } catch { /* ignore */ } } );

async function acquireSlot() {

	if ( process.env.LATTICE_SLOT_HELD ) return ''; // the parent process holds a slot and runs its jobs one by one
	mkdirSync( LOCKS, { recursive: true } );
	for ( ;; ) {

		for ( let i = 0; i < SLOTS; i ++ ) {

			const dir = `${ LOCKS }slot-${ i }`;
			try { mkdirSync( dir ); writeFileSync( `${ dir }/pid`, String( process.pid ) ); held.add( dir ); return dir; } catch { /* taken */ }
			try { process.kill( Number( readFileSync( `${ dir }/pid`, 'utf8' ) ), 0 ); } catch ( e ) {

				// the owner died without cleaning up (or is only just writing its pid: then the folder is brand new)
				let old = false;
				try { old = Date.now() - statSync( dir ).mtimeMs > 15000; } catch { /* gone */ }
				if ( e.code === 'ESRCH' || ( e.code === 'ENOENT' && old ) ) try { rmSync( dir, { recursive: true, force: true } ); } catch { /* ignore */ }

			}

		}

		await new Promise( ( r ) => setTimeout( r, 1000 + Math.random() * 2000 ) );

	}

}

function releaseSlot( dir ) { if ( ! dir ) return; held.delete( dir ); try { rmSync( dir, { recursive: true, force: true } ); } catch { /* ignore */ } }

/** Browser noise that does not come from the game. */
const IGNORE = [ /No available adapters/, /GPU stall due to ReadPixels/, /Automatic fallback to software WebGL/, /WebGPU is not available, running under WebGL2 backend/, /powerPreference option is currently ignored/ ];

/**
 * Starts server + browser and loads the game.
 * @param {{ backend?: 'webgpu'|'webgl2', quality?: string, width?: number, height?: number, route?: (page) => Promise<void>, allow?: RegExp[], root?: string, flags?: string[] }} opts
 *   allow: console messages and URLs that may fail (tests of loading errors); root: serve this game folder instead of ../game
 *   (to measure another checkout with these tools); flags: more Chromium switches; isolate: cross-origin isolated page
 *   (performance.now() then resolves 5 µs instead of 100 µs)
 * @returns {Promise<{ page, errors: string[], helpers, close(): Promise<void> }>}
 */
export async function openGame( { backend = 'webgpu', quality = 'low', width = 800, height = 450, route = null, allow = [], root = undefined, flags = [], isolate = false } = {} ) {

	const slot = await acquireSlot();
	const server = await serve( 0, root, isolate ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {} );
	let browser;
	try { browser = await chromium.launch( { args: [ ...ARGS[ backend ], ...flags ] } ); } catch ( e ) { releaseSlot( slot ); server.server.close(); throw e; }
	const page = await browser.newPage( { viewport: { width, height } } );
	page.setDefaultTimeout( 300000 );
	const errors = [];
	page.on( 'console', ( m ) => { const t = m.text(); if ( ( m.type() === 'error' || m.type() === 'warning' ) && ! IGNORE.concat( allow ).some( ( r ) => r.test( t ) ) ) errors.push( `[${ m.type() }] ${ t }` ); } );
	page.on( 'pageerror', ( e ) => errors.push( `[pageerror] ${ e.name }: ${ e.message }\n${ e.stack }` ) );
	page.on( 'requestfailed', ( r ) => allow.some( ( a ) => a.test( r.url() ) ) || errors.push( `[requestfailed] ${ r.url() } ${ r.failure()?.errorText }` ) );
	page.on( 'response', ( r ) => { if ( r.status() >= 400 && ! allow.some( ( a ) => a.test( r.url() ) ) ) errors.push( `[http ${ r.status() }] ${ r.url() }` ); } );
	if ( route ) await route( page );
	await mkdir( SHOTS, { recursive: true } );
	await page.goto( `${ server.url }#quality=${ quality }` );

	const helpers = {

		backend,
		log: ( ...a ) => console.log( `  [${ backend }]`, ...a ),
		/** Calls game.debug[name](...args) in the page. */
		debug: ( name, ...args ) => page.evaluate( ( [ n, a ] ) => window.__game.debug[ n ]( ...a ), [ name, args ] ),
		step: ( seconds ) => page.evaluate( ( s ) => window.__game.debug.step( s ), seconds ),
		player: () => page.evaluate( () => window.__game.debug.player() ),
		stats: () => page.evaluate( () => window.__game.debug.stats() ),
		/** Waits for fresh frames, then writes shots/<name>.png. */
		async shot( name ) { await helpers.debug( 'frames', 3 ); await page.screenshot( { path: `${ SHOTS }${ name }.png`, timeout: 300000 } ); helpers.log( `shots/${ name }.png` ); },
		assert( cond, message ) { if ( ! cond ) throw new Error( `assertion failed: ${ message }` ); }

	};
	const close = async () => { page.removeAllListeners(); try { await browser.close(); } finally { releaseSlot( slot ); } server.server.closeAllConnections?.(); server.server.close(); };
	try {

		await page.waitForFunction( () => window.__game?.state === 'menu' || ! document.getElementById( 'fatal' ).hidden, null, { timeout: 300000, polling: 200 } );

	} catch ( e ) { errors.push( `[boot] ${ e.message } state=${ await page.evaluate( () => window.__game?.state ).catch( () => '?' ) }` ); }
	await page.evaluate( () => window.__game?.render.renderer?.backend.device?.lost.then( ( i ) => console.error( `WebGPU device lost: ${ i.reason } ${ i.message }` ) ) && 0 ).catch( () => {} );
	return { page, errors, helpers, close };

}

/** Tiny `--key value` / `--flag` parser; the rest lands in `_`. */
export function parseArgs( argv ) {

	const out = { _: [] };
	for ( let i = 0; i < argv.length; i ++ ) {

		if ( argv[ i ].startsWith( '--' ) ) { const k = argv[ i ].slice( 2 ); out[ k ] = argv[ i + 1 ] !== undefined && ! argv[ i + 1 ].startsWith( '--' ) ? argv[ ++ i ] : true; } else out._.push( argv[ i ] );

	}

	return out;

}
