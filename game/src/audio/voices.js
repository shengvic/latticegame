import { glide } from './mixer.js';

/**
 * Per sound: `ref` metres of full volume, `max` metres of audibility, `cap` simultaneous voices, `gap` minimum seconds
 * between two starts, `pitch` random spread, `level` mix correction.
 */
const D = { ref: 6, max: 90, cap: 4, gap: 0.03, pitch: 0.04, level: 1 };
const SOUNDS = {
	sfx_pistol: { ref: 9, max: 170, cap: 5 }, sfx_smg: { ref: 8, max: 150, cap: 6, gap: 0.05 }, sfx_shotgun: { ref: 10, max: 190 },
	sfx_reload: { ref: 3, max: 25, cap: 3 }, sfx_empty: { ref: 3, max: 20, cap: 2, gap: 0.08 }, sfx_punch: { ref: 4, max: 45, gap: 0.05, pitch: 0.08 },
	sfx_hit: { cap: 2, gap: 0.1, pitch: 0.07 }, sfx_derez: { ref: 6, max: 80, pitch: 0.08 }, sfx_explosion: { ref: 20, max: 420, gap: 0.06, pitch: 0.07 },
	sfx_crash_light: { ref: 6, max: 90, gap: 0.09, pitch: 0.12 }, sfx_crash_heavy: { ref: 10, max: 160, gap: 0.12, pitch: 0.08 }, sfx_glass: { ref: 6, max: 90, cap: 3, gap: 0.06, pitch: 0.1 },
	sfx_door: { ref: 4, max: 40, gap: 0.12 }, sfx_footstep: { ref: 3.5, max: 26, cap: 5, gap: 0.06, pitch: 0.12 },
	sfx_pickup: { cap: 3, pitch: 0.02 }, sfx_cash: { cap: 2, gap: 0.12, pitch: 0.02 }, sfx_glitch: { ref: 7, max: 110, gap: 0.05, pitch: 0.1 }, sfx_dash: { ref: 7, max: 90, cap: 2 },
	sfx_ui_click: { cap: 3, pitch: 0.01 }, sfx_ui_open: { cap: 2, pitch: 0 },
	sfx_mission_start: { cap: 1, pitch: 0 }, sfx_mission_pass: { cap: 1, pitch: 0 }, sfx_mission_fail: { cap: 1, pitch: 0 },
	sfx_trace_up: { cap: 1, gap: 0.2, pitch: 0 }, sfx_trace_clear: { cap: 1, gap: 0.2, pitch: 0 }, sfx_overclock_in: { cap: 1, pitch: 0 }, sfx_overclock_out: { cap: 1, pitch: 0 },
	syn_seam: { ref: 14, max: 160, cap: 3, gap: 0.2, pitch: 0.02 }, syn_charge: { ref: 9, max: 70, cap: 3, gap: 0.1, pitch: 0.03 }, syn_snap: { ref: 9, max: 80, cap: 2 },
	syn_whiz: { ref: 3, max: 30, cap: 3, gap: 0.07, pitch: 0.12 }, syn_hit: { cap: 2, gap: 0.04, pitch: 0.03 }, syn_head: { cap: 2, gap: 0.05, pitch: 0.02 }, syn_kill: { cap: 2, gap: 0.06, pitch: 0.02 },
	syn_style: { cap: 2, gap: 0.1, pitch: 0 }, syn_ready: { cap: 1, gap: 0.5, pitch: 0 }, syn_heart: { cap: 1, gap: 0.4, pitch: 0.02 }, syn_level: { cap: 1, gap: 0.3, pitch: 0 }, syn_escape: { cap: 1, gap: 0.5, pitch: 0 },
	sfx_horn_car: { ref: 9, max: 120, cap: 3, gap: 0.1, pitch: 0.03 }, sfx_horn_scooter: { ref: 7, max: 90, cap: 3, gap: 0.1, pitch: 0.03 }
};
for ( const id in SOUNDS ) SOUNDS[ id ] = { ...D, ...SOUNDS[ id ] };

