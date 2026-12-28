import { LightsNode } from 'three/webgpu';

/**
 * Replaces a few small functions of three.js r188 that run for every drawn object and leave garbage behind each time
 * (iterators, text keys, boxed numbers) or upload in more pieces than needed. The result is the same as with the originals. What is not there under the
 * expected name (another version of three.js) is left alone. WebGPURenderer keeps these objects private, hence instances.
 */

/** Same order as three.js: group, renderOrder, near to far (or the reverse), id. Whole numbers, because a fraction is an object for the engine. */
const order = ( a, b, near ) => {

	const d = a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder;
	if ( d !== 0 ) return d;
	if ( a.z !== b.z ) return ( a.z < b.z ) === near ? - 1 : 1;
	return a.id - b.id;

};

/** @param {import('three/webgpu').WebGPURenderer} renderer after init() */
export function leanRenderer( renderer ) {

	renderer.setOpaqueSort( ( a, b ) => order( a, b, true ) );
	renderer.setTransparentSort( ( a, b ) => order( a, b, false ) );

	const { backend } = renderer, { state } = backend;
	if ( state?.currentBoundBufferBases && state.bindBufferBase ) {

		const KEYS = new Map(), { gl } = state;
		state.bindBufferBase = function ( target, index, buffer ) {

			let keys = KEYS.get( target );
			if ( keys === undefined ) KEYS.set( target, keys = [] );
			const bound = this.currentBoundBufferBases, key = keys[ index ] ??= `${ target }-${ index }`;
			if ( bound[ key ] === buffer ) return false;
			gl.bindBufferBase( target, index, buffer );
			bound[ key ] = buffer;
			return true;

		};

	}

	if ( state && backend._bindUniforms ) backend._bindUniforms = function ( groups ) {

		const { gl, state } = this;
		let buffers = 0, textures = 0;
		for ( let i = 0; i < groups.length; i ++ ) {

			const { bindings } = groups[ i ];
			for ( let k = 0; k < bindings.length; k ++ ) {

				const b = bindings[ k ], data = this.get( b );
				if ( b.isUniformsGroup || b.isUniformBuffer ) state.bindBufferBase( gl.UNIFORM_BUFFER, buffers ++, data.bufferGPU );
				else if ( b.isSampledTexture ) state.bindTexture( data.glTextureType, data.textureGPU, gl.TEXTURE0 + textures ++ );

			}

		}

	};

	const { _bindings: bindings } = renderer;
	if ( bindings?._updateBindings && bindings._update ) bindings._updateBindings = function ( groups ) { for ( let i = 0; i < groups.length; i ++ ) this._update( groups[ i ], groups ); };

}

let done = false;

/** Same for the uniform buffers; `group` is any of them (their class is not exported). */
export function leanUniforms( group ) {

	if ( done ) return;
	done = true;
	let proto = group;
	while ( proto && ! Object.hasOwn( proto, 'updateByType' ) ) proto = Object.getPrototypeOf( proto );
	if ( ! proto || ! Object.hasOwn( proto, 'update' ) || ! Object.hasOwn( proto, 'addUniformUpdateRange' ) ) return;
	proto.update = function () {

		const { uniforms } = this;
		let updated = false;
		for ( let i = 0; i < uniforms.length; i ++ ) if ( this.updateByType( uniforms[ i ] ) === true ) updated = true;
		return updated;

	};

	// One changed range per buffer that spans all changed values: one upload instead of one per value (the bytes in between are
	// the same anyway), and no set and list that are filled and thrown away for every buffer.
	proto.addUniformUpdateRange = function ( uniform ) {

		const list = this._span ??= [ { start: 0, count: 0 } ], span = list[ 0 ], from = uniform.offset, to = from + uniform.itemSize;
		if ( this._updateRanges !== list ) { this._updateRanges = list; span.start = from; span.count = to - from; return; }
		const end = Math.max( span.start + span.count, to );
		span.start = Math.min( span.start, from ); span.count = end - span.start;

	};

	proto.clearUpdateRanges = function () { this._updateRanges = NOTHING; };

}

const NOTHING = [];

// Every pass asks the lights whether shaders have to be rebuilt. What can change (lights, their shadows) is in customCacheKey();
// the walk through the child nodes, always the same three, is needed once and not every time.
const walk = LightsNode.prototype.getCacheKey;
LightsNode.prototype.getCacheKey = function () { return ( this._childKey ??= walk.call( this, true ) % 65536 ) * 65536 + this.customCacheKey() % 4294967296; };
