/**
 * The cheap way of drawing things that never change (core/static-refresh.js) shows the same picture as refreshing everything:
 * after changes of light, weather, place and preset, a frame drawn as usual equals the next one drawn with a full refresh.
 */
import { inflateSync } from 'node:zlib';

/** RGB(A) pixels of a PNG from a screenshot (8 bit, not interlaced). */
function decode( png ) {

	let at = 8, w = 0, h = 0, n = 4;
	const parts = [];
	while ( at < png.length ) {

		const size = png.readUInt32BE( at ), type = png.toString( 'latin1', at + 4, at + 8 ), body = png.subarray( at + 8, at + 8 + size );
		if ( type === 'IHDR' ) { w = body.readUInt32BE( 0 ); h = body.readUInt32BE( 4 ); n = body[ 9 ] === 6 ? 4 : 3; } else if ( type === 'IDAT' ) parts.push( body );
		at += size + 12;

	}

	const raw = inflateSync( Buffer.concat( parts ) ), out = new Uint8Array( w * h * n ), row = w * n;
	for ( let y = 0; y < h; y ++ ) for ( let x = 0, f = raw[ y * ( row + 1 ) ]; x < row; x ++ ) {

		const o = y * row + x, a = x >= n ? out[ o - n ] : 0, b = y ? out[ o - row ] : 0, c = x >= n && y ? out[ o - row - n ] : 0;
		const pa = Math.abs( b - c ), pb = Math.abs( a - c ), pc = Math.abs( a + b - 2 * c );
		out[ o ] = raw[ y * ( row + 1 ) + 1 + x ] + [ 0, a, b, ( a + b ) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c ][ f ];

	}

	return { out, n };

}

/** Share of pixels that differ by more than `limit` of 255 in some channel. */
function difference( a, b, limit = 4 ) {

	const p = decode( a ), q = decode( b );
	let bad = 0;
	for ( let i = 0; i < p.out.length; i += p.n ) if ( Math.abs( p.out[ i ] - q.out[ i ] ) > limit || Math.abs( p.out[ i + 1 ] - q.out[ i + 1 ] ) > limit || Math.abs( p.out[ i + 2 ] - q.out[ i + 2 ] ) > limit ) bad ++;
	return bad / ( p.out.length / p.n );

}

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 9 } );
	await h.step( 1 );
	await page.addStyleTag( { content: 'body > *:not(:has(canvas)), #ui, #hud, .hud { visibility: hidden !important }' } );
	const canvas = page.locator( 'canvas' ).first();
	const shot = () => canvas.screenshot( { timeout: 300000 } );
	const g = ( fn, arg ) => page.evaluate( fn, arg );
	const STEPS = [
		[ 'evening', () => { const g = window.__game; g.world.env.hour = 18.3; g.debug.view( 'street' ); } ],
		[ 'night', () => { window.__game.world.env.hour = 22; } ],
		[ 'rain', () => { window.__game.debug.setWeather( 'rain' ); } ],
		[ 'elsewhere', () => { const g = window.__game; g.debug.view( { eye: [ 60, 12, 330 ], target: [ 0, 40, 0 ], fov: 70 } ); g.debug.teleport( 60, 320, 0 ); } ],
		[ 'preset medium', () => { window.__game.applyQuality( 'medium' ); } ],
		[ 'morning, clear', () => { const g = window.__game; g.debug.setWeather( 'clear' ); g.world.env.hour = 7; } ],
		[ 'preset low', () => { window.__game.applyQuality( 'low' ); } ]
	];
	const rows = [];
	let last = null;
	for ( const [ name, change ] of STEPS ) {

		await g( change );
		await g( async () => { const d = window.__game.debug, R = window.__game.render; for ( let k = 0; k < 2000 && ( R._old || R._pending ); k ++ ) await d.frames( 1 ); d.step( 0.5 ); d.refresh(); await d.frames( 3 ); } );
		const a = await shot();
		await g( async () => { ( await import( './src/core/static-refresh.js' ) ).refreshStatics(); await window.__game.debug.frames( 3 ); } );
		const b = await shot();
		rows.push( { name, wrong: difference( a, b ), changed: last ? difference( last, b ) : 1 } );
		last = b;

	}

	const s = await g( async () => { const { statics } = await import( './src/core/static-refresh.js' ), d = window.__game.debug, t = { ...statics }; await d.frames( 5 ); return { full: ( statics.full - t.full ) / 5, shared: ( statics.shared - t.shared ) / 5, skipped: ( statics.skipped - t.skipped ) / 5 }; } );
	h.log( JSON.stringify( { rows, perFrame: s } ) );
	for ( const r of rows ) { h.assert( r.wrong < 0.002, `${ r.name }: the picture is up to date (${ ( r.wrong * 100 ).toFixed( 2 ) } % of the pixels differ)` ); }
	h.assert( rows.filter( ( r ) => r.changed > 0.05 ).length >= 5, 'the steps really change the picture' );
	h.assert( s.skipped > s.full + s.shared, `most static draws skip the refresh: ${ JSON.stringify( s ) }` );

}
