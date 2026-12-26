import { Group, Mesh, BoxGeometry, MeshStandardMaterial, Quaternion, Vector3 } from 'three/webgpu';
import { upgradeMaterial } from '../world/tsl/common.js';

/**
 * Weapon table (docs/GAMEPLAY.md section 2). `kick` = camera recoil in radians, `bloom` = extra spread per shot (recovers),
 * `push` = knockback in m/s, `falloff` = share of the damage left at maximum range, `box` = fallback model size (w, h, l).
 */
export const WEAPONS = {
	fists: { id: 'fists', slot: 1, damage: 22, rate: 2.2, clip: 0, reserve: 0, range: 1.7, spread: 0, reload: 0, auto: false, pellets: 1, push: 2.4 },
	pistol: { id: 'pistol', slot: 2, model: 'wpn_pistol', damage: 26, rate: 4, clip: 12, reserve: 96, range: 70, spread: 0.012, reload: 1.2, auto: false, pellets: 1, kick: 0.016, bloom: 0.008, push: 0.9, falloff: 0.6, shake: 0.1, seat: true, box: [ 0.035, 0.12, 0.2 ] },
	smg: { id: 'smg', slot: 3, model: 'wpn_smg', damage: 13, rate: 11, clip: 30, reserve: 240, range: 55, spread: 0.035, reload: 1.6, auto: true, pellets: 1, kick: 0.007, bloom: 0.004, push: 0.35, falloff: 0.5, shake: 0.06, seat: true, box: [ 0.045, 0.16, 0.36 ] },
	shotgun: { id: 'shotgun', slot: 4, model: 'wpn_shotgun', damage: 11, rate: 1.2, clip: 6, reserve: 36, range: 26, spread: 0.085, reload: 2.4, auto: false, pellets: 8, kick: 0.045, bloom: 0, push: 0.8, falloff: 0.3, shake: 0.3, box: [ 0.05, 0.13, 0.7 ] },
	/** Gold thread beam of the Weavers; no model, never owned by the player. */
	thread: { id: 'thread', slot: 0, damage: 22, rate: 0.7, clip: 0, reserve: 0, range: 36, spread: 0.01, reload: 0, auto: false, pellets: 1, push: 2.2, falloff: 0.8 }
};

/** Order of the slots 1..4. */
export const SLOTS = [ 'fists', 'pistol', 'smg', 'shotgun' ];

/**
 * Pooled weapon models that hang in `hand_R`. The grip orientation is measured once per character kind from its own `aim`
 * clip, so the barrel points forward for any skeleton (GLB or blocky).
 */
export class WeaponModels {

	constructor( game ) {

		this.game = game;
		this.free = {};
		this.grips = new Map();
		this.fallback = null;

	}

	/** @returns {{ id: string, group: Group, muzzle: Vector3 }} */
	acquire( id, kind ) {

		const w = this.free[ id ]?.pop() ?? this._create( id );
		const g = this.grips.get( kind ) ?? this._measure( kind );
		w.group.position.copy( g.position ); w.group.quaternion.copy( g.quaternion ); w.group.scale.copy( g.scale );
		w.group.visible = true;
		return w;

	}

	release( w ) { ( this.free[ w.id ] ??= [] ).push( w ); }

	_create( id ) {

		const spec = WEAPONS[ id ], model = this.game.assets.getModel( spec.model );
		const group = new Group(), muzzle = new Vector3();
		group.name = spec.model;
		if ( model ) {

			const o = model.root.clone( true );
			o.traverse( ( m ) => { if ( m.isMesh ) { m.material = Array.isArray( m.material ) ? m.material.map( ( q ) => upgradeMaterial( q ) ) : upgradeMaterial( m.material ); m.castShadow = true; } } );
			group.add( o );

		} else {

			const [ w, h, l ] = spec.box;
			this.fallback ??= upgradeMaterial( new MeshStandardMaterial( { name: 'weapon', color: 0x2c2f38, roughness: 0.5, metalness: 0.6 } ) );
			const barrel = new Mesh( new BoxGeometry( w, h * 0.45, l ), this.fallback ), grip = new Mesh( new BoxGeometry( w, h * 0.7, w * 1.5 ), this.fallback );
			barrel.position.set( 0, h * 0.3, l * 0.4 );
			barrel.castShadow = true;
			group.add( barrel, grip );

		}

		const e = this.game.assets.manifest.models?.[ spec.model ], a = model && e?.anchors?.muzzle;
		if ( a ) muzzle.fromArray( a ).multiplyScalar( e.scale ?? 1 ); else muzzle.set( 0, spec.box[ 1 ] * 0.3, spec.box[ 2 ] * 0.9 );
		return { id, group, muzzle };

	}

	/** Local transform of a weapon in hand_R such that it points along the character's +Z in the aim pose. */
	_measure( kind ) {

		const { visuals } = this.game, v = visuals.acquire( kind );
		const position = new Vector3(), quaternion = new Quaternion(), scale = new Vector3( 1, 1, 1 );
		const hand = v.bones.hand_R, arm = v.bones.forearm_R;
		if ( hand && arm ) {

			v.root.position.set( 0, 0, 0 ); v.root.rotation.set( 0, 0, 0 ); v.root.scale.setScalar( 1 );
			v.animator.setBase( 'aim', 1, 0 );
			v.animator.update( 0.001 );
			v.root.updateMatrixWorld( true );
			const p = new Vector3(), elbow = new Vector3().setFromMatrixPosition( arm.matrixWorld );
			hand.matrixWorld.decompose( p, quaternion, scale );
			quaternion.invert();
			scale.set( 1 / scale.x, 1 / scale.y, 1 / scale.z );
			// the bone sits at the wrist, the palm is a bit further along the arm
			position.copy( p ).sub( elbow ).setLength( 0.075 ).applyQuaternion( quaternion ).multiply( scale );

		}

		visuals.release( v );
		const grip = { position, quaternion, scale };
		this.grips.set( kind, grip );
		return grip;

	}

}
