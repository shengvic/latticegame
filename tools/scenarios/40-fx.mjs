import { SCENES, stage } from '../fx/gallery.mjs';

/** Boot, fire every preset and effect once on the active preset, count, check caps, then play every staged scene (explosions, derez, shots, markers, rain, post effects).
 * Low quality (default runner setting): no post chain, no FX lights. */
export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 18.4 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, fx = g.systems.effects, pt = g.systems.particles;
		const x = p.x + Math.sin( p.heading ) * 7, z = p.z + Math.cos( p.heading ) * 7;
		const emitted = {};
		for ( const n of pt.presets ) { emitted[ n ] = pt.emit( n, x, 1, z ); d.step( 1 / 60 ); }
		fx.explosion( x, 0.5, z, 5 ); fx.glitchBurst( x, 1, z, 3.5 ); fx.tracer( { x: p.x, y: 1.4, z: p.z }, { x, y: 1, z } );
		for ( const n of [ 'glitch', 'overclock', 'hurt', 'flash' ] ) g.systems.postfx.set( n, 1 );
		d.step( 0.2 );
		for ( const n of [ 'glitch', 'overclock', 'hurt', 'flash' ] ) g.systems.postfx.set( n, 0 );
		// flood: far more than the budget
		for ( let i = 0; i < 400; i ++ ) { pt.emit( 'smoke', x, 1, z, { count: 60 } ); pt.emit( 'spark', x, 1, z, { count: 60 } ); if ( i % 40 === 0 ) d.step( 1 / 60 ); }
		return { emitted, capacity: pt.capacity, stats: pt.stats, active: g.systems.postfx.active };

	} );
	h.log( JSON.stringify( r ) );
	for ( const [ n, c ] of Object.entries( r.emitted ) ) h.assert( c > 0, `preset ${ n } emits` );
	h.assert( r.stats.dropped > 0, 'flood is capped' );
	await h.shot( `fx-${ h.backend }-basic` );
	h.assert( ! r.active, 'no post pipeline on low' );
	// CPU cost of the FX systems with everything going on (information only, the machine is shared)
	const cost = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.player, s = g.systems, out = {};
		g.world.env.setWeather?.( 'rain' );
		for ( let i = 0; i < 4; i ++ ) s.effects.explosion( p.x + 8 * i, 0.5, p.z + 6, 5 );
		for ( const n of [ 'effects', 'particles', 'weather', 'postfx' ] ) {

			const f = s[ n ].update; let t = 0, k = 0;
			s[ n ].update = function ( ...a ) { const b = performance.now(); f.apply( this, a ); t += performance.now() - b; k ++; };
			d.step( 1 ); out[ n ] = + ( t / k ).toFixed( 3 ); s[ n ].update = f;

		}
		return out;

	} );
	h.log( `ms per update: ${ JSON.stringify( cost ) }` );
	let k = 0;
	for ( const name of Object.keys( SCENES ) ) {

		await stage( page, name, k ++ % 2 ? 21 : 13 );
		if ( [ 'explosion2', 'derez', 'shots', 'markers', 'rain' ].includes( name ) ) await h.shot( `fx-${ h.backend }-low-${ name }` ); else await h.debug( 'frames', 1 );

	}
	const post = await page.evaluate( () => { const p = window.__game.systems.postfx; return [ p.active, p.get( 'glitch' ), p.get( 'hurt' ) ]; } );
	h.assert( post[ 0 ] === false && post[ 1 ] === 0 && post[ 2 ] === 0, `post effects are a no-op on low ${ post }` );

}
