import { AnimationClip } from 'three/webgpu';

/**
 * Character animation without THREE.AnimationMixer: the same blending (crossfades restart at full weight, the first clip
 * wins ties, what no clip drives rests in the bind pose), but one loop over flat arrays that allocates nothing.
 */
const LOWER = /^(root|hips|thigh_[LR]|shin_[LR]|foot_[LR])\./;
const ONE_SHOTS = new Set( [ 'punch', 'shoot', 'hit', 'die' ] );
const EPS = 1e-5;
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
 * The bones of one model: names, parents and rest pose in flat arrays, and its clips compiled against them. Shared by all
 * characters of the model. `nodes`: every Object3D between the model root and the bones, parents before children.
 */
export class Rig {

	/** @param {import('three').Object3D[]} nodes in rest pose */
	constructor( nodes ) {

		const n = this.count = nodes.length;
		this.names = nodes.map( ( o ) => o.name );
		this.parent = Int16Array.from( nodes, ( o ) => nodes.indexOf( o.parent ) );
		/** Rest pose, 10 numbers per node: quaternion, position, scale. */
		this.rest = new Float32Array( n * 10 );
		nodes.forEach( ( o, i ) => { o.quaternion.toArray( this.rest, i * 10 ); o.position.toArray( this.rest, i * 10 + 4 ); o.scale.toArray( this.rest, i * 10 + 7 ); } );
		/** Nodes whose position / scale some clip really moves; everything else keeps its rest value. */
		this.moved = [];
		this._compiled = new Map();

	}

	/**
	 * A clip as flat arrays: `times`, and per animated value { node, at (0 quaternion, 4 position, 7 scale), size, values, times }.
	 * Tracks that never leave the rest pose (exporters write position and scale of every bone) are dropped.
	 */
	compile( clip ) {

		let out = this._compiled.get( clip );
		if ( out ) return out;
		out = { duration: clip.duration, tracks: [] };
		for ( const t of clip.tracks ) {

			const dot = t.name.lastIndexOf( '.' ), node = this.names.indexOf( t.name.slice( 0, dot ) ), prop = t.name.slice( dot + 1 );
			const at = prop === 'quaternion' ? 0 : prop === 'position' ? 4 : prop === 'scale' ? 7 : - 1;
			if ( node < 0 || at < 0 ) continue;
			const size = at === 0 ? 4 : 3;
			if ( at > 0 && still( t.values, size, this.rest, node * 10 + at ) ) continue;
			if ( at > 0 && ! this.moved.includes( node * 10 + at ) ) this.moved.push( node * 10 + at );
			const same = out.tracks.find( ( q ) => q.times.length === t.times.length && q.times.every( ( v, i ) => v === t.times[ i ] ) );
			out.tracks.push( { node, at, size, times: same ? same.times : flat( t.times ), values: flat( t.values ) } );

		}

		this._compiled.set( clip, out );
		return out;

	}

}

const flat = ( a ) => a instanceof Float32Array ? a : Float32Array.from( a );

/** Does a track hold the rest value all the time? */
function still( values, size, rest, o ) {

	for ( let i = 0; i < values.length; i ++ ) if ( Math.abs( values[ i ] - rest[ o + i % size ] ) > EPS ) return false;
	return true;

}

/** Blend buffers of the pose that is being evaluated: 10 numbers per node and the weight each value has collected so far. */
let _pose = new Float32Array( 64 * 10 ), _weight = new Float32Array( 64 * 10 );
const _v = new Float32Array( 4 );

/** Adds one clip at `time` with `weight` to the pose. */
function accumulate( clip, time, weight ) {

	const { tracks } = clip, pose = _pose, sums = _weight;
	let times = null, i0 = 0, i1 = 0, k = 0;
	for ( let n = 0; n < tracks.length; n ++ ) {

		const t = tracks[ n ], { values, size } = t;
		if ( t.times !== times ) { // the key pair is the same for all tracks that share their times

			times = t.times;
			let lo = 0, hi = times.length;
			while ( lo < hi ) { const mid = ( lo + hi ) >> 1; if ( times[ mid ] <= time ) lo = mid + 1; else hi = mid; }
			i1 = lo < times.length ? lo : times.length - 1; i0 = lo > 0 ? lo - 1 : 0;
			k = i1 > i0 ? ( time - times[ i0 ] ) / ( times[ i1 ] - times[ i0 ] ) : 0;
			if ( k < 0 ) k = 0; else if ( k > 1 ) k = 1;

		}

		const a = i0 * size, b = i1 * size, o = t.node * 10 + t.at, sum = sums[ o ] + weight, mix = weight / sum;
		sums[ o ] = sum;
		if ( size === 4 ) {

			slerp( _v, 0, values, a, values, b, k );
			if ( mix >= 1 ) { pose[ o ] = _v[ 0 ]; pose[ o + 1 ] = _v[ 1 ]; pose[ o + 2 ] = _v[ 2 ]; pose[ o + 3 ] = _v[ 3 ]; } else slerp( pose, o, pose, o, _v, 0, mix );

		} else for ( let c = 0; c < 3; c ++ ) {

			const v = values[ a + c ] + ( values[ b + c ] - values[ a + c ] ) * k;
			pose[ o + c ] = mix >= 1 ? v : pose[ o + c ] + ( v - pose[ o + c ] ) * mix;

		}

	}

}

