/** Rounds in reserve the player has at least when a hard mission or a new try begins. */
export const KIT = { pistol: 48, smg: 90, shotgun: 12 };
/** While a mission holds the trace and every gun is empty: seconds until the friends send rounds, and the least time between two deliveries. */
const RESUPPLY = 2.5, RESUPPLY_AGAIN = 20;

/**
 * One running mission or job: walks through a list of steps and owns everything that was created on the way. Whatever is
 * made through the methods below disappears in cleanup(), however the mission ends.
 *
 * Definition: { id, kind: 'story'|'courier'|'taxi', title: key, giver, reward, weapon: [ id, rounds ], fail: key of the
 *               giver's line, steps( run ) -> Step[], outro: [ [ who, key ], ... ] }
 * Step:       { text: key, vars?, enter?( run ), update?( run, dt ) -> true when done, exit?( run ),
 *               skip?( run ) puts the world into the state the next step expects (debug); returning false means that the
 *               step then finishes by itself }
 * Steps may be pushed to run.steps while the mission is running.
 */
export class MissionRun {

	constructor( host, def ) {

		this.host = host; this.game = host.game; this.def = def;
		this.places = host.places;
		/** Free storage of the mission script. */
		this.data = {};
		/** What checkpoint() stored when the last attempt got this far, or null for a run from the start. */
		this.resume = null;
		/** What the HUD reads: game.systems.missions.active. */
		this.view = { id: def.id, kind: def.kind, title: '', objective: '', target: null, timeLeft: null };
		this._target = { x: 0, z: 0 };
		this._spec = { x: 0, z: 0, radius: 2.5, color: '#ffd24a', kind: 'beam' };
		this._key = null; this._vars = undefined;
		this.time = null; this.onTimeout = null;
		this.ended = false; this.index = - 1; this.elapsed = 0;
		this._entities = []; this._points = []; this._pickups = []; this._markers = new Set(); this._offs = []; this._undo = [];
		this.trace = 0; this._dryT = 0; this._supplyT = 0;
		this.paid = 0;
		this.steps = [];

	}

	get step() { return this.steps[ this.index ] ?? null; }

	begin() { this.refreshText(); this.steps = this.def.steps( this ); this.next(); }

	/** Leaves the current step and enters the following one; the last one passes the mission. */
	next() {

		if ( this.ended ) return;
		this.step?.exit?.( this );
		this.index ++; this.elapsed = 0;
		const s = this.step;
		if ( ! s ) { this.host.finish( this, true ); return; }
		this.clearTarget();
		this.objective( s.text, typeof s.vars === 'function' ? s.vars( this ) : s.vars, true );
		s.enter?.( this );
		if ( ! this.ended && this.step === s ) this._announce();

	}

	/**
	 * Remembers how far the mission got: a failed one starts again from here with `resume` set to `state`.
	 * `at`: { x, z, heading? } where the player is put when they try again at once.
	 */
	checkpoint( state, at ) { this.host.remember( this, state, at ); }

	/** Things to pick up around a place: kinds of pickups.js. They stay for the usual minute. */
	supplies( x, z, kinds ) { kinds.forEach( ( kind, i ) => { const a = i / kinds.length * Math.PI * 2; this.game.systems.pickups.spawn( kind, x + Math.sin( a ) * 1.8, z + Math.cos( a ) * 1.8 ); } ); }

	/** Nobody is sent into a fight with empty guns: brings the reserves of the owned ones up to a fair minimum. */
	rearm() { const { combat } = this.game.systems; for ( const id of combat.owned ) if ( KIT[ id ] ) combat.refill?.( id, KIT[ id ] ); }

	fail( reason ) { if ( ! this.ended ) this.host.finish( this, false, reason ); }