export const MAX_VOICES = 28;
const QUIET = 0.006;
/** Seconds a flat sound may wait for its file, so the very first click is still heard. */
const PATIENCE = 0.6;
const DEAD_TC = 0.008;

/** Where the ears are: the camera, with the player's velocity for the doppler effect. */
export class Listener {

	constructor() { this.x = this.y = this.z = this.vx = this.vz = 0; this.rx = 1; this.rz = 0; this.gain = 0; this.pan = 0; this.dist = 0; }

	update( camera, body ) {

		const e = camera.matrixWorld.elements, l = Math.hypot( e[ 0 ], e[ 2 ] ) || 1;
		this.x = e[ 12 ]; this.y = e[ 13 ]; this.z = e[ 14 ]; this.rx = e[ 0 ] / l; this.rz = e[ 2 ] / l;
		this.vx = body?.vx ?? 0; this.vz = body?.vz ?? 0;

	}

	/** Writes `gain`, `pan` and `dist` for a source position. */
	locate( x, y, z, ref, max ) {

		const dx = x - this.x, dy = y - this.y, dz = z - this.z, d = Math.sqrt( dx * dx + dy * dy + dz * dz );
		this.dist = d;
		this.gain = d >= max ? 0 : ref / ( ref + Math.max( 0, d - ref ) ) * Math.min( 1, ( max - d ) / ( max * 0.35 ) );
		this.pan = d < 0.01 ? 0 : ( dx * this.rx + dz * this.rz ) / d * Math.min( 1, d / 4 ) * 0.85;
		return this;

	}

	/** Pitch factor of a source moving with (vx, vz); call after locate(). Stronger than reality on purpose. */
	doppler( x, z, vx, vz ) {

		const dx = x - this.x, dz = z - this.z, d = Math.hypot( dx, dz );
		if ( d < 1 ) return 1;
		const away = ( ( vx - this.vx ) * dx + ( vz - this.vz ) * dz ) / d;
		return Math.min( 1.3, Math.max( 0.77, 190 / ( 190 + away ) ) );

	}

}

/** One-shot sounds with a cap per id and overall. */
export class Voices {

	constructor( mixer, bank, listener ) {

		this.mixer = mixer; this.bank = bank; this.listener = listener;
		/** Audible voices; fading ones are only counted in `fading`. */
		this.list = [];
		this.fading = 0;
		/** Ring of the most recently started ids, for tests. */
		this.recent = [];
		this.started = {};
		this.stolen = 0;
		this._lastStart = new Map();
		this._wanted = new Map();

	}