/** Shortest-path slerp between two quaternions in flat arrays; small angles take the cheap way. */
function slerp( out, o, p, a, q, b, t ) {

	const x0 = p[ a ], y0 = p[ a + 1 ], z0 = p[ a + 2 ], w0 = p[ a + 3 ];
	let x1 = q[ b ], y1 = q[ b + 1 ], z1 = q[ b + 2 ], w1 = q[ b + 3 ], dot = x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1;
	if ( dot < 0 ) { x1 = - x1; y1 = - y1; z1 = - z1; w1 = - w1; dot = - dot; }
	let s = 1 - t;
	if ( dot < 0.9995 ) { const theta = Math.acos( dot ), sin = Math.sin( theta ); s = Math.sin( s * theta ) / sin; t = Math.sin( t * theta ) / sin; }
	const x = x0 * s + x1 * t, y = y0 * s + y1 * t, z = z0 * s + z1 * t, w = w0 * s + w1 * t, f = 1 / Math.sqrt( x * x + y * y + z * z + w * w );
	out[ o ] = x * f; out[ o + 1 ] = y * f; out[ o + 2 ] = z * f; out[ o + 3 ] = w * f;

}

/** A clip half in play. `fade`: 1 fading in, -1 fading out, 0 constant weight. */
class Action {

	constructor( clip, clipName, once ) {

		this.clip = clip; this.clipName = clipName; this.once = once;
		this.time = 0; this.timeScale = 1;
		this.active = false; this.paused = false;
		this.fade = 0; this.fadeTime = 0; this.fadeLength = 0;

	}

	/** Weight from a running crossfade. */
	get weight() { return this.fade === 0 ? 1 : this.fade > 0 ? Math.min( 1, this.fadeTime / this.fadeLength ) : Math.max( 0, 1 - this.fadeTime / this.fadeLength ); }

	restart() { this.time = 0; this.paused = false; this.fade = 0; }

	startFade( direction, seconds ) { this.fade = direction; this.fadeTime = 0; this.fadeLength = seconds; }

	/** Returns false when the action has faded out. */
	advance( dt ) {

		if ( ! this.paused ) {

			const { duration } = this.clip;
			let t = this.time + dt * this.timeScale;
			if ( this.once ) { if ( t >= duration ) { t = duration; this.paused = true; } else if ( t < 0 ) t = 0; } else if ( t >= duration || t < 0 ) t -= duration * Math.floor( t / duration );
			this.time = t;

		}

		if ( this.fade !== 0 && ( this.fadeTime += dt ) > this.fadeLength ) { if ( this.fade < 0 ) return false; this.fade = 0; }
		return true;

	}

}

/**
 * Animation controller with two layers (0 lower body, 1 upper body).
 *   setBase(name, speed)            locomotion / pose on both layers, crossfaded; call it every frame if you like
 *   setUpper(name | null)           holds a pose on the upper body (e.g. 'aim')
 *   oneShot(name, { layer, speed, fade, onDone })   layer 'full' | 'upper'; returns to the previous clips when done
 *   update(dt)                      advances time and writes the pose to the bones
 *
 * update() overwrites `quaternion` of every bone, and position / scale where a clip moves them. Corrections on top (aiming,
 * leaning) go to `bone.quaternion` after update() and before the frame is drawn; `bone.rotation` is not kept up to date.
 * `clips` = { name: [ lower, upper ] } AnimationClips, shared by all characters of a model; adding to it is fine.
 */
export class Animator {

	/** @param {Rig} rig  @param {import('three').Object3D[]} nodes in the order of the rig  @param clips AnimationClip[] */
	constructor( rig, nodes, clips ) {

		this.rig = rig;
		this.nodes = nodes;
		this.clips = splitClips( clips );
		this.actions = {};
		this.base = null;
		this.upper = null;
		this.baseSpeed = 1;
		this.shot = null;
		/** False while nobody can see the body: time runs on, but the bones stay as they are. See show(). */
		this.shown = true;
		/** Set by every new pose; the renderer clears it. */
		this.fresh = true;
		this._stale = false;
		this._layer = [ null, null ];
		/** Every clip half used since the last reset. They blend in this order, which matters when three of them overlap. */
		this._played = [];

	}

	has( name ) { return this.clips[ name ] !== undefined; }

