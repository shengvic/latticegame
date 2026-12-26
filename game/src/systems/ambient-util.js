import { Frustum, Matrix4, Sphere } from 'three/webgpu';
import { SIGNAL } from '../world/roads.js';

/** Shared helpers of the ambient AI (traffic, parked cars, pedestrians). Nothing here allocates after start-up. */

const _pv = new Matrix4(), _sphere = new Sphere(), _eye = { x: 0, y: 0, z: 0 }, _to = { x: 0, y: 0, z: 0 };

/** Answers "could the player see something at (x, z)?", so nothing pops in or out in view. */
export class Sight {

	constructor( game ) { this.game = game; this.frustum = new Frustum(); this.time = - 1; }

	/** Refreshes the frustum at most once per simulation step. */
	_sync() {

		const { game } = this;
		if ( this.time === game.time ) return;
		this.time = game.time;
		const cam = game.render.camera, p = cam.position;
		this.frustum.setFromProjectionMatrix( _pv.multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse ), cam.coordinateSystem );
		_eye.x = p.x; _eye.y = p.y; _eye.z = p.z;

	}

	/** Squared ground distance to the camera. */
	distSq( x, z ) { this._sync(); return ( x - _eye.x ) ** 2 + ( z - _eye.z ) ** 2; }

	/** True when a body of radius `r` may be on screen: inside the frustum and not behind buildings. Costs up to three rays. */
	sees( x, z, r ) {

		this._sync();
		const dx = x - _eye.x, dz = z - _eye.z, d = Math.hypot( dx, dz );
		if ( d < 8 ) return true;
		_sphere.center.set( x, 1, z ); _sphere.radius = r + 1;
		if ( ! this.frustum.intersectsSphere( _sphere ) ) return false;
		if ( this._clear( x, z ) ) return true;
		if ( r < 0.8 ) return false;
		const px = - dz / d * r, pz = dx / d * r;
		return this._clear( x + px, z + pz ) || this._clear( x - px, z - pz );

	}

	_clear( x, z ) { _to.x = x; _to.y = 1.3; _to.z = z; return this.game.physics.lineOfSight( _eye, _to ); }

}

/** Street life over the day: [hour, traffic, people]. */
const DAY = [ [ 0, 0.4, 0.3 ], [ 4, 0.3, 0.2 ], [ 6, 0.75, 0.65 ], [ 7.5, 1, 0.95 ], [ 9.5, 0.9, 0.9 ], [ 13, 0.85, 0.8 ], [ 16.5, 1, 1 ], [ 20.5, 1, 1 ], [ 22.5, 0.65, 0.6 ], [ 24, 0.4, 0.3 ] ];

/** column 1 = traffic, 2 = people. */
export function dayFactor( hour, column ) {

	let i = 0;
	while ( i < DAY.length - 2 && DAY[ i + 1 ][ 0 ] <= hour ) i ++;
	const a = DAY[ i ], b = DAY[ i + 1 ], t = Math.min( 1, Math.max( 0, ( hour - a[ 0 ] ) / ( b[ 0 ] - a[ 0 ] ) ) );
	return a[ column ] + ( b[ column ] - a[ column ] ) * t;

}

/** Position and unit tangent on a lane at arc length s: out = { x, z, tx, tz }. Right-hand side is (-tz, tx). */
export function laneFrame( lane, s, out ) {

	const p = lane.points, cum = lane.cum, last = cum.length - 1;
	let k = 1;
	while ( k < last && cum[ k ] < s ) k ++;
	const seg = cum[ k ] - cum[ k - 1 ] || 1, ax = p[ k * 2 - 2 ], az = p[ k * 2 - 1 ];
	const tx = ( p[ k * 2 ] - ax ) / seg, tz = ( p[ k * 2 + 1 ] - az ) / seg;
	const d = Math.min( seg, Math.max( 0, s - cum[ k - 1 ] ) );
	out.x = ax + tx * d; out.z = az + tz * d; out.tx = tx; out.tz = tz;
	return out;

}

/** Seconds until the red light of `axis` ends, 0 when it is not red. */
export function redLeft( city, interId, axis ) {

	const n = city.net.intersections[ interId ];
	if ( ! n.signal ) return 0;
	let p = ( city.time + n.signal.offset ) % SIGNAL.cycle;
	if ( axis === 'ew' ) p = ( p + SIGNAL.half ) % SIGNAL.cycle;
	return p < SIGNAL.green + SIGNAL.yellow ? 0 : SIGNAL.cycle - p;

}

/** Areas that stay empty for a while (scripted scenes): fixed ring of records. */
export class QuietZones {

	constructor() { this.list = Array.from( { length: 8 }, () => ( { x: 0, z: 0, r: 0, until: 0 } ) ); this.n = 0; }
	add( x, z, r, until ) { const q = this.list[ this.n ++ % 8 ]; q.x = x; q.z = z; q.r = r; q.until = until; }
	has( x, z, now ) { for ( const q of this.list ) if ( q.until > now && ( q.x - x ) ** 2 + ( q.z - z ) ** 2 < q.r * q.r ) return true; return false; }
	reset() { for ( const q of this.list ) q.until = 0; }

}

/** Seats an NPC without the 'vehicle:enter' event (no door sound, no "somebody got in" logic): used when riders are streamed in. */
export function seatSilently( c, v, seat ) {

	v.occupants[ seat ] = c;
	c.vehicle = v; c.seat = seat;
	c.stop(); c.vx = c.vz = c.vy = 0;
	c.x = v.x; c.z = v.z; c.heading = v.heading;
	c.animator.setBase( v.def.pose, 1, 0 );

}

/** Weighted pick from [[value, weight], ...]. */
export function pickWeighted( rng, table ) {

	let sum = 0;
	for ( let i = 0; i < table.length; i ++ ) sum += table[ i ][ 1 ];
	let r = rng.next() * sum;
	for ( let i = 0; i < table.length; i ++ ) if ( ( r -= table[ i ][ 1 ] ) <= 0 ) return table[ i ][ 0 ];
	return table[ 0 ][ 0 ];

}

export const PED_KINDS = [ 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder' ];
