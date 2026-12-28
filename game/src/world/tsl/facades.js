import { MeshStandardNodeMaterial, Matrix4, Vector2 } from 'three/webgpu';
import { attribute, uv, vec2, vec3, float, floor, fract, mix, max, min, abs, step, smoothstep, clamp, texture, uniformArray, normalWorld, dot, sin, exp, cross, sign, fwidth, positionWorld, cameraPosition, materialReference, Fn, If } from 'three/tsl';
import { U, ifDetail, rand3, valueNoise, band, footprint, aa, skyReflection, viewDirWorld, getCityMap, mapUV, applyShade, threadsShow, TEAL, MAGENTA, GOLD } from './common.js';

/**
 * Facade shaders. Geometry contract (see mesh-builder.js):
 *  uv    = metres along the wall from its left edge, metres above the start of the upper wall
 *  aInfo = (seed 0..4000, wall width, wall height, flag)   flag: 0 blank wall, 1 windows; for shopfronts the ground kind
 *  aColor= wall tint (linear)
 */

export const STYLES = {
	tube: { floorH: 3.4, bay: 2.1 },
	old: { floorH: 3.8, bay: 2.9 },
	apart: { floorH: 3.1, bay: 3.2 },
	glass: { floorH: 3.9, bay: 1.7 },
	warehouse: { floorH: 4.5, bay: 6 }
};

/** Ground floor kinds stored in aInfo.w of the shopfront material. */
export const GROUND = { blank: 0, shop: 1, wall: 2, lobby: 3, dock: 4 };

const WARM = vec3( 1, 0.63, 0.28 ), COOL = vec3( 0.62, 0.82, 1 ), WHITE = vec3( 1, 0.86, 0.66 );

/** Random interior light colour for a window cell. */
const lightColor = ( r ) => mix( mix( WARM, WHITE, step( 0.45, r ) ), COOL, step( 0.86, r ) );

const inputs = () => {

	const info = attribute( 'aInfo', 'vec4' );
	const p = uv();
	return { p, seed: floor( info.x.add( 0.5 ) ), W: info.y, H: info.z, flag: floor( info.w.add( 0.5 ) ), tint: attribute( 'aColor', 'vec3' ), fu: footprint( p.x ), fv: footprint( p.y ) };

};

/** Rain streaks, grime towards the ground and blotchy paint. */
const weathering = ( p, seed ) => Fn( () => {

	const out = valueNoise( p.mul( 0.45 ).add( seed.mul( 0.37 ) ) ).mul( 0.14 ).add( 0.865 ).toVar();
	ifDetail( 1, () => {

		const streak = valueNoise( vec2( p.x.mul( 0.61 ).add( seed ), p.y.mul( 0.13 ) ) ).mul( 0.65 ).add( valueNoise( vec2( p.x.mul( 3.7 ).add( seed.mul( 0.7 ) ), p.y.mul( 0.31 ) ) ).mul( 0.35 ) );
		out.addAssign( streak.sub( 0.5 ).mul( 0.13 ) );

	} );
	return out;

} )();

/** Large walls without windows: storeys, damp stains running down from above, patched paint. */
const plainWall = ( wall, p, seed, blank ) => Fn( () => {

	const out = wall.toVar();
	If( blank, () => {

		out.mulAssign( band( 0, 0.14, fract( p.y.div( 3.4 ) ).mul( 3.4 ), 0.03 ).mul( - 0.22 ).add( 1 ) );
		ifDetail( 1, () => {

			const run = valueNoise( vec2( p.x.mul( 1.1 ).add( seed ), p.y.mul( 0.07 ) ) ), patch = valueNoise( p.mul( vec2( 0.23, 0.31 ) ).add( seed ) );
			out.mulAssign( smoothstep( 0.5, 0.95, run ).mul( - 0.34 ).add( 1 ).mul( smoothstep( 0.4, 0.8, patch ).mul( 0.13 ).add( 0.93 ) ) );

		} );

	} );
	return out;

} )();

/** Light that signs throw onto the wall around them: the sharp light map, blurred, in the height of the signs. One read, medium and up. */
const spill = ( y ) => Fn( () => {

	const out = vec3( 0 ).toVar();
	ifDetail( 1, () => {

		const h = y.sub( 3.6 ).div( 2.4 );
		out.assign( texture( getCityMap(), mapUV( positionWorld.xz.add( normalWorld.xz.mul( 1.1 ) ) ) ).level( 2.7 ).rgb.mul( exp( h.mul( h ).negate() ) ).mul( U.lamp ).mul( 1.1 ) );

	}, y.lessThan( 9 ) );
	return out;

} )();