	setBase( name, speed = 1, fade = 0.2 ) {

		if ( ! this.has( name ) ) name = 'idle';
		this.baseSpeed = speed;
		if ( this.base !== name ) { this.base = name; this._refresh( fade ); }
		for ( let l = 0; l < 2; l ++ ) { const a = this._layer[ l ]; if ( a !== null && a.clipName === name && ! ( this.shot && this._shotOn( l ) ) ) a.timeScale = speed; }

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

		const list = this._played;
		for ( let i = 0; i < list.length; i ++ ) if ( list[ i ].active ) list[ i ].active = list[ i ].advance( dt );
		if ( this.shown ) this.pose(); else this._stale = true;
		const s = this.shot;
		if ( s && ! s.clamp && ( s.left -= dt ) <= 0.06 ) { this.shot = null; this._refresh( 0.14 ); s.onDone?.(); }

	}

	/** Says whether the body can be seen (or its bones matter). A pose that was skipped is made up for at once. */
	show( on ) { this.shown = on; if ( on && this._stale ) this.pose(); }

	/** Writes the pose of the running clips to the bones. */
	pose() {

		this._stale = false; this.fresh = true;
		const { rig, nodes } = this, { count, rest, moved } = rig, list = this._played;
		if ( _pose.length < count * 10 ) { _pose = new Float32Array( count * 10 ); _weight = new Float32Array( count * 10 ); }
		const pose = _pose, sums = _weight;
		for ( let i = 0; i < count * 10; i ++ ) sums[ i ] = 0;
		for ( let i = 0; i < list.length; i ++ ) { const a = list[ i ], w = a.active ? a.weight : 0; if ( w > 0 ) accumulate( a.clip, a.time, w ); }

		for ( let i = 0; i < count; i ++ ) {

			// private fields on purpose: the setters would work out Euler angles nobody reads
			const o = i * 10, w = sums[ o ], q = nodes[ i ].quaternion;
			if ( w < 1 - EPS ) { if ( w > 0 ) slerp( pose, o, pose, o, rest, o, 1 - w ); else for ( let c = 0; c < 4; c ++ ) pose[ o + c ] = rest[ o + c ]; }
			q._x = pose[ o ]; q._y = pose[ o + 1 ]; q._z = pose[ o + 2 ]; q._w = pose[ o + 3 ];

		}

		for ( let i = 0; i < moved.length; i ++ ) {

			const o = moved[ i ], at = o % 10, node = nodes[ ( o - at ) / 10 ], v = at === 4 ? node.position : node.scale, w = sums[ o ], k = w < 1 - EPS ? 1 - w : 0;
			if ( w === 0 ) { v.x = rest[ o ]; v.y = rest[ o + 1 ]; v.z = rest[ o + 2 ]; continue; }
			v.x = pose[ o ] + ( rest[ o ] - pose[ o ] ) * k; v.y = pose[ o + 1 ] + ( rest[ o + 1 ] - pose[ o + 1 ] ) * k; v.z = pose[ o + 2 ] + ( rest[ o + 2 ] - pose[ o + 2 ] ) * k;

		}

	}

	/** Hard reset for pooling. */
	reset() {

		for ( const a of this._played ) a.active = false;
		this._played.length = 0;
		this.base = this.upper = this.shot = null;
		this._layer[ 0 ] = this._layer[ 1 ] = null;
		this.shown = true;
		this.pose();

	}

	_shotOn( l ) { return l === 1 || this.shot.layer === 'full'; }

	_refresh( fade ) {

		for ( let l = 0; l < 2; l ++ ) {

			if ( this.shot && this._shotOn( l ) ) continue;
			const name = l === 1 && this.upper ? this.upper : this.base;
			if ( name ) this._fadeTo( l, name, fade, false );

		}

	}

	_fadeTo( l, name, fade, restart ) {

		const own = this.actions[ name ] ??= [ null, null ];
		let a = own[ l ];
		if ( ! a ) a = own[ l ] = new Action( this.rig.compile( this.clips[ name ][ l ] ), name, ONE_SHOTS.has( name ) );
		const prev = this._layer[ l ];
		if ( prev === a && ! restart ) return;
		// keep the feet in phase between walk and run, and the arms in phase with the legs
		const other = this._layer[ 1 - l ], ref = other?.clipName === name && ! restart ? other : ! restart && prev && ! ONE_SHOTS.has( prev.clipName ) ? prev : null;
		const phase = ref ? ref.time / ref.clip.duration : 0;
		a.restart();
		a.time = phase * a.clip.duration;
		a.timeScale = this.shot?.name === name ? this.shot.speed : name === this.base ? this.baseSpeed : 1;
		a.active = true;
		if ( ! this._played.includes( a ) ) this._played.push( a );
		if ( prev && prev !== a ) { if ( fade > 0 ) { prev.startFade( - 1, fade ); a.startFade( 1, fade ); } else prev.active = false; }
		this._layer[ l ] = a;

	}

}
