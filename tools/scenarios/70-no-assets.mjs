/** The whole game with an empty manifest: procedural vehicles, people, props, lenses and lamps. */
export const options = { route: ( page ) => page.route( '**/assets/manifest.json', ( r ) => r.fulfill( { json: { version: 1 } } ) ) };

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 20 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player;
		[ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ].forEach( ( id, i ) => d.spawnVehicle( id, p.x + 3 + ( i % 2 ) * 3.5, p.z + 5 + i * 5, 0.4 ) );
		[ 'char_ped_office', 'char_guard', 'char_weaver' ].forEach( ( id, i ) => d.spawnCharacter( id, p.x - 1 + i, p.z + 4, 3 ) );
		d.step( 0.5 );
		return { real: Object.values( g.vehicleRenderer.sets ).some( ( s ) => s.real ), blocky: g.entities.characters.every( ( c ) => c.visual.blocky ), signals: g.world.props.signals.heads.length };

	} );
	h.log( JSON.stringify( r ), JSON.stringify( await h.stats() ) );
	h.assert( ! r.real && r.blocky && r.signals > 0, 'everything is procedural' );
	await h.shot( `70-${ h.backend }-no-assets` );

}
