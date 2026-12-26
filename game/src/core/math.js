/** Allocation-free helpers used in hot loops. Heading convention: h=0 faces +Z, forward = (sin h, cos h). */

export const TAU = Math.PI * 2;
export const clamp = ( v, a, b ) => v < a ? a : v > b ? b : v;
export const lerp = ( a, b, t ) => a + ( b - a ) * t;
export const saturate = ( v ) => v < 0 ? 0 : v > 1 ? 1 : v;
export const smoothstep = ( a, b, v ) => { const t = saturate( ( v - a ) / ( b - a ) ); return t * t * ( 3 - 2 * t ); };

/** Frame-rate independent exponential approach: `rate` is 1/seconds. */
export const damp = ( a, b, rate, dt ) => b + ( a - b ) * Math.exp( - rate * dt );

/** Moves `a` towards `b` by at most `step`. */
export const approach = ( a, b, step ) => a < b ? Math.min( a + step, b ) : Math.max( a - step, b );

/** Wraps an angle into (-PI, PI]. */
export const wrapAngle = ( a ) => { a = ( a + Math.PI ) % TAU; return a <= 0 ? a + Math.PI : a - Math.PI; };
export const angleDelta = ( from, to ) => wrapAngle( to - from );
export const dampAngle = ( a, b, rate, dt ) => a + angleDelta( a, b ) * ( 1 - Math.exp( - rate * dt ) );
export const lerpAngle = ( a, b, t ) => a + angleDelta( a, b ) * t;
export const headingOf = ( dx, dz ) => Math.atan2( dx, dz );

/** Right-hand side of a heading on the ground plane is (-cos h, sin h). */
export const rightX = ( h ) => - Math.cos( h );
export const rightZ = ( h ) => Math.sin( h );

/** Deterministic 0..1 hash of two integers. */
export function hash2( x, y ) {

	let h = Math.imul( x | 0, 374761393 ) + Math.imul( y | 0, 668265263 );
	h = Math.imul( h ^ ( h >>> 13 ), 1274126177 );
	return ( ( h ^ ( h >>> 16 ) ) >>> 0 ) / 4294967296;

}

/** Closest parameter t in [0,1] on segment a-b to point p. */
export function segmentT( px, pz, ax, az, bx, bz ) {

	const dx = bx - ax, dz = bz - az;
	const l = dx * dx + dz * dz;
	return l > 1e-9 ? saturate( ( ( px - ax ) * dx + ( pz - az ) * dz ) / l ) : 0;

}

/** Simple free-list pool: `create()` builds an item, `reset(item)` (optional) runs on release. */
export class Pool {

	constructor( create, reset = null ) {

		this.create = create;
		this.reset = reset;
		this.free = [];

	}

	acquire() { return this.free.length ? this.free.pop() : this.create(); }

	release( item ) {

		if ( this.reset ) this.reset( item );
		this.free.push( item );

	}

}
