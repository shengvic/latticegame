/**
 * Staged FX scenes shared by the 41-* scenario and by hand checks:
 *   node tools/fx/gallery.mjs [scene ...] [--backend webgl2] [--quality high] [--hour 21] [--size 1280x720]
 * Each scene runs inside the page: (g, d, o) with o = { x, z, h, sx, cx } a clear spot on an avenue, camera 9 m behind it.
 */
import { openGame, parseArgs } from '../browser.mjs';

const cam = ( d, o, back = 9, up = 2, side = 0, ty = 1, fov = 60, ahead = 0 ) => d.view( { eye: [ o.x - o.sx * back + o.cx * side, up, o.z - o.cx * back - o.sx * side ], target: [ o.x + o.sx * ahead, ty, o.z + o.cx * ahead ], fov } );

export const SCENES = {
	explosion: { run( g, d, o, cam ) { cam( d, o, 16, 3, 0, 2 ); g.systems.effects.explosion( o.x, 0.5, o.z, 5 ); d.step( 0.12 ); } },
	explosion2: { run( g, d, o, cam ) { cam( d, o, 16, 3, 0, 2 ); g.systems.effects.explosion( o.x, 0.5, o.z, 5 ); d.step( 0.5 ); } },
	aftermath: { run( g, d, o, cam ) { cam( d, o, 14, 4, 0, 1 ); g.systems.effects.explosion( o.x, 0.5, o.z, 5 ); d.step( 3 ); } },
	burning: { run( g, d, o, cam ) {

		cam( d, o, 11, 2.4, 0, 1.4 );
		const mk = ( id, s, f ) => { const v = g.entities.get( d.spawnVehicle( id, o.x + o.cx * s, o.z - o.sx * s, o.h + 2.4 ) ); v.damage( v.def.health * f, null, 'test' ); return v; };
		mk( 'veh_taxi', 4.2, 0.65 ); mk( 'veh_hatch', 0, 0.85 ); mk( 'veh_van', - 4.6, 1.5 ); d.step( 3 );

	} },
	derez: { run( g, d, o, cam ) { cam( d, o, 4.6, 1.7, 0, 0.6 ); for ( const [ k, s ] of [ [ 'char_ped_office', 1 ], [ 'char_weaver', - 1.4 ] ] ) { const c = g.entities.get( d.spawnCharacter( k, o.x + o.cx * s, o.z - o.sx * s, o.h ) ); c.damage( 999, null, 'bullet' ); } d.step( 2.15 ); } },
	burst: { run( g, d, o, cam ) { cam( d, o, 7, 1.8, 0, 1 ); g.systems.effects.glitchBurst( o.x, 1.1, o.z, 1 ); d.step( 0.13 ); } },
	wave: { run( g, d, o, cam ) { cam( d, o, 30, 5, 0, 12 ); g.systems.effects.glitchBurst( o.x, 1.1, o.z, 4 ); d.step( 0.7 ); } },
	dash: { run( g, d, o, cam ) {

		d.view( null ); d.teleport( o.x, o.z, o.h ); d.step( 0.3 );
		const p = g.player.character; g.events.emit( 'ability:start', { id: 'dash', x: p.x, y: 1, z: p.z } );
		p.teleport( p.x + o.sx * 7, p.z + o.cx * 7, o.h ); d.step( 0.1 ); cam( d, o, 2.5, 1.9, 5.5, 1, 60, 3 ); d.step( 1 / 60 );

	} },
	shots: { run( g, d, o, cam ) {

		cam( d, o, 1.5, 2.4, 8, 1.1, 60, 5 );
		const mk = ( k, s ) => g.entities.get( d.spawnCharacter( k, o.x + o.cx * s, o.z - o.sx * s, o.h ) );
		const car = g.entities.get( d.spawnVehicle( 'veh_sport', o.x + o.sx * 11, o.z + o.cx * 11, o.h + 1.57 ) );
		const fire = ( c, w, s, kind, n = 1 ) => { for ( let i = 0; i < n; i ++ ) { const j = n > 1 ? ( i - n / 2 ) * 0.12 : 0, from = { x: c.x + o.sx * 0.7, y: 1.35, z: c.z + o.cx * 0.7 }, to = { x: c.x + o.sx * 10 + o.cx * j, y: 0.8 + ( i % 3 ) * 0.12, z: c.z + o.cx * 10 - o.sx * j }; g.events.emit( 'weapon:fire', { shooter: c, weapon: w, from, to, hit: { kind, ...to, nx: - o.sx, ny: 0, nz: - o.cx }, pellet: i } ); } };
		const a = mk( 'char_ped_student', 2 ), b = mk( 'char_guard', 0 ), c = mk( 'char_weaver', - 2 ); a.faction = 'player'; d.step( 0.2 );
		fire( a, 'shotgun', 0, 'vehicle', 8 ); fire( b, 'smg', 0, 'world' ); fire( c, 'thread', 0, 'character' ); d.step( 2 / 60 );

	} },
	skid: { run( g, d, o, cam ) {

		d.view( null ); d.teleport( o.x, o.z, o.h ); d.spawnVehicle( 'veh_sport', o.x, o.z, o.h ); d.enterNearestVehicle( 6 );
		d.setInput( { throttle: 1 } ); d.step( 2 ); d.setInput( { throttle: 0.6, steer: 1, handbrake: true } ); d.step( 1.3 ); d.setInput( null );
		const v = g.player.vehicle, bx = v.x - o.x, bz = v.z - o.z, l = Math.hypot( bx, bz ); d.view( { eye: [ v.x - bx / l * 13, 4, v.z - bz / l * 13 ], target: [ v.x, 0.3, v.z ], fov: 60 } );

	} },
	crash: { run( g, d, o, cam ) { cam( d, o, 8, 1.8, 0, 0.8 ); const v = g.entities.get( d.spawnVehicle( 'veh_hatch', o.x, o.z, o.h + 1.57 ) ); g.events.emit( 'vehicle:collide', { vehicle: v, other: {}, x: o.x - o.sx * 1, z: o.z - o.cx * 1, impulse: 12 } ); d.step( 0.1 ); } },
	markers: { run( g, d, o, cam ) {

		const m = g.systems.effects, at = ( f, s, spec ) => ( { x: o.x + o.sx * f + o.cx * s, z: o.z + o.cx * f - o.sx * s, ...spec } );
		cam( d, o, 12, 3, 0, 1.6 );
		m.setMarker( 'a', at( 0, 4, { kind: 'ring', color: '#27d9c8' } ) ); m.setMarker( 'b', at( 2, - 1, { kind: 'beam', color: '#ffd24a' } ) ); m.setMarker( 'c', at( 0, - 5.5, { kind: 'arrow', color: '#ff3d8b', radius: 1.5 } ) );
		m.setMarker( 'd', at( 90, 1, { kind: 'beam', color: '#ffb347' } ) ); m.setMarker( 'e', at( 60, - 5, { kind: 'ring', color: '#27d9c8' } ) ); m.setMarker( 'f', at( 45, 5, { kind: 'arrow', color: '#ffd24a' } ) ); m.setMarker( 'g', at( 200, - 3, { kind: 'beam', color: '#ff3d8b' } ) );
		d.step( 1 );

	} },
	rain: { run( g, d, o, cam ) { d.setWeather( 'rain', 0.1 ); cam( d, o, 9, 1.8, 0, 1.4 ); d.spawnVehicle( 'veh_taxi', o.x + o.cx * 2, o.z - o.sx * 2, o.h + 3.14 ); d.step( 9 ); } },
	raindrive: { run( g, d, o ) { d.setWeather( 'rain', 0.1 ); d.view( null ); d.teleport( o.x, o.z, o.h ); d.spawnVehicle( 'veh_hatch', o.x, o.z, o.h ); d.enterNearestVehicle( 6 ); d.step( 8 ); d.setInput( { throttle: 1 } ); d.step( 3 ); d.setInput( null ); } },
	lightning: { run( g, d, o, cam ) { d.setWeather( 'rain', 0.1 ); cam( d, o, 9, 1.8, 0, 6 ); d.step( 4 ); g.systems.weather.strike( 1 ); d.step( 1 / 60 ); } },
	hydrant: { run( g, d, o, cam ) { cam( d, o, 8, 1.8, 0, 1.6 ); g.events.emit( 'prop:broken', { prop: { kind: 'prop_hydrant' }, x: o.x, z: o.z, speed: 9 } ); g.events.emit( 'prop:broken', { prop: { kind: 'prop_vending' }, x: o.x + o.cx * 3, z: o.z - o.sx * 3, speed: 9 } ); d.step( 1.4 ); } },
	// a seam at three moments: hair of light with stitches, tearing, wide open; 'seam-side' from the side, 'seam-cold' of the other kind
	'seam-1': { run( g, d, o, cam ) { cam( d, o, 7, 1.7, 0, 1.3 ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h + 3.1416, seconds: 1.25, kind: 'weaver' } ); d.step( 0.55 ); } },
	'seam-2': { run( g, d, o, cam ) { cam( d, o, 7, 1.7, 0, 1.3 ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h + 3.1416, seconds: 1.25, kind: 'weaver' } ); d.step( 0.95 ); } },
	'seam-3': { run( g, d, o, cam ) { cam( d, o, 7, 1.7, 0, 1.3 ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h + 3.1416, seconds: 1.25, kind: 'weaver' } ); d.step( 1.8 ); } },
	'seam-4': { run( g, d, o, cam ) { cam( d, o, 7, 1.7, 0, 1.3 ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h + 3.1416, seconds: 1.25, kind: 'weaver' } ); d.step( 2.72 ); } },
	'seam-side': { run( g, d, o, cam ) { cam( d, o, 1, 1.7, 9, 1.3 ); d.spawnCharacter( 'char_weaver', o.x + o.sx * 0.9, o.z + o.cx * 0.9, o.h ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h, seconds: 1.25, kind: 'weaver' } ); d.step( 1.7 ); } },
	'seam-cold': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 1.3 ); g.events.emit( 'seam:open', { x: o.x, y: 0.02, z: o.z, heading: o.h + 3.1416, seconds: 1.25, kind: 'shortcut' } ); d.step( 1.8 ); } },
	// Overclock at the wheel in the rain: hanging drops, threads behind everything that moves
	overclock: { run( g, d, o ) {

		d.setWeather( 'rain', 0.1 ); d.view( null ); d.teleport( o.x, o.z, o.h ); d.spawnVehicle( 'veh_hatch', o.x, o.z, o.h ); d.enterNearestVehicle( 6 ); d.step( 6 );
		for ( const [ f, s, h ] of [ [ 46, 3.6, 0 ], [ 30, - 3.8, 3.1416 ] ] ) { const v = g.entities.get( d.spawnVehicle( 'veh_taxi', o.x + o.sx * f + o.cx * s, o.z + o.cx * f - o.sx * s, o.h + h ) ); v.vx = Math.sin( v.heading ) * 14; v.vz = Math.cos( v.heading ) * 14; }
		d.setInput( { throttle: 1 } ); d.step( 1.6 ); d.setInput( { throttle: 1, overclock: true } ); d.step( 1 / 60 ); d.setInput( { throttle: 1 } ); d.step( 0.8 ); d.setInput( null );

	} },
	speed: { run( g, d, o ) { d.view( null ); d.teleport( o.x, o.z, o.h ); d.spawnVehicle( 'veh_sport', o.x, o.z, o.h ); d.enterNearestVehicle( 6 ); d.setInput( { throttle: 1 } ); d.step( 6 ); d.setInput( null ); } },
	trace5: { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.trace.update = () => {}; g.systems.enforcers.fixedUpdate = () => {}; g.systems.trace.setLevel( 5 ); d.step( 7 ); } },
	patrol: { run( g, d, o, cam ) { cam( d, o, 11, 2.2, 1.5, 1.6 ); const v = g.entities.get( d.spawnVehicle( 'veh_patrol', o.x + o.cx * 3, o.z - o.sx * 3, o.h + 2.7 ) ); v.sirenOn = true; v.lights = true; d.step( 0.7 ); } },
	plain: { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); d.step( 0.1 ); } },
	'post-glitch': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'glitch', 1 ); d.step( 0.1 ); } },
	'post-trace5': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'glitch', 0.1 ); d.step( 0.1 ); } },
	'post-glitch40': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'glitch', 0.4 ); d.step( 0.1 ); } },
	'post-overclock': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'overclock', 1 ); d.step( 0.3 ); } },
	'post-hurt': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'hurt', 1 ); d.step( 0.1 ); } },
	'post-flash': { run( g, d, o, cam ) { cam( d, o, 14, 2.4, 0, 3 ); g.systems.postfx.set( 'flash', 0.6 ); d.step( 0.1 ); } }
};

