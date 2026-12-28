/**
 * Short sounds that are made here instead of loaded: the seam of a Weaver, bullets that pass close, hit ticks, the heart at low
 * health, style and ability cues. Each entry: seconds, volume and a function of time that returns one sample (-1..1).
 */
const TAU = Math.PI * 2;
/** Attack and exponential decay. */
const hit = ( t, attack, decay ) => t < 0 ? 0 : Math.min( 1, t / attack ) * Math.exp( - t / decay );
const ramp = ( t, a, b ) => Math.min( 1, Math.max( 0, ( t - a ) / ( b - a ) ) );
/** Phase of a tone that glides from f0 to f1 within `length` seconds. */
const glide = ( t, f0, f1, length ) => TAU * ( f0 * t + ( f1 - f0 ) * t * t / ( 2 * length ) );
/** Plucked thread: a fundamental with quickly fading overtones. */
const pluck = ( t, f, decay ) => t < 0 ? 0 : Math.min( 1, t * 300 ) * ( Math.sin( TAU * f * t ) * Math.exp( - t / decay ) + 0.45 * Math.sin( TAU * f * 2.01 * t ) * Math.exp( - t / decay * 2 ) + 0.2 * Math.sin( TAU * f * 3.98 * t ) * Math.exp( - t / decay * 4 ) );

/** Noise sources with a memory, new for every sound. */
function noises() {

	let low = 0, band = 0, bandV = 0, seed = 12345;
	const white = () => { seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2147483648 - 1; };
	return {
		white,
		/** Low-passed noise, k 0..1. */
		soft( k ) { low += ( white() - low ) * k; return low * 1.6; },
		/** Resonant noise around `f` Hz. */
		ring( f, rate, q = 0.12 ) { const w = 2 * Math.sin( Math.PI * Math.min( 0.16, f / rate ) ); band += w * bandV; bandV += w * ( white() * 0.6 - band - q * bandV ); return bandV * 0.5; }
	};

}

const SOUNDS = {
	// stitches give way one after the other, faster and faster, and then the cloth tears (at 1.25 s)
	syn_seam: { seconds: 2, volume: 0.95, make( n, rate ) {

		let next = 0.04, last = - 1;
		return ( t ) => {

			if ( t < 1.25 && t >= next ) { last = t; next = t + 0.17 * ( 1 - t / 1.32 ) + 0.012; }
			const open = t - 1.25, swell = ramp( t, 0, 1.25 ) ** 2 * ( open > 0 ? Math.exp( - open * 4 ) : 1 );
			const stitch = last < 0 ? 0 : pluck( t - last, 420 + 900 * ramp( t, 0, 1.25 ), 0.03 ) * 0.4;
			return stitch * ( open > 0 ? 0 : 1 ) + Math.sin( glide( t, 46, 96, 2 ) ) * swell * 0.55 + n.ring( 700 + 2600 * swell, rate, 0.35 ) * ( swell * 0.45 + hit( open, 0.01, 0.22 ) * 1.1 ) + Math.sin( TAU * 58 * t ) * hit( open, 0.004, 0.3 ) * 0.6;

		};

	} },
	syn_charge: { seconds: 0.8, volume: 0.6, make: () => ( t ) => { const k = ramp( t, 0, 0.72 ), a = k * ( 1 - ramp( t, 0.74, 0.8 ) ); return a * ( Math.sin( glide( t, 380, 1250, 0.8 ) ) * 0.4 + Math.sin( glide( t, 385, 1880, 0.8 ) ) * 0.3 ) * ( 0.75 + 0.25 * Math.sin( TAU * ( 9 + 16 * k ) * t ) ); } },
	syn_snap: { seconds: 0.35, volume: 0.8, make: ( n, rate ) => ( t ) => pluck( t, 1450, 0.05 ) * 0.7 + pluck( t - 0.05, 620, 0.09 ) * 0.6 + n.ring( 3000, rate, 0.4 ) * hit( t, 0.002, 0.03 ) },
	syn_whiz: { seconds: 0.24, volume: 0.75, make: ( n, rate ) => ( t ) => n.ring( 3600 - 9000 * t, rate, 0.16 ) * Math.sin( Math.PI * ramp( t, 0, 0.24 ) ) ** 2 * 1.5 },
	syn_hit: { seconds: 0.07, volume: 0.42, make: ( n ) => ( t ) => Math.sin( TAU * 1750 * t ) * hit( t, 0.001, 0.014 ) * 0.7 + n.white() * hit( t, 0.001, 0.005 ) * 0.4 },
	syn_head: { seconds: 0.2, volume: 0.5, make: () => ( t ) => pluck( t, 2350, 0.05 ) * 0.6 + pluck( t, 3130, 0.03 ) * 0.35 },
	syn_kill: { seconds: 0.34, volume: 0.6, make: () => ( t ) => pluck( t, 880, 0.05 ) * 0.5 + pluck( t - 0.065, 587, 0.1 ) * 0.6 + Math.sin( TAU * 92 * t ) * hit( t, 0.003, 0.07 ) * 0.7 },
	syn_style: { seconds: 0.45, volume: 0.42, make: () => ( t ) => pluck( t, 784, 0.12 ) * 0.5 + pluck( t - 0.045, 1175, 0.14 ) * 0.5 },
	syn_ready: { seconds: 0.4, volume: 0.3, make: () => ( t ) => pluck( t, 1047, 0.08 ) * 0.4 + pluck( t - 0.07, 1568, 0.12 ) * 0.4 },
	syn_heart: { seconds: 0.5, volume: 0.9, make: () => ( t ) => Math.sin( glide( t, 74, 48, 0.4 ) ) * hit( t, 0.006, 0.07 ) + Math.sin( glide( Math.max( 0, t - 0.17 ), 66, 44, 0.4 ) ) * hit( t - 0.17, 0.006, 0.06 ) * 0.7 },
	syn_level: { seconds: 1.3, volume: 0.8, make: ( n ) => ( t ) => Math.sin( glide( t, 88, 40, 1.3 ) ) * hit( t, 0.005, 0.32 ) * 0.9 + n.soft( 0.05 ) * hit( t, 0.01, 0.2 ) * 0.7 + ( Math.sin( TAU * 233 * t ) + Math.sin( TAU * 247 * t ) ) * hit( t, 0.05, 0.4 ) * 0.14 },
	syn_escape: { seconds: 1.7, volume: 0.55, make: () => ( t ) => pluck( t, 392, 0.3 ) * 0.35 + pluck( t - 0.11, 523, 0.34 ) * 0.35 + pluck( t - 0.22, 659, 0.38 ) * 0.35 + pluck( t - 0.36, 1047, 0.5 ) * 0.3 }
};

export const SYNTH_IDS = Object.keys( SOUNDS );

/** Renders one sound: { buffer, volume, start, end, hold } like the decoded files in bank.js. */
export function renderSynth( ctx, id ) {

	const s = SOUNDS[ id ], rate = ctx.sampleRate, buffer = ctx.createBuffer( 1, Math.round( s.seconds * rate ), rate ), d = buffer.getChannelData( 0 ), f = s.make( noises(), rate );
	const out = Math.round( rate * 0.008 );
	for ( let i = 0; i < d.length; i ++ ) d[ i ] = Math.max( - 1, Math.min( 1, f( i / rate ) * Math.min( 1, ( d.length - i ) / out ) ) );
	return { buffer, volume: s.volume, start: 0, end: buffer.duration, hold: null };

}
