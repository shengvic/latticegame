import { InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, BufferAttribute, DataTexture, RGBAFormat, UnsignedByteType, LinearFilter, LinearMipmapLinearFilter, ClampToEdgeWrapping, MeshBasicNodeMaterial, Mesh, CustomBlending, AddEquation, OneFactor, OneMinusSrcAlphaFactor, DoubleSide, Color, Vector2, Vector4 } from 'three/webgpu';
import { uniform, vec2, vec3, vec4, float, max, mix, smoothstep, texture } from 'three/tsl';
import { U, airAt, getLightMap, LIGHT_MAP_HALF } from '../world/tsl/common.js';
import { RNG } from '../core/rng.js';

/**
 * Building blocks shared by every effect: the FX clock and light uniforms, the sprite atlas, instance ring buffers that are written once per
 * spawn (all motion is evaluated in the vertex shader) and one premultiplied blend state that covers additive and alpha sprites in one draw.
 */
export const FX = {
	/** Seconds of effect time: follows the simulation, stops while paused. Rebased by effects.reset(). */
	time: uniform( 0 ),
	/** Reflected light for a white diffuse surface, so smoke and dust sit in the scene by day and by night. */
	ambient: uniform( new Color( 0.5, 0.5, 0.5 ) ),
	/** Wind in m/s on the ground plane. */
	wind: uniform( new Vector2( 0.5, 0.2 ) ),
	/** The strongest flash of the moment, so that smoke, dust and rain take its light: position + reach in metres, colour times strength. */
	blastAt: uniform( new Vector4( 0, - 1000, 0, 1 ) ),
	blast: uniform( new Color( 0, 0, 0 ) )
};

/** Light of FX.blast at a point of the air (vertex stage). */
export const blastLight = ( p ) => { const d = p.sub( FX.blastAt.xyz ), k = max( float( 1 ).sub( d.dot( d ).div( FX.blastAt.w.mul( FX.blastAt.w ) ) ), 0 ); return FX.blast.mul( k.mul( k ) ); };

/** Visual randomness only: does not disturb game.rng, so effects never change gameplay. */
export const rng = new RNG( 0x10057 );
export const rand = ( a, b ) => a + ( b - a ) * rng.next();
/** -1..1 */
export const srand = () => rng.next() * 2 - 1;

/**
 * Options of the next particles.emit(), as numbers in one typed array: read from an object every fraction would be boxed anew. Effects of
 * this folder fill it with opt() and pass on what that returns; everybody else hands emit() a plain object.
 */
export const OPT = new Float64Array( 9 ), OPT_COUNT = 0, OPT_DX = 1, OPT_DY = 2, OPT_DZ = 3, OPT_SPREAD = 4, OPT_SCALE = 5, OPT_LIFE = 6, OPT_ALPHA = 7, OPT_FLOOR = 8;
/** What opt() returns: says that OPT is filled in, and carries the colour. */
export const READY = { color: null };
/** Sets every option, so nothing leaks between two calls. NaN: the ground under the point. */
export const opt = ( count, dx = 0, dy = 0, dz = 0, spread = 1, scale = 1, color = null ) => {

	OPT[ OPT_COUNT ] = count; OPT[ OPT_DX ] = dx; OPT[ OPT_DY ] = dy; OPT[ OPT_DZ ] = dz; OPT[ OPT_SPREAD ] = spread; OPT[ OPT_SCALE ] = scale;
	OPT[ OPT_LIFE ] = OPT[ OPT_ALPHA ] = 1; OPT[ OPT_FLOOR ] = NaN;
	READY.color = color;
	return READY;

};

/** Glitch motif, linear HDR values. */
export const PRISM = [ [ 0.1, 1.25, 1.1 ], [ 1.35, 0.14, 0.62 ], [ 1.5, 0.85, 0.2 ] ];
export const HEX = { teal: 0x27d9c8, magenta: 0xff3d8b, gold: 0xffd24a, amber: 0xffb347 };

