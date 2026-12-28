import { Frustum, Matrix4, StreamDrawUsage, Vector3 } from 'three/webgpu';

/**
 * Objects whose shadow is drawn from another geometry than the visible one live on this layer: the sun's shadow camera
 * sees layer 0 and this one, the main camera only layer 0. See ViewCuller.attach().
 */
export const SHADOW_LAYER = 3;

const _pv = new Matrix4();
/** Half height of the view at distance 1 for the field of view the LOD distances are meant for (62 degrees). */
const TAN_REF = Math.tan( 31 * Math.PI / 180 );

/**
 * Visibility tests for instanced objects, which three.js cannot cull one by one. One instance is shared by props,
 * vehicles and characters (`game.render.culler`); every user calls sync() first, which costs nothing when nothing moved.
 */
export class ViewCuller {

	constructor( game ) {

		this.game = game;
		this.frustum = new Frustum();
		/** Camera position. */
		this.x = 0; this.y = 0; this.z = 0;
		/** Centre of the shadow map (the simulation focus). */
		this.fx = 0; this.fz = 0;
		/** Multiply distances with this before comparing them with LOD distances: zooming in brings things closer. */
		this.zoom = 1;
		this._key = new Float64Array( 22 );
		this._p = new Float64Array( 24 ); // frustum planes as nx ny nz d
		this._sx = 0; this._sz = 0;
		/** Changes when the sun moved, so users know that their list of shadow casters is old. */
		this.sunX = 0;
		this.shadows = true;
		/** Question for seesAt(), castsAt() and distanceAt(): x, y, z, radius, height. Numbers in here cost no garbage, as arguments they do. */
		this.at = new Float64Array( 5 );

	}

	/** Lets the sun's shadow camera see SHADOW_LAYER as well. */
	attach( light ) { light.shadow.camera.layers.enable( 0 ); light.shadow.camera.layers.enable( SHADOW_LAYER ); }

	sync() {

		const { render, view, world, quality } = this.game, camera = render.camera, k = this._key;
		const m = camera.matrixWorld.elements, p = camera.projectionMatrix.elements, d = world?.env?.lightDir;
		this.shadows = quality.shadows;
		let same = k[ 16 ] === p[ 0 ] && k[ 17 ] === p[ 5 ] && k[ 18 ] === view.x && k[ 19 ] === view.z && ( ! d || ( k[ 20 ] === d.x && k[ 21 ] === d.y ) );
		for ( let i = 0; i < 16 && same; i ++ ) if ( k[ i ] !== m[ i ] ) same = false;
		if ( same ) return;
		for ( let i = 0; i < 16; i ++ ) k[ i ] = m[ i ];
		k[ 16 ] = p[ 0 ]; k[ 17 ] = p[ 5 ]; k[ 18 ] = view.x; k[ 19 ] = view.z;

		_pv.copy( camera.matrixWorld ).invert().premultiply( camera.projectionMatrix );
		this.frustum.setFromProjectionMatrix( _pv, camera.coordinateSystem );
		for ( let i = 0, o = 0; i < 6; i ++, o += 4 ) { const q = this.frustum.planes[ i ]; this._p[ o ] = q.normal.x; this._p[ o + 1 ] = q.normal.y; this._p[ o + 2 ] = q.normal.z; this._p[ o + 3 ] = q.constant; }
		this.x = m[ 12 ]; this.y = m[ 13 ]; this.z = m[ 14 ];
		this.fx = view.x; this.fz = view.z;
		this.zoom = Math.min( 1, 1 / ( p[ 5 ] * TAN_REF ) );
		if ( d ) { k[ 20 ] = d.x; k[ 21 ] = d.y; const s = - 1 / Math.max( 0.2, d.y ); this._sx = d.x * s; this._sz = d.z * s; this.sunX = this._sx; }

	}

	/** Same as sees(), casts() and distance() for what is in `at`; for loops over everything that moves. */
	seesAt() { const a = this.at; return this.sees( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] ); }
	castsAt( max ) { const a = this.at; return this.casts( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ], a[ 4 ], max ); }
	distanceAt() { const a = this.at; return this.distance( a[ 0 ], a[ 1 ], a[ 2 ] ); }

	/** Does a sphere touch the view? */
	sees( x, y, z, r ) {

		const p = this._p;
		for ( let o = 0; o < 24; o += 4 ) if ( p[ o ] * x + p[ o + 1 ] * y + p[ o + 2 ] * z + p[ o + 3 ] < - r ) return false;
		return true;

	}

	/** Can the shadow of a sphere whose top is `h` metres above the ground reach the view, within `max` metres of the focus? */
	casts( x, y, z, r, h, max ) {

		if ( ! this.shadows || ( x - this.fx ) ** 2 + ( z - this.fz ) ** 2 > max * max ) return false;
		// the caster swept along the light until its top reaches the ground
		const p = this._p, ex = this._sx * h, ez = this._sz * h;
		for ( let o = 0; o < 24; o += 4 ) {

			const a = p[ o ] * x + p[ o + 1 ] * y + p[ o + 2 ] * z + p[ o + 3 ];
			if ( a < - r && a + p[ o ] * ex - p[ o + 1 ] * h + p[ o + 2 ] * ez < - r ) return false;

		}

		return true;

	}

	/** Squared-distance free helper: horizontal + vertical distance to the camera, corrected for zoom. */
	distance( x, y, z ) { const dx = x - this.x, dy = y - this.y, dz = z - this.z; return Math.sqrt( dx * dx + dy * dy + dz * dz ) * this.zoom; }

}

/**
 * Level for a distance with hysteresis: a level is entered at its distance + 6 % and left at its distance - 6 %.
 * @param {number[]} distances ascending start distances of level 1, 2, ...  @param {number} current level drawn last
 */
export function pickLod( distances, d, current, scale = 1 ) {

	let level = Math.min( current, distances.length );
	while ( level < distances.length && d > distances[ level ] * scale * 1.06 ) level ++;
	while ( level > 0 && d < distances[ level - 1 ] * scale * 0.94 ) level --;
	return level;

}

/**
 * Tells three.js that nothing below `group` ever moves: it stops walking there for matrices, which it otherwise does for every
 * object and every render. `moving`: a part of it that is still walked. Children added later must have an identity transform.
 */
export function freeze( group, moving = null ) {

	group.updateMatrixWorld( true );
	group.updateMatrixWorld = moving ? ( force ) => moving.updateMatrixWorld( force ) : () => {};

}

/** Called by three.js after an upload. */
function uploaded() { this.updateRanges[ 0 ].count = 0; }

/**
 * Usage of all buffers that go through uploadRange(). Not DynamicDrawUsage: three.js uploads those again for every render,
 * changed or not.
 */
export const INSTANCE_USAGE = StreamDrawUsage;

/**
 * Marks the first `n` elements of an instance attribute for upload instead of the whole buffer. What was marked before and
 * not drawn yet stays marked. Every attribute keeps one range object for good, so this allocates nothing.
 */
export function uploadRange( attribute, n ) {

	if ( attribute.clearUpdateRanges !== uploaded ) {

		attribute.clearUpdateRanges(); attribute.addUpdateRange( 0, 0 );
		attribute.clearUpdateRanges = uploaded;

	}

	const range = attribute.updateRanges[ 0 ], count = n * attribute.itemSize;
	if ( count > range.count ) range.count = count;
	attribute.needsUpdate = true;

}
