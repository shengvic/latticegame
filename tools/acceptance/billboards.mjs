/** Looks at billboards with the Blender-rendered ad textures routed in through a patched manifest (nothing is written to game/assets). */
import { readFileSync } from 'node:fs';

const ROOT = new URL( '../../', import.meta.url ).pathname;

export const options = { quality: 'medium', width: 1280, height: 720, async route( page ) {

	const manifest = JSON.parse( readFileSync( ROOT + 'game/assets/manifest.json', 'utf8' ) );
	manifest.textures ??= {};
	for ( let k = 1; k <= 8; k ++ ) manifest.textures[ `tex_billboard_${ k }` ] = { url: `assets/tex/tex_billboard_${ k }.jpg`, meters: [ 12, 6 ] };
	await page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { contentType: 'application/json', body: JSON.stringify( manifest ) } ) );
	await page.route( '**/assets/tex/tex_billboard_*.jpg', ( r ) => r.fulfill( { contentType: 'image/jpeg', body: readFileSync( ROOT + 'pipeline/work/ads/' + r.request().url().split( '/' ).pop() ) } ) );

} };

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 16.5 } );
	const spots = await page.evaluate( () => {

		const out = [];
		for ( const b of window.__game.world.city.buildings ) {

			if ( ! b.billboard || out.length >= 40 ) continue;
			const t = b.tiers[ 0 ], dir = b.front;
			const x0 = t.x - t.w / 2, x1 = t.x + t.w / 2, z0 = t.z - t.d / 2, z1 = t.z + t.d / 2;
			const f = dir === 0 ? { x: x0, z: z1, rx: 1, rz: 0, nx: 0, nz: 1, W: t.w } : dir === 1 ? { x: x1, z: z1, rx: 0, rz: - 1, nx: 1, nz: 0, W: t.d } : dir === 2 ? { x: x1, z: z0, rx: - 1, rz: 0, nx: 0, nz: - 1, W: t.w } : { x: x0, z: z0, rx: 0, rz: 1, nx: - 1, nz: 0, W: t.d };
			const w = Math.min( f.W * 0.62, 15 ), y = t.y1 + 1.4 + w / 4;
			out.push( { cx: f.x + f.rx * f.W / 2, cz: f.z + f.rz * f.W / 2, nx: f.nx, nz: f.nz, y, w, seed: b.seed } );

		}

		return out;

	} );
	h.log( `${ spots.length } billboards; seeds mod 8: ${ spots.map( ( s ) => s.seed % 8 ).join( ',' ) }` );
	const seen = new Set();
	let n = 0;
	for ( const s of spots ) {

		const k = ( ( s.seed % 8 ) + 8 ) % 8;
		if ( seen.has( k ) || n >= 4 ) continue;
		seen.add( k ); n ++;
		const d = 26;
		await h.debug( 'teleport', s.cx + s.nx * d, s.cz + s.nz * d, 0 );
		await h.debug( 'view', { eye: [ s.cx + s.nx * d + s.nz * 6, s.y - 3, s.cz + s.nz * d - s.nx * 6 ], target: [ s.cx, s.y, s.cz ], fov: 42 } );
		await h.step( 0.2 );
		await h.shot( `ads-${ h.backend }-${ k + 1 }` );
		if ( n === 2 ) await h.debug( 'setTimeOfDay', 21 );

	}

}