const _c = new Color();
/** Any colour input ('#hex', 0xhex, Color, [r,g,b]) -> shared scratch array of linear rgb. */
const _rgb = [ 1, 1, 1 ];
export function toRGB( color ) {

	if ( Array.isArray( color ) ) { _rgb[ 0 ] = color[ 0 ]; _rgb[ 1 ] = color[ 1 ]; _rgb[ 2 ] = color[ 2 ]; return _rgb; }
	_c.set( color );
	_rgb[ 0 ] = _c.r; _rgb[ 1 ] = _c.g; _rgb[ 2 ] = _c.b;
	return _rgb;

}

/** How long a slot counts as alive after its time, s: the shader compares in single precision. */
export const GRACE = 0.05;

/**
 * Fixed-size instance storage split into independent ring segments, so the cost of an effect is bounded whatever gameplay asks for. alloc()
 * prefers low slots that are free again and replaces the oldest instance when a segment is full; show() draws up to the last living slot and
 * nothing at all when everything is dead. flush() uploads only what was written.
 */
export class InstanceRing {

	/** @param {number[]} segments slots per segment  @param {string[]} names vec4 attribute names  @param {number[]} times float offsets that hold FX.time stamps */
	constructor( segments, names, times = [ 3 ] ) {

		this.times = times;
		this.stride = names.length * 4;
		this.capacity = segments.reduce( ( a, b ) => a + b, 0 );
		this.array = new Float32Array( this.capacity * this.stride );
		this.buffer = new InstancedInterleavedBuffer( this.array, this.stride );
		this.attributes = names.map( ( n, i ) => [ n, new InterleavedBufferAttribute( this.buffer, 4, i * 4 ) ] );
		/** FX time at which each slot is free again; Infinity until keep() is told. */
		this.death = new Float64Array( this.capacity );
		/** Slot that alloc() handed out last. */
		this.last = 0;
		let first = 0;
		// `top`: slots of the segment that are drawn, everything from there on is dead
		this.segments = segments.map( ( size ) => { const s = { first, size, limit: size, cursor: 0, top: 0, lo: Infinity, hi: - 1, range: { start: 0, count: 0 } }; first += size; return s; } );
		this.clear();

	}

	/** @returns {number} array offset of the slot to fill; tell keep() how long it lives */
	alloc( segment = 0 ) {

		const s = this.segments[ segment ], d = this.death, now = FX.time.value, first = s.first;
		let c = s.cursor;
		// at the end of the living part: start over from the bottom before the part grows
		if ( c >= s.top && d[ first ] <= now ) c = 0;
		for ( let k = 0; k < 8 && c < s.top && d[ first + c ] > now; k ++ ) c ++;
		if ( c < s.top && d[ first + c ] > now ) c = s.top;
		if ( c >= s.limit ) c = s.cursor < s.limit ? s.cursor : 0; // full
		s.cursor = c + 1;
		if ( c >= s.top ) s.top = c + 1;
		const i = first + c;
		d[ i ] = Infinity;
		this.last = i;
		this.touch( i, s );
		return i * this.stride;

	}

	touch( i, s = this.segments[ 0 ] ) { if ( i < s.lo ) s.lo = i; if ( i > s.hi ) s.hi = i; }

	/** Restricts a segment to `n` slots (quality presets). The segments close up, so a change empties the ring. */
	setLimit( segment, n ) {

		const s = this.segments[ segment ], limit = Math.max( 1, Math.min( s.size, n ) );
		if ( limit === s.limit ) return;
		s.limit = limit;
		let first = 0;
		for ( const q of this.segments ) { q.first = first; first += q.limit; }
		this.clear();

	}

	/** Every slot becomes a long dead particle (birth in the past, negative life). */
	clear() {

		this.array.fill( - 1e4 );
		this.death.fill( - Infinity );
		for ( const s of this.segments ) { s.cursor = s.top = 0; s.lo = s.first; s.hi = s.first + s.limit - 1; }

	}

	/** The slot of the last alloc() lives for `life` seconds. */
	keep( life ) { this.death[ this.last ] = FX.time.value + life + GRACE; }