	/**
	 * @param {{ x?, y?, z?, volume?, rate? }} [opts] with x and z the sound is placed in the world, otherwise it plays flat
	 * @param {boolean} [raw] flat sounds that ignore the overclock and the pause (UI bus)
	 * @returns the voice, or null when it was skipped
	 */
	play( id, opts, raw = false ) {

		const { mixer, bank, listener } = this, { ctx } = mixer, now = ctx.currentTime, k = SOUNDS[ id ] ?? D;
		const placed = Number.isFinite( opts?.x ) && Number.isFinite( opts?.z );
		const sound = bank.get( id );
		if ( ! sound ) { if ( ! placed ) this.want( id, opts, raw ); return null; }
		if ( now - ( this._lastStart.get( id ) ?? - 1 ) < k.gap ) return null;

		const y = Number.isFinite( opts?.y ) ? opts.y : 1;
		const level = sound.volume * k.level * clean( opts?.volume, 1, 4 ) * ( 1 - Math.random() * k.pitch * 2 );
		const at = placed ? listener.locate( opts.x, y, opts.z, k.ref, k.max ).gain : 1;
		const loud = level * at;
		if ( loud < QUIET ) return null;
		if ( ! this._makeRoom( id, k.cap, loud ) ) return null;
		this._lastStart.set( id, now );

		const src = ctx.createBufferSource(), gain = ctx.createGain(), pan = placed ? ctx.createStereoPanner() : null;
		const rate = clean( opts?.rate, 1, 4 ) * ( 1 + ( Math.random() * 2 - 1 ) * k.pitch );
		src.buffer = sound.buffer;
		src.playbackRate.value = rate;
		gain.gain.value = loud;
		src.connect( gain );
		if ( pan ) { pan.pan.value = listener.pan; gain.connect( pan ); pan.connect( mixer.world ); } else gain.connect( raw ? mixer.ui : mixer.world );
		if ( ! raw ) mixer.follow( src );
		const length = ( sound.end - sound.start ) / rate;
		const v = { id, src, gain, pan, raw, level, loud, placed, x: opts?.x, y, z: opts?.z, k, born: now, end: now + length, dying: false };
		src.onended = () => this._finish( v );
		src.start( 0, sound.start, sound.end - sound.start );
		this.list.push( v );
		this.started[ id ] = ( this.started[ id ] ?? 0 ) + 1;
		this.recent.push( id );
		if ( this.recent.length > 24 ) this.recent.shift();
		return v;

	}

	/** Remembers a flat sound that cannot start yet. */
	want( id, opts, raw ) { this._wanted.set( id, { opts: { ...opts }, raw, at: performance.now() } ); }

	/** Retries everything that waited for the context to start. */
	flush() { for ( const id of [ ...this._wanted.keys() ] ) if ( this.bank.get( id ) ) this.loaded( id ); }

	/** Plays what was asked for while its file was still being decoded. */
	loaded( id ) {

		const w = this._wanted.get( id );
		if ( ! w ) return;
		this._wanted.delete( id );
		if ( performance.now() - w.at < PATIENCE * 1000 ) this.play( id, w.opts, w.raw );

	}

	/** Follows the turning and moving camera. */
	update() {

		const { list, listener } = this, now = this.mixer.ctx.currentTime;
		for ( let i = list.length - 1; i >= 0; i -- ) {

			const v = list[ i ];
			if ( ! v.placed || v.end - now < 0.12 ) continue;
			listener.locate( v.x, v.y, v.z, v.k.ref, v.k.max );
			const g = v.level * listener.gain;
			if ( Math.abs( g - v.loud ) > 0.01 ) { v.loud = g; v.gain.gain.setTargetAtTime( g, now, 0.03 ); }
			if ( Math.abs( v.pan.pan.value - listener.pan ) > 0.03 ) v.pan.pan.setTargetAtTime( listener.pan, now, 0.03 );

		}

	}

	stop( v, tc = DEAD_TC ) {

		if ( v.dying ) return;
		v.dying = true;
		this.list.splice( this.list.indexOf( v ), 1 );
		this.fading ++;
		const now = this.mixer.ctx.currentTime;
		glide( v.gain.gain, 0, now, tc, false );
		v.src.stop( now + tc * 8 );

	}

	/** Stops everything; `filter(voice)` can spare some. */
	stopAll( filter = null ) {

		for ( let i = this.list.length - 1; i >= 0; i -- ) if ( ! filter || filter( this.list[ i ] ) ) this.stop( this.list[ i ], 0.015 );
		this._wanted.clear();

	}

	_makeRoom( id, cap, loud ) {

		const { list } = this;
		let same = 0, oldest = null, quietest = null;
		for ( let i = 0; i < list.length; i ++ ) {

			const v = list[ i ];
			if ( v.id === id ) { same ++; if ( ! oldest || v.born < oldest.born ) oldest = v; }
			if ( ! v.raw && ( ! quietest || v.loud < quietest.loud ) ) quietest = v;

		}

		if ( same >= cap ) { this.stop( oldest ); this.stolen ++; return true; }
		if ( list.length < MAX_VOICES ) return true;
		if ( ! quietest || quietest.loud > loud ) return false;
		this.stop( quietest ); this.stolen ++;
		return true;

	}

