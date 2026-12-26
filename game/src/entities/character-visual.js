import { Group, MeshStandardNodeMaterial, MeshStandardMaterial, MeshBasicNodeMaterial, SkinnedMesh, BufferGeometry, BufferAttribute, DoubleSide } from 'three/webgpu';
import { attribute, uniform, float, mix, smoothstep, floor, fract, step, Discard, Fn, positionLocal, normalWorld } from 'three/tsl';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { applyShade, upgradeMaterial, rand3, U, TEAL, GOLD } from '../world/tsl/common.js';
import { Animator } from './animator.js';
import { proceduralClips } from './char-clips.js';
import { buildBlocky, BONE_NAMES } from './blocky.js';
import { CHARACTER_IDS } from '../core/config.js';
import { SHADOW_LAYER, pickLod } from '../core/culling.js';

/** Per-object dissolve amount 0..1, read from mesh.userData.derez (see Character.derez). */
const derezAmount = uniform( 0 ).onObjectUpdate( ( { object } ) => object.userData.derez ?? 0 );

/** Glowing rim value and discard for the unravel effect: horizontal threads vanish from the top down. */
const derezGlow = () => Fn( () => {

	const y = positionLocal.y;
	const n = rand3( floor( y.mul( 46 ) ), floor( positionLocal.x.mul( 14 ).add( positionLocal.z.mul( 11 ) ) ), float( 3 ) );
	const level = float( 1.25 ).sub( derezAmount.mul( 1.45 ) );
	const cut = y.div( 1.8 ).add( n.mul( 0.3 ) );
	Discard( derezAmount.greaterThan( 0.001 ).and( cut.greaterThan( level.add( 0.18 ) ) ) );
	const rim = smoothstep( level.sub( 0.22 ), level.add( 0.18 ), cut ).mul( step( 0.001, derezAmount ) );
	return mix( TEAL, GOLD, n ).mul( rim ).mul( 4 );

} )();

function createActorMaterial() {

	const m = new MeshStandardNodeMaterial( { name: 'actor' } );
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' ), tint = attribute( 'aColor', 'vec3' );
		const weave = fract( positionLocal.y.mul( 60 ) ).sub( 0.5 ).abs().mul( 0.12 ).add( 0.94 );
		const fold = smoothstep( - 0.6, 0.7, normalWorld.y ).mul( 0.25 ).add( 0.82 );
		return { albedo: tint.mul( weave ).mul( fold ), rough: float( 0.8 ), emit: tint.mul( info.x.mul( U.night.mul( 0.7 ).add( 0.3 ) ) ).add( derezGlow() ) };

	} );

}

const VIEW = 1, SUN = 1 << SHADOW_LAYER;
const shadowMaterial = new MeshBasicNodeMaterial( { name: 'actor_shadow', side: DoubleSide } );

/**
 * Creates and recycles character visuals. A visual is { root, scale, bones, animator, meshes, kind, blocky }, plus for
 * refine(): `levels` (visible meshes per detail level), `distances`, `lod` and `shadow` (shadow-only meshes or null).
 * All levels hang on one skeleton, so switching costs nothing but the draw call.
 * GLB models come from the asset manager; missing ones fall back to the blocky skeleton (same bones and clips).
 */
export class CharacterVisuals {

	constructor( game ) {

		this.game = game;
		this.material = createActorMaterial();
		this.free = new Map();
		this._upgraded = new WeakMap();
		this._n = 0;
		this._lodGeometry = new WeakMap();
		// blocky stand-ins waiting in the pool are useless once the real model is there
		game.events.on( 'assets:model', ( { id } ) => {

			if ( ! id.startsWith( 'char_' ) ) return;
			this.free.delete( id );
			const v = this._create( id ); // compile now instead of when the first one walks into view
			this.game.render.warmUp( v.meshes, v.root );
			this.free.set( id, [ v ] );

		} );

	}

	acquire( kind ) {

		const list = this.free.get( kind );
		// take a random one so recycled crowds do not repeat the same order
		if ( list?.length ) return list.splice( this.game.rng.int( 0, list.length - 1 ), 1 )[ 0 ];
		return this._create( kind );

	}

	release( v ) {

		v.root.removeFromParent();
		v.animator.reset();
		for ( const m of v.meshes ) m.userData.derez = 0;
		for ( const o of v.attached ) o.removeFromParent();
		v.attached.length = 0;
		v.lod = 0;
		if ( v.blocky && this.game.assets.getModel( v.kind )?.animations.length ) return;
		if ( ! this.free.has( v.kind ) ) this.free.set( v.kind, [] );
		this.free.get( v.kind ).push( v );

	}

	/** One visual of every kind with a real model (plus one stand-in), for RenderCore.warmUpAll(); release() them afterwards. */
	warmUpSet() {

		const kinds = CHARACTER_IDS.filter( ( k ) => this.game.assets.getModel( k ) );
		if ( kinds.length < CHARACTER_IDS.length ) kinds.push( CHARACTER_IDS.find( ( k ) => ! this.game.assets.getModel( k ) ) );
		return kinds.map( ( k ) => this.acquire( k ) );

	}