	/** For owners that choose their slots themselves (first segment only): slot i lives until `time`. */
	hold( i, time ) { const s = this.segments[ 0 ]; this.death[ i ] = time + GRACE; if ( i >= s.top ) s.top = i + 1; this.touch( i, s ); }

	/** Instances to draw: up to the last living one. */
	living() {

		const d = this.death, now = FX.time.value;
		let n = 0;
		for ( let k = 0; k < this.segments.length; k ++ ) {

			const s = this.segments[ k ];
			while ( s.top > 0 && d[ s.first + s.top - 1 ] <= now ) s.top --;
			if ( s.cursor > s.top ) s.cursor = s.top;
			if ( s.top > 0 ) n = s.first + s.top;

		}

		return n;

	}

	/** No draw call while nothing is alive. `warm`: one (dead) instance anyway, so that shaders are compiled before they are needed. */
	show( mesh, warm ) { const n = this.living(); showInstances( mesh, warm && n === 0 ? 1 : n ); }

	/** Moves all time stamps back by `d` seconds when the FX clock is rebased. */
	shiftTime( d ) {

		for ( let i = 0; i < this.array.length; i += this.stride ) for ( let k = 0; k < this.times.length; k ++ ) if ( this.array[ i + this.times[ k ] ] > - 9e3 ) this.array[ i + this.times[ k ] ] -= d;
		for ( let i = 0; i < this.capacity; i ++ ) this.death[ i ] -= d;
		for ( const s of this.segments ) { s.lo = s.first; s.hi = s.first + s.limit - 1; }

	}

	flush() {

		const list = this.buffer.updateRanges;
		for ( let k = 0; k < this.segments.length; k ++ ) {

			const s = this.segments[ k ];
			if ( s.hi < s.lo ) continue;
			let a = s.lo * this.stride, b = ( s.hi + 1 ) * this.stride;
			const r = s.range;
			// not consumed yet (several updates without a drawn frame): widen it instead of queueing another one
			if ( list.includes( r ) ) { a = Math.min( a, r.start ); b = Math.max( b, r.start + r.count ); } else list.push( r );
			r.start = a; r.count = b - a;
			s.lo = Infinity; s.hi = - 1;
			this.buffer.needsUpdate = true;

		}

	}

}

/** Draws `n` instances; with none the object is skipped altogether. Neither changes a pipeline. */
export function showInstances( mesh, n ) { mesh.visible = n > 0; mesh.geometry.instanceCount = n; }

/** Instanced mesh around an InstanceRing. `base` = { position, uv?, normal?, part?, index } plain arrays. Never culled, never lit, always in the scene. Starts with one dead instance for the warm-up. */
export function createInstancedMesh( name, base, ring, material, renderOrder ) {

	const g = new InstancedBufferGeometry();
	g.setAttribute( 'position', new BufferAttribute( new Float32Array( base.position ), 3 ) );
	if ( base.uv ) g.setAttribute( 'uv', new BufferAttribute( new Float32Array( base.uv ), 2 ) );
	if ( base.normal ) g.setAttribute( 'normal', new BufferAttribute( new Float32Array( base.normal ), 3 ) );
	if ( base.part ) g.setAttribute( 'aPart', new BufferAttribute( new Float32Array( base.part ), 1 ) );
	g.setIndex( new BufferAttribute( new Uint16Array( base.index ), 1 ) );
	for ( const [ n, a ] of ring.attributes ) g.setAttribute( n, a );
	g.instanceCount = 1;
	const mesh = new Mesh( g, material );
	mesh.name = name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = renderOrder;
	mesh.castShadow = mesh.receiveShadow = false;
	return mesh;

}

/** Unit quad, position.xy in -0.5..0.5, uv 0..1. */
export const QUAD = { position: [ - 0.5, - 0.5, 0, 0.5, - 0.5, 0, 0.5, 0.5, 0, - 0.5, 0.5, 0 ], uv: [ 0, 0, 1, 0, 1, 1, 0, 1 ], index: [ 0, 1, 2, 0, 2, 3 ] };

