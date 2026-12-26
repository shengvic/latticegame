import { AnimationMixer, AnimationClip, LoopOnce, LoopRepeat } from 'three/webgpu';

const LOWER = /^(root|hips|thigh_[LR]|shin_[LR]|foot_[LR])\./;
const ONE_SHOTS = new Set( [ 'punch', 'shoot', 'hit', 'die' ] );
const _split = new WeakMap();

/** Every clip is cut into a lower and an upper body half, so the arms can aim while the legs keep walking. */
function splitClips( clips ) {

	let out = _split.get( clips );
	if ( out ) return out;
	out = {};
	for ( const c of clips ) {

		const lower = c.tracks.filter( ( t ) => LOWER.test( t.name ) ), upper = c.tracks.filter( ( t ) => ! LOWER.test( t.name ) );
		out[ c.name ] = [ new AnimationClip( c.name + ':lower', c.duration, lower ), new AnimationClip( c.name + ':upper', c.duration, upper ) ];

	}

	_split.set( clips, out );
	return out;

}

/**
 * Animation controller with two layers (0 lower body, 1 upper body).
 *   setBase(name, speed)            locomotion / pose on both layers, crossfaded; call it every frame if you like
 *   setUpper(name | null)           holds a pose on the upper body (e.g. 'aim')
 *   oneShot(name, { layer, speed, fade, onDone })   layer 'full' | 'upper'; returns to the previous clips when done
 */
export class Animator {

	constructor( root, clips ) {

		this.mixer = new AnimationMixer( root );
		this.clips = splitClips( clips );
		this.actions = {};
		this.base = null;
		this.upper = null;
		this.baseSpeed = 1;
		this.shot = null;
		this._layer = [ null, null ];

	}

	has( name ) { return name in this.clips; }

	setBase( name, speed = 1, fade = 0.2 ) {

		if ( ! this.has( name ) ) name = 'idle';
		this.baseSpeed = speed;
		if ( this.base !== name ) { this.base = name; this._refresh( fade ); }
		for ( let l = 0; l < 2; l ++ ) if ( this._layer[ l ]?.clipName === name && ! ( this.shot && this._shotOn( l ) ) ) this._layer[ l ].setEffectiveTimeScale( speed );

	}

	setUpper( name, fade = 0.15 ) {

		if ( name && ! this.has( name ) ) name = null;
		if ( this.upper === name ) return;
		this.upper = name;
		this._refresh( fade );

	}

	oneShot( name, { layer = 'full', speed = 1, fade = 0.07, onDone = null } = {} ) {

		if ( ! this.has( name ) ) { onDone?.(); return; }
		const d = this.clips[ name ][ 0 ].duration / speed;
		this.shot = { name, layer, speed, left: d, clamp: name === 'die', onDone };
		for ( let l = 0; l < 2; l ++ ) if ( this._shotOn( l ) ) this._fadeTo( l, name, fade, true );

	}

	/** Cancels a running (or clamped) one-shot. */
	stopShot( fade = 0.15 ) { if ( this.shot ) { this.shot = null; this._refresh( fade ); } }

	update( dt ) {

		this.mixer.update( dt );
		const s = this.shot;
		if ( s && ! s.clamp && ( s.left -= dt ) <= 0.06 ) { this.shot = null; this._refresh( 0.14 ); s.onDone?.(); }

	}

	/** Hard reset for pooling. */
	reset() { this.mixer.stopAllAction(); this.base = this.upper = this.shot = null; this._layer[ 0 ] = this._layer[ 1 ] = null; }

	_shotOn( l ) { return l === 1 || this.shot.layer === 'full'; }

	_refresh( fade ) {

		for ( let l = 0; l < 2; l ++ ) {

			if ( this.shot && this._shotOn( l ) ) continue;
			const name = l === 1 && this.upper ? this.upper : this.base;
			if ( name ) this._fadeTo( l, name, fade, false );

		}

	}

	_fadeTo( l, name, fade, restart ) {

		const key = name + l;
		let a = this.actions[ key ];
		if ( ! a ) {

			a = this.actions[ key ] = this.mixer.clipAction( this.clips[ name ][ l ] );
			a.clipName = name;
			if ( ONE_SHOTS.has( name ) ) { a.setLoop( LoopOnce, 1 ); a.clampWhenFinished = true; } else a.setLoop( LoopRepeat, Infinity );

		}

		const prev = this._layer[ l ];
		if ( prev === a && ! restart ) return;
		// keep the feet in phase between walk and run, and the arms in phase with the legs
		const other = this._layer[ 1 - l ], ref = other?.clipName === name && ! restart ? other : ! restart && prev && ! ONE_SHOTS.has( prev.clipName ) ? prev : null;
		a.reset();
		if ( ref ) a.time = ref.time / ref.getClip().duration * a.getClip().duration;
		a.setEffectiveTimeScale( this.shot?.name === name ? this.shot.speed : name === this.base ? this.baseSpeed : 1 );
		a.setEffectiveWeight( 1 );
		a.play();
		if ( prev && prev !== a ) { if ( fade > 0 ) { prev.fadeOut( fade ); a.fadeIn( fade ); } else prev.stop(); }
		this._layer[ l ] = a;

	}

}
