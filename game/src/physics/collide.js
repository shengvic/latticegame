/**
 * 2D collision primitives on the XZ plane. Boxes are { x, z, hx, hz, sin, cos } where hx is the half
 * extent along the local X axis (cos, -sin) and hz along the local forward axis (sin, cos).
 * All functions write into `out` and never allocate.
 */

/** Contact record: normal points from B towards A; (cx, cz) is the contact point. */
export const makeContact = () => ( { nx: NaN, nz: NaN, depth: NaN, cx: NaN, cz: NaN } );

/** Circle A against box B. */
export function circleBox( x, z, r, b, out ) {

	const dx = x - b.x, dz = z - b.z;
	const lx = dx * b.cos - dz * b.sin, lz = dx * b.sin + dz * b.cos;
	const qx = lx < - b.hx ? - b.hx : lx > b.hx ? b.hx : lx, qz = lz < - b.hz ? - b.hz : lz > b.hz ? b.hz : lz;
	let nx = lx - qx, nz = lz - qz;
	const d2 = nx * nx + nz * nz;
	if ( d2 >= r * r ) return false;
	let depth;
	if ( d2 > 1e-10 ) { const d = Math.sqrt( d2 ); nx /= d; nz /= d; depth = r - d; } else {

		// centre inside: leave through the closest face
		const px = b.hx - Math.abs( lx ), pz = b.hz - Math.abs( lz );
		if ( px < pz ) { nx = lx < 0 ? - 1 : 1; nz = 0; depth = px + r; } else { nx = 0; nz = lz < 0 ? - 1 : 1; depth = pz + r; }

	}

	out.nx = nx * b.cos + nz * b.sin; out.nz = - nx * b.sin + nz * b.cos; out.depth = depth;
	out.cx = b.x + qx * b.cos + qz * b.sin; out.cz = b.z - qx * b.sin + qz * b.cos;
	return true;

}

/** Circle A against circle B. */
export function circleCircle( x, z, r, bx, bz, br, out ) {

	const dx = x - bx, dz = z - bz, rr = r + br, d2 = dx * dx + dz * dz;
	if ( d2 >= rr * rr ) return false;
	const d = Math.sqrt( d2 );
	if ( d > 1e-6 ) { out.nx = dx / d; out.nz = dz / d; } else { out.nx = 1; out.nz = 0; }
	out.depth = rr - d; out.cx = bx + out.nx * br; out.cz = bz + out.nz * br;
	return true;

}

/** Box A against circle B (normal pushes A away). */
export function boxCircle( a, x, z, r, out ) {

	if ( ! circleBox( x, z, r, a, out ) ) return false;
	out.nx = - out.nx; out.nz = - out.nz;
	return true;

}

const SX = [ 1, 1, - 1, - 1 ], SZ = [ 1, - 1, - 1, 1 ];

/** Oriented box A against oriented box B (separating axis test). */
export function boxBox( a, b, out ) {

	const dx = a.x - b.x, dz = a.z - b.z;
	const reach = a.hx + a.hz + b.hx + b.hz;
	if ( dx * dx + dz * dz > reach * reach ) return false;
	// How deep they overlap along the two axes of A, then of B. All in one place and without calls: this runs for every pair in every step.
	const cd = Math.abs( a.cos * b.cos + a.sin * b.sin ), sd = Math.abs( a.cos * b.sin - a.sin * b.cos );
	const ax = dx * a.cos - dz * a.sin, d0 = a.hx + b.hx * cd + b.hz * sd - Math.abs( ax );
	if ( d0 <= 0 ) return false;
	const az = dx * a.sin + dz * a.cos, d1 = a.hz + b.hx * sd + b.hz * cd - Math.abs( az );
	if ( d1 <= 0 ) return false;
	const bx = dx * b.cos - dz * b.sin, d2 = b.hx + a.hx * cd + a.hz * sd - Math.abs( bx );
	if ( d2 <= 0 ) return false;
	const bz = dx * b.sin + dz * b.cos, d3 = b.hz + a.hx * sd + a.hz * cd - Math.abs( bz );
	if ( d3 <= 0 ) return false;
	let depth = d0, s = ax < 0 ? - 1 : 1, nx = a.cos * s, nz = - a.sin * s;
	if ( d1 < depth ) { depth = d1; s = az < 0 ? - 1 : 1; nx = a.sin * s; nz = a.cos * s; }
	if ( d2 < depth ) { depth = d2; s = bx < 0 ? - 1 : 1; nx = b.cos * s; nz = - b.sin * s; }
	if ( d3 < depth ) { depth = d3; s = bz < 0 ? - 1 : 1; nx = b.sin * s; nz = b.cos * s; }

	// Contact point: mean of the corners of each box that are inside the other one.
	let n = 0, cx = 0, cz = 0;
	for ( let k = 0; k < 4; k ++ ) {

		let lx = SX[ k ] * a.hx, lz = SZ[ k ] * a.hz;
		let wx = a.x + lx * a.cos + lz * a.sin, wz = a.z - lx * a.sin + lz * a.cos;
		if ( inside( wx, wz, b ) ) { cx += wx; cz += wz; n ++; }
		lx = SX[ k ] * b.hx; lz = SZ[ k ] * b.hz;
		wx = b.x + lx * b.cos + lz * b.sin; wz = b.z - lx * b.sin + lz * b.cos;
		if ( inside( wx, wz, a ) ) { cx += wx; cz += wz; n ++; }

	}

	if ( n ) { out.cx = cx / n; out.cz = cz / n; } else { out.cx = a.x - nx * a.hx; out.cz = a.z - nz * a.hx; }
	out.nx = nx; out.nz = nz; out.depth = depth;
	return true;

}