	_create( kind ) {

		const model = this.game.assets.getModel( kind );
		let inner, clips, blocky = false;
		if ( model && model.animations.length ) {

			inner = clone( model.root );
			clips = model.animations;
			inner.traverse( ( o ) => { if ( o.isMesh ) o.material = this._material( o.material ); } );

		} else {

			inner = buildBlocky( kind, this._n ++, this.material );
			clips = proceduralClips( BONE_NAMES );
			blocky = true;

		}

		const root = new Group();
		root.name = kind;
		root.add( inner );
		const bones = {}, meshes = [];
		inner.traverse( ( o ) => {

			if ( o.isBone || BONE_NAMES.includes( o.name ) ) bones[ o.name ] ??= o;
			if ( o.isMesh ) { meshes.push( o ); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; }

		} );
		const lods = blocky ? [] : model.lods ?? [], levels = [ [ ...meshes ] ], distances = [];
		let shadow = null;
		for ( const l of lods ) {

			const level = this._bindLod( l.root, levels[ 0 ] );
			if ( ! level ) continue;
			levels.push( level ); distances.push( l.distance ); meshes.push( ...level );

		}

		if ( levels.length > 1 ) {

			shadow = levels[ levels.length - 1 ].map( ( m ) => {

				const g = this._shadowGeometry( m.geometry ), s = attachSkinned( g, shadowMaterial, m );
				s.layers.set( SHADOW_LAYER ); s.castShadow = true; s.receiveShadow = false;
				return s;

			} );
			for ( const m of meshes ) m.castShadow = false;

		}

		return { root, inner, kind, blocky, scale: inner.userData.scale ?? 1, bones, meshes, animator: new Animator( inner, clips ), attached: [], levels, distances, shadow, lod: 0 };

	}

	/** LOD meshes on the skeleton of the main ones; null when the file does not fit. */
	_bindLod( root, main ) {

		const out = [];
		let ok = true;
		root.traverse( ( o ) => {

			if ( ! o.isSkinnedMesh || ! ok ) return;
			const target = main.find( ( m ) => m.name === o.name ) ?? main[ out.length ] ?? main[ 0 ];
			if ( ! target.isSkinnedMesh ) { ok = false; return; }
			let g = this._lodGeometry.get( o.geometry );
			if ( ! g ) this._lodGeometry.set( o.geometry, g = remapJoints( o.geometry, o.skeleton.bones, target.skeleton.bones ) );
			if ( g === 'broken' ) { ok = false; return; }
			out.push( { g, target } );

		} );
		if ( ! ok || ! out.length ) return null;
		return out.map( ( { g, target } ) => { const m = attachSkinned( g, target.material, target ); m.receiveShadow = true; m.visible = false; return m; } );

	}

	_shadowGeometry( source ) {

		let g = this._lodGeometry.get( source );
		if ( g ) return g;
		g = new BufferGeometry();
		g.index = source.index;
		for ( const k of [ 'position', 'skinIndex', 'skinWeight' ] ) g.setAttribute( k, source.attributes[ k ] );
		this._lodGeometry.set( source, g );
		return g;

	}

	/**
	 * Per frame and character: detail level, view and shadow culling. Nothing is drawn of people inside closed vehicles
	 * (the glass is opaque). Returns whether the body itself is in view; the animation may run slower when it is not.
	 * @param {import('./character.js').Character} c  @param {{ x, y, z }} at drawn position
	 */
	refine( c, at ) {

		const v = c.visual, { quality, render } = this.game, cull = render.culler;
		cull.sync();
		const y = at.y + c.height * 0.5, r = c.height * 0.65, inside = c.vehicle !== null && ! c.vehicle.def.open;
		const seen = ! inside && cull.sees( at.x, y, at.z, r );
		const casts = ! inside && c.derezAmount < 0.5 && cull.casts( at.x, y, at.z, r, c.height + 0.2, quality.characterShadow );
		v.lod = pickLod( v.distances, cull.distance( at.x, y, at.z ), v.lod, quality.lodScale );
		if ( v.shadow ) {

			for ( let l = 0; l < v.levels.length; l ++ ) for ( const m of v.levels[ l ] ) m.visible = seen && l === v.lod;
			for ( const m of v.shadow ) m.visible = casts;

		} else for ( const m of v.meshes ) { m.visible = seen || casts; m.castShadow = casts; m.layers.mask = ( seen ? VIEW : 0 ) | ( casts ? SUN : 0 ); }

		return seen;

	}

	_material( src ) {

		if ( ! ( src instanceof MeshStandardMaterial ) ) return src;
		let m = this._upgraded.get( src );
		if ( ! m ) {

			m = upgradeMaterial( src );
			m.emissiveNode = m.emissiveNode.add( derezGlow() );
			this._upgraded.set( src, m );

		}

		return m;

	}

}

/** A skinned mesh that shares parent, transform and skeleton with `target`. */
function attachSkinned( geometry, material, target ) {

	const m = new SkinnedMesh( geometry, material );
	m.name = target.name; m.frustumCulled = false;
	m.position.copy( target.position ); m.quaternion.copy( target.quaternion ); m.scale.copy( target.scale );
	target.parent.add( m );
	m.bindMode = target.bindMode;
	m.bind( target.skeleton, target.bindMatrix );
	return m;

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
