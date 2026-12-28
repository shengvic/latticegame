/**
 * What crosses the parts of the game, end to end and with the real senders (nothing here emits an event by hand):
 *   1. the weave in the world follows TRACE, the stretch follows Overclock, and both go back;
 *   2. at TRACE 4 a seam opens, the effects draw it there, and a Weaver stands at that spot when it is open;
 *   3. a near miss noticed by the driving detector feeds Overclock and the HUD says so.
 * Every part starts from a new game. ACCEPT_ONLY=weave,seam,style runs some of them.
 */
export const options = { quality: 'low' };

const ONLY = ( process.env.ACCEPT_ONLY ?? 'weave,seam,style' ).split( ',' );

/** Runs in the page: plays `seconds` in slices and keeps the player alive; `each` may end it early by returning true. */
const PLAY = `( seconds, each ) => { const g = window.__game, d = g.debug; for ( let t = 0; t < seconds; t += 0.25 ) { if ( g.player.character ) g.player.character.health = 1000; d.step( 0.25 ); if ( each && each( t + 0.25 ) ) return true; } return false; }`;

async function weave( page, h ) {

	await h.debug( 'startNewGame', { hour: 21 } );
	const r = await page.evaluate( async ( PLAY ) => {

		const g = window.__game, d = g.debug, play = eval( PLAY );
		const { U } = await import( new URL( 'src/world/tsl/common.js', document.baseURI ).href );
		const out = { has: !! ( U.weave && U.stretch ), weave: {}, stretch: {} };
		if ( ! out.has ) return out;
		play( 2 ); out.weave.calm = U.weave.value;
		d.setTrace( 2 ); play( 6 ); out.weave.two = U.weave.value; out.level2 = g.systems.trace.level;
		d.setTrace( 5 ); play( 6 ); out.weave.five = U.weave.value; out.level5 = g.systems.trace.level;
		d.setTrace( 0 ); play( 14 ); out.weave.after = U.weave.value; out.level0 = g.systems.trace.level;

		const A = g.systems.abilities;
		out.stretch.calm = U.stretch.value;
		A.state.overclock.energy = 1;
		d.setInput( { overclock: true } ); d.step( 1 / 60 ); d.setInput( {} );
		out.active = A.state.overclock.active; out.scale = g.timeScale;
		d.step( 1.2 ); out.stretch.on = U.stretch.value;
		d.setInput( { overclock: true } ); d.step( 1 / 60 ); d.setInput( {} );
		out.ended = ! A.state.overclock.active; out.scaleAfter = g.timeScale;
		d.step( 2.5 ); out.stretch.after = U.stretch.value;
		return out;

	}, PLAY );
	h.log( 'weave', JSON.stringify( r ) );
	h.assert( r.has, 'U.weave and U.stretch exist' );
	h.assert( r.level2 === 2 && r.level5 === 5 && r.level0 === 0, `TRACE went 2, 5, 0 (was ${ r.level2 }, ${ r.level5 }, ${ r.level0 })` );
	h.assert( r.weave.calm < 0.02, `no weave without TRACE (${ r.weave.calm })` );
	h.assert( r.weave.two > 0.25 && r.weave.two < 0.5, `weave at TRACE 2 is about 0.4 (${ r.weave.two })` );
	h.assert( r.weave.five > 0.8, `weave at TRACE 5 is nearly full (${ r.weave.five })` );
	h.assert( r.weave.after < 0.06, `weave fades when TRACE is over (${ r.weave.after })` );
	h.assert( r.stretch.calm === 0, `no stretch at normal speed (${ r.stretch.calm })` );
	h.assert( r.active && r.scale < 0.5, `Overclock slows time (active ${ r.active }, scale ${ r.scale })` );
	h.assert( r.stretch.on > 0.9, `stretch follows Overclock (${ r.stretch.on })` );
	h.assert( r.ended && r.scaleAfter === 1 && r.stretch.after === 0, `stretch goes back (ended ${ r.ended }, scale ${ r.scaleAfter }, stretch ${ r.stretch.after })` );

}