/** The outline of a building as luminous thread: its corners, its roof line and, near enough, every third storey. See createAirNode(). */
const outline = ( p, W, H, seed ) => Fn( () => {

	const out = vec3( 0 ).toVar(), fx = fwidth( p.x ).max( 0.01 ).toVar(), fy = fwidth( p.y ).max( 0.01 ).toVar();
	If( threadsShow(), () => { out.assign( threads( p, W, H, seed, fx, fy ) ); } );
	return out;

} )();

const threads = ( p, W, H, seed, fx, fy ) => {

	const line = ( d, f, width ) => { const w = max( float( 0.045 ), f.mul( 1.1 ) ); return smoothstep( w, w.mul( 0.2 ), d ).mul( clamp( float( width * 1.6 ).div( w ), 0.18, 1 ) ); };
	const side = line( min( p.x, W.sub( p.x ) ).max( 0 ), fx, 0.16 ), top = line( H.sub( p.y ).max( 0 ), fy, 0.2 );
	const level = line( abs( fract( p.y.div( 10.2 ).add( 0.5 ) ).sub( 0.5 ) ).mul( 10.2 ), fy, 0.1 ).mul( smoothstep( 2.2, 0.7, fy ) );
	const r = rand3( seed, float( 4 ), float( 6 ) );
	const run = exp( fract( p.y.div( 60 ).sub( U.time.mul( r.mul( 0.1 ).add( 0.08 ) ) ).add( r ) ).oneMinus().mul( - 7 ) );
	const tint = mix( mix( TEAL, MAGENTA, step( 0.5, r ) ), GOLD, step( 0.82, r ) );
	return tint.mul( max( max( side, top ), level.mul( 0.3 ) ) ).mul( run.mul( 1.5 ).add( 0.45 ) );

};

/**
 * A room behind the window (interior mapping): follows the view ray into a box the size of the window cell and shades the wall, floor or
 * ceiling it meets. ALU only, no texture; near windows on high. Returns brightness as rgb, about 0..1.4, mean about 0.8.
 * @param x metres from the middle of the cell  @param y metres above its floor  @param floorH node, height of the room
 */
const roomBehind = ( x, y, cw, floorH, cell ) => {

	const v = viewDirWorld().toVar(), right = cross( vec3( 0, 1, 0 ), normalWorld );
	const vx = dot( v, right ).toVar(), vz = dot( v, normalWorld ).negate().max( 0.02 ), vy = v.y;
	const depth = fract( cell.mul( 17.3 ) ).mul( 2 ).add( 2.4 ), half = cw.mul( 0.5 );
	const safe = ( a ) => mix( float( - 1e-3 ), float( 1e-3 ), step( 0, a ) ).add( a );
	const tx = sign( safe( vx ) ).mul( half ).sub( x ).div( safe( vx ) ), ty = mix( y.negate(), floorH.sub( y ), step( 0, vy ) ).div( safe( vy ) ), tz = depth.div( vz );
	const t = min( tz, min( tx, ty ) ).toVar();
	const hx = x.add( vx.mul( t ) ).toVar(), hy = y.add( vy.mul( t ) ).toVar(), hz = vz.mul( t ).toVar();
	const back = step( tz, min( tx, ty ).add( 1e-3 ) ), level = step( ty, min( tx, tz ) );
	const h1 = fract( cell.mul( 43.1 ) ), h2 = fract( cell.mul( 91.7 ) );
	const paint = mix( mix( vec3( 1, 0.93, 0.8 ), vec3( 0.72, 0.88, 0.8 ), step( 0.4, h1 ) ), vec3( 0.95, 0.72, 0.66 ), step( 0.75, h1 ) );
	const col = paint.mul( mix( float( 0.72 ), float( 0.95 ), back ) ).toVar();
	// back wall: a picture, a cupboard; side walls: a shelf
	const pic = band( h2.sub( 0.5 ), h2.add( 0.25 ), hx, 0.03 ).mul( band( 1.35, 1.95, hy, 0.03 ) );
	const cup = band( h2.mul( - 1 ), h2.mul( - 1 ).add( 1.1 ), hx, 0.03 ).mul( step( hy, h1.mul( 1.1 ).add( 0.7 ) ) );
	col.assign( mix( col, vec3( 0.22, 0.15, 0.11 ), max( pic.mul( 0.8 ), cup ).mul( back ) ) );
	const shelf = step( hy, 1.05 ).mul( back.oneMinus() ).mul( level.oneMinus() ).mul( step( hz, h2.mul( 1.5 ).add( 0.6 ) ) );
	col.assign( mix( col, vec3( 0.25, 0.2, 0.17 ), shelf ) );
	col.assign( mix( col, mix( vec3( 0.34, 0.24, 0.17 ), vec3( 0.95, 0.93, 0.88 ), step( 1, hy ) ), level ) );
	// a lamp under the ceiling
	const dl = vec3( hx, hy.sub( floorH ).add( 0.5 ), hz.sub( depth.mul( 0.5 ) ) );
	return col.mul( float( 1.75 ).div( dot( dl, dl ).mul( 0.32 ).add( 1 ) ).add( 0.12 ) );

};

