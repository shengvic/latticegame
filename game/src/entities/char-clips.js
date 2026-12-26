import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack, Quaternion, Euler } from 'three/webgpu';

/**
 * Procedural clips with the names from DESIGN.md 4.1, for the blocky skeleton whose bones all rest unrotated.
 * Euler order XYZ. Negative X swings a hanging limb forward (+Z), positive X bends a knee.
 */
const S = Math.sin, C = Math.cos, PI = Math.PI;
const HIP = 0.95;

const walkPose = ( amp, knee, arm, elbow, lean, bob, twist ) => ( p ) => {

	const a = p * PI * 2, l = S( a ), r = - l;
	const bend = ( q ) => Math.max( 0, C( q ) ) * knee + 0.08; // the leg folds while it swings forward
	return {
		hipsY: Math.abs( C( a ) ) * bob - bob * 0.5,
		hips: [ 0, l * twist, 0 ], spine: [ lean, - l * twist * 0.7, 0 ], chest: [ lean * 0.4, - l * twist, 0 ], head: [ - lean * 1.1, l * twist * 0.7, 0 ],
		thigh_L: [ - l * amp - lean * 0.4, 0, 0 ], shin_L: [ bend( a ), 0, 0 ], foot_L: [ l * 0.18, 0, 0 ],
		thigh_R: [ - r * amp - lean * 0.4, 0, 0 ], shin_R: [ bend( a + PI ), 0, 0 ], foot_R: [ r * 0.18, 0, 0 ],
		upper_arm_L: [ l * arm, 0, 0.1 ], forearm_L: [ - elbow - Math.max( 0, - l ) * 0.2, 0, 0 ],
		upper_arm_R: [ r * arm, 0, - 0.1 ], forearm_R: [ - elbow - Math.max( 0, - r ) * 0.2, 0, 0 ]
	};

};

const AIM = { spine: [ 0, - 0.12, 0 ], chest: [ 0, - 0.18, 0 ], head: [ 0, 0.28, 0 ], upper_arm_R: [ - 1.42, 0.3, - 0.02 ], forearm_R: [ - 0.12, 0, 0 ], hand_R: [ 0, 0, 0 ],
	upper_arm_L: [ - 1.25, - 0.62, 0.1 ], forearm_L: [ - 0.5, - 0.2, 0 ], thigh_L: [ - 0.14, 0, 0.05 ], shin_L: [ 0.12, 0, 0 ], thigh_R: [ 0.12, 0, - 0.06 ], shin_R: [ 0.1, 0, 0 ] };

const lerpPose = ( a, b, t ) => {

	const o = {};
	for ( const k of new Set( [ ...Object.keys( a ), ...Object.keys( b ) ] ) ) {

		if ( k === 'hipsY' ) { o[ k ] = ( a[ k ] ?? 0 ) * ( 1 - t ) + ( b[ k ] ?? 0 ) * t; continue; }
		const p = a[ k ] ?? [ 0, 0, 0 ], q = b[ k ] ?? [ 0, 0, 0 ];
		o[ k ] = p.map( ( v, i ) => v * ( 1 - t ) + q[ i ] * t );

	}

	return o;

};

/** keys: [[time 0..1, pose], ...] */
const keyed = ( keys ) => ( p ) => {

	let i = 0;
	while ( i < keys.length - 2 && keys[ i + 1 ][ 0 ] < p ) i ++;
	const t = Math.min( 1, Math.max( 0, ( p - keys[ i ][ 0 ] ) / ( keys[ i + 1 ][ 0 ] - keys[ i ][ 0 ] ) ) );
	return lerpPose( keys[ i ][ 1 ], keys[ i + 1 ][ 1 ], t * t * ( 3 - 2 * t ) );

};

const REST = { upper_arm_L: [ 0, 0, 0.1 ], upper_arm_R: [ 0, 0, - 0.1 ], forearm_L: [ - 0.15, 0, 0 ], forearm_R: [ - 0.15, 0, 0 ] };
const GUARD = { ...REST, spine: [ 0.08, 0, 0 ], upper_arm_L: [ - 0.75, 0, 0.12 ], upper_arm_R: [ - 0.65, 0, - 0.12 ], forearm_L: [ - 1.6, 0, 0 ], forearm_R: [ - 1.7, 0, 0 ], thigh_L: [ - 0.25, 0, 0 ], shin_L: [ 0.25, 0, 0 ], thigh_R: [ 0.18, 0, 0 ], shin_R: [ 0.15, 0, 0 ] };

