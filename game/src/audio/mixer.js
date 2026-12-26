/**
 * The fixed part of the audio graph. Works on an AudioContext and on an OfflineAudioContext (tests measure levels with one).
 *
 *   world one-shots and vehicle loops -> world --\
 *   city and rain beds --------------> ambience --+-> sfx ----\
 *   music tracks -> musicTone (low-pass) -> duck -> music -----+-> tone (low-pass) -> bus -> limiter -> trim -> clip -> master -> out
 *   UI, stings, overclock whooshes -----------------> ui ----------------------------/
 *
 * `slow` is a constant source wired to the `detune` of every source that belongs to the world: one ramp slows the
 * whole mix and returning to 0 cents restores it exactly.
 */

/** DynamicsCompressorNode adds its own make-up gain: quiet signals leave it 2 dB louder, full scale ones at 0.86 (measured by 50-audio). */
const LIMITER = { threshold: - 6, knee: 6, ratio: 12, attack: 0.002, release: 0.16 };
const CLIP_RANGE = 4, CLIP_KNEE = 0.7, CLIP_MAX = 0.98;

/** Slider position to gain: closer to perceived loudness than a straight line. */
export const volumeCurve = ( v ) => Math.pow( Math.min( 1, Math.max( 0, Number( v ) || 0 ) ), 1.5 );

/** Moves a parameter towards `value` without a click and lands on it exactly. Safe to call while an earlier glide runs. */
export function glide( param, value, now, tc = 0.02, exact = true ) {

	param.cancelScheduledValues( now );
	param.setTargetAtTime( value, now, tc );
	if ( exact ) param.setValueAtTime( value, now + tc * 9 );

}

export function createMixer( ctx, { musicVolume = 1, sfxVolume = 1 } = {} ) {

	const gain = ( v = 1 ) => { const g = ctx.createGain(); g.gain.value = v; return g; };
	const lowpass = () => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.5; f.frequency.value = OPEN; return f; };
	/** A low-pass at the Nyquist frequency is an identity filter. */
	const OPEN = ctx.sampleRate / 2;

	const world = gain(), ambience = gain(), sfx = gain( volumeCurve( sfxVolume ) ), ui = gain( volumeCurve( sfxVolume ) );
	const musicIn = gain(), musicTone = lowpass(), duckGain = gain(), music = gain( volumeCurve( musicVolume ) );
	const tone = lowpass(), bus = gain(), trim = gain( 1 / CLIP_RANGE ), master = gain();

	const limiter = ctx.createDynamicsCompressor();
	for ( const k in LIMITER ) limiter[ k ].value = LIMITER[ k ];

	// hard guarantee behind the limiter: straight up to 0.7, then bends towards 0.98 and stays there
	const clip = ctx.createWaveShaper(), curve = new Float32Array( 8193 );
	for ( let i = 0; i < curve.length; i ++ ) {

		const u = ( i / ( curve.length - 1 ) * 2 - 1 ) * CLIP_RANGE, a = Math.abs( u ), span = CLIP_MAX - CLIP_KNEE;
		curve[ i ] = a <= CLIP_KNEE ? u : Math.sign( u ) * ( CLIP_KNEE + span * Math.tanh( ( a - CLIP_KNEE ) / span ) );

	}

	clip.curve = curve;

	world.connect( sfx ); ambience.connect( sfx ); sfx.connect( tone );
	musicIn.connect( musicTone ); musicTone.connect( duckGain ); duckGain.connect( music ); music.connect( tone );
	tone.connect( bus ); ui.connect( bus );
	bus.connect( limiter ); limiter.connect( trim ); trim.connect( clip ); clip.connect( master ); master.connect( ctx.destination );

	const slow = ctx.createConstantSource();
	slow.offset.value = 0;
	slow.start();

	let duckLevel = 1, duckUntil = 0;

	return {

		ctx, OPEN, world, ambience, sfx, ui, musicIn, musicTone, duckGain, music, tone, limiter, clip, master, slow,

		setMusicVolume( v ) { glide( music.gain, volumeCurve( v ), ctx.currentTime, 0.03 ); },
		setSfxVolume( v ) { for ( const g of [ sfx, ui ] ) glide( g.gain, volumeCurve( v ), ctx.currentTime, 0.03 ); },

		/** Slows (by `cents`) and darkens everything except the UI bus. */
		setOverclock( on ) {

			const t = ctx.currentTime;
			glide( slow.offset, on ? - 750 : 0, t, on ? 0.12 : 0.09 );
			glide( tone.frequency, on ? 1100 : OPEN, t, on ? 0.12 : 0.09 );

		},

		/** Pause menu: the world falls silent, music stays far away behind a wall. */
		setPaused( on ) {

			const t = ctx.currentTime;
			glide( world.gain, on ? 0 : 1, t, 0.03 );
			glide( ambience.gain, on ? 0 : 1, t, 0.06 );
			glide( musicTone.frequency, on ? 650 : OPEN, t, 0.06 );
			glide( musicIn.gain, on ? 0.5 : 1, t, 0.06 );

		},

		/** Lowers the music to `level` for `hold` seconds. A weaker duck never cuts a stronger one short. */
		duck( level, hold = 0.2, release = 0.5 ) {

			const t = ctx.currentTime;
			if ( t < duckUntil && level > duckLevel ) return;
			duckLevel = level; duckUntil = t + hold;
			duckGain.gain.cancelScheduledValues( t );
			duckGain.gain.setTargetAtTime( level, t, 0.025 );
			duckGain.gain.setTargetAtTime( 1, t + hold, release / 3 );
			duckGain.gain.setValueAtTime( 1, t + hold + release * 3 );

		},

		unduck() { duckUntil = 0; duckLevel = 1; glide( duckGain.gain, 1, ctx.currentTime, 0.05 ); },

		/** Couples a source to the global slow-down; undo with `release` when it ended. */
		follow( src ) { if ( src.detune ) slow.connect( src.detune ); },
		release( src ) { if ( src.detune ) try { slow.disconnect( src.detune ); } catch { /* was not connected */ } }

	};

}
