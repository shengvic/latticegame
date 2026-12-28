import { SYNTH_IDS, renderSynth } from './synth.js';

/**
 * Audio files: compressed bytes are fetched early, short effects are decoded once after the unlock, the minute-long music
 * tracks only when they are needed (about 25 MB each when decoded, so at most MUSIC_CACHE of them stay in memory).
 * Nothing here rejects or logs errors; what cannot be loaded gets a small synthetic stand-in.
 */
const MUSIC_CACHE = 3;
const PARALLEL = 4;
/** Decoded first: what the player hears within seconds of the first click. */
const FIRST = [ 'sfx_ui_click', 'sfx_ui_open', 'sfx_door', 'sfx_footstep', 'sfx_city_loop', 'sfx_engine_scooter_loop', 'sfx_engine_car_loop' ];
/** One-shots that also need a sustained version (hold while the horn key is down). */
const HOLD = new Set( [ 'sfx_horn_car', 'sfx_horn_scooter' ] );
/** Tone of the synthetic loops; everything else is noise. */
const LOOP_TONE = { sfx_engine_car_loop: 56, sfx_engine_scooter_loop: 92, sfx_siren: 700, sfx_horn_car: 415, sfx_horn_scooter: 640 };
const TONAL = /_(ui|pickup|cash|mission|trace|horn|overclock|dash|glitch|siren)/;

export class Bank {

	/** @param assets core/assets.js */
	constructor( assets ) {

		this.assets = assets;
		this.ctx = null;
		this.failed = new Set();
		this.ready = false;
		this._bytes = new Map(); // url -> Promise<ArrayBuffer>
		this._sounds = new Map(); // id -> { buffer, volume, start, end, hold }
		this._synth = new Map(); // stand-ins for files that are missing
		this._made = new Map(); // sounds that never were files (synth.js)
		this._music = new Map(); // id -> { buffer, start, end, volume }, oldest first
		this._musicJobs = new Map();

	}

	get sfxIds() { return Object.keys( this.assets.manifest.audio?.sfx ?? {} ); }
	get musicIds() { return Object.keys( this.assets.manifest.audio?.music ?? {} ); }
	get decoded() { return this._sounds.size; }
	get musicInMemory() { return [ ...this._music.keys() ]; }

	/** Starts the downloads in the background. Needs no AudioContext. */
	async prefetch() {

		const urls = this._order().map( ( id ) => this.assets.audioEntry( 'sfx', id )?.url );
		urls.unshift( this.assets.audioEntry( 'music', 'music_menu' )?.url );
		await pool( urls.filter( Boolean ), ( url ) => this._fetch( url ).catch( () => {} ) );

	}

	/** Decodes all short effects. `onSound(id)` is called as each becomes playable. */
	async decodeAll( ctx, onSound ) {

		this.ctx = ctx;
		this._makeAll();
		await pool( this._order(), async ( id ) => {

			const e = this.assets.audioEntry( 'sfx', id );
			try {

				const sound = await this._decode( e.url );
				this._bytes.delete( e.url ); // decoded once and kept, unlike the music
				sound.volume = e.volume ?? 1;
				if ( e.loop ) repairLoop( ctx, sound );
				if ( HOLD.has( id ) ) sound.hold = holdLoop( ctx, sound );
				this._sounds.set( id, sound );

			} catch { this.failed.add( id ); }

			onSound?.( id );

		} );
		this.ready = true;
		if ( this.failed.size ) console.info( `[audio] using synthetic stand-ins for: ${ [ ...this.failed ].join( ', ' ) }` );

	}

	/** One sound per task, so that rendering them never holds up a frame. */
	async _makeAll() { for ( const id of SYNTH_IDS ) { await new Promise( ( r ) => setTimeout( r, 30 ) ); if ( this.ctx.state !== 'closed' ) this._made.set( id, renderSynth( this.ctx, id ) ); } }

	/** Playable sound or null while it is still loading. Missing and broken ids return a synthetic one. */
	get( id ) {

		const s = this._sounds.get( id ) ?? this._made.get( id );
		if ( s ) return s;
		if ( id.startsWith( 'syn_' ) ) return null;
		if ( ! this.ctx || ( this.assets.audioEntry( 'sfx', id ) && ! this.failed.has( id ) ) ) return null;
		return this._fallback( id );

	}

	/** Loops of one-shot files (horns) come from their sustained version. */
	getLoop( id ) {

		const s = this.get( id );
		return s ? s.hold ?? s : null;

	}

