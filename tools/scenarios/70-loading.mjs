/** Broken, missing, stalled and slow files: the title screen still opens, the game plays, late models replace their stand-ins. No `lods` here. */
import { readFileSync, existsSync } from 'node:fs';

const FILE = new URL( '../../game/', import.meta.url ).pathname;
let release = () => {};

/** The bytes of a shipped model, whether it lies there as .glb or wrapped as .glb.json. */
const raw = ( url ) => { const f = readFileSync( FILE + url ); return url.endsWith( '.json' ) ? Buffer.from( JSON.parse( f ).glb, 'base64' ) : f; };
/** Wrapped files that are damaged in different ways: file name -> [ model it replaces, body from the good bytes ]. */
const WRAPPED = {
	'text.glb.json': [ 'prop_cone', () => '<html>not JSON</html>' ],
	'empty.glb.json': [ 'prop_crate', () => '{"other":1}' ],
	'number.glb.json': [ 'prop_planter', () => '{"glb":42}' ],
	'base64.glb.json': [ 'prop_hydrant', ( b ) => JSON.stringify( { glb: '*?*' + b.toString( 'base64' ) } ) ],
	'cutfile.glb.json': [ 'prop_vending', ( b ) => JSON.stringify( { glb: b.toString( 'base64' ) } ).slice( 0, 9000 ) ],
	'cutmodel.glb.json': [ 'wpn_shotgun', ( b ) => JSON.stringify( { glb: b.subarray( 0, 3000 ).toString( 'base64' ) } ) ]
};

export const options = {
	allow: [ /\[assets\]/, /Couldn't load texture blob/, /assets\/broken\//, /Failed to load resource/ ],
	route: async ( page ) => {

		const real = JSON.parse( readFileSync( `${ FILE }assets/manifest.json`, 'utf8' ) ), models = {};
		for ( const [ id, e ] of Object.entries( real.models ) ) if ( existsSync( FILE + e.url ) ) models[ id ] = { ...e, lods: undefined };
		const broken = ( id, file ) => { if ( models[ id ] ) models[ id ] = { ...models[ id ], url: `assets/broken/${ file }` }; };
		broken( 'veh_taxi', 'missing.glb' ); broken( 'prop_bench', 'garbage.glb' ); broken( 'char_guard', 'stalled.glb' ); broken( 'prop_bin', 'cut.glb' );
		for ( const [ file, [ id ] ] of Object.entries( WRAPPED ) ) broken( id, file );
		// one good model in the form the manifest does not use, so that both forms load in every run
		if ( models.prop_bench && real.models.prop_busstop ) models.prop_busstop = { ...models.prop_busstop, url: /json$/.test( real.models.prop_busstop.url ) ? 'assets/models/other.glb' : 'assets/models/other.glb.json' };
		if ( models.veh_van ) models.veh_van.tintMask = 'assets/broken/missing.jpg';
		if ( models.veh_sport ) models.veh_sport.lods = [ { url: 'assets/broken/missing_lod.glb', distance: 40 } ];
		await page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { json: { version: 1, models } } ) );
		const slow = new Promise( ( r ) => { release = r; } );
		await page.route( '**/assets/models/{veh_hatch,char_ped_office,prop_tree_a}.glb*', async ( r ) => { await slow; await r.continue(); } );
		await page.route( '**/assets/models/other.glb*', ( r ) => { const b = raw( real.models.prop_busstop.url ); return r.fulfill( r.request().url().endsWith( '.json' ) ? { json: { glb: b.toString( 'base64' ) } } : { body: b, contentType: 'model/gltf-binary' } ); } );
		await page.route( '**/assets/broken/*', ( r ) => {

			const f = r.request().url().split( '/' ).pop();
			if ( WRAPPED[ f ] ) return r.fulfill( { body: WRAPPED[ f ][ 1 ]( raw( real.models[ WRAPPED[ f ][ 0 ] ].url ) ), contentType: 'application/json' } );
			if ( f === 'stalled.glb' ) return; // never answered
			if ( f === 'garbage.glb' ) return r.fulfill( { body: '<html>not a model</html>', contentType: 'model/gltf-binary' } );
			if ( f === 'cut.glb' ) return r.fulfill( { body: raw( real.models.prop_bin.url ).subarray( 0, 9000 ), contentType: 'model/gltf-binary' } );
			return r.fulfill( { status: 404, body: '' } );

		} );
		// short limits and a record of the progress events, set before the game starts loading
		await page.addInitScript( () => { let g; Object.defineProperty( window, '__game', { configurable: true, get: () => g, set( v ) { g = v; v.assets.timing = { models: 4000, textures: 4000, stall: 120000 }; window.progress = []; v.events.on( 'loading:progress', ( e ) => window.progress.push( e.value ) ); } } ); } );

	}
};