/** Unlit material that writes premultiplied colour: rgb is added, alpha says how much of the background it hides (0 = purely additive). */
export function createFxMaterial( name, opts = {} ) {

	return new MeshBasicNodeMaterial( {
		name, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, fog: false, // one pass: otherwise three.js draws back and front faces one after the other
		blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, ...opts
	} );

}

/**
 * vec4( colour of the air, amount of it ) at a world position, for the vertex stage: the air the buildings stand in, so smoke and halos
 * fade at the same rate as the wall behind them. On low this is the plain distance fog.
 */
export const fogAt = airAt;

/** Premultiplied output with fog. `a` = coverage 0..1, `add` = 0 alpha blended .. 1 additive. */
export const fxOutput = ( rgb, a, add, fogValue ) => {

	const hide = a.mul( float( 1 ).sub( add ) );
	return vec4( rgb.mul( a ).mul( float( 1 ).sub( fogValue.w ) ).add( fogValue.xyz.mul( fogValue.w ).mul( hide ) ), hide );

};

/** Lamp and neon light on a diffuse point, sampled in the vertex stage. */
export const lampLight = ( p ) => texture( getLightMap(), p.xz.div( LIGHT_MAP_HALF * 2 ).add( 0.5 ) ).level( 0 ).rgb.mul( smoothstep( 13, 1.5, p.y ) ).mul( U.lamp ).mul( 0.9 );

/** Refreshes FX.ambient / FX.wind from the environment; called once per frame. */
export function updateFxLight( env ) {

	const h = env.hemi, s = env.sun, c = FX.ambient.value;
	const kh = h.intensity / Math.PI, ks = s.intensity * 0.42 / Math.PI;
	c.r = ( h.color.r * 0.7 + h.groundColor.r * 0.3 ) * kh + s.color.r * ks;
	c.g = ( h.color.g * 0.7 + h.groundColor.g * 0.3 ) * kh + s.color.g * ks;
	c.b = ( h.color.b * 0.7 + h.groundColor.b * 0.3 ) * kh + s.color.b * ks;
	const w = env.weather.wind;
	FX.wind.value.set( 0.9 * w + 0.1, 0.45 * w );

}

// ---- sprite atlas ----------------------------------------------------------------------------------------------------------------------

/** Atlas cells, 4 x 4. */
export const CELL = { puff: 0, puffB: 1, puffC: 2, puffD: 3, fire: 4, fireB: 5, glow: 6, streak: 7, shard: 8, shardB: 9, thread: 10, splash: 11, muzzle: 12, chunk: 13, ring: 14, figure: 15 };
const GRID = 4, SIZE = 128;

/** uv of an atlas cell; `inset` keeps bilinear taps inside the cell. */
export const atlasUV = ( cell, uvNode ) => vec2( cell.mod( GRID ), cell.div( GRID ).floor() ).add( mix( vec2( 0.02 ), vec2( 0.98 ), uvNode ) ).div( GRID );

let atlas = null;
/** Channels: R shape, G shade / heat, B noise for erosion. */
export function getAtlas() { return atlas ??= buildAtlas(); }