/** A television in the dark: slow changes between a few brightnesses of blue; still while flashes are reduced or time is stretched. */
const television = ( cell ) => {

	const t = U.time.mul( 1.3 ).add( cell.mul( 400 ) );
	const b = mix( rand3( floor( t ), cell.mul( 900 ), float( 3 ) ), rand3( floor( t ).add( 1 ), cell.mul( 900 ), float( 3 ) ), smoothstep( 0, 1, fract( t ) ) );
	return vec3( 0.32, 0.55, 1 ).mul( mix( b.mul( 0.7 ).add( 0.35 ), float( 0.7 ), max( U.steady.mul( 0.6 ), U.stretch ) ) );

};

/** Share of the sky a pane shows. */
const GLOSS = { glass: 0.16 };

/**
 * Textured walls with windows look the same way at every style: only the texture and a few numbers differ. They stand as properties on
 * the material and the shader reads them there, so all these styles are one program (writing and compiling one takes 0.1 to 0.4 s).
 * Holds { map, nodes }: the nodes of the first such material and the light map they were made for.
 */
let shared = null;
const SLOTS = [ 'colorNode', 'roughnessNode', 'metalnessNode', 'aoNode', 'emissiveNode' ];

/** Sizes of up to eight tiles in metres: two to a column. */
function packSizes( meters ) { const m = new Matrix4(); meters.slice( 0, 8 ).forEach( ( [ w, h ], i ) => { m.elements[ i * 2 ] = w; m.elements[ i * 2 + 1 ] = h; } ); return m; }

/**
 * Upper-storey facade material for a style.
 * @param {string} style key of STYLES
 * @param {{texture, meters, count}|null} tiles array texture from the asset manifest; null = fully procedural
 */
export function createFacadeMaterial( style, tiles = null ) {

	const { floorH, bay } = STYLES[ style ];
	const m = new MeshStandardNodeMaterial( { name: `facade_${ style }${ tiles ? '_tex' : '' }`, metalness: 0 } );
	// corrugated sheet keeps its drawn glazing strip and is a shader of its own
	if ( tiles === null || style === 'warehouse' || tiles.count > 8 ) return shadeFacade( m, style, tiles, float( floorH ), float( bay ), float( GLOSS[ style ] ?? 0.06 ) );
	m.tiles = tiles.texture; m.tileCount = tiles.count; m.tileSizes = packSizes( tiles.meters );
	m.floorHeight = floorH; m.bayWidth = bay; m.gloss = GLOSS[ style ] ?? 0.06;
	if ( shared?.map !== getCityMap() ) {

		shadeFacade( m, null, tiles, materialReference( 'floorHeight', 'float' ), materialReference( 'bayWidth', 'float' ), materialReference( 'gloss', 'float' ) );
		shared = { map: getCityMap(), nodes: SLOTS.map( ( k ) => m[ k ] ) };

	} else SLOTS.forEach( ( k, i ) => { m[ k ] = shared.nodes[ i ]; } );
	return m;

}

