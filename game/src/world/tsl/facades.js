import { MeshStandardNodeMaterial, Vector2 } from 'three/webgpu';
import { attribute, uv, vec2, vec3, float, floor, fract, mix, max, min, abs, step, smoothstep, clamp, texture, uniformArray, normalWorld, dot, sin, positionWorld } from 'three/tsl';
import { U, rand3, valueNoise, band, footprint, aa, skyReflection, applyShade } from './common.js';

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
const weathering = ( p, seed ) => {

	const streak = valueNoise( vec2( p.x.mul( 2.3 ).add( seed ), p.y.mul( 0.18 ) ) );
	const blotch = valueNoise( p.mul( 0.45 ).add( seed.mul( 0.37 ) ) );
	return float( 0.8 ).add( streak.mul( 0.13 ) ).add( blotch.mul( 0.14 ) );

};

/**
 * Upper-storey facade material for a style.
 * @param {string} style key of STYLES
 * @param {{texture, meters, count}|null} tiles array texture from the asset manifest; null = fully procedural
 */
export function createFacadeMaterial( style, tiles = null ) {

	const { floorH, bay } = STYLES[ style ];
	const m = new MeshStandardNodeMaterial( { name: `facade_${ style }${ tiles ? '_tex' : '' }`, metalness: 0 } );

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

		if ( style === 'glass' ) {

			const mull = float( 1 ).sub( band( cw.mul( - 0.5 ).add( 0.07 ), cw.mul( 0.5 ).sub( 0.07 ), x, fu ) );
			const spandrel = float( 1 ).sub( band( 0.75, floorH - 0.12, y, fv ) );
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
			albedo.mulAssign( float( 1 ).sub( band( floorH - 0.28, floorH, y, max( fv, 0.12 ) ).mul( 0.28 ) ) );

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
			const sizes = uniformArray( tiles.meters.map( ( s ) => new Vector2( s[ 0 ], s[ 1 ] ) ), 'vec2' );
			const layer = seed.mod( tiles.count ).toInt();
			const size = sizes.element( layer );
			// snap the tile width so whole modules fit the wall
			const reps = max( floor( W.div( size.x ).add( 0.5 ) ), 1 );
			const t = texture( tiles.texture, vec2( p.x.div( W ).mul( reps ), p.y.div( size.y ) ) ).depth( layer ).rgb;
			const luma = dot( t, vec3( 0.3, 0.6, 0.1 ) );
			const paint = mix( vec3( 1 ), tint.div( max( dot( tint, vec3( 0.3, 0.6, 0.1 ) ), 0.05 ) ), 0.3 );
			// dark, roughly window sized areas glow; there is no mask map by design
			const inCell = band( cw.mul( - 0.42 ), cw.mul( 0.42 ), x, fu ).mul( band( 0.5, floorH - 0.45, y, fv ) );
			const dark = smoothstep( 0.16, 0.05, luma ).mul( inCell ).mul( hasWin );
			albedo.assign( mix( wall, t.mul( paint ), hasWin ) );
			glass.assign( dark.mul( 0.6 ) );
			glow.assign( step( fract( cell.mul( 5.31 ) ), U.lit ).mul( dark ) );

		}

		// ambient occlusion towards the street canyon floor
		albedo.mulAssign( smoothstep( - 6, 9, positionWorld.y ).mul( 0.3 ).add( 0.7 ) );
		const light = lightColor( fract( cell.mul( 13.7 ) ) );
		// every room has its own brightness; ceilings are lighter than floors
		const room = fract( cell.mul( 29.3 ) );
		const e = light.mul( glow ).mul( room.mul( room ).mul( 0.62 ).add( 0.16 ) ).mul( fract( y.div( floorH ) ).mul( 0.7 ).add( 0.55 ) ).mul( U.night.mul( 1.15 ).add( 0.04 ) );
		const refl = skyReflection( normalWorld, style === 'glass' ? 0.16 : 0.05 ).mul( glass );
		return { albedo, rough: mix( float( 0.86 ), float( 0.22 ), glass ), emit: e.add( refl ) };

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
		const wall = tint.mul( weathering( p, seed ) ).toVar();
		const albedo = wall.toVar();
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
		const bars = band( - 0.03, 0.03, abs( fract( x.mul( 5 ) ).sub( 0.5 ) ).sub( 0.02 ), 0.04 );
		albedo.assign( mix( albedo, mix( vec3( 0.25, 0.12, 0.06 ), vec3( 0.06, 0.2, 0.19 ), step( 0.5, cell ) ).mul( slats ), door ) );
		albedo.assign( mix( albedo, mix( vec3( 0.03, 0.04, 0.045 ), vec3( 0.3 ), bars ), win ) );
		glow.addAssign( win.mul( step( cell, U.lit.mul( 1.1 ) ) ).mul( 0.5 ) );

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
		return { albedo, rough: mix( float( 0.85 ), float( 0.25 ), glass ), emit: emit.add( skyReflection( normalWorld, 0.06 ).mul( glass ) ) };

	} );

}
