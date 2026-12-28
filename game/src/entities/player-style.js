/** Slowest speed for daring deeds (m/s), and what counts as close: metres between the bodies. */
const FAST = 11, CLOSE = 1, REL = 9;
const SLOTS = 6, KNOWN = 32;

/**
 * Notices what the player dares behind the wheel and says so with `player:style`:
 *   nearmiss  passed a moving vehicle or a person at speed, less than CLOSE metres away, without touching; once per target
 *   drift     held a slide for more than a second, told when it ends; a second one on the same spot is worth less
 * ('air' is in the catalogue too, but the world is flat and nothing makes a car fly.)
 */
export class PlayerStyle {

	constructor( game ) {

		this.game = game;
		// numbers that may hold a fraction start as one, see vehicle.js
		this._hurt = this.held = this._angle = this._rest = this._sx = this._sz = this._lastX = this._lastZ = this._lastT = NaN;
		/** Bodies alongside right now. */
		this.passing = Array.from( { length: SLOTS }, () => ( { e: null, gap: NaN, rel: NaN, seen: 0 } ) );
		/** Ids of the last targets: nobody counts twice. */
		this.known = new Int32Array( KNOWN ).fill( - 1 ); this.n = 0;
		this._event = { kind: '', amount: NaN, x: NaN, z: NaN };
		this._v = null; this._step = 0; this._visit = ( e ) => this._look( e );
		this.reset();

		game.events.on( 'vehicle:collide', ( { vehicle, other, impulse } ) => { if ( vehicle === this._v ) this._touch( other, impulse ); } );
		game.events.on( 'vehicle:hitCharacter', ( { vehicle, character } ) => { if ( vehicle === this._v ) this._touch( character, 9 ); } );

	}

	reset() {

		for ( const p of this.passing ) p.e = null;
		this.known.fill( - 1 );
		this._v = null; this._hurt = 0; this.held = 0; this._angle = 0; this._rest = 0; this._sx = this._sz = 0; this._lastX = this._lastZ = 1e6; this._lastT = - 99;

	}

	/** Every step while the player drives `v`. */
	update( v, dt ) {

		if ( v !== this._v ) { for ( const p of this.passing ) p.e = null; this._v = v; this.held = 0; }
		if ( this._hurt > 0 ) this._hurt -= dt;
		this._drift( v, dt );
		this._step ++;
		if ( v.velocity > FAST ) this.game.physics.around( v, 8.5, this._visit );
		for ( let i = 0; i < SLOTS; i ++ ) {

			const p = this.passing[ i ];
			if ( p.e === null || p.seen === this._step ) continue;
			// it is behind us
			const { e, gap, rel } = p;
			p.e = null;
			if ( e.removed || e.dead || this._hurt > 0 ) continue;
			this.known[ this.n ++ % KNOWN ] = e.id;
			if ( gap < 0.05 ) continue; // that was no miss
			this._tell( 'nearmiss', Math.min( 1, 0.15 + 0.45 * ( 1 - gap / CLOSE ) + 0.4 * Math.min( 1, ( rel - REL ) / 36 ) ), e.x, e.z );

		}

	}

	/** One body near the car: is it alongside, and how close? */
	_look( e ) {

		const v = this._v;
		if ( e === v || e.dead ) return;
		const car = e.type === 'vehicle', rvx = v.vx - e.vx, rvz = v.vz - e.vz, r2 = rvx * rvx + rvz * rvz;
		if ( r2 < REL * REL || ( car && e.vx * e.vx + e.vz * e.vz < 4 ) ) return; // parked cars are scenery
		const dx = e.x - v.x, dz = e.z - v.z;
		const lx = Math.abs( dx * v.cos - dz * v.sin ), lz = Math.abs( dx * v.sin + dz * v.cos );
		const c = car ? Math.abs( v.cos * e.cos + v.sin * e.sin ) : 1, s = car ? Math.abs( v.sin * e.cos - v.cos * e.sin ) : 0;
		const ex = car ? e.hx * c + e.hz * s : e.radius, ez = car ? e.hx * s + e.hz * c : e.radius;
		const gap = lx - v.hx - ex;
		if ( lz > v.hz + ez || gap > CLOSE ) return;
		let free = null;
		for ( let i = 0; i < SLOTS; i ++ ) {

			const p = this.passing[ i ];
			if ( p.e === e ) { p.seen = this._step; if ( gap < p.gap ) p.gap = Math.max( 0, gap ); return; }
			if ( p.e === null ) free = p;

		}

		if ( free === null ) return;
		for ( let i = 0; i < KNOWN; i ++ ) if ( this.known[ i ] === e.id ) return;
		free.e = e; free.gap = Math.max( 0, gap ); free.rel = Math.sqrt( r2 ); free.seen = this._step;

	}

	_drift( v, dt ) {

		const angle = Math.abs( v.slipAngle );
		if ( v.velocity > 7 && v.drift > 0.2 && angle > 0.2 && angle < 1.5 ) {

			if ( this.held === 0 ) { this._sx = v.x; this._sz = v.z; this._angle = 0; }
			this.held += dt; this._angle += angle * dt; this._rest = 0.3;
			return;

		}

		if ( this.held === 0 || ( this._rest -= dt ) > 0 ) return; // a short grip between two slides belongs to the same drift
		const { held } = this, g = this.game, mean = this._angle / held;
		this.held = 0;
		const way = ( v.x - this._sx ) ** 2 + ( v.z - this._sz ) ** 2;
		if ( held < 1.1 || way < 100 || v.velocity < 3 ) return;
		// turning circles on one spot wears off
		const again = ( v.x - this._lastX ) ** 2 + ( v.z - this._lastZ ) ** 2 < 40 * 40 && g.time - this._lastT < 25;
		this._lastX = v.x; this._lastZ = v.z; this._lastT = g.time;
		this._tell( 'drift', Math.min( 1, ( held / 4.5 * 0.7 + mean * 0.45 ) ) * ( again ? 0.35 : 1 ), v.x, v.z );

	}

	/** Contact: no praise for whoever was hit, and none for anybody during a crash. */
	_touch( other, impulse ) {

		for ( const p of this.passing ) if ( p.e === other ) p.e = null;
		if ( other?.id !== undefined && other.type ) this.known[ this.n ++ % KNOWN ] = other.id;
		if ( impulse > 2 ) { this._hurt = 0.7; this.held = 0; }

	}

	_tell( kind, amount, x, z ) {

		const e = this._event;
		e.kind = kind; e.amount = amount; e.x = x; e.z = z;
		this.game.events.emit( 'player:style', e );

	}

}