export async function run( page, h ) {

	const a = await page.evaluate( () => { const g = window.__game, s = g.assets.status; return { state: g.state, failed: s.failed, pending: [ ...s.pending ], done: s.done, total: s.total, progress: window.progress, hatch: g.vehicleRenderer.sets.veh_hatch.real, scooter: g.vehicleRenderer.sets.veh_scooter.real, taxi: g.vehicleRenderer.sets.veh_taxi.real, van: g.vehicleRenderer.sets.veh_van.real, sport: g.vehicleRenderer.sets.veh_sport.levels.length }; } );
	h.log( JSON.stringify( { ...a, progress: a.progress.length } ) );
	if ( a.total === 0 ) { h.log( 'no real models in the manifest: skipped' ); return; }
	h.assert( a.state === 'menu', 'title screen in spite of slow and broken files' );
	h.assert( [ 'veh_taxi', 'prop_bench', 'prop_bin' ].every( ( id ) => a.failed.includes( id ) ), 'broken files are reported' );
	const wrapped = await page.evaluate( ( ids ) => { const a = window.__game.assets; return { bad: ids.filter( ( id ) => a.manifest.models[ id ] && ( a.getModel( id ) || ! a.status.failed.includes( id ) ) ), both: ! a.manifest.models.prop_busstop || !! a.getModel( 'prop_busstop' ) }; }, Object.values( WRAPPED ).map( ( w ) => w[ 0 ] ) );
	h.assert( wrapped.bad.length === 0, `damaged wrapped models are reported and use the fallback (not: ${ wrapped.bad })` );
	h.assert( wrapped.both, 'plain and wrapped files load side by side' );
	h.assert( [ 'veh_hatch', 'char_ped_office', 'prop_tree_a', 'char_guard' ].every( ( id ) => a.pending.includes( id ) ), 'slow files are still pending' );
	h.assert( ! a.hatch && ! a.taxi && a.scooter && a.van && a.sport === 1, 'fallbacks where needed, real models elsewhere; a lost mask or LOD does not cost the model' );
	h.assert( a.progress.every( ( v, i ) => i === 0 || v >= a.progress[ i - 1 ] ) && a.progress.at( - 1 ) === 1, 'progress only grows and ends at 1' );
	const loading = a.progress.filter( ( v ) => v > 0.08 && v < 0.6 );
	h.assert( loading.length > 5 && Math.max( ...loading ) < 0.58, 'the bar does not claim files that have not arrived' );

	// play with the stand-ins, then let the files through
	await h.debug( 'startNewGame', { hour: 15 } );
	await page.evaluate( () => { const g = window.__game, p = g.player; g.debug.spawnVehicle( 'veh_hatch', p.x + 2.5, p.z + 6, 2 ); g.debug.spawnCharacter( 'char_ped_office', p.x + 0.5, p.z + 4, 0 ); g.debug.spawnCharacter( 'char_guard', p.x - 0.8, p.z + 4, 0 ); g.debug.step( 0.5 ); } );
	await h.shot( `70-${ h.backend }-loading-before` );
	release();
	await page.waitForFunction( () => window.__game.assets.status.pending.size === 0, null, { timeout: 280000 } );
	const b = await page.evaluate( async () => {

		const g = window.__game;
		await g.debug.frames( 40 );
		g.debug.step( 0.5 );
		const id = g.debug.spawnCharacter( 'char_ped_office', g.player.x + 1.4, g.player.z + 4, 0 );
		g.debug.step( 0.2 ); await g.debug.frames( 2 );
		return { hatch: g.vehicleRenderer.sets.veh_hatch.real, tree: g.world.props.kinds.prop_tree_a.levels[ 0 ][ 0 ].mesh.material.name, blocky: g.entities.get( id ).visual.blocky, levels: g.entities.get( id ).visual.levels.length, warm: g.render._warm.length, guard: g.assets.status.failed.includes( 'char_guard' ), error: document.getElementById( 'fatal' ).hidden };

	} );
	h.log( JSON.stringify( b ) );
	h.assert( b.hatch && /tree/.test( b.tree ) && ! b.blocky && b.levels === 1 && b.warm === 0 && b.guard && b.error, 'late models are taken over' );
	await h.shot( `70-${ h.backend }-loading-after` );

}
