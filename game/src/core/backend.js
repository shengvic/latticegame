/**
 * Which graphics backend to start with. WebGPU is used when the browser has it; WebGL2 is forced by the link (`#webgl2`), by the
 * setting `renderer`, or for the rest of the browser session after WebGPU has failed on this machine.
 */
const KEY = 'lattice:webgl2';

/** True when WebGPU failed earlier in this session. */
export function sessionWebGL() { try { return window.sessionStorage.getItem( KEY ) === '1'; } catch { return false; } }

/** @returns {boolean} whether the browser will remember it */
export function rememberWebGL() { try { window.sessionStorage.setItem( KEY, '1' ); } catch { /* blocked storage */ } return sessionWebGL(); }

/** True when WebGPU offers an adapter: then a renderer that ended up on WebGL2 did so because WebGPU failed. */
export async function hasAdapter() {

	try { return !! await Promise.race( [ navigator.gpu?.requestAdapter( { powerPreference: 'high-performance' } ), new Promise( ( r ) => setTimeout( r, 1500 ) ) ] ); } catch { return false; }

}

/**
 * Starts the page again on WebGL2, at most once. Without session storage the link carries the choice.
 * @returns {boolean} false when it was tried before or the page may not reload
 */
export function restartOnWebGL() {

	if ( ! rememberWebGL() ) {

		if ( performance.getEntriesByType( 'navigation' )[ 0 ]?.type === 'reload' ) return false;
		try { location.hash = 'webgl2'; } catch { return false; }

	}

	try { location.reload(); return true; } catch { return false; }

}
