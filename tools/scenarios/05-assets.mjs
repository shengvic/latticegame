/**
 * Runs the asset paths with a synthetic manifest: GLBs from pipeline/work (when present), generated texture tiles, and
 * entries that are missing or broken on purpose. Nothing is written to game/assets.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WORK = new URL( '../../pipeline/work/', import.meta.url ).pathname;

/** Minimal PNG encoder (RGB). */
function png( w, h, pixel ) {

	const raw = Buffer.alloc( ( w * 3 + 1 ) * h );
	for ( let y = 0; y < h; y ++ ) for ( let x = 0; x < w; x ++ ) raw.set( pixel( x / w, y / h ), y * ( w * 3 + 1 ) + 1 + x * 3 );
	const crc = ( b ) => { let c = ~ 0; for ( const v of b ) { c ^= v; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? ( c >>> 1 ) ^ 0xedb88320 : c >>> 1; } return ~ c >>> 0; };
	const chunk = ( type, data ) => { const o = Buffer.alloc( 12 + data.length ); o.writeUInt32BE( data.length ); o.write( type, 4, 'latin1' ); data.copy( o, 8 ); o.writeUInt32BE( crc( o.subarray( 4, 8 + data.length ) ), 8 + data.length ); return o; };
	const head = Buffer.alloc( 13 ); head.writeUInt32BE( w ); head.writeUInt32BE( h, 4 ); head.set( [ 8, 2, 0, 0, 0 ], 8 );
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', head ), chunk( 'IDAT', deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}

const facade = ( base ) => png( 128, 128, ( u, v ) => { const a = ( u * 4 ) % 1, b = ( v * 2 ) % 1; return a > 0.25 && a < 0.75 && b > 0.2 && b < 0.75 ? [ 24, 30, 38 ] : v > 0.97 ? [ 230, 40, 40 ] : base; } ); // red line = bottom of the image

export const options = { async route( page ) {

	const models = {}, files = {}, textures = {};
	for ( const dir of [ 'people', 'props', 'vehicles' ] ) if ( existsSync( WORK + dir ) ) for ( const f of readdirSync( WORK + dir ) ) if ( f.endsWith( '.glb' ) ) { models[ f.slice( 0, - 4 ) ] = { url: `assets/test/${ f }` }; files[ f ] = WORK + dir + '/' + f; }
	const tile = ( id, meters, body ) => { textures[ id ] = { url: `assets/test/${ id }.png`, meters }; files[ `${ id }.png` ] = body; };
	tile( 'tex_facade_tube_1', [ 8, 6.8 ], facade( [ 200, 170, 90 ] ) ); tile( 'tex_facade_tube_2', [ 8, 6.8 ], facade( [ 120, 170, 160 ] ) );
	tile( 'tex_facade_glass_1', [ 8, 7.8 ], facade( [ 90, 120, 140 ] ) ); tile( 'tex_shopfront_1', [ 8, 4 ], facade( [ 220, 200, 170 ] ) );
	tile( 'tex_road_asphalt', [ 6, 6 ], png( 32, 32, ( u, v ) => [ 70 + ( u * 97 + v * 31 ) % 1 * 20, 72, 76 ] ) );
	const manifest = { version: 1, models, textures };
	await page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { json: manifest } ) );
	await page.route( '**/assets/test/*', ( r ) => { const f = files[ r.request().url().split( '/' ).pop() ]; r.fulfill( { body: Buffer.isBuffer( f ) ? f : readFileSync( f ), contentType: Buffer.isBuffer( f ) ? 'image/png' : 'model/gltf-binary' } ); } );

} };

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 15 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, out = {};
		[ 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder', 'char_guard', 'char_weaver' ].forEach( ( k, i ) => { const c = g.entities.get( d.spawnCharacter( k, p.x - 1.5 + i * 0.75, p.z + 4.5 + ( i % 2 ) * 0.5, Math.PI ) ); out[ k ] = c.visual.blocky ? 'blocky' : 'glb'; if ( i === 4 ) c.setAim( true ); if ( i === 3 ) c.setMove( 0, - 1, 1.4 ); } );
		d.step( 0.4 );
		return out;

	} );
	h.log( JSON.stringify( r ) );
	await h.shot( `smoke-${ h.backend }-assets` );
	h.log( JSON.stringify( await h.stats() ) );

}