	update( dt ) {

		this.elapsed += dt;
		if ( this.time !== null ) {

			this.time -= dt;
			if ( this.time <= 0 ) { this.time = 0; this.view.timeLeft = 0; const f = this.onTimeout; this.stopTimer(); if ( f ) f( this ); else this.fail( 'time' ); return; }
			this.view.timeLeft = this.time;

		}

		// the guards never stop coming here: without this, empty guns mean a sure arrest
		this._supplyT -= dt;
		this._dryT = this.trace > 0 && this.game.systems.combat.dry ? this._dryT + dt : 0;
		if ( this._dryT > RESUPPLY && this._supplyT <= 0 ) { this._supplyT = RESUPPLY_AGAIN; this.rearm(); this.toast( 'ms.ammo', undefined, 'good', 3 ); }

		if ( this.step.update?.( this, dt ) === true ) this.next();

	}

	// ---- objective -------------------------------------------------------------------------------------------

	objective( key, vars, quiet = false ) { this._key = key; this._vars = vars; this.refreshText(); if ( ! quiet ) this._announce(); }
	refreshText() { const { i18n } = this.game; this.view.title = i18n.t( this.def.title ); this.view.objective = this._key ? i18n.t( this._key, this._vars ) : ''; }
	_announce() { this.game.events.emit( 'mission:objective', { id: this.def.id, text: this.view.objective, target: this.view.target } ); }

	/** Points the HUD and a world marker at a place. opts: { kind: 'beam'|'ring'|'arrow', radius, color, y } */
	target( x, z, { kind = 'beam', radius = 2.5, color = '#ffd24a', y } = {} ) {

		const s = this._spec;
		s.kind = kind; s.radius = radius; s.color = color; s.y = y;
		this.view.target = this._target;
		this.moveTarget( x, z );

	}

	moveTarget( x, z ) { this._target.x = this._spec.x = x; this._target.z = this._spec.z = z; this.mark( 'mission:target', this._spec ); }
	clearTarget() { this.view.target = null; this.mark( 'mission:target', null ); }
	mark( key, spec ) { if ( spec ) this._markers.add( key ); else if ( ! this._markers.delete( key ) ) return; this.game.systems.effects.setMarker?.( key, spec ); }

	timer( seconds, onTimeout = null ) { this.time = seconds; this.onTimeout = onTimeout; this.view.timeLeft = seconds; }
	stopTimer() { this.time = null; this.onTimeout = null; this.view.timeLeft = null; }
	say( who, key, vars ) { this.host.say( who, key, vars ); }
	toast( key, vars, kind = 'info', seconds = 3 ) { this.game.events.emit( 'toast', { text: this.game.i18n.t( key, vars ), kind, seconds } ); }

	// ---- things that belong to the mission --------------------------------------------------------------------

	own( e ) { this._entities.push( e ); return e; }
	vehicle( id, pos, opts ) { const v = this.own( this.game.entities.spawnVehicle( id, pos, pos.heading ?? 0, { owner: 'mission', ...opts } ) ); this.game.physics.rebuildDynamic(); return v; }
	/**
	 * A vehicle left for the player: one that is already parked within reach, otherwise a new one in a free bay (cars) or
	 * on the pavement next to the point (scooters).
	 */
	ride( kind, id, at, reach, opts ) {

		let best = null, bd = reach * reach;
		for ( const v of this.game.entities.vehicles ) {

			if ( v.owner !== 'parked' || v.driver || v.destroyed || v.removed || v.def.kind !== kind || v.def.siren || v.def.taxi ) continue;
			const d = ( v.x - at.x ) ** 2 + ( v.z - at.z ) ** 2;
			if ( d < bd && v.health > v.def.health * 0.8 ) { bd = d; best = v; }

		}

		if ( ! best ) return this.vehicle( id, kind === 'scooter' ? this.places.pavement( at ) : this.places.bay( at.x, at.z, { max: 90 } ), opts );
		best.owner = 'mission'; best.locked = false;
		return this.own( best );

	}
	character( kind, pos, opts ) { const c = this.own( this.game.entities.spawnCharacter( kind, pos, pos.heading ?? 0, { faction: 'contact', ...opts } ) ); c.owner = 'mission'; return c; }

	/** Hostile guards from the combat side; an empty list when that module cannot do it. */
	guards( x, z, n, opts ) {

		let list;
		try { list = this.game.systems.enforcers.spawnGuards?.( x, z, n, { hostile: true, owner: 'mission', ...opts } ); } catch ( err ) { console.warn( '[missions] spawnGuards failed', err ); }
		if ( ! Array.isArray( list ) ) return [];
		for ( const c of list ) if ( c ) { c.owner = 'mission'; this.own( c ); }
		return list;

	}

