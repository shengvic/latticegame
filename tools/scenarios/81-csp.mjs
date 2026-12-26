/**
 * Boots the game with the shipped manifest the way the published page serves it: its content security policy, and 415 for
 * .glb and other binary types, so models have to come wrapped (`python3 pipeline/build_manifest.py --wrap-glb`).
 * Every model has to be the real one. Then small models with good, missing, broken and stalled textures: a bad texture ends
 * like a failed model (fallback), it never hangs and never leaves a grey model.
 */
import { deflateSync } from 'node:zlib';

// what the host page sends
const POLICY = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: blob: https://fonts.gstatic.com; media-src 'self' data: blob:; connect-src 'self' blob: https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self' blob:; form-action 'self'; frame-src 'self' blob: data:; object-src 'none'; base-uri 'self'; sandbox allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups";
// ... and the file types it refuses with 415
const REFUSED = /\.(glb|gltf|bin|dat|zip)$/;

/** 2 x 2 red PNG. */
function png() {

	const crc = ( b ) => { let c = ~ 0; for ( const v of b ) { c ^= v; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? ( c >>> 1 ) ^ 0xedb88320 : c >>> 1; } return ~ c >>> 0; };
	const chunk = ( type, data ) => { const o = Buffer.alloc( 12 + data.length ); o.writeUInt32BE( data.length ); o.write( type, 4, 'latin1' ); data.copy( o, 8 ); o.writeUInt32BE( crc( o.subarray( 4, 8 + data.length ) ), 8 + data.length ); return o; };
	const head = Buffer.alloc( 13 ); head.writeUInt32BE( 2 ); head.writeUInt32BE( 2, 4 ); head.set( [ 8, 2, 0, 0, 0 ], 8 );
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', head ), chunk( 'IDAT', deflateSync( Buffer.from( [ 0, 255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 0, 0 ] ) ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}

/** One textured triangle; the image is embedded, or a file next to the model when `uri` is given. */
function glb( uri ) {

	const image = png(), pad = ( b, fill ) => Buffer.concat( [ b, Buffer.alloc( ( 4 - b.length % 4 ) % 4, fill ) ] );
	const bin = pad( Buffer.concat( [ Buffer.from( new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1 ] ).buffer ), image ] ), 0 );
	const json = pad( Buffer.from( JSON.stringify( {
		asset: { version: '2.0' }, scene: 0, scenes: [ { nodes: [ 0 ] } ], nodes: [ { mesh: 0 } ],
		meshes: [ { primitives: [ { attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 } ] } ],
		materials: [ { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } } ], textures: [ { source: 0 } ],
		images: [ uri ? { uri } : { bufferView: 2, mimeType: 'image/png' } ],
		accessors: [ { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [ 0, 0, 0 ], max: [ 1, 1, 0 ] }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' } ],
		bufferViews: [ { buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }, { buffer: 0, byteOffset: 60, byteLength: image.length } ],
		buffers: [ { byteLength: bin.length } ]
	} ) ), 0x20 );
	const head = ( n, type ) => { const b = Buffer.alloc( 8 ); b.writeUInt32LE( n ); b.write( type, 4, 'latin1' ); return b; };
	const top = Buffer.alloc( 12 ); top.write( 'glTF', 0, 'latin1' ); top.writeUInt32LE( 2, 4 ); top.writeUInt32LE( 28 + json.length + bin.length, 8 );
	return Buffer.concat( [ top, head( json.length, 'JSON' ), json, head( bin.length, 'BIN\0' ), bin ] );

}

const URIS = { embedded: null, file: 'tex/good.png', missing: 'tex/missing.png', broken: 'tex/broken.png', stalled: 'tex/stalled.png' };

