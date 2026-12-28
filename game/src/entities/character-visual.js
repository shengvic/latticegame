import { RNG } from '../core/rng.js';
import { Group, MeshStandardNodeMaterial, MeshStandardMaterial, BufferAttribute } from 'three/webgpu';
import { attribute, float, mix, smoothstep, floor, fract, step, Discard, Fn, normalWorld } from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { applyShade, upgradeMaterial, rand3, U, TEAL, GOLD } from '../world/tsl/common.js';
import { shareNodes } from '../core/share-nodes.js';
import { Animator } from './animator.js';
import { Crowd, body } from './crowd.js';
import { proceduralClips } from './char-clips.js';
import { buildBlocky, BONE_NAMES, VARIANTS } from './blocky.js';
import { CHARACTER_IDS } from '../core/config.js';
import { pickLod } from '../core/culling.js';

/** Glowing rim value and discard for the unravel effect: horizontal threads vanish from the top down. */
const derezGlow = () => Fn( () => {

	const y = body.y.toVar();
	const n = rand3( floor( y.mul( 46 ) ), floor( body.x.mul( 14 ).add( body.z.mul( 11 ) ) ), float( 3 ) );
	const level = float( 1.25 ).sub( body.w.mul( 1.45 ) );
	const cut = y.div( 1.8 ).add( n.mul( 0.3 ) );
	Discard( body.w.greaterThan( 0.001 ).and( cut.greaterThan( level.add( 0.18 ) ) ) );
	const rim = smoothstep( level.sub( 0.22 ), level.add( 0.18 ), cut ).mul( step( 0.001, body.w ) );
	return mix( TEAL, GOLD, n ).mul( rim ).mul( 4 );

} )();

function createActorMaterial() {

	const m = new MeshStandardNodeMaterial( { name: 'actor' } );
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' ), tint = attribute( 'aColor', 'vec3' );
		const weave = fract( body.y.mul( 60 ) ).sub( 0.5 ).abs().mul( 0.12 ).add( 0.94 );
		const fold = smoothstep( - 0.6, 0.7, normalWorld.y ).mul( 0.25 ).add( 0.82 );
		return { albedo: tint.mul( weave ).mul( fold ), rough: float( 0.8 ), emit: tint.mul( info.x.mul( U.night.mul( 0.7 ).add( 0.3 ) ) ).add( derezGlow() ) };

	} );

}

/**
 * Creates and recycles character visuals and hands them to the instanced renderer (crowd.js). A visual owns bones, but no
 * meshes: { root, inner, scale, bones, animator, kind, blocky, attached, lod, distances } plus what refine() decides per frame:
 * `seen`, `casts`, `lod`, `derez`. `root` is in the scene only for the things that hang on its bones (weapons).
 * `model` is shared by everybody of a kind: { levels: part[][], shadow: part[], rig } with part.mesh = the instanced mesh.
 * GLB models come from the asset manager; missing ones fall back to the blocky skeleton (same bones and clips).
 */
export class CharacterVisuals {

	constructor( game ) {

		this.game = game;
		this.crowd = new Crowd();
		this.material = createActorMaterial();
		this.material.positionNode = this.crowd.place( 0 );
		this.free = new Map();
		this._rng = new RNG( 1 );
		this._models = new Map();
		this._upgraded = new WeakMap();
		this._n = 0;
		this._lodGeometry = new WeakMap();
		/** People of the current frame, see begin(). */
		this._frame = [];
		this._stamp = 0;
		this._dirty = false;
		game.render.scene.add( this.crowd.group );
		// blocky stand-ins waiting in the pool are useless once the real model is there
		game.events.on( 'assets:model', ( { id } ) => {

			if ( ! id.startsWith( 'char_' ) ) return;
			this.free.delete( id );
			this.game.render.warmUp( this.crowd.meshes( this._model( id, 0 ) ) ); // compile now instead of when the first one walks into view

		} );

	}

	acquire( kind ) {

		const list = this.free.get( kind );
		// take a random one so recycled crowds do not repeat the same order; not from the game's own stream: how full the pool is
		// must not decide what happens in the streets
		if ( list?.length ) return list.splice( this._rng.int( 0, list.length - 1 ), 1 )[ 0 ];
		return this._create( kind );

	}

