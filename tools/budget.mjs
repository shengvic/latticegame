/**
 * node tools/budget.mjs [low medium high ultra] [--backend webgl2] [--tree /path/to/lattice] [--json]
 * Counts draw calls and triangles for the same scenes on every preset, split into main and shadow pass and by object
 * kind. Counts do not depend on the GPU, so software rendering is fine; frame times are not reported.
 * `--tree` measures another checkout (e.g. a copy from before a change) with the same scenes.
 */
import { parseArgs } from './browser.mjs';

const args = parseArgs( process.argv.slice( 2 ) );
const { openGame } = args.tree ? await import( `${ args.tree }/tools/browser.mjs` ) : await import( './browser.mjs' );
const presets = args._.length ? args._ : [ 'low', 'medium', 'high', 'ultra' ];

/** Runs in the page: fills the street deterministically and returns the counts of one frame. */
const measure = async ( { traffic, parked, people, driving } ) => {

	const g = window.__game, d = g.debug;
	// other systems may spawn their own population: keep the scene identical between runs
	for ( const n of [ 'traffic', 'pedestrians', 'enforcers', 'missions' ] ) for ( const f of [ 'update', 'fixedUpdate', 'reset' ] ) if ( g.systems[ n ][ f ] ) g.systems[ n ][ f ] = () => {};
	d.startNewGame( { hour: 16 } );
	for ( const c of [ ...g.entities.characters ] ) if ( c !== g.player.character ) g.entities.remove( c );
	g.entities.flush();
	const p = g.player, rng = new g.rng.constructor( 77 );
	if ( driving ) { const q = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ); d.teleport( q.x, q.z, q.heading ); d.spawnVehicle( 'veh_hatch', q.x, q.z, q.heading ); d.enterNearestVehicle( 5 ); }
	const V = [ 'veh_scooter', 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_scooter', 'veh_sport', 'veh_van', 'veh_scooter' ], C = [ 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder' ];
	for ( let k = 0; k < traffic; k ++ ) {

		const q = g.world.city.randomLanePoint( rng, p.x, p.z, { min: 8, max: 150 } );
		if ( ! q ) continue;
		const v = g.entities.get( d.spawnVehicle( V[ k % V.length ], q.x, q.z, q.heading ) );
		if ( v.def.kind === 'scooter' ) g.entities.get( d.spawnCharacter( C[ k % 4 ], q.x, q.z, 0 ) ).enterVehicle( v, 0 );

	}

	const spots = g.world.city.parking.filter( ( s ) => Math.hypot( s.x - p.x, s.z - p.z ) < 150 ).sort( ( a, b ) => Math.hypot( a.x - p.x, a.z - p.z ) - Math.hypot( b.x - p.x, b.z - p.z ) );
	for ( let k = 0; k < Math.min( parked, spots.length ); k ++ ) d.spawnVehicle( spots[ k ].size === 'scooter' ? 'veh_scooter' : V[ [ 2, 3, 5, 6 ][ k % 4 ] ], spots[ k ].x, spots[ k ].z, spots[ k ].heading );
	for ( let k = 0; k < people; k ++ ) { const q = g.world.city.randomWalkNode( rng, p.x, p.z, { min: 3, max: 100 } ); d.spawnCharacter( C[ k % 4 ], q.x, q.z, rng.next?.() * 6 || k ); }
	d.step( 1 );
	await d.frames( 2 );

	const info = g.render.renderer.info, by = {}, add = ( k, t ) => { const e = by[ k ] ??= { calls: 0, tris: 0 }; e.calls ++; e.tris += t; };
	const update = info.update;
	info.update = function ( o, count, n ) {

		let r = o, kind = 'other';
		while ( r ) { if ( /^(city|props|vehicles|sky)$/.test( r.name ) ) { kind = r.name; break; } if ( /^char_/.test( r.name ) ) { kind = 'people'; break; } r = r.parent; }
		const call = info.currentCall;
		add( ( call?.camera?.isOrthographicCamera && o.isMesh && ! o.isQuadMesh && call.scene.isScene ? 'shadow:' : 'main:' ) + kind, o.isMesh ? n * count / 3 : 0 );
		return update.call( info, o, count, n );

	};
	// one frame may draw several times: collect between two resets of the counters
	const reset = info.reset;
	await new Promise( ( done ) => { let n = 0; info.reset = function () { if ( n ++ === 0 ) for ( const k in by ) delete by[ k ]; else { info.update = update; info.reset = reset; done(); } return reset.call( info ); }; } );
	const s = d.stats(), out = { drawCalls: s.drawCalls, triangles: s.triangles, vehicles: s.vehicles, characters: s.characters, textureMB: Math.round( info.memory.texturesSize / 1048576 ), attributeMB: Math.round( info.memory.attributesSize / 1048576 ), by: {} };
	for ( const k of Object.keys( by ).sort() ) out.by[ k ] = `${ by[ k ].calls }/${ Math.round( by[ k ].tris / 1000 ) }k`;
	return out;

};

for ( const quality of presets ) {

	const g = await openGame( { backend: args.backend ?? 'webgl2', quality, width: 480, height: 270 } );
	const q = await g.page.evaluate( () => window.__game.quality );
	const scenes = { empty: { traffic: 0, parked: 0, people: 0 }, preset: { traffic: q.traffic, parked: q.parked ?? 16, people: q.pedestrians }, driving: { traffic: q.traffic, parked: q.parked ?? 16, people: q.pedestrians, driving: true }, stress: { traffic: 36, parked: 0, people: 40 } };
	// the population is part of the comparison, so it always comes from the table below, not from the measured tree
	const POP = { low: [ 14, 16 ], medium: [ 24, 28 ], high: [ 36, 44 ], ultra: [ 50, 64 ] };
	for ( const n of [ 'preset', 'driving' ] ) { scenes[ n ].traffic = POP[ quality ][ 0 ]; scenes[ n ].people = POP[ quality ][ 1 ]; scenes[ n ].parked = 16; }
	for ( const [ name, scene ] of Object.entries( scenes ) ) {

		try {

			const r = await g.page.evaluate( measure, scene );
			console.log( `${ quality.padEnd( 7 ) }${ name.padEnd( 8 ) } calls ${ String( r.drawCalls ).padStart( 4 ) }  tris ${ String( Math.round( r.triangles / 1000 ) ).padStart( 5 ) }k  veh ${ r.vehicles } chr ${ r.characters }  tex ${ r.textureMB } MB attr ${ r.attributeMB } MB  ${ Object.entries( r.by ).map( ( [ k, v ] ) => k + ' ' + v ).join( ', ' ) }` );

		} catch ( e ) { console.log( quality, name, 'FAILED', e.message.slice( 0, 400 ) ); }

	}

	for ( const e of [ ...new Set( g.errors ) ].slice( 0, 5 ) ) console.log( '   ', e.slice( 0, 400 ) );
	await g.close();

}