/** Starts a clean game at `hour` and runs one scene. */
export async function stage( page, name, hour ) {

	const src = SCENES[ name ].run.toString().replace( /^run/, 'function run' );
	await page.evaluate( ( [ code, camCode, h ] ) => {

		const g = window.__game, d = g.debug;
		const p = g.world.city.nearestLane( 74, 300, { heading: Math.PI } );
		d.setInput( null ); d.view( null );
		d.startNewGame( { hour: h, x: p.x + 40, z: p.z + 60 } );
		g.world.env.running = false;
		// ambient traffic must not drive through the picture
		for ( const s of [ 'traffic', 'pedestrians' ] ) g.systems[ s ].update = g.systems[ s ].fixedUpdate = () => {};
		for ( const e of [ ...g.entities.vehicles, ...g.entities.characters ] ) if ( e !== g.player.character ) g.entities.remove( e );
		const o = { x: p.x, z: p.z, h: p.heading, sx: Math.sin( p.heading ), cx: Math.cos( p.heading ) };
		const f = new Function( 'g', 'd', 'o', 'cam', `return (${ code })( g, d, o, ${ camCode } )` );
		f( g, d, o );

	}, [ src, cam.toString(), hour ] );

}

if ( process.argv[ 1 ] === new URL( import.meta.url ).pathname ) {

	const a = parseArgs( process.argv.slice( 2 ) ), [ width, height ] = ( a.size ?? '960x540' ).split( 'x' ).map( Number );
	const { page, errors, helpers, close } = await openGame( { backend: a.backend ?? 'webgpu', quality: a.quality ?? 'high', width, height } );
	try {

		await page.addStyleTag( { content: '#ui{display:none}' } );

		for ( const item of a._.length ? a._ : Object.keys( SCENES ) ) for ( const hour of String( a.hour ?? '12,21' ).split( ',' ) ) {

			await stage( page, item, Number( hour ) );
			await helpers.shot( `fxg-${ item }-${ hour }${ a.tag ? '-' + a.tag : '' }` );

		}

	} catch ( e ) { errors.push( e.message ); }

	await close();
	for ( const e of [ ...new Set( errors ) ].slice( 0, 12 ) ) console.log( e.slice( 0, 1800 ) );
	process.exit( errors.length ? 1 : 0 );

}
