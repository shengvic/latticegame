/** Refused storage and pointer lock, quality switching, weather, pausing, real-time loop. */
export const options = { route: ( page ) => page.addInitScript( () => {

	Object.defineProperty( window, 'localStorage', { get() { throw new DOMException( 'denied', 'SecurityError' ); } } );
	Element.prototype.requestPointerLock = () => Promise.reject( new DOMException( 'denied', 'NotAllowedError' ) );

} ) };

export async function run( page, h ) {

	await page.click( '#btn-start' );
	await page.waitForFunction( () => window.__game.time > 0.5 ); // the real loop runs on its own
	await page.keyboard.down( 'KeyW' );
	const z0 = await page.evaluate( () => window.__game.time );
	await page.waitForFunction( ( t ) => window.__game.time > t + 0.6, z0 );
	await page.keyboard.up( 'KeyW' );
	h.assert( ( await page.evaluate( () => window.__game.state ) ) === 'playing', 'a refused pointer lock does not pause' );
	await page.mouse.move( 400, 200 ); await page.mouse.down(); await page.mouse.move( 480, 210, { steps: 4 } ); await page.mouse.up();
	await page.keyboard.press( 'Escape' );
	await page.waitForFunction( () => window.__game.state === 'paused' );
	const t = await page.evaluate( () => window.__game.time );
	await h.debug( 'frames', 3 );
	h.assert( t === await page.evaluate( () => window.__game.time ), 'time stands still while paused' );
	await page.click( '#btn-resume' );
	await h.debug( 'startNewGame', { hour: 22 } );
	for ( const q of [ 'medium', 'low' ] ) { await h.debug( 'setQuality', q ); await h.step( 0.2 ); await h.debug( 'frames', 2 ); }
	await h.debug( 'setWeather', 'rain', 1 ); await h.step( 3 );
	await h.shot( `smoke-${ h.backend }-rain` );
	await page.setViewportSize( { width: 500, height: 600 } ); await h.debug( 'frames', 2 );

}
