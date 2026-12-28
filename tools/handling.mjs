/**
 * node tools/handling.mjs [vehicle id ...] [--tree /path/to/lattice] [--wet] [--json out.json]
 *
 * How every vehicle answers to the hands of a player, measured on an endless empty road in plain Node (tools/sim/headless.mjs):
 *   go      seconds to 50 km/h, to 100 km/h and to 95 % of the top speed; the top speed (km/h)
 *   stop    metres from 72 km/h to standstill with the brake key held
 *   turn    radius in metres with the steering key held, at 18, 36, 54, 72 and 108 km/h (- = the car does not get there)
 *   yaw     key pressed at 54 km/h: seconds until 63 % / 90 % of the final rate of turn, and after letting go until 20 % is left
 *   hand    handbrake turn from 54 km/h (steering and handbrake 0.7 s, then throttle and hands off): degrees gained, largest slip
 *           angle, km/h lost when the slide is over, seconds from release until it is; seconds to turn round when both stay held (- = never)
 *   drift   the same pull, then throttle and steering stay held: seconds the slide lasts (at most 6), slip angle after 1.5 s
 *   catch   thrown sideways at 65 km/h (7 m/s of slip, turning): seconds until straight again, degrees off course, hands off
 *   power   full throttle and full steering out of a 25 km/h corner: largest slip angle
 *   keys    a player with three keys and 0.18 s of reaction changes lanes (3.4 m) at 90 % of the top speed, at most 108 km/h:
 *           seconds until within 0.5 m for good, overshoot in metres, how far they still weave afterwards (rms), key presses in 8 s
 *   wall    brushes a wall at 72 km/h, throttle held: km/h left after 1.5 s when it comes in at 10, 20, 35 degrees
 *   clip    clips the corner of a parked car at 72 km/h with 0.3 m of overlap: km/h left after 1 s
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from './browser.mjs';
import { createSim } from './sim/headless.mjs';

const args = parseArgs( process.argv.slice( 2 ) ), wet = args.wet ? 1 : 0;
const sim = await createSim( { tree: args.tree, wet } ), { game, city, config } = sim;
const ids = args._.length ? args._ : [ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ];

// an endless flat plate
config.WORLD.bounds = 1e6;
for ( const c of game.physics.statics.cells ) c.length = 0;
city.groundHeight = () => 0;
game.player.inputEnabled = true;

const DEG = 180 / Math.PI, KMH = 3.6, wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );
let v = null;
/** Fresh vehicle at the origin, facing +Z, rolling at `speed`. */
const start = ( id, speed = 0 ) => { sim.input( null ); v = sim.drive( id, 0, 0, 0 ); v.vz = speed; v.speed = speed; v.wake(); };
const slip = () => v.velocity > 1.5 ? wrap( Math.atan2( v.vx, v.vz ) - v.heading ) * DEG : 0;
/** Throttle that holds a speed. */
const hold = ( want ) => Math.max( - 1, Math.min( 1, ( want - v.speed ) * 1.5 + 0.12 ) );

