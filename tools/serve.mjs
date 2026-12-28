#!/usr/bin/env node
// Tiny static server for game/. Usage: node tools/serve.mjs [port]  (or PORT env, default 8080)
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath( new URL( '../game', import.meta.url ) );
const MIME = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
	'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
	'.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wasm': 'application/wasm',
	'.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};

/**
 * Starts the server; port 0 picks a free one; `root` serves another game folder; `extra` headers go on every answer
 * (the performance tool asks for cross-origin isolation to get a fine clock). Resolves to { server, port, url }.
 */
export function serve( port = 8080, root = ROOT, extra = {} ) {

	const server = createServer( ( req, res ) => {

		let path;
		try { path = decodeURIComponent( new URL( req.url, 'http://x' ).pathname ); } catch { res.writeHead( 400 ).end(); return; }
		if ( path.endsWith( '/' ) ) path += 'index.html';
		const file = normalize( join( root, path ) );
		if ( ! file.startsWith( root + sep ) ) { res.writeHead( 403 ).end(); return; }

		let st;
		try { st = statSync( file ); } catch { /* 404 below */ }
		if ( ! st || ! st.isFile() ) { res.writeHead( 404, { 'Content-Type': 'text/plain' } ).end( 'not found' ); return; }

		const headers = { 'Content-Type': MIME[ extname( file ).toLowerCase() ] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', ...extra };
		const range = /^bytes=(\d*)-(\d*)$/.exec( req.headers.range ?? '' );
		if ( range && ( range[ 1 ] || range[ 2 ] ) ) {

			const start = range[ 1 ] ? Number( range[ 1 ] ) : Math.max( 0, st.size - Number( range[ 2 ] ) );
			const end = range[ 1 ] && range[ 2 ] ? Math.min( Number( range[ 2 ] ), st.size - 1 ) : st.size - 1;
			if ( start > end ) { res.writeHead( 416, { 'Content-Range': `bytes */${ st.size }` } ).end(); return; }
			res.writeHead( 206, { ...headers, 'Content-Range': `bytes ${ start }-${ end }/${ st.size }`, 'Content-Length': end - start + 1 } );
			createReadStream( file, { start, end } ).pipe( res );
			return;

		}

		res.writeHead( 200, { ...headers, 'Content-Length': st.size } );
		if ( req.method === 'HEAD' ) res.end(); else createReadStream( file ).pipe( res );

	} );

	return new Promise( ( resolve, reject ) => {

		server.once( 'error', reject );
		server.listen( port, () => resolve( { server, port: server.address().port, url: `http://localhost:${ server.address().port }/` } ) );

	} );

}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) {

	const { url } = await serve( Number( process.argv[ 2 ] ?? process.env.PORT ?? 8080 ) );
	console.log( `LATTICE dev server: ${ url }` );

}
