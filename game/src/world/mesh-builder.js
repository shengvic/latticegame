import { BufferGeometry, BufferAttribute, Color } from 'three/webgpu';

const _c = new Color();

/**
 * Accumulates quads/triangles into one BufferGeometry with the city vertex layout:
 * position, normal, uv (metres), aInfo (vec4, meaning depends on the material), aColor (linear rgb).
 */
export class MeshBuilder {

	constructor() {

		this.pos = []; this.nor = []; this.uvs = []; this.info = []; this.col = []; this.idx = [];
		this.setInfo( 0, 0, 0, 0 ); this.setColor( 0xffffff );

	}

	get empty() { return this.idx.length === 0; }

	setInfo( a, b, c, d ) { this._i = [ a, b, c, d ]; return this; }
	/** sRGB hex, optional linear multiplier. */
	setColor( hex, k = 1 ) { _c.set( hex ); this._k = [ _c.r * k, _c.g * k, _c.b * k ]; return this; }

	/** Quad with corners counter-clockwise seen from outside: bottom-left, bottom-right, top-right, top-left. */
	quad( a, b, c, d, u0 = 0, v0 = 0, u1 = 1, v1 = 1 ) {

		const n = this.pos.length / 3;
		const ux = b[ 0 ] - a[ 0 ], uy = b[ 1 ] - a[ 1 ], uz = b[ 2 ] - a[ 2 ], vx = d[ 0 ] - a[ 0 ], vy = d[ 1 ] - a[ 1 ], vz = d[ 2 ] - a[ 2 ];
		let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
		const l = Math.hypot( nx, ny, nz ) || 1; nx /= l; ny /= l; nz /= l;
		this.pos.push( ...a, ...b, ...c, ...d );
		this.nor.push( nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz );
		this.uvs.push( u0, v0, u1, v0, u1, v1, u0, v1 );
		for ( let k = 0; k < 4; k ++ ) { this.info.push( ...this._i ); this.col.push( ...this._k ); }
		this.idx.push( n, n + 1, n + 2, n, n + 2, n + 3 );
		return this;

	}

	tri( a, b, c ) { return this.quad( a, b, c, c, 0, 0, 1, 1 ); }

	/** Upright wall between two ground points (left -> right seen from outside). uv in metres. */
	wall( x0, z0, x1, z1, y0, y1, v0 = 0 ) {

		const w = Math.hypot( x1 - x0, z1 - z0 );
		return this.quad( [ x0, y0, z0 ], [ x1, y0, z1 ], [ x1, y1, z1 ], [ x0, y1, z0 ], 0, v0, w, v0 + y1 - y0 );

	}

	/** Horizontal rectangle facing up (or down). uv = metres from its centre. */
	flat( x0, x1, z0, z1, y, down = false ) {

		const hw = ( x1 - x0 ) / 2, hd = ( z1 - z0 ) / 2;
		if ( down ) return this.quad( [ x0, y, z0 ], [ x1, y, z0 ], [ x1, y, z1 ], [ x0, y, z1 ], - hw, - hd, hw, hd );
		return this.quad( [ x0, y, z1 ], [ x1, y, z1 ], [ x1, y, z0 ], [ x0, y, z0 ], - hw, hd, hw, - hd );

	}

	/** Axis-aligned box; `faces` bitmask: 1 +Z, 2 +X, 4 -Z, 8 -X, 16 top, 32 bottom. */
	box( x0, x1, y0, y1, z0, z1, faces = 31 ) {

		if ( faces & 1 ) this.wall( x0, z1, x1, z1, y0, y1 );
		if ( faces & 2 ) this.wall( x1, z1, x1, z0, y0, y1 );
		if ( faces & 4 ) this.wall( x1, z0, x0, z0, y0, y1 );
		if ( faces & 8 ) this.wall( x0, z0, x0, z1, y0, y1 );
		if ( faces & 16 ) this.flat( x0, x1, z0, z1, y1 );
		if ( faces & 32 ) this.flat( x0, x1, z0, z1, y0, true );
		return this;

	}

