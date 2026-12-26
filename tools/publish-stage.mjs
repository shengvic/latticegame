#!/usr/bin/env node
// Publishing in two steps, so that what is checked is exactly what is sent:
//   node tools/publish-stage.mjs snapshot   copy game/ into .p-next/ (the files as they are served: no source maps,
//                                           extension-less files as .txt), compare with .p/ (the last published copy)
//                                           and write .publish/next.json = { files: [{ as, path }], remove: [...] }
//   node tools/publish-stage.mjs commit     after a successful publish: .p-next/ becomes .p/
// .p-next/ holds only the artifact's files, so it is also the folder to open in the viewer check before publishing.
import { readdirSync, statSync, writeFileSync, mkdirSync, rmSync, copyFileSync, chmodSync, existsSync, renameSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath( new URL( '..', import.meta.url ) );
const GAME = join( ROOT, 'game' ), LAST = join( ROOT, '.p' ), NEXT = join( ROOT, '.p-next' ), OUT = join( ROOT, '.publish' );
const SKIP = /(^|\/)(\.DS_Store|sfx_manifest\.json|.*\.map|.*\.part)$/;
const SERVED = /\.(html|js|css|json|txt|png|jpg|jpeg|webp|gif|svg|ico|mp3|wav|ogg|wasm|woff2|ttf)$/i; // what the viewer serves; .glb / .bin / .gltf get 415

const walk = ( dir, base = dir, out = [] ) => { for ( const f of readdirSync( dir ).sort() ) { const p = join( dir, f ); if ( statSync( p ).isDirectory() ) walk( p, base, out ); else out.push( relative( base, p ).split( '\\' ).join( '/' ) ); } return out; };
const sha = ( p ) => createHash( 'sha1' ).update( readFileSync( p ) ).digest( 'hex' );

const cmd = process.argv[ 2 ];
if ( cmd === 'snapshot' ) {

	rmSync( NEXT, { recursive: true, force: true } );
	const refused = [];
	let bytes = 0;
	for ( const rel of walk( GAME ) ) {

		if ( SKIP.test( rel ) ) continue;
		const as = /\.[a-z0-9]+$/i.test( rel ) ? rel : `${ rel }.txt`;
		if ( ! SERVED.test( as ) ) { refused.push( as ); continue; }
		const dst = join( NEXT, as );
		mkdirSync( dirname( dst ), { recursive: true } );
		copyFileSync( join( GAME, rel ), dst );
		chmodSync( dst, 0o644 );
		bytes += statSync( dst ).size;

	}
	const next = walk( NEXT ), last = existsSync( LAST ) ? walk( LAST ) : [];
	const lastSet = new Set( last ), nextSet = new Set( next );
	const added = next.filter( ( f ) => ! lastSet.has( f ) );
	const changed = next.filter( ( f ) => lastSet.has( f ) && ( statSync( join( NEXT, f ) ).size !== statSync( join( LAST, f ) ).size || sha( join( NEXT, f ) ) !== sha( join( LAST, f ) ) ) );
	const remove = last.filter( ( f ) => ! nextSet.has( f ) );
	const files = [ ...changed, ...added ].sort( ( a, b ) => ( b === 'index.html' ) - ( a === 'index.html' ) || a.localeCompare( b ) ).map( ( as ) => ( { as, path: join( NEXT, as ) } ) );
	mkdirSync( OUT, { recursive: true } );
	writeFileSync( join( OUT, 'next.json' ), JSON.stringify( { files, remove } ) );
	const size = files.reduce( ( s, f ) => s + statSync( f.path ).size, 0 );
	console.log( `${ next.length } files, ${ ( bytes / 1048576 ).toFixed( 1 ) } MiB in .p-next` );
	console.log( `to publish: ${ changed.length } changed, ${ added.length } added (${ ( size / 1048576 ).toFixed( 1 ) } MiB), ${ remove.length } to remove -> .publish/next.json` );
	if ( files.length > 256 ) console.log( `more than 256 files: publish in ${ Math.ceil( files.length / 250 ) } calls` );
	if ( refused.length ) console.log( `NOT staged (the viewer does not serve these types): ${ refused.join( ', ' ) }` );
	for ( const [ label, list ] of [ [ 'changed', changed ], [ 'added', added ], [ 'remove', remove ] ] ) if ( list.length ) console.log( `  ${ label }: ${ list.slice( 0, 12 ).join( ' ' ) }${ list.length > 12 ? ` … (+${ list.length - 12 })` : '' }` );

} else if ( cmd === 'commit' ) {

	if ( ! existsSync( NEXT ) ) throw new Error( 'no .p-next: run snapshot first' );
	rmSync( LAST, { recursive: true, force: true } );
	renameSync( NEXT, LAST );
	console.log( '.p-next is now .p (the published copy)' );

} else console.log( 'usage: node tools/publish-stage.mjs snapshot | commit' );