	_finish( v ) {

		v.src.onended = null;
		if ( v.dying ) this.fading --; else { const i = this.list.indexOf( v ); if ( i >= 0 ) this.list.splice( i, 1 ); }
		if ( ! v.raw ) this.mixer.release( v.src );
		v.src.disconnect(); v.gain.disconnect(); v.pan?.disconnect();

	}

}

const clean = ( v, fallback, max ) => Number.isFinite( v ) ? Math.min( max, Math.max( 0.05, v ) ) : fallback;

/** One endless sound (engine, siren, horn, rain). Reusable: start / set every frame / stop. */
export class Loop {

	constructor( mixer, bank, out, { placed = true } = {} ) {

		this.mixer = mixer; this.bank = bank; this.out = out; this.placed = placed;
		this.id = null;
		this._src = null; this._gain = null; this._pan = null;
		this._g = 0; this._p = 0; this._r = 1; this._t = 0; this._volume = 1;

	}

	get playing() { return this._src !== null; }
	/** Last gain that was asked for, before the bus. */
	get level() { return this._src ? this._g : 0; }
	get rate() { return this._r; }

	/** Fades in from silence. False while the file is not decoded yet: try again next frame. */
	start( id, gain, pan = 0, rate = 1, fade = 0.05 ) {

		if ( this._src && this.id === id ) return true;
		const sound = this.bank.getLoop( id );
		if ( ! sound ) return false;
		if ( this._src ) this.stop();
		const { mixer } = this, { ctx } = mixer, now = ctx.currentTime;
		const src = ctx.createBufferSource(), g = ctx.createGain(), p = this.placed ? ctx.createStereoPanner() : null;
		src.buffer = sound.buffer; src.loop = true; src.loopStart = sound.start; src.loopEnd = sound.end;
		src.playbackRate.value = rate;
		this._volume = sound.volume;
		g.gain.value = 0;
		g.gain.setTargetAtTime( gain * sound.volume, now, fade );
		src.connect( g );
		if ( p ) { p.pan.value = pan; g.connect( p ); p.connect( this.out ); } else g.connect( this.out );
		mixer.follow( src );
		// horns begin with their attack; the rest starts anywhere so that two cars never run in phase
		src.start( 0, sound.intro && /horn/.test( id ) ? 0 : sound.start + Math.random() * ( sound.end - sound.start ) );
		this._src = src; this._gain = g; this._pan = p; this.id = id;
		this._g = gain; this._p = pan; this._r = rate; this._t = now;
		return true;

	}

	set( gain, pan, rate ) {

		if ( ! this._src ) return;
		const now = this.mixer.ctx.currentTime;
		if ( now - this._t < 0.012 ) return; // several updates inside one audio block
		this._t = now;
		if ( Math.abs( gain - this._g ) > 0.002 ) { this._g = gain; this._gain.gain.setTargetAtTime( gain * this._volume, now, 0.04 ); }
		if ( this._pan && Math.abs( pan - this._p ) > 0.01 ) { this._p = pan; this._pan.pan.setTargetAtTime( pan, now, 0.04 ); }
		if ( Math.abs( rate - this._r ) > 0.002 ) { this._r = rate; this._src.playbackRate.setTargetAtTime( rate, now, 0.03 ); }

	}

	stop( fade = 0.03 ) {

		const src = this._src, g = this._gain, p = this._pan, { mixer } = this;
		if ( ! src ) return;
		const now = mixer.ctx.currentTime;
		this._src = this._gain = this._pan = null; this.id = null;
		glide( g.gain, 0, now, fade, false );
		src.onended = () => { src.onended = null; mixer.release( src ); src.disconnect(); g.disconnect(); p?.disconnect(); };
		src.stop( now + fade * 8 );

	}

}
