#!/usr/bin/env node
// Lists game/ as publish batches: node tools/publish-list.mjs [outDir]  ->  batch-1.json, batch-2.json ... ({ as, path } entries, index.html first).
import { readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath( new URL( '../game', import.meta.url ) );
const OUT = process.argv[ 2 ] ?? fileURLToPath( new URL( '../.publish', import.meta.url ) );
const SKIP = /(^|\/)(\.DS_Store|sfx_manifest\.json|.*\.map)$/;
const MAX_FILES = 250, MAX_BYTES = 60 * 1024 * 1024;

const files = [];
( function walk( dir ) { for ( const f of readdirSync( dir ).sort() ) { const p = join( dir, f ), st = statSync( p ); if ( st.isDirectory() ) walk( p ); else files.push( { as: relative( ROOT, p ).split( '\\' ).join( '/' ), path: p, size: st.size } ); } } )( ROOT );
const list = files.filter( ( f ) => ! SKIP.test( f.as ) ).sort( ( a, b ) => ( b.as === 'index.html' ) - ( a.as === 'index.html' ) );
const batches = [ [] ];
let bytes = 0;
for ( const f of list ) {

	if ( f.size > 32 * 1024 * 1024 ) throw new Error( `${ f.as } is larger than 32 MiB` );
	if ( batches.at( - 1 ).length >= MAX_FILES || bytes + f.size > MAX_BYTES ) { batches.push( [] ); bytes = 0; }
	batches.at( - 1 ).push( { as: /\.[a-z0-9]+$/i.test( f.as ) ? f.as : `${ f.as }.txt`, path: f.path } ); bytes += f.size;

}

mkdirSync( OUT, { recursive: true } );
batches.forEach( ( b, i ) => writeFileSync( join( OUT, `batch-${ i + 1 }.json` ), JSON.stringify( b ) ) );
const total = list.reduce( ( s, f ) => s + f.size, 0 );
console.log( `${ list.length } files, ${ ( total / 1048576 ).toFixed( 1 ) } MiB, ${ batches.length } batch(es): ${ batches.map( ( b ) => b.length ).join( ' + ' ) }` );
const odd = list.filter( ( f ) => ! /\.(html|js|css|json|glb|mp3|wav|jpg|jpeg|png|webp|gif|svg|woff2|txt)$|LICENSE$/.test( f.as ) );
if ( odd.length ) console.log( 'unexpected file types:', odd.map( ( f ) => f.as ).join( ', ' ) );
