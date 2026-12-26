/** Start through the UI, walk, enter the nearest vehicle with F, drive, get out again. */
export async function run( page, h ) {

	await h.shot( `smoke-${ h.backend }-menu` );
	await page.click( '#btn-start' );
	await page.waitForFunction( () => window.__game.state === 'playing' );
	await h.debug( 'startNewGame', { hour: 16 } );
	const a = await h.player();

	await h.debug( 'setInput', { forward: true } );
	await h.step( 1.5 );
	await h.debug( 'setInput', null );
	const b = await h.player();
	const walked = Math.hypot( b.x - a.x, b.z - a.z );
	h.log( `walked ${ walked.toFixed( 1 ) } m` );
	h.assert( walked > 2 && walked < 12, `walk distance ${ walked }` );
	await h.shot( `smoke-${ h.backend }-walk` );

	// stand next to a parked car and use the real enter flow
	await page.evaluate( () => { const g = window.__game, v = g.entities.vehicles.find( ( q ) => q.def.id === 'veh_hatch' ), p = v.localToWorld( 1.9, 0, { x: 0, z: 0 } ); g.debug.teleport( p.x, p.z, v.heading ); } );
	await h.step( 0.3 );
	await h.debug( 'setInput', { enter: true } ); await h.step( 0.1 );
	await h.debug( 'setInput', null ); await h.step( 2 );
	const c = await h.player();
	h.log( `mode ${ c.mode } in ${ c.vehicle }` );
	h.assert( c.mode === 'driving' && c.vehicle, 'entered a vehicle' );

	// open road, so the drive is deterministic
	await page.evaluate( () => { const g = window.__game, p = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ); g.debug.teleport( p.x, p.z, p.heading ); } );
	const d0 = await h.player();
	await h.debug( 'setInput', { throttle: 1 } ); await h.step( 4 );
	const d = await h.player();
	const driven = Math.hypot( d.x - d0.x, d.z - d0.z );
	h.log( `drove ${ driven.toFixed( 0 ) } m, ${ ( d.speed * 3.6 ).toFixed( 0 ) } km/h` );
	h.assert( driven > 30 && d.speed > 12, `drive distance ${ driven }, speed ${ d.speed }` );
	await h.shot( `smoke-${ h.backend }-drive` );

	await h.debug( 'setInput', { enter: true } ); await h.step( 0.1 );
	await h.debug( 'setInput', null ); await h.step( 6 );
	const e = await h.player();
	h.assert( e.mode === 'foot' && ! e.vehicle, `left the vehicle (mode ${ e.mode })` );
	h.log( JSON.stringify( await h.stats() ) );

	await page.evaluate( () => { window.__game.pause(); } );
	h.assert( await page.isVisible( '#btn-resume' ), 'pause menu visible' );
	await page.evaluate( () => { window.__game.resume(); } );

}