/**
 * A corner clipped by less than `reach` metres counts as brushing past: when box A runs nose or tail first into B (box or circle) and
 * would be clear after a small step aside, the contact in `out` is turned into a push to that side. Returns true when it was.
 */
export function brushPast( a, b, circle, reach, out ) {

	if ( Math.abs( out.nx * a.sin + out.nz * a.cos ) < 0.7 ) return false;
	const side = ( a.x - b.x ) * a.cos - ( a.z - b.z ) * a.sin;
	const rb = circle ? b.r : b.hx * Math.abs( a.cos * b.cos + a.sin * b.sin ) + b.hz * Math.abs( a.cos * b.sin - a.sin * b.cos );
	const depth = a.hx + rb - Math.abs( side );
	if ( depth <= 0 || depth > reach ) return false;
	const s = side < 0 ? - 1 : 1;
	out.nx = a.cos * s; out.nz = - a.sin * s; out.depth = depth;
	return true;

}

function inside( x, z, b ) {

	const dx = x - b.x, dz = z - b.z;
	return Math.abs( dx * b.cos - dz * b.sin ) <= b.hx + 0.01 && Math.abs( dx * b.sin + dz * b.cos ) <= b.hz + 0.01;

}

/**
 * Ray against an upright box from y0 to y1. Returns the distance or -1; writes the normal into `out`.
 * Direction must be normalised in 3D.
 */
export function rayBox( ox, oy, oz, dx, dy, dz, b, y0, y1, max, out ) {

	const px = ox - b.x, pz = oz - b.z;
	const lx = px * b.cos - pz * b.sin, lz = px * b.sin + pz * b.cos;
	const rx = dx * b.cos - dz * b.sin, rz = dx * b.sin + dz * b.cos;
	let t0 = 0, t1 = max, axis = - 1;
	for ( let k = 0; k < 3; k ++ ) {

		const o = k === 0 ? lx : k === 1 ? oy : lz, d = k === 0 ? rx : k === 1 ? dy : rz;
		const lo = k === 0 ? - b.hx : k === 1 ? y0 : - b.hz, hi = k === 0 ? b.hx : k === 1 ? y1 : b.hz;
		if ( Math.abs( d ) < 1e-9 ) { if ( o < lo || o > hi ) return - 1; continue; }
		let a = ( lo - o ) / d, c = ( hi - o ) / d;
		if ( a > c ) { const t = a; a = c; c = t; }
		if ( a > t0 ) { t0 = a; axis = k; }
		if ( c < t1 ) t1 = c;
		if ( t0 > t1 ) return - 1;

	}

	if ( axis < 0 ) return - 1; // started inside: ignore, so a shooter is never blocked by its own cover volume
	if ( axis === 1 ) { out.x = 0; out.y = dy > 0 ? - 1 : 1; out.z = 0; } else {

		const s = ( axis === 0 ? rx : rz ) > 0 ? - 1 : 1;
		const nx = axis === 0 ? s : 0, nz = axis === 2 ? s : 0;
		out.x = nx * b.cos + nz * b.sin; out.y = 0; out.z = - nx * b.sin + nz * b.cos;

	}

	return t0;

}

/** Ray against an upright cylinder (used for posts, trees and character capsules). Same contract as rayBox. */
export function rayCylinder( ox, oy, oz, dx, dy, dz, cx, cz, r, y0, y1, max, out ) {

	const px = ox - cx, pz = oz - cz;
	const a = dx * dx + dz * dz;
	const c = px * px + pz * pz - r * r;
	if ( c < 0 ) return - 1;
	if ( a > 1e-9 ) {

		const b = px * dx + pz * dz, disc = b * b - a * c;
		if ( disc >= 0 ) {

			const t = ( - b - Math.sqrt( disc ) ) / a;
			if ( t >= 0 && t <= max ) {

				const y = oy + dy * t;
				if ( y >= y0 && y <= y1 ) { out.x = ( px + dx * t ) / r; out.y = 0; out.z = ( pz + dz * t ) / r; return t; }

			}

		}

	}

	if ( dy < - 1e-6 && oy > y1 ) { // top cap

		const t = ( y1 - oy ) / dy, hx = px + dx * t, hz = pz + dz * t;
		if ( t <= max && hx * hx + hz * hz <= r * r ) { out.x = 0; out.y = 1; out.z = 0; return t; }

	}

	return - 1;

}