	/** Box centred on (x, z) and turned by yaw. */
	obox( x, y0, z, w, h, d, yaw = 0, faces = 31 ) {

		const s = Math.sin( yaw ), c = Math.cos( yaw );
		const p = ( lx, lz ) => [ x + lx * c + lz * s, z - lx * s + lz * c ];
		const a = p( - w / 2, d / 2 ), b = p( w / 2, d / 2 ), e = p( w / 2, - d / 2 ), f = p( - w / 2, - d / 2 );
		if ( faces & 1 ) this.wall( ...a, ...b, y0, y0 + h );
		if ( faces & 2 ) this.wall( ...b, ...e, y0, y0 + h );
		if ( faces & 4 ) this.wall( ...e, ...f, y0, y0 + h );
		if ( faces & 8 ) this.wall( ...f, ...a, y0, y0 + h );
		const y1 = y0 + h;
		if ( faces & 16 ) this.quad( [ a[ 0 ], y1, a[ 1 ] ], [ b[ 0 ], y1, b[ 1 ] ], [ e[ 0 ], y1, e[ 1 ] ], [ f[ 0 ], y1, f[ 1 ] ], - w / 2, d / 2, w / 2, - d / 2 );
		if ( faces & 32 ) this.quad( [ f[ 0 ], y0, f[ 1 ] ], [ e[ 0 ], y0, e[ 1 ] ], [ b[ 0 ], y0, b[ 1 ] ], [ a[ 0 ], y0, a[ 1 ] ] );
		return this;

	}

	/** Vertical prism/cylinder/cone frustum around (x, z). */
	cylinder( x, z, r0, r1, y0, y1, seg = 8, cap = true ) {

		const p = ( k, r ) => { const a = k / seg * Math.PI * 2; return [ x + Math.sin( a ) * r, z + Math.cos( a ) * r ]; };
		for ( let k = 0; k < seg; k ++ ) {

			const a = p( k, r0 ), b = p( k + 1, r0 ), c = p( k + 1, r1 ), d = p( k, r1 );
			this.quad( [ a[ 0 ], y0, a[ 1 ] ], [ b[ 0 ], y0, b[ 1 ] ], [ c[ 0 ], y1, c[ 1 ] ], [ d[ 0 ], y1, d[ 1 ] ] );
			if ( cap && r1 > 0.001 ) this.tri( [ x, y1, z ], [ d[ 0 ], y1, d[ 1 ] ], [ c[ 0 ], y1, c[ 1 ] ] );

		}

		return this;

	}

	/** Thin beam between two 3D points (square section, no caps). */
	beam( a, b, t = 0.05 ) {

		const dx = b[ 0 ] - a[ 0 ], dy = b[ 1 ] - a[ 1 ], dz = b[ 2 ] - a[ 2 ];
		const h = Math.hypot( dx, dz );
		const s = h > 1e-4 ? [ dz / h * t, 0, - dx / h * t ] : [ t, 0, 0 ];
		const l = Math.hypot( h, dy );
		const u = h > 1e-4 ? [ - dx * dy / ( h * l ) * t, h / l * t, - dz * dy / ( h * l ) * t ] : [ 0, 0, t ];
		const at = ( p, i, j ) => [ p[ 0 ] + s[ 0 ] * i + u[ 0 ] * j, p[ 1 ] + s[ 1 ] * i + u[ 1 ] * j, p[ 2 ] + s[ 2 ] * i + u[ 2 ] * j ];
		const ring = [ [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ], [ - 1, - 1 ] ];
		for ( let k = 0; k < 4; k ++ ) {

			const [ i0, j0 ] = ring[ k ], [ i1, j1 ] = ring[ ( k + 1 ) % 4 ];
			this.quad( at( a, i0, j0 ), at( b, i0, j0 ), at( b, i1, j1 ), at( a, i1, j1 ) );

		}

		return this;

	}

	build() {

		const g = new BufferGeometry();
		const f = ( a, n ) => new BufferAttribute( new Float32Array( a ), n );
		g.setAttribute( 'position', f( this.pos, 3 ) );
		g.setAttribute( 'normal', f( this.nor, 3 ) );
		g.setAttribute( 'uv', f( this.uvs, 2 ) );
		g.setAttribute( 'aInfo', f( this.info, 4 ) );
		g.setAttribute( 'aColor', f( this.col, 3 ) );
		g.setIndex( new BufferAttribute( this.pos.length / 3 > 65535 ? new Uint32Array( this.idx ) : new Uint16Array( this.idx ), 1 ) );
		g.computeBoundingSphere(); g.computeBoundingBox();
		return g;

	}

}