/** @param {string|null} style null: any of the styles that share a shader; floorH, bay, gloss: nodes */
function shadeFacade( m, style, tiles, floorH, bay, gloss ) {

	return applyShade( m, () => {

		const { p, seed, W, H, flag, tint, fu, fv } = inputs();
		const r1 = rand3( seed, float( 1 ), float( 3 ) ), r2 = rand3( seed, float( 2 ), float( 7 ) );
		const n = max( floor( W.div( bay ).add( 0.5 ) ), 1 );
		const cw = W.div( n );
		const col = floor( p.x.div( cw ) ), row = floor( p.y.div( floorH ) );
		const x = p.x.sub( col.add( 0.5 ).mul( cw ) ).toVar(), y = p.y.sub( row.mul( floorH ) ).toVar();
		const cell = rand3( col, row, seed ).toVar();
		const hasWin = step( 0.5, flag ).toVar();
		const wall = tint.mul( weathering( p, seed ) ).toVar();
		const albedo = wall.toVar();
		const glass = float( 0 ).toVar(), glow = float( 0 ).toVar();
		const trim = mix( mix( vec3( 0.03, 0.12, 0.1 ), vec3( 0.2, 0.07, 0.04 ), step( 0.4, r1 ) ), vec3( 0.55, 0.5, 0.42 ), step( 0.7, r1 ) );
		const pane = vec3( 0.025, 0.035, 0.042 );
		const storey = STYLES[ style ]?.floorH;

		if ( style === null ) {

			// all of it comes from the texture, see below

		} else if ( style === 'glass' ) {

			const mull = float( 1 ).sub( band( cw.mul( - 0.5 ).add( 0.07 ), cw.mul( 0.5 ).sub( 0.07 ), x, fu ) );
			const spandrel = float( 1 ).sub( band( 0.75, storey - 0.12, y, fv ) );
			const fins = step( 0.6, r1 ).mul( step( 2.5, col.mod( 4 ) ) ).mul( mull );
			glass.assign( float( 1 ).sub( max( mull, spandrel ) ).mul( hasWin ) );
			const body = mix( tint.mul( 0.35 ), tint.mul( 0.75 ).add( 0.05 ), r2 );
			albedo.assign( mix( mix( body, vec3( 0.6 ), fins.mul( 0.6 ) ), tint.mul( 0.16 ), glass ) );
			// offices light up in runs of three bays
			const office = rand3( floor( col.div( 3 ) ), row, seed.add( 9 ) );
			glow.assign( step( office, U.lit.mul( 0.95 ) ).mul( glass ).mul( cell.mul( 0.5 ).add( 0.5 ) ) );

		} else if ( style === 'warehouse' ) {

			const rib = sin( p.x.mul( 14 ) ).mul( smoothstep( 0.25, 0.02, fu ) );
			albedo.assign( wall.mul( rib.mul( 0.12 ).add( 0.95 ) ) );
			const strip = band( H.sub( 2.1 ), H.sub( 1 ), p.y, fv ).mul( band( 0.8, W.sub( 0.8 ), p.x, fu ) );
			const bars = float( 1 ).sub( band( 0.06, 1.14, p.x.mod( 1.2 ), fu ) );
			glass.assign( strip.mul( float( 1 ).sub( bars ) ).mul( hasWin ) );
			albedo.assign( mix( albedo, vec3( 0.2 ), strip.mul( bars ).mul( hasWin ) ) );
			albedo.assign( mix( albedo, tint.mul( vec3( 0.35, 0.3, 0.28 ) ), smoothstep( 1.6, 0, p.y ).mul( valueNoise( p.mul( vec2( 1.5, 0.6 ) ) ) ).mul( 0.7 ) ) );
			albedo.assign( mix( albedo, pane, glass ) );
			glow.assign( glass.mul( step( rand3( floor( p.x.div( 6 ) ), float( 1 ), seed ), U.lit ) ) );

		} else {

			const wide = style === 'apart';
			const door = style === 'tube' ? step( 0.45, r2 ) : float( 0 );
			const hw = wide ? min( cw.mul( 0.34 ), 1.15 ) : style === 'old' ? float( 0.55 ) : mix( float( 0.5 ), float( 0.74 ), r1 );
			const y0 = mix( float( 0.85 ), float( 0.12 ), door ), y1 = style === 'old' ? 2.75 : 2.5;
			let open = band( hw.negate(), hw, x, fu ).mul( band( y0, y1, y, fv ) );
			let frame = band( hw.add( 0.12 ).negate(), hw.add( 0.12 ), x, fu ).mul( band( y0.sub( 0.12 ), y1 + 0.12, y, fv ) );
			if ( style === 'old' ) { // round arches

				const ax = clamp( abs( x ).div( hw ), 0, 1 );
				const top = float( y1 - 0.5 ).add( float( 1 ).sub( ax.mul( ax ) ).max( 0 ).sqrt().mul( 0.5 ) );
				open = open.mul( float( 1 ).sub( aa( top, y, fv ) ) );

			}

			const cross = max( band( - 0.035, 0.035, x, fu ), band( y1 - 0.75, y1 - 0.68, y, fv ) );
			glass.assign( open.mul( float( 1 ).sub( cross ) ).mul( hasWin ) );
			frame = frame.mul( hasWin );

			// Shutters: open leaves next to the window, some cells fully closed.
			const louvre = smoothstep( 0.35, 0.65, abs( fract( y.mul( 9 ) ).sub( 0.5 ) ).mul( 2 ) ).mul( 0.35 ).mul( smoothstep( 0.05, 0.01, fv ) ).add( 0.65 );
			const closed = step( 0.8, fract( cell.mul( 7.13 ) ) );
			if ( style !== 'apart' ) {

				const leaf = band( hw.add( 0.08 ), hw.mul( 1.75 ), abs( x ), fu ).mul( band( y0, y1, y, fv ) ).mul( step( 0.3, r1 ) ).mul( hasWin );
				albedo.assign( mix( albedo, trim.mul( louvre ), max( leaf, 0 ) ) );

			}

			albedo.assign( mix( albedo, mix( trim, vec3( 0.62, 0.6, 0.55 ), wide ? 0.8 : 0.35 ), frame ) );
			albedo.assign( mix( albedo, mix( pane, trim.mul( louvre ), closed ), glass ) );
			glass.mulAssign( float( 1 ).sub( closed ) );

			// Floor slabs and cornices.
			const slab = band( - 0.01, style === 'old' ? 0.3 : 0.16, y, fv );
			albedo.assign( mix( albedo, wall.mul( 1.18 ).add( 0.03 ), slab.mul( 0.8 ) ) );
			albedo.mulAssign( float( 1 ).sub( band( storey - 0.28, storey, y, max( fv, 0.12 ) ).mul( 0.28 ) ) );

			if ( style !== 'old' ) { // air conditioners under some windows

				const has = step( 0.62, fract( cell.mul( 3.77 ) ) ).mul( hasWin ).mul( float( 1 ).sub( door ) );
				const ac = band( 0.05, 0.75, x, fu ).mul( band( 0.22, 0.7, y, fv ) ).mul( has );
				const d = vec2( x.sub( 0.33 ), y.sub( 0.46 ) ).length();
				albedo.assign( mix( albedo, mix( vec3( 0.55, 0.54, 0.5 ), vec3( 0.12 ), float( 1 ).sub( aa( 0.17, d, fu ) ) ), ac ) );

			}

			const curtain = step( 0.5, fract( cell.mul( 11.3 ) ) ).mul( step( 0, x.mul( cell.sub( 0.5 ) ) ) ).mul( 0.55 );
			glow.assign( step( fract( cell.mul( 5.31 ) ), U.lit ).mul( glass ).mul( float( 1 ).sub( curtain ) ) );
			albedo.assign( mix( albedo, vec3( 0.4, 0.33, 0.27 ), curtain.mul( glass ).mul( 0.5 ) ) );

		}

		if ( tiles ) {

			// Textured path: world-metre UVs into the array layer of this building; blank walls keep the plaster.
			let layer, size, map;
			if ( style === null ) {

				const at = seed.mod( materialReference( 'tileCount', 'float' ) ).toVar(), pair = materialReference( 'tileSizes', 'mat4' ).element( at.mul( 0.5 ).toInt() ).toVar();
				layer = at.toInt(); size = mix( pair.xy, pair.zw, at.mod( 2 ) ).toVar();
				map = texture( tiles.texture ).onObjectUpdate( ( { material } ) => material.tiles );

			} else {

				layer = seed.mod( tiles.count ).toInt();
				size = uniformArray( tiles.meters.map( ( s ) => new Vector2( s[ 0 ], s[ 1 ] ) ), 'vec2' ).element( layer );
				map = texture( tiles.texture );

			}

			// snap the tile width so whole modules fit the wall
			const reps = max( floor( W.div( size.x ).add( 0.5 ) ), 1 );
			const t = map.sample( vec2( p.x.div( W ).mul( reps ), p.y.div( size.y ) ) ).depth( layer ).rgb;
			const luma = dot( t, vec3( 0.3, 0.6, 0.1 ) );
			const paint = mix( vec3( 1 ), tint.div( max( dot( tint, vec3( 0.3, 0.6, 0.1 ) ), 0.05 ) ), 0.3 );
			// dark, roughly window sized areas glow; there is no mask map by design
			const inCell = band( cw.mul( - 0.42 ), cw.mul( 0.42 ), x, fu ).mul( band( float( 0.5 ), floorH.sub( 0.45 ), y, fv ) );
			const dark = smoothstep( 0.16, 0.05, luma ).mul( inCell ).mul( hasWin );
			const picture = mix( plainWall( wall, p, seed, hasWin.lessThan( 0.5 ) ), t.mul( paint ), hasWin );
			if ( style === 'warehouse' ) { // corrugated sheet has dark grooves, not windows: the glazing strip stays the drawn one

				const strip = band( H.sub( 2.1 ), H.sub( 1 ), p.y, fv ).mul( band( 0.8, W.sub( 0.8 ), p.x, fu ) ).mul( hasWin );
				albedo.assign( mix( picture, albedo, strip ) );

			} else {

				albedo.assign( picture );
				glass.assign( dark.mul( 0.6 ) );
				glow.assign( step( fract( cell.mul( 5.31 ) ), U.lit ).mul( dark ) );

			}

		}

		// ambient occlusion towards the street canyon floor
		albedo.mulAssign( smoothstep( - 6, 9, positionWorld.y ).mul( 0.3 ).add( 0.7 ) );
		const light = lightColor( fract( cell.mul( 13.7 ) ) ).toVar();
		ifDetail( 1, () => { light.assign( television( cell ) ); }, fract( cell.mul( 71.9 ) ).greaterThan( 0.93 ) );
		// every room has its own brightness; ceilings are lighter than floors
		const power = fract( cell.mul( 29.3 ) );
		const inside = vec3( fract( y.div( floorH ) ).mul( 0.7 ).add( 0.55 ) ).toVar();
		if ( style !== 'warehouse' ) {

			const dist = positionWorld.sub( cameraPosition ).length();
			ifDetail( 2, () => { inside.assign( mix( inside, roomBehind( x, y, cw, floorH, cell ), smoothstep( 60, 38, dist ) ) ); }, dist.lessThan( 60 ).and( glow.greaterThan( 0.02 ) ) );

		}

		const e = light.mul( glow ).mul( inside ).mul( power.mul( power ).mul( 0.7 ).add( 0.16 ) ).mul( U.night.mul( 1.15 ).add( 0.04 ) );
		const refl = skyReflection( normalWorld, gloss ).mul( glass );
		return { albedo, rough: mix( float( 0.86 ), float( 0.22 ), glass ), emit: e.add( refl ).add( albedo.mul( spill( positionWorld.y ) ) ), mirror: glass, thread: outline( p, W, H, seed ) };

	} );

}