function measure( id ) {

	const r = { id };
	// --- go
	start( id ); sim.input( { throttle: 1 } );
	let top = 0; const marks = { 50: null, 100: null }, log = [];
	sim.step( 60, ( t ) => { top = Math.max( top, v.speed ); log.push( v.speed ); for ( const k in marks ) if ( marks[ k ] === null && v.speed * KMH >= + k ) marks[ k ] = t; } );
	r.to50 = marks[ 50 ]; r.to100 = marks[ 100 ]; r.toTop = ( log.findIndex( ( s ) => s > top * 0.95 ) + 1 ) / 60; r.top = top * KMH;
	// --- stop
	start( id, 20 ); sim.input( { brake: 1 } );
	sim.step( 10, () => v.speed <= 0.05 ); r.stop = v.z;
	// --- turn
	r.turn = [ 5, 10, 15, 20, 30 ].map( ( s ) => { if ( s > top * 0.97 ) return null; start( id, s ); let w = 0, n = 0; sim.step( 4, ( t ) => { sim.input( { steer: 1, throttle: hold( s ) } ); if ( t > 2.5 ) { w += Math.abs( v.yawRate ); n ++; } } ); return s / ( w / n ); } );
	// --- yaw
	start( id, 15 ); const yaw = [];
	sim.step( 2.5, () => { sim.input( { steer: 1, throttle: hold( 15 ) } ); yaw.push( Math.abs( v.yawRate ) ); } );
	const end = yaw[ yaw.length - 1 ], at = ( q ) => ( yaw.findIndex( ( w ) => w >= end * q ) + 1 ) / 60;
	r.yaw63 = at( 0.63 ); r.yaw90 = at( 0.9 );
	r.yawOff = sim.step( 2, () => { sim.input( { throttle: hold( 15 ) } ); return Math.abs( v.yawRate ) < end * 0.2; } );
	r.over = Math.max( ...yaw ) / end;
	// --- hand
	start( id, 15 ); let most = 0;
	const pull = () => { sim.input( { steer: 1, handbrake: true, throttle: 1 } ); sim.step( 0.7, () => { most = Math.max( most, Math.abs( slip() ) ); } ); };
	pull(); sim.input( { throttle: 1 } );
	r.handOver = sim.step( 6, () => { most = Math.max( most, Math.abs( slip() ) ); return Math.abs( slip() ) < 3; } );
	r.handTurn = Math.abs( v.heading ) * DEG; r.handSlip = most; r.handLoss = ( 15 - v.velocity ) * KMH;
	start( id, 15 ); sim.input( { steer: 1, handbrake: true, throttle: 1 } ); { const t = sim.step( 5, () => Math.abs( v.heading ) * DEG > 170 ); r.spin = t < 5 ? t : null; }
	// --- drift
	start( id, 15 ); pull(); sim.input( { throttle: 1, steer: 1 } );
	let at15 = null; r.drift = sim.step( 6, ( t ) => { if ( at15 === null && t >= 1.5 ) at15 = Math.abs( slip() ); return Math.abs( slip() ) < 6; } ); r.driftSlip = at15 ?? 0;
	// --- catch
	start( id, 18 ); v.vx = 7; v.yawRate = - 1.6; sim.input( { throttle: 0.5 } );
	r.catch = 0; sim.step( 5, ( t ) => { if ( Math.abs( v.slip ) > 0.5 || Math.abs( v.yawRate ) > 0.15 ) r.catch = t; } ); r.catchOff = Math.abs( wrap( v.heading ) ) * DEG;
	// --- power
	start( id, 7 ); sim.input( { throttle: 1, steer: 1 } ); r.power = 0;
	sim.step( 3, () => { r.power = Math.max( r.power, Math.abs( slip() ) ); } );
	// --- keys: + steer is to the right, which is -X
	const fast = Math.min( 30, top * 0.9 ), DELAY = 11, seen = [];
	start( id, fast ); let settled = 0, over = 0, presses = 0, last = 0, sum = 0;
	sim.step( 8, ( t ) => {

		seen.push( ( 3.4 + v.x ), Math.sin( v.heading + v.yawRate * 0.08 ) * v.velocity ); // metres still to go to the right, speed to the left
		const i = Math.max( 0, seen.length - 2 - DELAY * 2 ), err = seen[ i ] + seen[ i + 1 ] * 0.9, key = err > 0.45 ? 1 : err < - 0.45 ? - 1 : 0;
		if ( key !== last && key !== 0 ) presses ++; last = key;
		sim.input( { throttle: hold( fast ), steer: key } );
		const e = 3.4 + v.x; over = Math.max( over, - e ); if ( Math.abs( e ) > 0.5 ) settled = t; if ( t > 3 ) sum += e * e;

	} );
	r.keys = settled; r.keysOver = over; r.keysN = presses; r.keysRms = Math.sqrt( sum / 300 );
	// --- wall
	r.wall = [ 10, 20, 35 ].map( ( a ) => { start( id, 0 ); const w = game.physics.statics.addBox( 'building', - 12, 60, 2, 150, 0, 0, 10 ); v.teleport( - 7, 0, - a / DEG ); v.vx = - Math.sin( a / DEG ) * 20; v.vz = Math.cos( a / DEG ) * 20; let hit = Infinity; const off = game.events.on( 'vehicle:collide', () => { hit = Math.min( hit, game.time ); } ); sim.input( { throttle: 1 } ); sim.step( 6, () => game.time > hit + 1.5 ); off(); game.physics.statics.remove( w ); return v.speed * KMH; } );
	// --- clip
	start( id, 20 ); const o = game.entities.spawnVehicle( 'veh_hatch', { x: v.hx + 0.875 - 0.3, z: 20 }, 0, { owner: 'parked' } ); o.asleep = true;
	let t0 = null; { const off = game.events.on( 'vehicle:collide', () => { t0 ??= game.time; } ); sim.input( { throttle: 1 } ); sim.step( 5, () => t0 !== null && game.time > t0 + 1 ); off(); } r.clip = v.speed * KMH;
	game.entities.remove( o );
	return r;

}

const f = ( x, d = 1 ) => x === null || x === undefined ? '-' : x.toFixed( d ), rows = ids.map( measure );
console.log( `${ args.tree ?? 'this tree' }, ${ wet ? 'wet' : 'dry' } road` );
console.log( '| | 50 / 100 km/h, 95 % of top (s) | top km/h | stop from 72 (m) | radius at 18/36/54/72/108 (m) | yaw 63 / 90 %, off (s) | handbrake: turn°, slip°, km/h lost, s to end; s to turn round | drift s, slip° | catch s, ° off | power slip° | lane change s, over m, weaving m, presses | wall 10/20/35° (km/h) | clip (km/h) |' );
console.log( '|---|---|---|---|---|---|---|---|---|---|---|---|---|' );
for ( const r of rows ) console.log( `| ${ r.id.slice( 4 ) } | ${ f( r.to50 ) } / ${ f( r.to100 ) }, ${ f( r.toTop ) } | ${ f( r.top, 0 ) } | ${ f( r.stop ) } | ${ r.turn.map( ( x ) => f( x ) ).join( ' / ' ) } | ${ f( r.yaw63, 2 ) } / ${ f( r.yaw90, 2 ) }, ${ f( r.yawOff, 2 ) } | ${ f( r.handTurn, 0 ) }, ${ f( r.handSlip, 0 ) }, ${ f( r.handLoss, 0 ) }, ${ f( r.handOver ) }; ${ f( r.spin ) } | ${ f( r.drift ) }, ${ f( r.driftSlip, 0 ) } | ${ f( r.catch ) }, ${ f( r.catchOff, 0 ) } | ${ f( r.power, 0 ) } | ${ f( r.keys ) }, ${ f( r.keysOver, 2 ) }, ${ f( r.keysRms, 2 ) }, ${ r.keysN } | ${ r.wall.map( ( x ) => f( x, 0 ) ).join( ' / ' ) } | ${ f( r.clip, 0 ) } |` );
if ( args.json ) writeFileSync( args.json, JSON.stringify( rows, null, 1 ) );