	/** Decoded music track, or null when it is missing or broken. */
	async loadMusic( id ) {

		const cached = this._music.get( id );
		if ( cached ) { this._music.delete( id ); this._music.set( id, cached ); return cached; }
		const e = this.assets.audioEntry( 'music', id );
		if ( ! e || ! this.ctx || this.failed.has( id ) ) return null;
		if ( ! this._musicJobs.has( id ) ) this._musicJobs.set( id, this._decode( e.url ).then( ( track ) => {

			track.volume = e.volume ?? 1;
			this._music.set( id, track );
			while ( this._music.size > MUSIC_CACHE ) this._music.delete( this._music.keys().next().value );
			return track;

		}, () => { this.failed.add( id ); return null; } ).finally( () => this._musicJobs.delete( id ) ) );
		return this._musicJobs.get( id );

	}

	/** Fetches the compressed file of a track that will probably be needed soon. */
	warmMusic( id ) { const url = this.assets.audioEntry( 'music', id )?.url; if ( url ) this._fetch( url ).catch( () => {} ); }

	_order() { const ids = this.sfxIds; return [ ...FIRST.filter( ( id ) => ids.includes( id ) ), ...ids.filter( ( id ) => ! FIRST.includes( id ) ) ]; }

	_fetch( url ) {

		let job = this._bytes.get( url );
		if ( ! job ) {

			job = fetch( url ).then( ( r ) => { if ( ! r.ok ) throw new Error( `http ${ r.status }` ); return r.arrayBuffer(); } );
			this._bytes.set( url, job );
			job.catch( () => this._bytes.delete( url ) );

		}

		return job;

	}

	async _decode( url ) {

		const bytes = await this._fetch( url );
		const info = gaplessInfo( bytes );
		const buffer = await this.ctx.decodeAudioData( bytes.slice( 0 ) ); // decoding detaches its input
		const sound = { buffer, volume: 1, start: 0, end: buffer.duration, hold: null };
		// Decoders that keep the MP3 encoder padding would put a gap into every loop and delay every shot.
		if ( info && buffer.duration - info.seconds > 0.004 ) {

			sound.start = info.lead + ( buffer.duration - info.padded > 0.02 ? info.frame : 0 );
			sound.end = Math.min( buffer.duration, sound.start + info.seconds );

		}

		return sound;

	}

	_fallback( id ) {

		let s = this._synth.get( id );
		if ( s ) return s;
		const { ctx } = this, rate = ctx.sampleRate, entry = this.assets.audioEntry( 'sfx', id );
		const loop = /_loop$|siren|skid/.test( id ), tone = LOOP_TONE[ id ] ?? ( TONAL.test( id ) ? 660 : 0 );
		const make = ( seconds, fade ) => {

			const buffer = ctx.createBuffer( 1, Math.round( seconds * rate ), rate ), d = buffer.getChannelData( 0 );
			let low = 0;
			for ( let i = 0; i < d.length; i ++ ) {

				const t = i / rate, p = 2 * Math.PI * tone * t;
				low += ( Math.random() * 2 - 1 - low ) * 0.25;
				d[ i ] = ( tone ? ( Math.sin( p ) + Math.sin( p * 2 ) * 0.4 + Math.sin( p * 3 ) * 0.2 ) * 0.3 : low ) * ( fade ? Math.min( 1, t * 400 ) * Math.exp( - t * 14 ) * Math.min( 1, ( seconds - t ) * 100 ) : 0.6 );

			}

			return { buffer, volume: entry?.volume ?? 0.6, start: 0, end: buffer.duration, hold: null };

		};
		s = loop ? make( 1, false ) : make( 0.3, true );
		if ( HOLD.has( id ) ) s.hold = make( 1, false ); // integer frequencies: one second loops without a seam
		this._synth.set( id, s );
		return s;

	}

}

async function pool( items, work ) {

	const queue = [ ...items ];
	await Promise.all( Array.from( { length: PARALLEL }, async () => { while ( queue.length ) await work( queue.shift() ); } ) );

}