	point( p ) { const id = this.game.systems.interactions.register( p ); this._points.push( id ); return id; }
	removePoint( id ) { this.game.systems.interactions.remove( id ); }
	pickup( kind, x, z, onCollect ) { const p = this.game.systems.pickups.spawn( kind, x, z, 1, { keep: true, onCollect } ); if ( p ) this._pickups.push( p ); return p; }
	on( event, fn ) { this._offs.push( this.game.events.on( event, fn ) ); }
	/** Runs `fn` during cleanup. */
	undo( fn ) { this._undo.push( fn ); }

	/** TRACE cannot fall below n until holdTrace( 0 ). */
	holdTrace( n ) {

		const { trace } = this.game.systems;
		this.trace = n;
		if ( trace.setMinimum ) trace.setMinimum( n );
		else if ( n > trace.level ) trace.setLevel( n ); else if ( n === 0 ) trace.clear();

	}

	pay( amount ) { this.paid += Math.round( amount ); this.game.systems.economy.add( amount, this.def.kind ); }

	/** Lets go of an entity without removing it: it vanishes once the player is far away. */
	release( e ) { const i = this._entities.indexOf( e ); if ( i >= 0 ) this._entities.splice( i, 1 ); this.host.leave( e ); }

	/** @param all true: also what the player is standing next to (new game) */
	cleanup( all = false ) {

		const { game } = this, pl = game.player;
		this.ended = true;
		for ( const f of this._offs ) f();
		for ( const id of this._points ) game.systems.interactions.remove( id );
		for ( const p of this._pickups ) game.systems.pickups.remove( p );
		for ( const k of this._markers ) game.systems.effects.setMarker?.( k, null );
		if ( this.trace ) this.holdTrace( 0 );
		for ( const f of this._undo ) f();
		for ( const e of this._entities ) {

			if ( e.removed ) continue;
			// a vehicle under or right beside the player stays until they walk away from it
			const near = e.type === 'vehicle' && ( e === pl.vehicle || ( e.x - pl.x ) ** 2 + ( e.z - pl.z ) ** 2 < 45 * 45 );
			if ( near && ! all ) this.host.leave( e ); else game.entities.remove( e );

		}

		this._offs.length = this._points.length = this._pickups.length = this._undo.length = this._entities.length = 0;
		this._markers.clear();
		this.view.target = null; this.view.timeLeft = null; this.time = null;

	}

}

/** Seat the player at once (debug skips). */
export function seat( run, v ) {

	const { player, camera } = run.game, c = player.character;
	if ( ! v || v.removed || v.destroyed || c.vehicle === v ) return;
	if ( v.driver && v.driver !== c ) v.driver.leaveVehicle();
	c.enterVehicle( v, 0 ); v.controller = null; camera.snap( v.heading );

}

/** Puts the player, with the vehicle if there is one, at a place (debug skips). */
export function warp( run, x, z ) {

	const { player, camera } = run.game, v = player.vehicle;
	if ( v ) { const l = run.game.world.city.nearestLane( x, z, { max: 200 } ); v.teleport( l.x, l.z, l.heading ); camera.snap( l.heading ); } else player.spawn( x, z, player.heading, 'teleport' );

}

export const near = ( p, t, r ) => ( p.x - t.x ) ** 2 + ( p.z - t.z ) ** 2 < r * r;

/** Shared step: raise the trace to at least `level`, done when it is back at 0. */
export const loseTrace = ( level ) => ( {
	text: 'ms.lose',
	enter( m ) {

		const { trace } = m.game.systems;
		if ( m.trace ) m.holdTrace( 0 );
		// without the pursuit module nothing would ever bring the level down again
		if ( ! trace.setMinimum ) trace.clear(); else if ( trace.level < level ) trace.setLevel( level );

	},
	update: ( m ) => m.game.systems.trace.level === 0,
	skip( m ) { m.game.systems.trace.clear(); }
} );
