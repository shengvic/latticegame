import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack, Quaternion, Euler, Vector3 } from 'three/webgpu';

/**
 * Two extra held poses for civilians, derived from the model's own idle pose so they fit every skeleton:
 *   cower  crouching with the arms over the head        sit  on a bench
 * Angles are XYZ Euler rotations about the model axes, carried along by the parent bone (negative X swings a limb forward).
 */
const POSES = {
	cower: {
		y: - 0.46, z: - 0.1,
		hips: [ 0.25, 0, 0 ], spine: [ 0.45, 0, 0 ], chest: [ 0.3, 0, 0 ], head: [ 0.35, 0, 0 ],
		thigh_L: [ - 2.05, 0, 0.12 ], shin_L: [ 2.25, 0, 0 ], foot_L: [ - 0.4, 0, 0 ], thigh_R: [ - 1.55, 0, - 0.12 ], shin_R: [ 2.15, 0, 0 ], foot_R: [ 0.1, 0, 0 ],
		upper_arm_L: [ - 1.95, 0, - 0.3 ], forearm_L: [ - 2.2, 0, - 0.35 ], upper_arm_R: [ - 1.95, 0, 0.3 ], forearm_R: [ - 2.2, 0, 0.35 ]
	},
	sit: {
		y: - 0.4, z: 0,
		spine: [ - 0.06, 0, 0 ], head: [ 0.08, 0, 0 ],
		thigh_L: [ - 1.45, 0, 0.08 ], shin_L: [ 1.4, 0, 0 ], thigh_R: [ - 1.45, 0, - 0.08 ], shin_R: [ 1.4, 0, 0 ],
		upper_arm_L: [ - 0.5, 0, 0 ], forearm_L: [ - 0.75, 0, 0 ], upper_arm_R: [ - 0.5, 0, 0 ], forearm_R: [ - 0.75, 0, 0 ]
	}
};
const LOWER = /^(root|hips|thigh_[LR]|shin_[LR]|foot_[LR])\./;
export const POSE_SECONDS = 2;

/** Adds the poses to the clip set of a character's model. The set is shared by all characters of that model, so this runs once per model. */
export function addPoses( character ) {

	const { animator, bones, root } = character.visual;
	const set = animator.clips;
	if ( set.cower || ! set.idle ) return;
	const local = {};
	let hipsPos = null;
	for ( const half of set.idle ) for ( const t of half.tracks ) {

		const [ bone, prop ] = t.name.split( '.' );
		if ( prop === 'quaternion' ) local[ bone ] = new Quaternion().fromArray( t.values );
		else if ( prop === 'position' && bone === 'hips' ) hipsPos = new Vector3().fromArray( t.values );

	}

	/** Model-space rotation of a node in the idle pose. */
	const world = ( o ) => { const q = new Quaternion(); for ( let n = o; n && n !== root; n = n.parent ) q.premultiply( local[ n.name ] ?? n.quaternion ); return q; };
	const e = new Euler(), times = [ 0, POSE_SECONDS ];
	for ( const [ name, pose ] of Object.entries( POSES ) ) {

		const tracks = [];
		for ( const bone in local ) {

			if ( ! bones[ bone ] || bone === 'root' ) continue;
			const p = world( bones[ bone ].parent ), d = new Quaternion().setFromEuler( e.set( ...( pose[ bone ] ?? [ 0, 0, 0 ] ) ) );
			const q = p.clone().invert().multiply( d ).multiply( world( bones[ bone ] ) ).toArray();
			tracks.push( new QuaternionKeyframeTrack( `${ bone }.quaternion`, times, [ ...q, ...q ] ) );

		}

		if ( hipsPos ) {

			let scale = 1;
			for ( let n = bones.hips.parent; n && n !== root; n = n.parent ) scale *= n.scale.y;
			const v = new Vector3( 0, pose.y, pose.z ).divideScalar( scale ).applyQuaternion( world( bones.hips.parent ).invert() ).add( hipsPos ).toArray();
			tracks.push( new VectorKeyframeTrack( 'hips.position', times, [ ...v, ...v ] ) );

		}

		set[ name ] = [ new AnimationClip( `${ name }:lower`, POSE_SECONDS, tracks.filter( ( t ) => LOWER.test( t.name ) ) ), new AnimationClip( `${ name }:upper`, POSE_SECONDS, tracks.filter( ( t ) => ! LOWER.test( t.name ) ) ) ];

	}

}

/** Holds a pose for about `seconds` (refresh it from the AI; leave it with animator.stopShot()). */
export function holdPose( character, name, seconds ) {

	if ( character.dead || character.animator.shot?.name === name ) return;
	character.playOneShot( name, { speed: POSE_SECONDS / seconds, fade: 0.25 } );

}