/** Reads encoder delay and padding from the Xing/Info header of an MP3. Returns seconds, or null for other files. */
export function gaplessInfo( bytes ) {

	const u = new Uint8Array( bytes, 0, Math.min( bytes.byteLength, 4096 ) );
	let h = 0;
	if ( u[ 0 ] === 0x49 && u[ 1 ] === 0x44 && u[ 2 ] === 0x33 ) h = 10 + ( u[ 6 ] << 21 | u[ 7 ] << 14 | u[ 8 ] << 7 | u[ 9 ] ); // ID3v2
	if ( u[ h ] !== 0xff || ( u[ h + 1 ] & 0xfe ) !== 0xfa ) return null; // MPEG-1 layer III only
	const rate = [ 44100, 48000, 32000 ][ u[ h + 2 ] >> 2 & 3 ], mono = u[ h + 3 ] >> 6 === 3;
	const x = h + 4 + ( mono ? 17 : 32 ), tag = String.fromCharCode( u[ x ], u[ x + 1 ], u[ x + 2 ], u[ x + 3 ] );
	if ( ! rate || ( tag !== 'Xing' && tag !== 'Info' ) || ( u[ x + 7 ] & 15 ) !== 15 ) return null;
	const frames = u[ x + 8 ] << 24 | u[ x + 9 ] << 16 | u[ x + 10 ] << 8 | u[ x + 11 ], l = x + 120;
	const delay = u[ l + 21 ] << 4 | u[ l + 22 ] >> 4, pad = ( u[ l + 22 ] & 15 ) << 8 | u[ l + 23 ];
	return { seconds: ( frames * 1152 - delay - pad ) / rate, padded: frames * 1152 / rate, lead: ( delay + 529 ) / rate, frame: 1152 / rate };

}

/** Biggest sample-to-sample step inside the buffer and the step across the loop point. */
export function seam( buffer ) {

	let inside = 0, across = 0;
	for ( let c = 0; c < buffer.numberOfChannels; c ++ ) {

		const d = buffer.getChannelData( c );
		for ( let i = 1; i < d.length; i ++ ) { const s = Math.abs( d[ i ] - d[ i - 1 ] ); if ( s > inside ) inside = s; }
		across = Math.max( across, Math.abs( d[ 0 ] - d[ d.length - 1 ] ) );

	}

	return { inside, across };

}

/** A loop whose ends do not meet would tick once per turn: move the loop points and blend across them. */
function repairLoop( ctx, sound ) {

	const s = seam( sound.buffer );
	if ( s.across <= s.inside * 1.1 || sound.buffer.duration < 0.3 ) return;
	const n = sound.buffer.duration, fixed = blendLoop( ctx, sound.buffer, 0.06, 0.02, n * 0.75, n - 0.0605 );
	if ( fixed ) Object.assign( sound, fixed );

}

/** Attack of the one-shot followed by an endless loop out of its steady middle. */
function holdLoop( ctx, sound ) {

	const len = sound.end - sound.start, a = sound.start + 0.08;
	return blendLoop( ctx, sound.buffer, a, 0.015, len * 0.35, len - 0.08 - 0.075, sound.volume );

}

/**
 * Copies `buffer` with a loop starting at `a` seconds: picks the length between `min` and `max` whose end looks most like
 * the material before `a`, then cross-fades the last `fade` seconds into exactly that material.
 */
function blendLoop( ctx, buffer, a, fade, min, max, volume = 1 ) {

	const rate = buffer.sampleRate, A = Math.round( a * rate ), F = Math.round( fade * rate ), lo = Math.round( min * rate ), hi = Math.min( Math.floor( max * rate ), buffer.length - A - 1 );
	if ( hi <= lo || A <= F ) return null;
	const d = buffer.getChannelData( 0 );
	const score = ( L, stride ) => {

		let xy = 0, yy = 1e-9;
		for ( let i = 0; i < F; i += stride ) { const y = d[ A + L - F + i ]; xy += d[ A - F + i ] * y; yy += y * y; }
		return xy / Math.sqrt( yy );

	};
	let best = lo, top = - Infinity;
	for ( let L = lo; L <= hi; L += 2 ) { const s = score( L, 6 ); if ( s > top ) { top = s; best = L; } }
	top = - Infinity;
	for ( let L = Math.max( lo, best - 3 ), to = Math.min( hi, best + 3 ); L <= to; L ++ ) { const s = score( L, 1 ); if ( s > top ) { top = s; best = L; } }

	const out = ctx.createBuffer( buffer.numberOfChannels, A + best, rate );
	for ( let c = 0; c < buffer.numberOfChannels; c ++ ) {

		const from = buffer.getChannelData( c ), to = out.getChannelData( c );
		to.set( from.subarray( 0, A + best ) );
		for ( let i = 0; i < F; i ++ ) { const w = ( i + 1 ) / F, k = A + best - F + i; to[ k ] = from[ k ] * ( 1 - w ) + from[ A - F + i ] * w; }

	}

	return { buffer: out, volume, start: A / rate, end: ( A + best ) / rate, hold: null, intro: true };

}
