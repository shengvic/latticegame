import { NodeMaterial, QuadMesh, RendererUtils } from 'three/webgpu';
import { ENV, U, isLite, setLite } from './tsl/common.js';
import { skyMap } from './tsl/sky.js';

/** Seconds between two drawings of the map while the sky moves, by `detail` of the preset. */
const PAUSE = [ 6, 2, 1 ];

/**
 * Keeps the sky map (ENV in tsl/common.js) up to date: one 256 x 256 quad and its mip levels, drawn only when the light really changed.
 * That is all there is to the image-based light: no cube faces, no filtering passes, no frame that costs more than another.
 */
export class SkyLight {

	constructor( game ) {

		this.game = game;
		const m = new NodeMaterial();
		m.name = 'sky_map'; m.fragmentNode = skyMap(); m.depthTest = m.depthWrite = false; m.fog = false; m.toneMapped = false;
		this.quad = new QuadMesh( m );
		this.quad.name = 'sky_map';
		/** How often the map was drawn (tests). */
		this.count = 0;
		this._wait = 0;
		this._last = new Float32Array( 8 );
		this._state = {};

	}

	/** Forces a drawing on the next update. */
	invalidate() { this._last[ 0 ] = - 1; this._wait = 0; }

	update( rawDt ) {

		this._wait -= rawDt;
		const k = this._last, z = U.zenith.value, h = U.horizon.value, g = U.ground.value, s = U.sunDir.value;
		const change = Math.abs( k[ 0 ] - z.b ) + Math.abs( k[ 1 ] - h.r ) + Math.abs( k[ 2 ] - h.b ) + Math.abs( k[ 3 ] - g.g ) + Math.abs( k[ 4 ] - s.y ) * 0.4 + Math.abs( k[ 5 ] - U.lit.value ) + Math.abs( k[ 6 ] - U.clouds.value ) * 0.2;
		// a jump (new game, tests) is followed at once, the slow course of the day in steps nobody sees
		if ( k[ 0 ] >= 0 && change < 0.25 && ( this._wait > 0 || change < 0.004 ) ) return;
		k[ 0 ] = z.b; k[ 1 ] = h.r; k[ 2 ] = h.b; k[ 3 ] = g.g; k[ 4 ] = s.y; k[ 5 ] = U.lit.value; k[ 6 ] = U.clouds.value;
		this._wait = PAUSE[ this.game.world.env.quality.detail ] ?? 1;
		this.draw();

	}

	draw() {

		const { renderer } = this.game.render;
		if ( ! renderer ) return;
		RendererUtils.resetRendererState( renderer, this._state );
		renderer.setRenderTarget( ENV );
		const lite = isLite();
		setLite( false ); // one shader for all presets
		this.quad.render( renderer );
		setLite( lite );
		RendererUtils.restoreRendererState( renderer, this._state );
		this.count ++;

	}

}
