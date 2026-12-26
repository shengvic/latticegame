import { glide } from './mixer.js';

const CHASE_LEVEL = 3;

/** Decides which track plays (menu, radio, chase or none) and cross-fades between them. */
export class Music {

	constructor( game, mixer, bank ) {

		this.game = game; this.mixer = mixer; this.bank = bank;
		/** Index into stations(), or -1 for "off". Remembered between vehicles. */
		this.index = 0;
		/** Track that should be heard right now, and the one that is. */
		this.wanted = null;
		this.playing = null;
		this.fading = 0;
		this._fade = 1;
		this._delay = 0;
		this._chaseStart = 0;
		this._chasing = false;
		this._noise = null;

	}

	stations() { return this.bank.musicIds.filter( ( id ) => this.bank.assets.audioEntry( 'music', id ).station ); }

	get inVehicle() { return this.game.state !== 'menu' && !! this.game.player?.vehicle; }

	/** Manifest entry of the tuned station while sitting in a vehicle, else null. */
	get tuned() {

		if ( ! this.inVehicle || this.index < 0 ) return null;
		const id = this.stations()[ this.index ];
		return id ? this.bank.assets.audioEntry( 'music', id ) : null;

	}

	/** Next station that can be played, then "off", then the first again. */
	next() {

		const list = this.stations();
		if ( ! list.length || ! this.inVehicle ) return;
		do this.index ++; while ( this.index < list.length && this.bank.failed.has( list[ this.index ] ) );
		if ( this.index >= list.length ) this.index = - 1;
		this._static( this.index < 0 ? 0.12 : 0.34 );
		this._delay = 0.22;
		this.announce();
		const after = list[ ( this.index + 1 ) % list.length ];
		if ( after ) this.bank.warmMusic( after );

	}

	announce() {

		const e = this.tuned;
		this.game.events.emit( 'radio:change', { station: e?.station ?? null, title: e?.title ?? null, genre: e?.genre ?? null } );

	}

	update() {

		const { game } = this, trace = game.systems.trace?.level ?? 0;
		const chasing = trace >= CHASE_LEVEL;
		if ( chasing && ! this._chasing ) this._chaseStart = this.mixer.ctx.currentTime;
		this._chasing = chasing;

		let id = null, fade = 1;
		if ( game.state === 'menu' ) { id = 'music_menu'; fade = 1.2; } else if ( game.state === 'playing' || game.state === 'paused' ) {

			if ( game.player.vehicle ) { if ( this.index >= 0 ) id = this._stationId(); fade = 0.25; } else if ( chasing ) { id = 'music_chase'; fade = 0.8; } else fade = this.wanted === 'music_chase' ? 2.5 : 0.5;

		}

		if ( id !== null && ! this.bank.assets.audioEntry( 'music', id ) ) id = null;
		if ( id === this.wanted ) return;
		this.wanted = id;
		this._switch( id, fade );

	}

	stop( fade = 0.05 ) { this._release( fade ); this.wanted = null; }

	_stationId() {

		// cached: stations() builds a list, and this runs every frame
		if ( this._cacheIndex !== this.index ) { this._cacheIndex = this.index; this._cacheId = this.stations()[ this.index ] ?? null; }
		return this._cacheId;

	}

	async _switch( id, fade ) {

		this._release( fade );
		if ( ! id ) return;
		const delay = this._delay, asked = this.mixer.ctx.currentTime;
		this._delay = 0;
		const track = await this.bank.loadMusic( id );
		if ( this.wanted !== id || this.playing ) return; // changed while loading
		if ( ! track ) { if ( this.tuned && this._stationId() === id ) this.next(); return; }

		const { mixer } = this, { ctx } = mixer, now = ctx.currentTime, at = Math.max( now, asked + delay );
		const src = ctx.createBufferSource(), g = ctx.createGain(), length = track.end - track.start;
		src.buffer = track.buffer; src.loop = true; src.loopStart = track.start; src.loopEnd = track.end;
		g.gain.value = 0;
		g.gain.setTargetAtTime( track.volume, at, fade / 3 );
		src.connect( g ); g.connect( mixer.musicIn );
		mixer.follow( src );
		src.start( at, track.start + this._position( id, at ) % length );
		this.playing = { id, src, gain: g };

	}

	/** Seconds into the track. Stations run on the audio clock whether or not anybody listens. */
	_position( id, now ) {

		if ( id === 'music_chase' ) return now - this._chaseStart;
		if ( id === 'music_menu' ) return 0;
		return now + ( this.stations().indexOf( id ) + 1 ) * 17.3;

	}

	_release( fade ) {

		const p = this.playing, { mixer } = this;
		if ( ! p ) return;
		this.playing = null;
		this.fading ++;
		const now = mixer.ctx.currentTime, tc = Math.max( 0.015, fade / 3 );
		glide( p.gain.gain, 0, now, tc, false );
		p.src.onended = () => { p.src.onended = null; this.fading --; mixer.release( p.src ); p.src.disconnect(); p.gain.disconnect(); };
		p.src.stop( now + tc * 8 );

	}

	/** Tuning noise between two stations. */
	_static( seconds ) {

		const { ctx, musicIn } = this.mixer, now = ctx.currentTime;
		if ( ! this._noise ) {

			const rate = ctx.sampleRate, b = this._noise = ctx.createBuffer( 1, Math.round( rate * 0.5 ), rate ), d = b.getChannelData( 0 );
			let low = 0, phase = 0;
			for ( let i = 0; i < d.length; i ++ ) {

				const t = i / rate, w = Math.random() * 2 - 1;
				low += ( w - low ) * 0.35;
				phase += 2 * Math.PI * ( 900 + 1400 * Math.sin( t * 19 ) ** 2 ) / rate; // a carrier drifting past
				d[ i ] = low * ( 0.55 + 0.45 * Math.sin( t * 83 ) ) * 0.7 + Math.sin( phase ) * 0.07;

			}

		}

		const src = ctx.createBufferSource(), g = ctx.createGain();
		src.buffer = this._noise;
		g.gain.value = 0;
		g.gain.setTargetAtTime( 0.32, now, 0.008 );
		g.gain.setTargetAtTime( 0, now + seconds * 0.6, seconds * 0.12 );
		src.connect( g ); g.connect( musicIn );
		src.onended = () => { src.onended = null; src.disconnect(); g.disconnect(); };
		src.start( now, Math.random() * 0.08 );
		src.stop( now + Math.min( 0.42, seconds * 1.4 ) );

	}

}
