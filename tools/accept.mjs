/**
 * node tools/accept.mjs [scenario ...] [--backend webgpu|webgl2] [--quality low]
 * Runs every tools/acceptance/*.mjs (alphabetical) on both backends; each gets a freshly loaded page.
 */
import { readdir } from 'node:fs/promises';
import { openGame, parseArgs } from './browser.mjs';

const args = parseArgs( process.argv.slice( 2 ) );
const dir = new URL( './acceptance/', import.meta.url );
const names = ( await readdir( dir ) ).filter( ( f ) => f.endsWith( '.mjs' ) ).map( ( f ) => f.slice( 0, - 4 ) ).filter( ( n ) => ! args._.length || args._.includes( n ) ).sort();
if ( ! names.length ) { console.error( 'no matching scenario' ); process.exit( 1 ); }
let failed = 0;

for ( const backend of args.backend ? [ args.backend ] : [ 'webgpu', 'webgl2' ] ) for ( const name of names ) {

	const t0 = Date.now();
	const { run, options = {} } = await import( new URL( `${ name }.mjs`, dir ) );
	const game = await openGame( { backend, quality: args.quality ?? 'low', ...options } );
	let error = null;
	try {

		const actual = await game.page.evaluate( () => window.__game?.render.backendName );
		if ( actual !== backend ) throw new Error( `wanted ${ backend }, got ${ actual }` );
		if ( ! game.errors.length ) await run( game.page, game.helpers );
		await game.helpers.debug( 'frames', 2 );

	} catch ( e ) { error = e; }

	await game.close();
	const bad = [ ...new Set( game.errors ) ];
	const ok = ! error && ! bad.length;
	if ( ! ok ) failed ++;
	console.log( `${ ok ? 'PASS' : 'FAIL' } ${ backend } ${ name } (${ ( ( Date.now() - t0 ) / 1000 ).toFixed( 1 ) }s)` );
	if ( error ) console.log( '   ', error.message.slice( 0, 1500 ) );
	for ( const b of bad.slice( 0, 12 ) ) console.log( '   ', b.slice( 0, 1500 ) );

}

process.exit( failed ? 1 : 0 );