const CLIPS = {
	idle: { d: 3.2, n: 12, f: ( p ) => { const b = S( p * PI * 2 ); return { ...REST, hipsY: b * 0.004, chest: [ b * 0.02, 0, 0 ], head: [ - b * 0.015, S( p * PI * 2 + 1 ) * 0.09, 0 ], upper_arm_L: [ b * 0.02, 0, 0.1 ], upper_arm_R: [ - b * 0.02, 0, - 0.1 ] }; } },
	walk: { d: 1.04, n: 16, f: walkPose( 0.46, 0.62, 0.42, 0.22, 0.03, 0.035, 0.07 ) },
	run: { d: 0.66, n: 16, f: walkPose( 0.86, 1.35, 0.85, 1.35, 0.2, 0.07, 0.13 ) },
	punch: { d: 0.42, n: 14, f: keyed( [ [ 0, GUARD ], [ 0.22, { ...GUARD, chest: [ 0, - 0.3, 0 ], upper_arm_R: [ - 0.4, 0, - 0.25 ], forearm_R: [ - 2, 0, 0 ] } ], [ 0.45, { ...GUARD, spine: [ 0.16, 0.2, 0 ], chest: [ 0, 0.5, 0 ], upper_arm_R: [ - 1.5, 0.15, 0 ], forearm_R: [ - 0.05, 0, 0 ] } ], [ 1, GUARD ] ] ) },
	aim: { d: 1.6, n: 6, f: ( p ) => ( { ...AIM, chest: [ S( p * PI * 2 ) * 0.012, - 0.18, 0 ] } ) },
	shoot: { d: 0.22, n: 8, f: keyed( [ [ 0, AIM ], [ 0.2, { ...AIM, upper_arm_R: [ - 1.68, 0.3, - 0.02 ], forearm_R: [ - 0.3, 0, 0 ], chest: [ - 0.07, - 0.22, 0 ] } ], [ 1, AIM ] ] ) },
	hit: { d: 0.36, n: 10, f: keyed( [ [ 0, REST ], [ 0.25, { ...REST, spine: [ - 0.28, 0.2, 0 ], head: [ - 0.25, 0, 0 ], upper_arm_L: [ - 0.3, 0, 0.4 ], upper_arm_R: [ - 0.4, 0, - 0.4 ], thigh_L: [ - 0.15, 0, 0 ], shin_L: [ 0.25, 0, 0 ] } ], [ 1, REST ] ] ) },
	die: { d: 0.95, n: 16, f: keyed( [ [ 0, REST ], [ 0.35, { hipsY: - 0.35, spine: [ - 0.2, 0.2, 0 ], head: [ - 0.3, 0, 0 ], thigh_L: [ - 0.9, 0, 0 ], shin_L: [ 1.5, 0, 0 ], thigh_R: [ - 0.5, 0, 0 ], shin_R: [ 1.3, 0, 0 ], upper_arm_L: [ - 0.6, 0, 0.7 ], upper_arm_R: [ - 0.3, 0, - 0.8 ] } ],
		[ 1, { hipsY: - 0.82, hips: [ - 1.5, 0.15, 0 ], spine: [ - 0.05, 0, 0 ], head: [ 0.1, 0.5, 0 ], thigh_L: [ - 0.25, 0, 0.15 ], shin_L: [ 0.6, 0, 0 ], thigh_R: [ 0, 0, - 0.12 ], shin_R: [ 0.1, 0, 0 ], upper_arm_L: [ - 0.3, 0, 1.2 ], upper_arm_R: [ 0, 0, - 1.0 ], forearm_L: [ - 0.4, 0, 0 ] } ] ] ) },
	drive: { d: 2, n: 4, f: ( p ) => ( { hipsY: - 0.4, spine: [ - 0.14, 0, 0 ], head: [ 0.12, S( p * PI * 2 ) * 0.04, 0 ], thigh_L: [ - 1.38, 0, 0.1 ], thigh_R: [ - 1.38, 0, - 0.1 ], shin_L: [ 0.95, 0, 0 ], shin_R: [ 0.95, 0, 0 ], foot_L: [ 0.1, 0, 0 ],
		upper_arm_L: [ - 0.95, - 0.12, 0.05 ], upper_arm_R: [ - 0.95, 0.12, - 0.05 ], forearm_L: [ - 0.55, 0, 0 ], forearm_R: [ - 0.55, 0, 0 ] } ) },
	ride: { d: 2, n: 4, f: ( p ) => ( { hipsY: - 0.15, spine: [ 0.1, 0, 0 ], head: [ - 0.06, S( p * PI * 2 ) * 0.05, 0 ], thigh_L: [ - 1.22, 0, 0.12 ], thigh_R: [ - 1.22, 0, - 0.12 ], shin_L: [ 1.08, 0, 0 ], shin_R: [ 1.08, 0, 0 ], foot_L: [ 0.12, 0, 0 ], foot_R: [ 0.12, 0, 0 ],
		upper_arm_L: [ - 0.88, 0.1, 0.16 ], upper_arm_R: [ - 0.88, - 0.1, - 0.16 ], forearm_L: [ - 0.42, 0, 0 ], forearm_R: [ - 0.42, 0, 0 ] } ) }
};

let _cache = null;

/** @returns {AnimationClip[]} shared between all procedural characters */
export function proceduralClips( boneNames ) {

	if ( _cache ) return _cache;
	const q = new Quaternion(), e = new Euler();
	_cache = Object.entries( CLIPS ).map( ( [ name, { d, n, f } ] ) => {

		const times = Array.from( { length: n + 1 }, ( _, k ) => k / n * d );
		const poses = times.map( ( t ) => f( t / d ) );
		const tracks = boneNames.filter( ( b ) => b !== 'root' ).map( ( b ) => new QuaternionKeyframeTrack( `${ b }.quaternion`, times, poses.flatMap( ( p ) => q.setFromEuler( e.set( ...( p[ b ] ?? [ 0, 0, 0 ] ) ) ).toArray() ) ) );
		tracks.push( new VectorKeyframeTrack( 'hips.position', times, poses.flatMap( ( p ) => [ 0, HIP + ( p.hipsY ?? 0 ), 0 ] ) ) );
		return new AnimationClip( name, d, tracks );

	} );
	return _cache;

}

/** Ground speed (m/s) at which walk / run play at normal rate without foot sliding. */
export const CLIP_SPEED = { walk: 1.55, run: 5.2 };
