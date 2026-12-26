#!/usr/bin/env node
// Copies the three.js build files and the addons we use into game/vendor/three (no bundler).
import { cpSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const src = join( root, 'node_modules/three' );
const dst = join( root, 'game/vendor/three' );

const BUILD = [ 'three.core.js', 'three.nodes.js', 'three.webgpu.js', 'three.tsl.js' ];
// Paths relative to examples/jsm. A directory copies recursively.
const ADDONS = [
	'loaders/GLTFLoader.js',
	'libs/meshopt_decoder.module.js',
	'utils/BufferGeometryUtils.js',
	'utils/SkeletonUtils.js',
	'tsl/display'
];

rmSync( dst, { recursive: true, force: true } );
mkdirSync( join( dst, 'build' ), { recursive: true } );
for ( const f of BUILD ) cpSync( join( src, 'build', f ), join( dst, 'build', f ) );
for ( const f of ADDONS ) {

	const to = join( dst, 'addons', f );
	mkdirSync( dirname( to ), { recursive: true } );
	cpSync( join( src, 'examples/jsm', f ), to, { recursive: true } );

}

cpSync( join( src, 'LICENSE' ), join( dst, 'LICENSE' ) );
console.log( `vendored three ${ JSON.parse( readFileSync( join( src, 'package.json' ) ) ).version } -> game/vendor/three` );