	release( v ) {

		v.root.removeFromParent();
		v.animator.reset();
		v.seen = v.casts = false; v.derez = 0; v.posed = true;
		for ( const m of v.meshes ) m.userData.derez = 0;
		for ( const o of v.attached ) o.removeFromParent();
		v.attached.length = 0;
		v.inner.visible = false;
		v.lod = 0;
		if ( v.blocky && this.game.assets.getModel( v.kind )?.animations.length ) return;
		if ( ! this.free.has( v.kind ) ) this.free.set( v.kind, [] );
		this.free.get( v.kind ).push( v );

	}

	/** Builds the models of all kinds (behind the loading screen) and returns their meshes for the warm-up. */
	warmUpSet() {

		const kinds = CHARACTER_IDS.filter( ( k ) => this.game.assets.getModel( k ) );
		if ( kinds.length < CHARACTER_IDS.length ) kinds.push( CHARACTER_IDS.find( ( k ) => ! this.game.assets.getModel( k ) ) );
		return kinds.flatMap( ( k ) => this.crowd.meshes( this._model( k, 0 ) ) );

	}

	/** The shared part of a kind: geometry, materials, rig and clips. `n` picks the outfit of a blocky stand-in. */
	_model( kind, n ) {

		const real = this.game.assets.getModel( kind ), blocky = ! real?.animations.length, key = blocky ? `${ kind }#${ n % VARIANTS }` : kind;
		let m = this._models.get( key );
		if ( m ) return m;
		const source = blocky ? buildBlocky( kind, n, this.material ) : real.root;
		source.updateMatrixWorld( true );
		const nodes = skeletonNodes( source ), main = [], distances = [];
		source.traverse( ( o ) => { if ( o.isSkinnedMesh ) main.push( { name: o.name, geometry: o.geometry, skeleton: o.skeleton, bindMatrix: o.bindMatrix.clone(), material: ( first ) => blocky ? o.material : this._material( o.material, first ) } ); } );
		const levels = [ main ];
		for ( const l of blocky ? [] : real.lods ?? [] ) { const parts = this._bindLod( l.root, main ); if ( parts ) { levels.push( parts ); distances.push( l.distance ); } }
		m = this.crowd.addModel( kind, nodes, levels );
		Object.assign( m, { key, source, blocky, distances, clips: blocky ? proceduralClips( BONE_NAMES ) : real.animations, scale: source.userData.scale ?? 1 } );
		this._models.set( key, m );
		return m;

	}

	_create( kind ) {

		const model = this._model( kind, this._n ), { blocky, scale, distances } = model;
		if ( blocky ) this._n ++;
		const inner = model.bare ? model.bare.clone( true ) : ( model.bare = bareSkeleton( model.source ) ).clone( true );
		const root = new Group();
		root.name = kind;
		root.add( inner );
		inner.visible = false; // nothing in there to draw unless something is attached
		// in the scene three.js need not walk through bones nothing hangs on; bonePosition() and the seats update their own branch
		const walk = root.updateMatrixWorld;
		root.updateMatrixWorld = function ( force ) { if ( root.parent === null || ( inner.visible && root.visible ) ) walk.call( root, force ); };
		const nodes = skeletonNodes( inner ), bones = {};
		for ( const o of nodes ) if ( o.isBone || BONE_NAMES.includes( o.name ) ) bones[ o.name ] ??= o;
		// `meshes` has no meshes any more, only the place where Character leaves the derez amount
		return { root, inner, kind, blocky, scale, bones, nodes, model, meshes: [ { userData: { derez: 0 } } ], animator: new Animator( model.rig, nodes, model.clips ), attached: [], levels: model.levels, distances, shadow: model.shadow,
			lod: 0, seen: false, casts: false, derez: 0, posed: true, skin: new Float32Array( model.joints * 12 ), stamp: 0 };

	}

	/** LOD parts on the skeleton of the main ones; null when the file does not fit. */
	_bindLod( root, main ) {

		const out = [];
		let ok = true;
		root.traverse( ( o ) => {

			if ( ! o.isSkinnedMesh || ! ok ) return;
			const target = main.find( ( m ) => m.name === o.name ) ?? main[ out.length ] ?? main[ 0 ];
			let g = this._lodGeometry.get( o.geometry );
			if ( ! g ) this._lodGeometry.set( o.geometry, g = remapJoints( o.geometry, o.skeleton.bones, target.skeleton.bones ) );
			if ( g === 'broken' ) { ok = false; return; }
			out.push( { ...target, geometry: g } );

		} );
		return ok && out.length ? out : null;

	}