async function seam( page, h ) {

	await h.debug( 'startNewGame', { hour: 21 } );
	const r = await page.evaluate( ( PLAY ) => {

		const g = window.__game, d = g.debug, play = eval( PLAY ), fx = g.systems.effects;
		const out = { seams: [], waited: 0, drawn: null, weaver: null, shut: null };
		const off = g.events.on( 'seam:open', ( e ) => {

			// the effects heard it before this listener or will in this very emit: looked at after the step
			out.seams.push( { x: e.x, y: e.y, z: e.z, seconds: e.seconds, kind: e.kind, at: g.time, away: Math.hypot( e.x - g.player.x, e.z - g.player.z ) } );

		} );
		const lost = []; g.events.on( 'player:caught', () => lost.push( 'caught' ) ); g.events.on( 'player:wasted', () => lost.push( 'wasted' ) );
		// the level is held like a mission holds it; the guards come to where the alarm was raised, and a Weaver needs a player who was seen
		g.systems.trace.setMinimum( 4 );
		play( 120, ( t ) => { out.waited = t; return out.seams.length > 0 || lost.length > 0; } );
		off();
		out.lost = lost; out.level = g.systems.trace.level; out.units = g.systems.enforcers.units?.length ?? - 1;
		const s = out.seams[ 0 ];
		if ( ! s ) { g.systems.trace.setMinimum( 0 ); return out; }
		const live = fx.seams?.live ?? [];
		let best = 99; for ( const q of live ) if ( q.on ) best = Math.min( best, Math.hypot( q.x - s.x, q.z - s.z ) );
		out.drawn = { count: fx.seams?.count ?? - 1, nearest: best, meshInScene: !! fx.seams?.mesh?.parent, visible: fx.seams?.mesh?.visible !== false };
		// when it is fully open the Weaver is there
		const end = s.at + s.seconds + 0.35;
		while ( g.time < end ) { g.player.character.health = 1000; d.step( 0.05 ); }
		let near = 99, n = 0;
		for ( const c of g.entities.characters ) if ( c.faction === 'weaver' && ! c.dead && ! c.removed ) { n ++; near = Math.min( near, Math.hypot( c.x - s.x, c.z - s.z ) ); }
		out.weaver = { n, nearest: near, playerAway: Math.hypot( s.x - g.player.x, s.z - g.player.z ) };
		// and it closes again
		g.systems.trace.setMinimum( 0 ); d.setTrace( 0 ); play( 8 );
		out.shut = fx.seams?.count ?? - 1;
		return out;

	}, PLAY );
	h.log( 'seam', JSON.stringify( r ) );
	h.assert( r.seams.length > 0, `a seam opened within ${ r.waited } s at TRACE 4 (level ${ r.level }, ${ r.units } units, player ${ r.lost?.join( ' ' ) || 'fine' })` );
	const s = r.seams[ 0 ];
	h.assert( s.kind === 'weaver' && s.seconds > 0.3 && s.seconds < 4, `the event says what comes and when (${ s.kind }, ${ s.seconds } s)` );
	h.assert( s.away > 8 && s.away < 45, `it opens at a fair distance from the player (${ s.away.toFixed( 1 ) } m)` );
	h.assert( r.drawn.meshInScene && r.drawn.visible && r.drawn.count >= 1 && r.drawn.nearest < 0.5, `the effects draw a seam at that spot (${ JSON.stringify( r.drawn ) })` );
	h.assert( r.weaver.n >= 1 && r.weaver.nearest < 5, `a Weaver stands where the seam opened (${ JSON.stringify( r.weaver ) })` );
	h.assert( r.shut === 0, `no seam stays open after the chase (${ r.shut })` );

}

