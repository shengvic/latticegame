/**
 * High preset: plays every staged FX scene (tools/fx/gallery.mjs) by day and by night with all post effects, checks that nothing compiles
 * during play and that the light count never changes, then switches the preset down and up again. Screenshots: shots/fx-<backend>-*.png
 */
import { SCENES, stage } from '../fx/gallery.mjs';

export const options = { quality: 'high', width: 512, height: 288 };

const SHOTS = new Set( [ 'explosion', 'seam-3', 'overclock', 'trace5', 'derez', 'burst', 'shots', 'markers', 'rain', 'post-glitch', 'post-overclock', 'post-hurt' ] );

export async function run( page, h ) {

	const probe = () => page.evaluate( () => {

		const g = window.__game, r = g.render.renderer;
		let lights = 0; g.render.scene.traverse( ( o ) => { if ( o.isLight ) lights ++; } );
		const fx = [ ...r._pipelines.caches.values() ].filter( ( p ) => /fx_|post_|RenderPipeline/.test( p.vertexProgram?.name ?? '' ) ).length;
		return { lights, fx, all: r._pipelines.caches.size };

	} );
	await h.debug( 'startNewGame', { hour: 12 } );
	await h.debug( 'frames', 4 );
	const before = await probe();
	h.log( `after start: ${ JSON.stringify( before ) }` );
	h.assert( await page.evaluate( () => window.__game.systems.postfx.active ), 'pipeline active on high' );

	let k = 0;
	for ( const name of Object.keys( SCENES ) ) {

		await stage( page, name, k ++ % 2 ? 21 : 13 );
		if ( SHOTS.has( name ) ) await h.shot( `fx-${ h.backend }-${ name }` ); else await h.debug( 'frames', 1 );

	}

	const after = await probe();
	h.log( `after ${ k } scenes: ${ JSON.stringify( after ) }` );
	h.assert( after.lights === before.lights, 'no lights added or removed' );
	h.assert( after.fx === before.fx, `no FX pipeline created during play (${ before.fx } -> ${ after.fx })` );

	// post effects fade by themselves / hold until released; a new game clears them
	const held = await page.evaluate( () => {

		const g = window.__game, d = g.debug, p = g.systems.postfx;
		d.startNewGame( { hour: 21 } );
		p.set( 'glitch', 0.8 ); p.pulse( 'flash', 1 ); d.step( 2 );
		const a = { glitch: p.get( 'glitch' ), flash: p.get( 'flash' ) };
		d.startNewGame( { hour: 21 } ); d.step( 0.1 );
		return { ...a, cleared: p.get( 'glitch' ) };

	} );
	h.assert( held.glitch >= 0.8 * 0.4 && held.flash < 0.05 && held.cleared < 0.05, `post effect life cycle ${ JSON.stringify( held ) }` );

	for ( const q of [ 'low', 'high' ] ) {

		await h.debug( 'setQuality', q );
		await page.evaluate( () => { const g = window.__game, p = g.player; g.systems.postfx.set( 'glitch', 1 ); g.systems.effects.explosion( p.x + 6, 0.5, p.z, 5 ); g.debug.step( 0.2 ); } );
		await h.debug( 'frames', 2 );
		const s = await page.evaluate( () => ( { active: window.__game.systems.postfx.active, glitch: window.__game.systems.postfx.get( 'glitch' ) } ) );
		h.assert( s.active === ( q === 'high' ), `pipeline on ${ q }: ${ s.active }` );
		h.assert( q === 'high' ? s.glitch > 0.3 : s.glitch === 0, `glitch on ${ q }: ${ s.glitch }` );

	}

	await h.shot( `fx-${ h.backend }-after-switch` );

}