	/** Starts a new set of drawn people; refine() adds to it, commit() hands it to the GPU. */
	begin() { this._stamp ++; this._frame.length = 0; this._dirty = true; }

	/** Called by RenderCore right before drawing, after everybody has had a chance to correct bones. */
	commit() {

		if ( ! this._dirty ) return;
		this._dirty = false;
		this.crowd.commit( this._frame );

	}

	/**
	 * Per frame and character: detail level, view and shadow culling. Nothing is drawn of people inside closed vehicles
	 * (the glass is opaque). Returns whether the body itself is in view; the animation may run slower when it is not.
	 * @param {import('./character.js').Character} c  @param {{ x, y, z }} at drawn position
	 */
	refine( c, at ) {

		const v = c.visual, { quality, render } = this.game, cull = render.culler;
		cull.sync();
		const inside = c.vehicle !== null && ! c.vehicle.def.open, q = cull.at;
		q[ 0 ] = at.x; q[ 1 ] = at.y + c.height * 0.5; q[ 2 ] = at.z; q[ 3 ] = c.height * 0.65; q[ 4 ] = c.height + 0.2;
		v.seen = ! inside && cull.seesAt();
		v.casts = ! inside && c.derezAmount < 0.5 && cull.castsAt( quality.characterShadow );
		const d = cull.distanceAt();
		v.lod = pickLod( v.distances, d, v.lod, quality.lodScale );
		v.derez = c.derezAmount;
		const armed = v.attached.length > 0;
		if ( v.inner.visible !== armed ) v.inner.visible = armed;
		// the bones of armed people also matter out of sight: shots leave from the hand
		v.animator.show( v.seen || v.casts || armed );
		// nearby bodies follow every correction of a bone; further away only a new pose is worth bending them for
		if ( d < 32 ) v.posed = true;
		if ( v.stamp !== this._stamp ) { v.stamp = this._stamp; this._frame.push( v ); this._dirty = true; }
		return v.seen;

	}

	/** Upgraded material of a model file with the place of its skin in the vertex stage. */
	_material( src, first ) {

		if ( ! ( src instanceof MeshStandardMaterial ) ) return src;
		let list = this._upgraded.get( src );
		if ( ! list ) this._upgraded.set( src, list = [] );
		if ( ! list[ first ] ) {

			let m = upgradeMaterial( src );
			if ( list.some( Boolean ) ) m = m.clone(); else m.emissiveNode = m.emissiveNode.add( derezGlow() );
			m.positionNode = this.crowd.place( first );
			shareNodes( m, `person ${ first }` );
			list[ first ] = m;

		}

		return list[ first ];

	}

}

/** Every node of a model that is not a mesh, parents first: the order of the rig. */
function skeletonNodes( root ) { const out = []; root.traverse( ( o ) => { if ( ! o.isMesh ) out.push( o ); } ); return out; }

/** The nodes of a model without its meshes. */
function bareSkeleton( source ) {

	const out = clone( source ), meshes = [];
	out.traverse( ( o ) => { if ( o.isMesh ) meshes.push( o ); } );
	for ( const m of meshes ) m.removeFromParent();
	return out;

}

/** Points the joint indices of a LOD geometry at the bones of the main skeleton (matched by name). */
function remapJoints( geometry, from, to ) {

	const map = from.map( ( b ) => to.findIndex( ( q ) => q.name === b.name ) );
	if ( map.includes( - 1 ) || ! geometry.attributes.skinIndex ) { console.warn( '[characters] LOD with unknown joints ignored:', from.filter( ( b, i ) => map[ i ] < 0 ).map( ( b ) => b.name ).join( ' ' ) ); return 'broken'; }
	if ( map.every( ( v, i ) => v === i ) ) return geometry;
	const g = geometry.clone(), src = geometry.attributes.skinIndex, idx = new Uint16Array( src.count * 4 );
	for ( let i = 0; i < src.count; i ++ ) for ( let k = 0; k < 4; k ++ ) idx[ i * 4 + k ] = map[ src.getComponent( i, k ) ];
	g.setAttribute( 'skinIndex', new BufferAttribute( idx, 4 ) );
	return g;

}