function buildAtlas() {

	const N = SIZE * GRID, data = new Uint8Array( N * N * 4 );
	const lattice = new Float32Array( 65536 );
	const r = new RNG( 77 );
	for ( let i = 0; i < lattice.length; i ++ ) lattice[ i ] = r.next();
	const noise = ( x, y ) => {

		const i = Math.floor( x ), j = Math.floor( y ), f = x - i, g = y - j, u = f * f * ( 3 - 2 * f ), v = g * g * ( 3 - 2 * g );
		const at = ( a, b ) => lattice[ ( ( b & 255 ) << 8 ) | ( a & 255 ) ];
		return ( at( i, j ) * ( 1 - u ) + at( i + 1, j ) * u ) * ( 1 - v ) + ( at( i, j + 1 ) * ( 1 - u ) + at( i + 1, j + 1 ) * u ) * v;

	};
	const fbm = ( x, y ) => noise( x, y ) * 0.5 + noise( x * 2.1 + 5, y * 2.1 ) * 0.27 + noise( x * 4.3, y * 4.3 + 9 ) * 0.15 + noise( x * 8.9 + 3, y * 8.9 ) * 0.08;
	const sat = ( v ) => v < 0 ? 0 : v > 1 ? 1 : v;
	const ss = ( a, b, v ) => { const t = sat( ( v - a ) / ( b - a ) ); return t * t * ( 3 - 2 * t ); };
	/** Distance to a capsule, for the running figure. */
	const cap = ( x, y, ax, ay, bx, by, rad ) => { const dx = bx - ax, dy = by - ay, t = sat( ( ( x - ax ) * dx + ( y - ay ) * dy ) / ( dx * dx + dy * dy || 1 ) ); return Math.hypot( x - ax - dx * t, y - ay - dy * t ) - rad; };
	const FIGURE = [ [ 0.06, 0.82, 0.06, 0.82, 0.1 ], [ 0.03, 0.62, - 0.04, 0.1, 0.13 ], [ 0.05, 0.56, 0.22, 0.28, 0.05 ], [ 0.22, 0.28, 0.4, 0.42, 0.045 ], [ 0.0, 0.56, - 0.24, 0.36, 0.05 ], [ - 0.24, 0.36, - 0.3, 0.1, 0.045 ], [ - 0.02, 0.05, 0.2, - 0.28, 0.075 ], [ 0.2, - 0.28, 0.12, - 0.72, 0.055 ], [ 0.12, - 0.74, 0.24, - 0.74, 0.045 ], [ - 0.06, 0.05, - 0.16, - 0.38, 0.075 ], [ - 0.16, - 0.38, - 0.46, - 0.56, 0.055 ] ];

	// x, y in -1..1, returns [ shape, shade, noise ]
	const puff = ( seed ) => ( x, y ) => {

		const n = fbm( x * 1.7 + seed * 11, y * 1.7 + seed * 5 );
		const d = Math.hypot( x, y ) + ( n - 0.5 ) * 0.75;
		const body = ss( 0.86, 0.12, d ) * ss( 1, 0.82, Math.hypot( x, y ) );
		// light from above plus billows
		return [ body, sat( 0.45 + y * 0.28 + ( fbm( x * 3.1 + seed * 3, y * 3.1 + 40 ) - 0.5 ) * 1.5 ), sat( fbm( x * 2.6 + seed * 7, y * 2.6 + 20 ) * 1.35 - 0.18 ) ];

	};
	const fire = ( seed ) => ( x, y ) => {

		const n = fbm( x * 2.2 + seed * 9, y * 1.5 + seed * 4 );
		const d = Math.hypot( x * ( 1.05 + ( y + 1 ) * 0.28 ), y * 0.92 + 0.05 ) + ( n - 0.5 ) * 0.9;
		const body = ss( 0.8, 0.1, d ) * ss( 1, 0.8, Math.hypot( x, y ) );
		return [ body, sat( ss( 0.62, - 0.15, d ) + ( n - 0.5 ) * 0.4 ), sat( fbm( x * 3 + seed, y * 2.2 ) * 1.4 - 0.2 ) ];

	};
	const poly = ( pts ) => ( x, y ) => { let m = 1e9; for ( let k = 0; k < pts.length; k ++ ) { const a = pts[ k ], b = pts[ ( k + 1 ) % pts.length ]; const l = Math.hypot( b[ 0 ] - a[ 0 ], b[ 1 ] - a[ 1 ] ); m = Math.min( m, ( ( b[ 0 ] - a[ 0 ] ) * ( y - a[ 1 ] ) - ( b[ 1 ] - a[ 1 ] ) * ( x - a[ 0 ] ) ) / l ); } return m; };
	const shard = ( pts ) => { const f = poly( pts ); return ( x, y ) => { const m = f( x, y ); return [ ss( - 0.01, 0.03, m ), sat( ( x * 0.9 + y > 0.1 ? 0.85 : 0.3 ) + ss( 0.1, 0.02, m ) * 0.7 ), 1 ]; }; };
	const cells = [
		puff( 1 ), puff( 2 ), puff( 3 ), puff( 4 ), fire( 1 ), fire( 2 ),
		( x, y ) => { const d = Math.hypot( x, y ); return [ Math.pow( sat( 1 - d ), 2.6 ), ss( 0.34, 0.05, d ), 1 ]; },
		// streak: bright head at the top (v = 1), long tail
		( x, y ) => { const v = ( y + 1 ) / 2, w = 0.16 + 0.5 * v; return [ ss( w, 0, Math.abs( x ) ) * ss( 0, 0.85, v ) * ss( 1, 0.94, v ), ss( w * 0.5, 0, Math.abs( x ) ) * ss( 0.5, 0.95, v ), 1 ]; },
		shard( [ [ - 0.75, - 0.62 ], [ 0.82, - 0.3 ], [ - 0.1, 0.9 ] ] ), shard( [ [ - 0.3, - 0.92 ], [ 0.36, - 0.5 ], [ 0.24, 0.92 ], [ - 0.4, 0.35 ] ] ),
		( x, y ) => { const c = Math.sin( y * 3.6 + 0.6 ) * 0.34 * ( 1 - y * y * 0.4 ), d = Math.abs( x - c ); return [ ss( 0.13, 0.02, d ) * ss( 1, 0.55, Math.abs( y ) ), ss( 0.05, 0, d ), 1 ]; },
		// splash: a crown of droplets
		( x, y ) => { let a = 0; for ( let k = 0; k < 9; k ++ ) { const t = - 1 + k / 4, px = t * 0.72, py = - 0.72 + ( 1 - t * t ) * 1.05 * ( 0.6 + ( ( k * 7 ) % 5 ) / 9 ) + 0.1; a = Math.max( a, ss( 0.13, 0.03, Math.hypot( x - px, ( y - py ) * 0.75 ) ), 0.55 * ss( 0.06, 0, cap( x, y, t * 0.3, - 0.85, px, py, 0 ) ) ); } return [ a, 0.8, 1 ]; },
		// muzzle: uneven six-pointed flare
		( x, y ) => { const d = Math.hypot( x, y ), a = Math.atan2( y, x ), k = Math.pow( Math.abs( Math.cos( a * 3 + 0.4 ) ), 5 ) * ( 0.62 + 0.38 * Math.sin( a * 2 + 1.1 ) ); return [ sat( ss( 0.2 + 0.78 * k, 0, d ) * 1.35 ), ss( 0.36 + 0.2 * k, 0.05, d ), 1 ]; },
		shard( [ [ - 0.7, - 0.55 ], [ 0.35, - 0.8 ], [ 0.8, 0.1 ], [ 0.2, 0.75 ], [ - 0.6, 0.55 ] ] ),
		( x, y ) => { const d = Math.hypot( x, y ); return [ ss( 0.14, 0, Math.abs( d - 0.78 ) ), 0.7, 1 ]; },
		( x, y ) => { let d = 9; for ( const c of FIGURE ) d = Math.min( d, cap( x * 0.85, y * 0.95, ...c ) ); return [ ss( 0.03, - 0.02, d ), ss( - 0.09, 0.0, d ), 1 ]; }
	];
	for ( let c = 0; c < 16; c ++ ) for ( let j = 0; j < SIZE; j ++ ) for ( let i = 0; i < SIZE; i ++ ) {

		const v = cells[ c ]( ( i + 0.5 ) / SIZE * 2 - 1, ( j + 0.5 ) / SIZE * 2 - 1 );
		const k = ( ( Math.floor( c / GRID ) * SIZE + j ) * N + ( c % GRID ) * SIZE + i ) * 4;
		data[ k ] = v[ 0 ] * 255; data[ k + 1 ] = v[ 1 ] * 255; data[ k + 2 ] = v[ 2 ] * 255; data[ k + 3 ] = 255;

	}

	const tex = new DataTexture( data, N, N, RGBAFormat, UnsignedByteType );
	tex.name = 'fx_atlas';
	tex.magFilter = LinearFilter; tex.minFilter = LinearMipmapLinearFilter; tex.generateMipmaps = true;
	tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
	tex.needsUpdate = true;
	return tex;

}
