import { h, animate, num } from './dom.js';
import { formatMoney } from './i18n.js';

/** Threads of the full-screen moments, as percentages of the height. */
const ROWS = [ 5, 11, 18, 25, 31, 69, 75, 82, 89, 95 ]; // the middle belongs to the words

/**
 * Full-screen moments: signal lost, detained, and the band for a finished mission. Wasted / busted stay until the
 * player respawns; the mission band leaves by itself. Nothing here blocks input.
 */
export function createMoments( game, parent ) {

	const t = ( k ) => game.i18n.t( k );
	const down = h( 'div.moment.off' ), threads = h( 'div.threads' );
	const title = h( 'h1' ), sub = h( 'p' );
	for ( const y of ROWS ) { const l = h( 'i' ), r = h( 'i.r' ); l.style.top = r.style.top = y + '%'; threads.append( l, r ); }
	down.append( threads, h( 'div.moment-text', null, title, sub ) );
	const band = h( 'div.band.off' ), kicker = h( 'div.band-kicker' ), name = h( 'div.band-name' ), info = h( 'div.band-info' );
	band.append( kicker, name, info );
	parent.append( down, band );

	const s = { down: null, downLeft: 0, band: 0, result: null, mission: '', missionTitle: '', gain: 0, gainAge: 9, since: 9 };

	/** Hides after a fade. A timer, because animation events are late when frames are; the filled animation is dropped with it. */
	function later( hide, ms ) { setTimeout( () => { hide(); for ( const e of [ down, band ] ) if ( e.classList.contains( 'off' ) ) for ( const a of e.getAnimations?.() ?? [] ) a.cancel(); }, ms ); }

	function showDown( kind ) {

		for ( const a of down.getAnimations?.() ?? [] ) a.cancel();

		s.down = kind; s.downLeft = 9;
		s.band = 0; band.classList.add( 'off' );
		down.className = `moment ${ kind }`;
		parent.classList.add( 'downed' ); parent.classList.remove( 'covered' );
		title.textContent = t( `moment.${ kind }` ); sub.textContent = t( `moment.${ kind }Sub` );
		const kids = threads.children;
		for ( let i = 0; i < kids.length; i ++ ) {

			const right = i % 2, delay = ( ( i * 37 ) % 11 ) * 28;
			// wasted: threads stretched over the screen snap back to the rims; busted: they close in and cross
			const frames = kind === 'wasted' ? [ { transform: 'scaleX(1)', opacity: 1 }, { transform: 'scaleX(1.02)', opacity: 1, offset: 0.35 }, { transform: `scaleX(${ 0.12 + ( ( i * 53 ) % 17 ) / 60 })`, opacity: 1 } ] : [ { transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1 } ];
			animate( kids[ i ], frames, { duration: kind === 'wasted' ? 620 : 460, delay: delay + right * 40, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'both' } );

		}

		animate( title, [ { opacity: 0, transform: 'scaleY(.05)' }, { opacity: 1, transform: 'none' } ], { duration: 260, delay: 220, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' } );
		animate( sub, [ { opacity: 0 }, { opacity: 1 } ], { duration: 400, delay: 620, fill: 'backwards' } );
		animate( down, [ { opacity: 0 }, { opacity: 1 } ], { duration: 260 } );

	}

	function hideDown() {

		if ( ! s.down ) return;
		s.down = null;
		parent.classList.remove( 'downed' );
		animate( down, [ { opacity: 1 }, { opacity: 0 } ], { duration: 450, fill: 'forwards' } );
		later( () => { if ( ! s.down ) down.className = 'moment off'; }, 450 );

	}

	function reasonText( reason ) {

		if ( ! reason ) return '';
		const r = String( reason );
		if ( game.i18n.has( 'fail.' + r ) ) return t( 'fail.' + r );
		if ( game.i18n.has( r ) ) return t( r );
		return /\s/.test( r ) ? r : ''; // an internal code nobody translated is not shown

	}

	function reward( amount ) { info.textContent = `+${ formatMoney( amount ) }`; info.className = 'band-info reward'; }

	function showBand( { id, title: given, result, reason, text: why, reward: paid } ) {

		const pass = result === 'pass';
		for ( const a of band.getAnimations?.() ?? [] ) a.cancel();
		s.result = result; s.since = 0;
		const known = given || ( s.mission === id || ! id ? s.missionTitle : '' ) || lookup( id );
		band.className = `band ${ pass ? 'pass' : 'fail' }`;
		kicker.textContent = t( pass ? 'moment.passed' : 'moment.failed' );
		name.textContent = known ? t( known ) : '';
		info.textContent = pass ? '' : why || reasonText( reason ); info.className = 'band-info';
		if ( pass ) { if ( num( paid ) > 0 ) { reward( paid ); s.since = 9; } else if ( s.gainAge < 0.6 && s.gain > 0 ) reward( s.gain ); }
		s.band = s.down ? 0 : 4.6;
		if ( s.down ) { band.classList.add( 'off' ); return; } // the bigger moment already tells the story
		parent.classList.add( 'covered' );
		animate( band, [ { opacity: 0, transform: 'scaleX(.3)' }, { opacity: 1, transform: 'none' } ], { duration: 340, easing: 'cubic-bezier(.2,.8,.3,1)' } );

	}

	function lookup( id ) {

		try { return game.systems.missions?.list?.()?.find( ( m ) => m.id === id )?.title ?? ''; } catch { return ''; }

	}

	const on = ( n, fn ) => game.events.on( n, fn );
	on( 'player:wasted', () => showDown( 'wasted' ) );
	on( 'player:caught', () => showDown( 'busted' ) );
	on( 'player:spawn', hideDown );
	on( 'mission:end', ( p ) => p && showBand( p ) );
	on( 'mission:start', () => { s.band = 0; parent.classList.remove( 'covered' ); band.classList.add( 'off' ); } );
	// the reward arrives as a cash change just before or just after 'mission:end'
	on( 'cash:change', ( { delta } ) => {

		if ( ! ( delta > 0 ) ) return;
		s.gain = s.gainAge < 0.05 ? s.gain + delta : delta; s.gainAge = 0;
		if ( s.band > 0 && s.result === 'pass' && s.since < 0.6 ) reward( s.gain );

	} );

	return {

		/** True while something big covers the screen. */
		get busy() { return s.band > 0 || s.down !== null; },
		/** The same, until the last of it has faded out. */
		get visible() { return s.band > 0 || s.down !== null || ! band.classList.contains( 'off' ) || ! down.classList.contains( 'off' ); },
		update( dt ) {

			s.gainAge += dt; s.since += dt;
			const a = game.systems.missions?.active;
			if ( a ) { s.mission = a.id; s.missionTitle = a.title ?? ''; }
			if ( s.down && ( s.downLeft -= dt ) <= 0 ) hideDown();
			if ( s.band > 0 && ( s.band -= dt ) <= 0 ) {

				parent.classList.remove( 'covered' );
				animate( band, [ { opacity: 1 }, { opacity: 0 } ], { duration: 400, fill: 'forwards' } );
				later( () => { if ( s.band <= 0 ) band.classList.add( 'off' ); }, 400 );

			}

		},
		reset() { s.down = null; s.band = 0; s.mission = s.missionTitle = ''; s.gainAge = s.since = 9; parent.classList.remove( 'downed', 'covered' ); down.className = 'moment off'; band.className = 'band off'; }

	};

}
