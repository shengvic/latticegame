/**
 * node tools/shot.mjs <viewpoint> [--hour 12] [--name file] [--weather rain] [--quality high] [--backend webgpu] [--size 1280x720]
 *                     [--eye x,y,z --target x,y,z] [--fov 60]
 * Several at once: node tools/shot.mjs street@12 street@22 aerial@9
 * Special viewpoints: `player` (on foot behind the player), `chase` (driving), `drive:<vehicle id>`. `list` prints all names.
 */
import { openGame, parseArgs } from './browser.mjs';

const a = parseArgs( process.argv.slice( 2 ) );
const [ width, height ] = ( a.size ?? '1280x720' ).split( 'x' ).map( Number );
const { page, errors, helpers, close } = await openGame( { backend: a.backend ?? 'webgpu', quality: a.quality ?? 'high', width, height } );
try {

	if ( ! errors.length ) {

		if ( a._[ 0 ] === 'list' ) console.log( await page.evaluate( () => window.__game.debug.viewpoints.join( ' ' ) ) );
		else for ( const item of a.eye ? [ `custom@${ a.hour ?? 12 }` ] : a._ ) {

			const [ view, hour = a.hour ?? 12 ] = item.split( '@' );
			await helpers.debug( 'startNewGame', { hour: Number( hour ) } );
			if ( a.weather ) await helpers.debug( 'setWeather', a.weather );
			if ( view === 'chase' || view.startsWith( 'drive:' ) ) {

				await helpers.debug( 'view', null );
				await page.evaluate( ( id ) => {

					const g = window.__game, d = g.debug;
					const p = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ) ;
					d.teleport( p.x, p.z, p.heading );
					d.spawnVehicle( id, p.x, p.z, p.heading ); d.enterNearestVehicle( 5 );
					d.setInput( { throttle: 1 } ); d.step( 3 ); d.setInput( { throttle: 0.7, steer: 0.25 } ); d.step( 0.3 );

				}, view.split( ':' )[ 1 ] ?? 'veh_hatch' );

			} else if ( view === 'player' ) { await helpers.debug( 'view', null ); await helpers.step( 1.5 ); } else await helpers.debug( 'view', a.eye ? { eye: a.eye.split( ',' ).map( Number ), target: a.target.split( ',' ).map( Number ), fov: Number( a.fov ?? 60 ) } : view );
			await helpers.shot( a.name ?? `${ view.replace( ':', '-' ) }-${ hour }${ a.weather ? '-' + a.weather : '' }` );
			console.log( '   ', JSON.stringify( await helpers.stats() ) );

		}

	}

} catch ( e ) { errors.push( e.message ); }

await close();
for ( const e of [ ...new Set( errors ) ].slice( 0, 15 ) ) console.log( e.slice( 0, 2000 ) );
process.exit( errors.length ? 1 : 0 );
