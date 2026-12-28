import { NodeMaterial } from 'three/webgpu';
import { leanUniforms } from './lean.js';

/**
 * Cheap drawing of meshes that never change. For every drawn object and pass three.js compares and uploads all uniforms and
 * walks all textures, because it cannot know what a node material depends on. For a mesh with `static = true` (three.js has
 * the flag, but ignores it for node materials) nothing of that can change except
 *   - the uniforms all objects share (time, light, camera ...): refreshed once per material and pass, as before
 *   - other uniforms of the material: compared here, once per material and pass
 *   - textures that are exchanged or redrawn by the CPU, and instance attributes: their versions are compared here
 * so everything else is refreshed the first time, after refreshStatics(), and when a texture changed.
 * Not noticed: a changed uniformArray(), a changed property of the material (roughness ...) and geometry that is edited.
 */
const FULL = 2, SHARED = 1, NONE = 0;
let epoch = 0;

/** Call it after changing a material property or a uniform outside the shared group that a static mesh depends on, or giving one another attribute. */
export function refreshStatics() { epoch ++; }

/**
 * Uniforms that are worked out per object (transform, normal matrix, orientation of a texture, properties of the material):
 * they stay the same as long as the object, the material and its textures do.
 */
const PER_OBJECT = /^(MaterialNode|MaterialReferenceNode|ReferenceNode|ModelNode|Object3DNode)$/;
const constant = ( node ) => PER_OBJECT.test( node.type ) || ( node.updateType === 'object' && ( typeof node.value === 'boolean' || node.value?.isMatrix3 === true ) );

/** Per render object: { epoch, version, textures: { binding, slot }[], versions, attributes, uploads }. */
const states = new WeakMap();
/** Counts of static draws by kind of refresh, for tests and profiles. `trace`: set it to an array to collect the reason of every full one. */
export const statics = { full: 0, shared: 0, skipped: 0, trace: null };

function full( renderObject, why ) { statics.full ++; if ( statics.trace !== null ) statics.trace.push( `${ renderObject.object.name } ${ renderObject.material.name }: ${ why }` ); return FULL; }

const valueOf = ( { binding, slot }, material ) => slot === null ? binding.textureNode.value : material[ slot ];

function inspect( renderObject, observer ) {

	const textures = [], { object, geometry, material } = renderObject;
	for ( const group of renderObject.getBindings() ) for ( const b of group.bindings ) if ( b.isSampledTexture ) {

		// maps of a material are read through a node that all materials share: look at the material itself
		const slot = Object.keys( material ).find( ( k ) => material[ k ] !== null && material[ k ] === b.texture ) ?? null;
		textures.push( { binding: b, slot } );

	}

	observer.watched ??= watch( renderObject );
	const attributes = [ object.instanceMatrix, object.instanceColor, ...Object.values( geometry.attributes ) ].filter( ( a ) => a?.isInstancedBufferAttribute );
	return { epoch, version: observer.version, textures, versions: textures.map( ( t ) => valueOf( t, material ).version ), attributes, uploads: attributes.map( ( a ) => a.version ) };

}

/** Every other uniform of a material that is not in the shared buffer has one value for all objects: { node, last }. */
function watch( renderObject ) {

	const out = [];
	for ( const group of renderObject.getBindings() ) for ( const b of group.bindings ) {

		if ( ! b.isNodeUniformsGroup ) continue;
		leanUniforms( b );
		if ( b.groupNode.shared ) continue;
		for ( const u of b.uniforms ) { const node = u.nodeUniform?.node; if ( node && ! constant( node ) ) out.push( { node, last: node.value?.clone ? node.value.clone() : node.value } ); }

	}

	return out;

}

function valuesChanged( list ) {

	let changed = false;
	for ( let i = 0; i < list.length; i ++ ) {

		const w = list[ i ], { value } = w.node;
		if ( value !== null && typeof value === 'object' ) { if ( ! value.equals( w.last ) ) { w.last.copy( value ); changed = true; } } else if ( value !== w.last ) { w.last = value; changed = true; }

	}

	return changed;

}

function refreshOf( observer, renderObject, renderId ) {

	const s = states.get( renderObject );
	if ( s === undefined ) { states.set( renderObject, { epoch: - 1 } ); return full( renderObject, 'new' ); }
	// once per material and pass
	const first = observer.sharedId !== renderId;
	if ( first ) { observer.sharedId = renderId; if ( observer.watched !== null && valuesChanged( observer.watched ) ) observer.version ++; }
	if ( s.epoch !== epoch ) { states.set( renderObject, inspect( renderObject, observer ) ); return full( renderObject, 'epoch' ); }
	let changed = null;
	if ( s.version !== observer.version ) { s.version = observer.version; changed = 'uniform'; }
	for ( let i = 0; i < s.textures.length; i ++ ) {

		const t = s.textures[ i ], value = valueOf( t, renderObject.material );
		if ( value === null || t.binding.texture !== value || s.versions[ i ] !== value?.version ) { s.versions[ i ] = value?.version; changed = 'texture'; }

	}

	for ( let i = 0; i < s.attributes.length; i ++ ) if ( s.uploads[ i ] !== s.attributes[ i ].version ) { s.uploads[ i ] = s.attributes[ i ].version; changed = 'instances'; }
	if ( changed !== null ) return full( renderObject, changed );
	if ( first ) { statics.shared ++; return SHARED; }
	statics.skipped ++;
	return NONE;

}

const setup = NodeMaterial.prototype.setupObserver;
NodeMaterial.prototype.setupObserver = function ( builder ) {

	const observer = setup.call( this, builder ), needsRefresh = observer.needsRefresh;
	observer.sharedId = - 1; observer.version = 0; observer.watched = null;
	observer.needsRefresh = function ( renderObject, frame ) {

		return renderObject.object.static === true ? refreshOf( this, renderObject, frame.renderId ) : needsRefresh.call( this, renderObject, frame );

	};
	return observer;

};