export const options = {

	allow: [ /allow-scripts and allow-same-origin/, /data:text\/plain,x/, /csp_(missing|broken|stalled)/, /csp-test\//, /status of 404/ ],

	async route( page ) {

		await page.addInitScript( () => { window.__csp = []; document.addEventListener( 'securitypolicyviolation', ( e ) => window.__csp.push( `${ e.effectiveDirective } ${ e.blockedURI } ${ e.sourceFile }:${ e.lineNumber }` ) ); } );
		await page.route( ( url ) => url.pathname === '/' || url.pathname === '/index.html', async ( r ) => {

			const response = await r.fetch();
			await r.fulfill( { response, headers: { ...response.headers(), 'content-security-policy': POLICY } } );

		} );
		await page.route( ( url ) => REFUSED.test( url.pathname ), ( r ) => r.fulfill( { status: 415, body: 'Unsupported Media Type' } ) );
		await page.route( '**/csp-test/**', ( r ) => {

			const name = new URL( r.request().url() ).pathname.split( '/' ).pop();
			if ( name.endsWith( '.glb.json' ) ) return r.fulfill( { json: { glb: glb( URIS[ name.slice( 0, - 9 ) ] ).toString( 'base64' ) } } );
			if ( name === 'good.png' ) return r.fulfill( { body: png(), contentType: 'image/png' } );
			if ( name === 'broken.png' ) return r.fulfill( { body: 'not a picture', contentType: 'image/png' } );
			if ( name === 'missing.png' ) return r.fulfill( { status: 404, body: '' } );
			// stalled.png: never answered

		} );

	}

};

export async function run( page, h ) {

	const plain = await page.evaluate( () => Object.values( window.__game.assets.manifest.models ).flatMap( ( m ) => [ m, ...( m.lods ?? [] ) ] ).map( ( m ) => m.url ).filter( ( u ) => /\.(glb|gltf|bin|dat|zip)$/.test( u ) ) );
	h.assert( plain.length === 0, `the manifest lists only files the host serves (${ plain.length } plain, e.g. ${ plain[ 0 ] })` );
	const enforced = await page.evaluate( async () => { try { await fetch( 'data:text/plain,x' ); return false; } catch { return true; } } );
	const own = await page.evaluate( () => window.__csp.splice( 0 ) );
	h.assert( enforced && own.at( - 1 )?.startsWith( 'connect-src data' ), `the policy is in force (${ JSON.stringify( own ) })` );
	h.assert( own.length === 1, `nothing the game does is blocked while it boots (${ own.length - 1 }): ${ own.slice( 0, 6 ).join( ' | ' ) }` );

	await h.debug( 'startNewGame', { hour: 15 } );
	await page.waitForFunction( () => window.__game.assets.status.pending.size === 0, null, { timeout: 120000, polling: 200 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, a = g.assets, models = Object.keys( a.manifest.models );
		d.setAmbient( 0 );
		const c = g.entities.get( d.spawnCharacter( 'char_guard', p.x + 2, p.z + 3, 0 ) );
		d.spawnVehicle( 'veh_taxi', p.x + 5, p.z + 5, 0 );
		d.step( 0.4 );
		const bare = models.filter( ( id ) => { let map = false, mesh = false; a.getModel( id )?.root.traverse( ( o ) => { if ( o.isMesh ) { mesh = true; if ( o.material.map?.image ) map = true; } } ); return ! mesh || ( /^(char|veh)_/.test( id ) && ! map ); } );
		return { failed: a.status.failed, done: a.status.done, total: a.status.total, models: models.length, bare, guard: ! c.visual.blocky, player: ! p.character.visual.blocky, sets: g.vehicleRenderer.sets.veh_taxi.real, tinted: models.filter( ( id ) => /^veh_/.test( id ) && a.manifest.models[ id ].tintMask && a.getModel( id )?.mask && g.vehicleRenderer.sets[ id ].real ).length, animated: models.filter( ( id ) => /^char_/.test( id ) && a.getModel( id )?.animations.length && a.getModel( id ).lods.length ).length, props: models.filter( ( id ) => /^prop_/.test( id ) && a.getModel( id ) ).length, weapons: models.filter( ( id ) => /^wpn_/.test( id ) && a.getModel( id ) ).length };

	} );
	h.log( JSON.stringify( r ) );
	h.assert( r.failed.length === 0 && r.done === r.total, `every asset loaded (${ r.done }/${ r.total }, failed: ${ r.failed })` );
	h.assert( r.guard && r.player, 'characters use the real model' );
	h.assert( r.sets && r.tinted > 0, `vehicles use the real models, ${ r.tinted } of them with a paint mask` );
	h.assert( r.animated > 0 && r.props > 0 && r.weapons > 0, 'characters with clips and distance levels, props and weapons are real' );
	h.assert( r.bare.length === 0, `every character and vehicle has its texture (without: ${ r.bare })` );
	await h.shot( `81-${ h.backend }-csp` );

	const t = await page.evaluate( async ( names ) => {

		const a = window.__game.assets, out = {}, unhandled = [], on = ( e ) => unhandled.push( String( e.reason ) );
		addEventListener( 'unhandledrejection', on );
		a.timing.stall = 1500;
		for ( const n of names ) {

			const id = `csp_${ n }`, t0 = performance.now();
			a.manifest.models[ id ] = { url: `csp-test/${ n }.glb.json` };
			await a._loadModel( id );
			let map = null;
			a.getModel( id )?.root.traverse( ( o ) => { map ??= o.material?.map ?? null; } );
			out[ n ] = { model: !! a.getModel( id ), map: map?.image?.width ?? 0, failed: a.status.failed.includes( id ), ms: Math.round( performance.now() - t0 ) };

		}

		await new Promise( ( f ) => setTimeout( f, 100 ) );
		removeEventListener( 'unhandledrejection', on );
		return { out, unhandled };

	}, Object.keys( URIS ) );
	h.log( JSON.stringify( t ) );
	for ( const n of [ 'embedded', 'file' ] ) h.assert( t.out[ n ].model && t.out[ n ].map === 2 && ! t.out[ n ].failed, `${ n } texture arrives` );
	for ( const n of [ 'missing', 'broken', 'stalled' ] ) h.assert( ! t.out[ n ].model && t.out[ n ].failed, `${ n } texture ends in the fallback` );
	h.assert( t.unhandled.length === 0, `no unhandled rejection (${ t.unhandled })` );

	const blocked = await page.evaluate( () => window.__csp );
	h.assert( blocked.length === 0, `no policy violation while playing: ${ blocked.slice( 0, 6 ).join( ' | ' ) }` );

}