/** Ground-floor strip, 4 m high. aInfo.w holds the GROUND kind. */
export function createShopfrontMaterial( tiles = null ) {

	const m = new MeshStandardNodeMaterial( { name: 'shopfront' } );
	return applyShade( m, () => {

		const { p, seed, W, flag, tint, fu, fv } = inputs();
		const unit = 4.4;
		const n = max( floor( W.div( unit ).add( 0.35 ) ), 1 );
		const cw = W.div( n );
		const col = floor( p.x.div( cw ) );
		const x = p.x.sub( col.add( 0.5 ).mul( cw ) ).toVar(), y = p.y;
		const cell = rand3( col, float( 5 ), seed ).toVar();
		const r0 = rand3( seed, float( 9 ), float( 1 ) ).toVar();
		const wall = tint.mul( weathering( p, seed ) ).toVar();
		const albedo = plainWall( wall, p, seed, abs( flag.sub( GROUND.shop ) ).greaterThan( 0.5 ) ).toVar();
		// painted dado with a rail, worn off near the pavement
		const dadoTop = r0.mul( 0.5 ).add( 0.9 ), hasDado = step( 0.3, r0 );
		const worn = float( 1 ).toVar();
		ifDetail( 1, () => { worn.assign( smoothstep( 0.2, 0.3, valueNoise( p.mul( vec2( 3.1, 4.7 ) ).add( seed ) ).mul( 0.6 ).add( valueNoise( p.mul( 13 ) ).mul( 0.25 ) ).add( p.y.mul( 0.7 ) ).sub( 0.1 ) ) ); }, p.y.lessThan( 0.6 ) );
		albedo.assign( mix( albedo, mix( wall.mul( 0.8 ), wall.mul( mix( vec3( 0.36, 0.5, 0.52 ), vec3( 0.6, 0.4, 0.34 ), step( 0.65, r0 ) ) ), worn ), step( p.y, dadoTop ).mul( hasDado ) ) );
		albedo.mulAssign( band( dadoTop, dadoTop.add( 0.05 ), p.y, fv ).mul( hasDado ).mul( - 0.45 ).add( 1 ) );
		const glass = float( 0 ).toVar(), glow = float( 0 ).toVar();
		const is = ( k ) => step( k - 0.5, flag ).mul( float( 1 ).sub( step( k + 0.5, flag ) ) );
		const half = cw.mul( 0.5 );

		// Shops: glazed or open front, or a rolled shutter after hours.
		const shop = is( GROUND.shop ).toVar();
		const opening = band( half.negate().add( 0.28 ), half.sub( 0.28 ), x, fu ).mul( band( 0.08, 2.85, y, fv ) ).mul( shop ).toVar();
		const shut = step( 0.72, cell ).toVar();
		const slats = smoothstep( 0.1, 0.5, fract( y.mul( 7 ) ) ).mul( 0.25 ).add( 0.75 );
		const shutter = mix( vec3( 0.32, 0.34, 0.34 ), mix( vec3( 0.12, 0.25, 0.3 ), vec3( 0.35, 0.16, 0.1 ), step( 0.86, cell ) ), 0.6 ).mul( slats );
		// interior: back wall, shelves with goods, counter
		const shelf = floor( y.mul( 2.4 ) ), item = floor( x.mul( 5 ).add( 40 ) );
		const good = rand3( item, shelf, seed.add( col ) );
		const hue = fract( good.mul( 7.3 ) );
		const goods = mix( vec3( 0.32, 0.12, 0.08 ), mix( vec3( 0.12, 0.24, 0.22 ), mix( vec3( 0.42, 0.33, 0.16 ), vec3( 0.4, 0.38, 0.34 ), step( 0.75, hue ) ), step( 0.5, hue ) ), step( 0.25, hue ) );
		// boxes of different heights standing on boards, dark gaps between them
		const box = band( 0.1, 0.9, fract( x.mul( 5 ).add( 40 ) ), clamp( fu.mul( 5 ), 0.01, 0.4 ) ).mul( step( fract( y.mul( 2.4 ) ), good.mul( 0.45 ).add( 0.42 ) ) );
		const shelfLine = band( 0.0, 0.14, fract( y.mul( 2.4 ) ), 0.05 );
		const inside = mix( mix( vec3( 0.07, 0.055, 0.045 ), goods.mul( good.mul( 0.4 ).add( 0.45 ) ), box ), vec3( 0.2, 0.155, 0.115 ), max( shelfLine, step( 2.45, y ) ) ).toVar();
		// eateries, salons, workshops: tiled dado, painted wall, a row of framed notices, tables in front
		const trade = fract( cell.mul( 41.7 ) );
		const paint = mix( mix( vec3( 0.2, 0.34, 0.3 ), vec3( 0.42, 0.31, 0.16 ), step( 0.33, trade ) ), vec3( 0.34, 0.2, 0.2 ), step( 0.66, trade ) );
		const dado = mix( vec3( 0.36, 0.36, 0.34 ), vec3( 0.2, 0.2, 0.2 ), max( band( 0, 0.06, fract( x.mul( 4 ) ), 0.03 ), band( 0, 0.06, fract( y.mul( 4 ) ), 0.03 ) ) );
		const frame = band( 0.16, 0.84, fract( x.mul( 1.15 ).add( 40 ) ), clamp( fu, 0.01, 0.3 ) ).mul( band( 1.55, 2.2, y, fv ) ).mul( step( 0.35, rand3( floor( x.mul( 1.15 ).add( 40 ) ), float( 8 ), seed.add( col ) ) ) );
		const table = band( 0.62, 0.72, y, fv ).mul( band( 0.12, 0.88, fract( x.mul( 0.8 ).add( 40 ) ), 0.02 ) ).add( band( 0.05, 0.62, y, fv ).mul( band( 0.45, 0.55, fract( x.mul( 0.8 ).add( 40 ) ), 0.01 ) ) );
		const room = mix( mix( mix( paint, dado, step( y, 1.15 ) ), mix( vec3( 0.5, 0.46, 0.38 ), paint.mul( 0.5 ), step( 0.5, fract( y.mul( 7 ) ) ) ), frame ), vec3( 0.09, 0.05, 0.035 ), clamp( table, 0, 1 ) ).mul( smoothstep( 3.2, 0.6, y ).mul( 0.35 ).add( 0.65 ) );
		inside.assign( mix( inside, room, step( 0.36, fract( cell.mul( 23.9 ) ) ) ) );
		const counter = band( - 1.1, 0.5, x, fu ).mul( band( 0, 0.95, y, fv ) );
		const interior = mix( inside, vec3( 0.3, 0.2, 0.13 ), counter );
		albedo.assign( mix( albedo, mix( interior, shutter, shut ), opening ) );
		const bright = lightColor( fract( cell.mul( 5.7 ) ) );
		glow.assign( opening.mul( float( 1 ).sub( shut ) ) );

		// Plain houses: door and barred window.
		const house = is( GROUND.wall ).toVar();
		const door = band( - 1.3, - 0.25, x, fu ).mul( band( 0, 2.35, y, fv ) ).mul( house );
		const win = band( 0.3, 1.5, x, fu ).mul( band( 1, 2.3, y, fv ) ).mul( house );
		// painted frame, iron grille, dark glass behind it
		const grid = ( a, gap, f ) => band( - 0.014, 0.014, fract( a.div( gap ) ).sub( 0.5 ).mul( gap ), f ).mul( smoothstep( gap * 0.5, gap * 0.15, f ) );
		const bars = max( max( grid( x, 0.17, fu ), grid( y, 0.43, fv ) ), band( 0.36, 1.44, x, fu ).mul( band( 1.06, 2.24, y, fv ) ).oneMinus() );
		albedo.assign( mix( albedo, mix( vec3( 0.25, 0.12, 0.06 ), vec3( 0.06, 0.2, 0.19 ), step( 0.5, cell ) ).mul( slats ), door ) );
		albedo.assign( mix( albedo, mix( vec3( 0.03, 0.04, 0.045 ), mix( vec3( 0.42, 0.4, 0.36 ), vec3( 0.12, 0.26, 0.24 ), step( 0.5, r0 ) ), bars ), win ) );
		glass.addAssign( win.mul( bars.oneMinus() ) );
		const home = win.mul( step( cell, U.lit.mul( 1.1 ) ) ).toVar();

		// Lobbies: tall glazing between stone piers.
		const lobby = is( GROUND.lobby ).toVar();
		const lb = band( half.negate().add( 0.35 ), half.sub( 0.35 ), x, fu ).mul( band( 0.1, 3.5, y, fv ) ).mul( lobby );
		albedo.assign( mix( albedo, mix( vec3( 0.3, 0.29, 0.27 ), vec3( 0.05, 0.06, 0.065 ), lb ), lobby ) );
		glass.addAssign( lb );
		glow.addAssign( lb.mul( smoothstep( 0, 3.5, y ) ).mul( 0.5 ) );

		// Loading docks: big sectional doors.
		const dock = is( GROUND.dock ).toVar();
		const dc = floor( p.x.div( 7 ) ), dx = p.x.sub( dc.add( 0.5 ).mul( 7 ) );
		const gate = band( - 2.3, 2.3, dx, fu ).mul( band( 0, 3.6, y, fv ) ).mul( dock ).mul( step( 0.3, rand3( dc, float( 2 ), seed ) ) );
		const seam = band( 0, 0.05, fract( y.div( 0.6 ) ), 0.03 );
		const rib = sin( p.x.mul( 14 ) ).mul( smoothstep( 0.25, 0.02, fu ) ).mul( 0.12 ).add( 0.95 );
		albedo.assign( mix( albedo, wall.mul( rib ), dock ) );
		albedo.assign( mix( albedo, mix( vec3( 0.42, 0.4, 0.35 ), vec3( 0.2 ), seam ), gate ) );

		// the city light of the lane is added on top of this, so a brighter lamp would wash the room out
		const emit = bright.mul( interior.mul( 0.55 ).add( 0.05 ) ).mul( glow ).mul( U.night.mul( 0.75 ).add( 0.12 ) ).toVar();
		If( home.greaterThan( 0.01 ), () => {

			const inside = vec3( 0.7 ).toVar();
			ifDetail( 2, () => { inside.assign( roomBehind( x, y, cw, float( 4 ), cell ) ); } );
			emit.addAssign( bright.mul( inside ).mul( home ).mul( bars.mul( - 0.85 ).add( 1 ) ).mul( U.night.mul( 0.26 ).add( 0.02 ) ) );

		} );

		if ( tiles ) {

			const sizes = uniformArray( tiles.meters.map( ( s ) => new Vector2( s[ 0 ], s[ 1 ] ) ), 'vec2' );
			const layer = seed.mod( tiles.count ).toInt();
			const size = sizes.element( layer );
			const reps = max( floor( W.div( size.x ).add( 0.5 ) ), 1 );
			const t = texture( tiles.texture, vec2( p.x.div( W ).mul( reps ), p.y.div( size.y ) ) ).depth( layer ).rgb;
			albedo.assign( mix( albedo, t, shop ) );
			const lum = dot( t, vec3( 0.3, 0.6, 0.1 ) );
			// pale interiors are compressed: at full strength they were plain white next to the lane's own light
			emit.assign( mix( emit, t.mul( smoothstep( 0.2, 0.75, lum ).mul( 0.6 ).add( 0.2 ) ).div( lum.mul( 0.9 ).add( 1 ) ).mul( U.night ).mul( bright ).mul( opening ), shop ) );

		}

		// skirting grime
		albedo.mulAssign( smoothstep( - 0.2, 0.5, y ).mul( 0.3 ).add( 0.7 ) );
		const pane = max( glass, opening.mul( 0.3 ).mul( shut.oneMinus() ) );
		return { albedo, rough: mix( float( 0.85 ), float( 0.25 ), glass ), emit: emit.add( skyReflection( normalWorld, 0.05 ).mul( pane ) ).add( albedo.mul( spill( positionWorld.y ) ) ), mirror: glass, thread: outline( p, W, float( 60 ), seed ) };

	} );

}