async function style( page, h ) {

	await h.debug( 'startNewGame', { hour: 10 } );
	const r = await page.evaluate( () => {

		const g = window.__game, d = g.debug, city = g.world.city, p = g.player, A = g.systems.abilities;
		const l = city.nearestLane( 76, 330, { heading: Math.PI } );
		d.teleport( l.x, l.z, l.heading ); d.spawnVehicle( 'veh_hatch', l.x, l.z, l.heading ); d.enterNearestVehicle( 5 );
		const v = p.vehicle, pt = { x: 0, z: 0, heading: 0 }, input = { throttle: 0, brake: 0, steer: 0 };
		const out = { vehicle: v?.def.id ?? null, deeds: [], tries: 0, hud: null, n: 0 };
		if ( ! v ) return out;
		v.damage = () => {};
		let lane = l.lane, s = l.s, energyBefore = 0;
		const drive = () => {

			city.sampleLane( lane, s, pt );
			while ( Math.hypot( pt.x - v.x, pt.z - v.z ) < 9 ) { s += 1; if ( s > lane.length ) { s = 0; lane = city.lane( lane.next[ 0 ] ); } city.sampleLane( lane, s, pt ); }
			const a = Math.atan2( pt.x - v.x, pt.z - v.z ) - v.heading, e = Math.atan2( Math.sin( a ), Math.cos( a ) );
			const want = Math.abs( e ) > 0.25 || lane.kind === 'connector' ? 9 : 19;
			input.throttle = v.speed < want ? 1 : 0; input.brake = v.speed > want + 3 ? 1 : 0; input.steer = Math.max( - 1, Math.min( 1, - e * 2.2 ) );
			d.setInput( null ); p.inputEnabled = true; d.setInput( input );
			p.character.health = 1000;

		};
		g.events.on( 'player:style', ( e ) => out.deeds.push( { kind: e.kind, amount: e.amount, x: e.x, z: e.z, at: g.time, gain: A.state.overclock.energy - energyBefore, told: A.state.style.gain, n: A.state.style.n } ) );
		const one = () => { energyBefore = A.state.overclock.energy; drive(); d.step( 1 / 60 ); };
		for ( let k = 0; k < 240; k ++ ) one(); // up to speed
		// somebody stands a little beside the car's path, again and again until one pass is clean
		while ( out.deeds.length === 0 && out.tries < 8 ) {

			out.tries ++;
			A.state.overclock.energy = 0.3;
			const ahead = 55, side = v.hx + 0.3 + 0.55, sign = out.tries % 2 ? 1 : - 1;
			const fx = Math.sin( v.heading ), fz = Math.cos( v.heading );
			const x = v.x + fx * ahead + fz * side * sign, z = v.z + fz * ahead - fx * side * sign;
			if ( g.physics.isFree( x, z, 0.4 ) && Math.abs( v.speed ) > 14 ) d.spawnCharacter( 'char_ped_office', x, z, 0 );
			for ( let k = 0; k < 300 && out.deeds.length === 0; k ++ ) one();

		}

		d.setInput( null );
		d.step( 3 / 60 ); // the HUD reads its two halves in turn: both must have had theirs after the deed
		out.n = A.state.style.n; out.speed = v.speed;
		return out;

	} );
	await h.debug( 'frames', 3 );
	r.hud = await page.evaluate( () => { const el = document.querySelector( '.style' ); return el ? { off: el.classList.contains( 'off' ), text: el.textContent } : null; } );
	h.log( 'style', JSON.stringify( r ) );
	h.assert( r.vehicle === 'veh_hatch', 'the player sits in the hatchback' );
	h.assert( r.deeds.length > 0, `the detector noticed a deed within ${ r.tries } passes` );
	const e = r.deeds[ 0 ];
	h.assert( [ 'nearmiss', 'drift', 'air' ].includes( e.kind ) && e.amount > 0 && e.amount <= 1, `the event names a known deed (${ e.kind }, ${ e.amount })` );
	h.assert( e.n >= 1 && e.told > 0.03 && e.gain > e.told * 0.9, `Overclock got the energy in the same step (gain ${ e.gain }, told ${ e.told })` );
	h.assert( r.hud && ! r.hud.off && r.hud.text.length > 2, `the HUD names the deed (${ JSON.stringify( r.hud ) })` );

}

export async function run( page, h ) {

	if ( ONLY.includes( 'weave' ) ) await weave( page, h );
	if ( ONLY.includes( 'seam' ) ) await seam( page, h );
	if ( ONLY.includes( 'style' ) ) await style( page, h );

}
