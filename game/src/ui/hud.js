import { h, animate, num } from './dom.js';
import { formatMoney } from './i18n.js';
import { distanceText, missionTarget } from './map-common.js';
import { createMoments } from './hud-moments.js';
import { createHints } from './hud-hints.js';
import { hypot } from '../systems/enforcer-nav.js';

/** Fallbacks for the crosshair until combat reports its own spread (radians), and for the reload sweep (seconds). */
const SPREAD = { pistol: 0.012, smg: 0.035, shotgun: 0.085 };
const RELOAD = { pistol: 1.2, smg: 1.6, shotgun: 2.4 };
const LOW_HEALTH = 0.3;
const DASH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L20 12L13 21H9.500L14.5 14H10V10H14.500L9.5 3ZM2 10H7V14H2Z"/></svg>';
const CLOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M5 2H19V6L14 12L19 18V22H5V18L10 12L5 6ZM8 5L12 10L16 5ZM12 14L8 19H16Z"/></svg>';

/**
 * In-game HUD. Reads the other systems defensively, touches the DOM only when a shown value changes and allocates
 * nothing in update() while values stay the same. Layout and look are in ui.css.
 */
export function createHud( game ) {

	const t = ( k, v ) => game.i18n.t( k, v );
	const $ = {};           // named elements
	const last = {};        // last value written per slot
	const shown = {}, ratios = {}, flags = {}; // the same for show(), ratio() and flag(), apart so that no key has to be put together
	const prompts = new Map();
	const toasts = [], deltas = [], hurts = [], held = [];
	const s = { cash: 0, cashShown: 0, cashFrom: 0, cashT: 1, subtitle: 0, district: '', kick: 0, spread: - 1, reload: 0, reloadTotal: 1, look: 0, saved: 0, slow: 0, fps: 0, height: 720, stationTitle: '', strip: 0, stripLevel: - 1, style: 0, styleN: 0, mark: '', markAt: - 1, half: 0, due: 0, fresh: true, sinceA: 0, sinceB: 0, simB: 0, speedT: 0 };
	let root, moments, hints, labels = [];

	/** Writes text once per change. */
	const text = ( key, value ) => { if ( last[ key ] !== value ) { last[ key ] = value; $[ key ].textContent = value; } };
	/** The same for a value that changes often: keeps the text node instead of making a new one. */
	const digits = ( key, value ) => { const n = $[ key ].firstChild; if ( n === null ) $[ key ].textContent = value; else n.data = value; };
	/** Shows or hides an element once per change. */
	const show = ( key, on ) => { if ( shown[ key ] !== on ) { shown[ key ] = on; $[ key ].classList.toggle( 'off', ! on ); } };
	/** @returns {boolean} whether it changed */
	const flag = ( key, name, on ) => { const f = flags[ name ] ??= {}; if ( f[ key ] === on ) return false; f[ key ] = on; $[ key ].classList.toggle( name, on ); return true; };
	/** Writes a 0..1 CSS variable in steps of 1/200. */
	const ratio = ( key, value ) => { const v = Math.round( Math.min( 1, Math.max( 0, num( value ) ) ) * 200 ); if ( ratios[ key ] !== v ) { ratios[ key ] = v; $[ key ].style.setProperty( '--p', v / 200 ); } };

	function build() {

		const el = ( key, spec, props, ...kids ) => ( $[ key ] = h( spec, props, ...kids ) );
		const label = ( key, spec = 'span.lbl' ) => { const e = h( spec, { text: t( key ) } ); labels.push( [ e, key ] ); return e; };
		const cord = ( key, cls ) => el( key, `div.cord.${ cls }`, null, h( 'i' ) );

		const bars = h( 'div.bars' );
		for ( let i = 1; i <= 5; i ++ ) bars.append( el( 'bar' + i, `div.bar.b${ i }`, null, h( 'i' ) ) );

		root = $.root = h( 'div.hud', null,
			h( 'div.fray' ),
			h( 'div.hud-shade' ),
			h( 'div.hud-top', null,
				h( 'div.tl', null,
					el( 'minimap', 'div.patch' ),
					el( 'district', 'div.district' ),
					el( 'hint', 'div.hint.off' ) ),
				h( 'div.tc', null, el( 'objective', 'div.objective.off', null,
					el( 'objTitle', 'div.obj-title' ),
					el( 'objText', 'div.obj-text' ),
					h( 'div.obj-meta', null, el( 'timer', 'span.timer.off' ), el( 'distance', 'span.distance.off' ) ) ),
					el( 'strip', 'div.strip.off', null, el( 'stripHead', 'div.strip-head' ), el( 'stripText', 'div.strip-text' ) ) ),
				h( 'div.tr', null,
					el( 'trace', 'div.trace', null, h( 'div.trace-text', null, label( 'hud.trace', 'span.trace-label' ), el( 'cooldown', 'span.trace-cool.off' ) ), bars, el( 'coolbar', 'div.coolbar', null, h( 'i' ) ), el( 'why', 'div.trace-why.off' ) ),
					h( 'div.cash-row', null, el( 'deltas', 'div.deltas' ), el( 'cash', 'div.cash' ) ),
					h( 'div.clock-row', null, el( 'saved', 'span.saved.off', { text: t( 'hud.saved' ) } ), el( 'fps', 'span.fps.off' ), el( 'clock', 'span.clock' ) ),
					el( 'toasts', 'div.toasts', { role: 'status' } ) ) ),
			h( 'div.hud-bottom', null,
				h( 'div.bl', null,
					el( 'style', 'div.style.off', null, el( 'styleText', 'span' ), el( 'styleChain', 'b' ) ),
					h( 'div.abilities', null,
						el( 'dash', 'div.gem.dash', null, h( 'div.gem-face' ), h( 'span.gem-icon', { html: DASH_ICON } ), h( 'kbd', { text: 'Q' } ) ),
						el( 'over', 'div.gem.over', null, h( 'div.gem-face' ), h( 'span.gem-icon', { html: CLOCK_ICON } ), h( 'kbd', { text: 'C' } ) ) ),
					el( 'armorRow', 'div.vital.off', null, label( 'hud.armor' ), cord( 'armor', 'armor' ), el( 'armorNum', 'b' ) ),
					el( 'healthRow', 'div.vital', null, label( 'hud.health' ), cord( 'health', 'health' ), el( 'healthNum', 'b' ) ) ),
				h( 'div.bc', null, el( 'look', 'div.look.off', { text: t( 'hud.look' ) } ), el( 'prompts', 'div.prompts' ), el( 'subtitle', 'div.subtitle.off', null, el( 'subWho', 'span.who' ), el( 'subText', 'span' ) ) ),
				h( 'div.br', null,
					el( 'weapon', 'div.weapon', null, h( 'div.wpn-line', null, el( 'wpnName', 'span.wpn-name' ), el( 'wpnAmmo', 'span.wpn-ammo', null, el( 'clip', 'b' ), el( 'reserve', 'span' ) ) ), el( 'rounds', 'div.rounds', null, h( 'i' ) ) ),
					el( 'drive', 'div.drive.off', null,
						h( 'div.speed-line', null, el( 'speed', 'b.speed' ), label( 'hud.kmh', 'span.unit' ) ),
						cord( 'vehicle', 'vehicle' ),
						h( 'div.radio', null, h( 'kbd', { text: 'T' } ), el( 'radio', 'span.radio-name' ) ) ) ) ),
			el( 'cross', 'div.cross.off', null, h( 'i' ), h( 'i' ), h( 'i' ), h( 'i' ), h( 'b' ) ),
			el( 'hit', 'div.hit', null, h( 'i' ), h( 'i' ), h( 'i' ), h( 'i' ) ),
			el( 'hurts', 'div.hurts' ) );

		for ( let i = 0; i < 4; i ++ ) { const e = h( 'span.delta' ); $.deltas.append( e ); deltas.push( e ); }
		for ( let i = 0; i < 3; i ++ ) { const e = h( 'div.hurt', null, h( 'i' ) ); $.hurts.append( e ); hurts.push( { e, angle: 0, turn: NaN, left: 0 } ); }
		for ( let i = 0; i < 4; i ++ ) { const e = h( 'div.toast.off', null, h( 'i' ), h( 'span' ) ); $.toasts.append( e ); toasts.push( { e, left: 0, text: '' } ); }
		game.ui.prepend( root );
		moments = createMoments( game, root );
		hints = createHints( game, $.hint );

	}

	// ---- event driven parts ----------------------------------------------------------------------------------

	/** The two newest prompts, newest at the bottom, next to the eye line. */
	function showPrompts() {

		$.prompts.textContent = '';
		for ( const p of [ ...prompts.values() ].slice( - 2 ) ) $.prompts.append( p.row );

	}

	function setPrompt( { id, key, text: msg, progress = 0 } ) {

		if ( ! msg ) return;
		const caption = progress > 0 ? String( msg ).replace( /\s+\d+%$/, '' ) : String( msg ); // the bar shows how long E was held
		let p = prompts.get( id );
		if ( ! p || p.key !== key ) {

			prompts.delete( id );
			const row = h( 'div.prompt' ), label = h( 'span' ), bar = h( 'i' );
			if ( key ) for ( const k of String( key ).split( '|' ) ) row.append( h( 'kbd', { text: k } ) );
			row.append( label, bar );
			prompts.set( id, p = { key, row, label, bar, text: null, progress: 0 } );
			showPrompts();

		}

		if ( p.text !== caption ) p.label.textContent = p.text = caption;
		if ( p.progress !== progress ) { p.progress = progress; p.bar.style.setProperty( '--p', num( progress ) ); }

	}

	function toast( p ) {

		const { text: msg, kind = 'info', seconds = 3.2 } = p;
		if ( ! msg ) return;
		// what comes in under a full-screen moment waits until that has gone
		if ( moments.visible ) { if ( held.length < 4 ) held.push( p ); return; }
		// repeats refresh the visible one; otherwise take a free slot or the one closest to expiry
		let slot = toasts.find( ( q ) => q.left > 0 && q.text === String( msg ) );
		const again = !! slot;
		if ( ! slot ) slot = toasts.reduce( ( a, b ) => ( b.left < a.left ? b : a ) );
		slot.left = Math.max( 1.2, num( seconds, 3.2 ) ); slot.text = String( msg );
		slot.e.className = `toast ${ kind === 'good' || kind === 'bad' ? kind : 'info' }`;
		slot.e.lastChild.textContent = slot.text;
		if ( ! again ) $.toasts.append( slot.e ); // newest last
		animate( slot.e, again ? [ { transform: 'scale(1.04)' }, { transform: 'none' } ] : [ { opacity: 0, transform: 'translateX(2rem)' }, { opacity: 1, transform: 'none' } ], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' } );

	}

	function subtitle( { speaker = '', text: msg = '', seconds } ) {

		s.subtitle = msg ? num( seconds, 0 ) || Math.max( 2.4, String( msg ).length * 0.065 ) : 0;
		text( 'subWho', speaker ?? '' );
		text( 'subText', String( msg ?? '' ) );
		show( 'subtitle', s.subtitle > 0 );

	}

	function cashDelta( { cash, delta } ) {

		s.cashFrom = s.cashShown; s.cash = num( cash, s.cash ); s.cashT = 0;
		if ( ! num( delta ) ) return;
		const e = deltas.shift(); deltas.push( e );
		e.textContent = ( delta > 0 ? '+' : '' ) + formatMoney( delta );
		e.className = delta > 0 ? 'delta up' : 'delta down';
		animate( e, [ { opacity: 0, transform: 'translateY(0)' }, { opacity: 1, transform: 'translateY(0)', offset: 0.12 }, { opacity: 1, transform: 'translateY(0)', offset: 0.7 }, { opacity: 0, transform: 'translateY(-.8rem)' } ], { duration: 1900, easing: 'ease-out' } );

	}

	/** `kind`: '' a hit, 'head', or 'kill'. */
	function hitMarker( kind ) {

		// the blow that kills arrives as two events in one step: the stronger mark stays
		if ( kind === '' && s.mark === 'kill' && s.markAt === game.time ) return;
		s.mark = kind; s.markAt = game.time;
		const kill = kind === 'kill';
		$.hit.className = kill ? 'hit kill' : kind === 'head' ? 'hit head' : 'hit';
		animate( $.hit, [ { opacity: 1, transform: `scale(${ kill ? 1.5 : 1.25 })` }, { opacity: 1, transform: 'scale(1)', offset: 0.35 }, { opacity: 0, transform: 'scale(1)' } ], { duration: kill ? 460 : 260 } );

	}

	/** Short arc towards the attacker; screen up is the camera direction. */
	function hurt( source, amount ) {

		const p = game.player, sx = source?.x, sz = source?.z;
		if ( ! Number.isFinite( sx ) || ! Number.isFinite( sz ) || hypot( sx - p.x, sz - p.z ) < 0.2 ) return;
		const angle = Math.atan2( sx - p.x, sz - p.z );
		// the same attacker again refreshes his arc instead of taking a second one
		let i = hurts.findIndex( ( q ) => q.left > 0 && Math.abs( Math.atan2( Math.sin( q.angle - angle ), Math.cos( q.angle - angle ) ) ) < 0.3 );
		if ( i < 0 ) i = 0;
		const a = hurts[ i ]; hurts.splice( i, 1 ); hurts.push( a );
		a.angle = angle; a.turn = NaN; a.left = 1.1;
		turnHurts( 0 );
		a.e.classList.toggle( 'hard', num( amount ) >= 9 );
		animate( a.e, [ { opacity: 1 }, { opacity: 0.9, offset: 0.5 }, { opacity: 0 } ], { duration: 1100 } );

	}

	/** The arcs keep pointing at the attacker while the view turns. */
	function turnHurts( dt ) {

		for ( let i = 0; i < hurts.length; i ++ ) {

			const a = hurts[ i ];
			if ( a.left <= 0 ) continue;
			a.left -= dt;
			const turn = Math.round( ( game.camera.yaw - a.angle ) * 100 );
			if ( turn !== a.turn ) { a.turn = turn; a.e.style.transform = `rotate(${ turn / 100 }rad)`; }

		}

	}

	/** A line under the objective: the pursuit steps up, or is over. */
	function strip( head, line, good, level = 0 ) {

		text( 'stripHead', head ); text( 'stripText', line );
		flag( 'strip', 'good', good );
		if ( s.stripLevel !== level ) { s.stripLevel = level; $.strip.style.setProperty( '--k', good ? 'var(--teal)' : LEVEL_COLOR[ level ] ); }
		s.strip = 3.2; show( 'strip', true );
		animate( $.strip, [ { opacity: 0, transform: 'scaleX(.4)' }, { opacity: 1, transform: 'none' } ], { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' } );

	}

	/** Style: a word and the length of the chain next to the ability it feeds. */
	function style( st ) {

		if ( ! st || st.n === s.styleN ) return;
		s.styleN = st.n;
		if ( st.n === 0 ) return;
		text( 'styleText', t( 'style.' + st.kind ) );
		text( 'styleChain', st.chain > 1 ? `×${ st.chain }` : '' );
		s.style = 1.8; show( 'style', true );
		animate( $.style, [ { opacity: 0, transform: 'translateX(-1.4rem)' }, { opacity: 1, transform: 'none' } ], { duration: 180, easing: 'cubic-bezier(.2,.8,.3,1)' } );
		pop( 'over' );

	}

	const pop = ( key ) => animate( $[ key ], POP, POP_TIME );

	const DISTRICTS = [ 'downtown', 'oldquarter', 'residential', 'lakeside', 'harbor', 'void' ];
	function district( id, fallback, entered ) {

		s.district = id;
		const i = DISTRICTS.includes( id ) ? game.world.city.districtInfo( id ) : null;
		text( 'district', i?.[ game.settings.language ] ?? i?.vi ?? fallback ?? '' );
		if ( entered ) animate( $.district, [ { transform: 'scale(1.5)', color: '#ffd24a', letterSpacing: '.12em', opacity: 0 }, { transform: 'scale(1.5)', color: '#ffd24a', letterSpacing: '0em', opacity: 1, offset: 0.12 }, { transform: 'scale(1.5)', color: '#ffd24a', letterSpacing: '0em', opacity: 1, offset: 0.8 }, { transform: 'none', color: '#f4efe6', letterSpacing: '0em', opacity: 1 } ], { duration: 3200, easing: 'ease-out' } );

	}

	function relabel() {

		for ( const [ e, key ] of labels ) e.textContent = t( key );
		last.state = last.why = undefined; $.saved.textContent = t( 'hud.saved' ); $.look.textContent = t( 'hud.look' );
		last.weaponId = last.radioKey = last.distKey = undefined;
		if ( s.district ) district( s.district, '', false );
		hints.refresh();

	}

	// ---- per frame -------------------------------------------------------------------------------------------

	function vitals( c ) {

		const max = num( c.maxHealth, 100 ) || 100, hp = Math.max( 0, num( c.health ) ), armor = Math.max( 0, num( c.armor ) );
		ratio( 'health', hp / max );
		ratio( 'armor', armor / 100 );
		const n = Math.ceil( hp ), a = Math.ceil( armor );
		if ( last.hp !== n ) { last.hp = n; $.healthNum.textContent = n; }
		if ( last.ar !== a ) { last.ar = a; $.armorNum.textContent = a; }
		show( 'armorRow', a > 0 );
		flag( 'healthRow', 'low', hp > 0 && hp / max <= LOW_HEALTH );

		const st = game.systems.abilities?.state, d = st?.dash, o = st?.overclock;
		const cd = num( d?.cooldown ), ready = cd <= 0.01;
		ratio( 'dash', 1 - cd / ( num( d?.max, 4 ) || 4 ) );
		if ( flag( 'dash', 'ready', ready ) && ready ) pop( 'dash' );
		const energy = num( o?.energy, 1 );
		ratio( 'over', energy );
		if ( flag( 'over', 'ready', energy >= 0.25 ) && energy >= 0.25 ) pop( 'over' );
		flag( 'over', 'active', o?.active === true );
		flag( 'over', 'full', energy >= 0.995 );
		style( st?.style );
		// without post-processing the picture itself does not show how close it is
		flag( 'root', 'low', hp > 0 && hp / max <= LOW_HEALTH && game.systems.postfx?.active !== true );

	}

	function trace() {

		const tr = game.systems.trace, level = Math.min( 5, Math.max( 0, Math.floor( num( tr?.level ) ) ) ), heat = num( tr?.heat );
		if ( last.level !== level ) {

			const up = level > ( last.level ?? 0 );
			last.level = level;
			for ( let i = 1; i <= 5; i ++ ) flag( 'bar' + i, 'lit', i <= level );
			if ( up ) animate( $[ 'bar' + level ], [ { transform: 'scaleY(1.5)' }, { transform: 'none' } ], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)' } );

		}

		for ( let i = 1; i <= 5; i ++ ) ratio( BAR[ i ], i <= level ? 1 : i === level + 1 ? heat : 0 );
		flag( 'trace', 'idle', level === 0 && heat < 0.01 );
		const c = tr?.cooldown, cool = level > 0 && c?.active === true;
		flag( 'trace', 'cooling', cool );
		// what they know right now, and what brought it this far
		const state = level === 0 ? '' : cool ? 'hud.cooldown' : tr.seen === true ? 'hud.seen' : 'hud.searched', why = level === 0 ? '' : tr.reason ?? '';
		if ( last.state !== state ) { last.state = state; $.cooldown.textContent = state ? t( state ) : ''; show( 'cooldown', state !== '' ); flag( 'trace', 'seen', state === 'hud.seen' ); }
		if ( last.why !== why ) { last.why = why; const known = why !== '' && game.i18n.has( 'why.' + why ); if ( known ) $.why.textContent = t( 'why.' + why ); show( 'why', known ); }
		if ( cool ) ratio( 'coolbar', num( c.remaining ) / ( num( c.total, 1 ) || 1 ) );

	}

	function cash( dt ) {

		const live = num( game.systems.economy?.cash, num( game.profile.cash ) );
		if ( live !== s.cash ) { s.cashFrom = s.cashShown; s.cash = live; s.cashT = 0; }
		if ( s.cashT < 1 ) { s.cashT = Math.min( 1, s.cashT + dt / 0.7 ); const k = 1 - Math.pow( 1 - s.cashT, 3 ); s.cashShown = s.cashT === 1 ? s.cash : Math.round( s.cashFrom + ( s.cash - s.cashFrom ) * k ); }
		if ( last.cashN !== s.cashShown ) { last.cashN = s.cashShown; $.cash.textContent = formatMoney( s.cashShown ); flag( 'cash', 'debt', s.cashShown < 0 ); }

	}

	function clock() {

		const m = Math.floor( num( game.world.env.hour ) * 60 );
		if ( m !== last.minute ) { last.minute = m; digits( 'clock', game.world.env.clock() ); }

	}

	function objective( dt ) {

		// free: the way to the next contact, once the band of the last mission has gone
		const m = game.systems.missions, a = m?.active ?? ( moments.visible ? null : m?.next ) ?? null;
		show( 'objective', !! a );
		if ( ! a ) { last.objective = last.mission = undefined; return; }
		if ( last.mission !== a.title ) { last.mission = a.title; $.objTitle.textContent = a.title ? t( String( a.title ) ) : ''; }
		if ( last.objective !== a.objective ) {

			last.objective = a.objective;
			$.objText.textContent = a.objective ? t( String( a.objective ) ) : '';
			animate( $.objText, [ { opacity: 0, transform: 'translateY(-.5rem)' }, { opacity: 1, transform: 'none' } ], { duration: 320 } );

		}

		const timed = Number.isFinite( a.timeLeft );
		show( 'timer', timed );
		if ( timed ) {

			const left = Math.max( 0, a.timeLeft ), tenths = left < 10, key = tenths ? Math.floor( left * 10 ) - 1000 : Math.ceil( left );
			if ( last.timerKey !== key ) {

				last.timerKey = key;
				const sec = Math.ceil( left );
				$.timer.textContent = tenths ? ( Math.floor( left * 10 ) / 10 ).toFixed( 1 ).replace( '.', game.settings.language === 'vi' ? ',' : '.' ) : `${ Math.floor( sec / 60 ) }:${ String( sec % 60 ).padStart( 2, '0' ) }`;

			}

			flag( 'timer', 'urgent', left < 15 );

		}

		const target = missionTarget( game );
		show( 'distance', !! target );
		if ( target ) {

			const d = Math.round( hypot( target.x - game.player.x, target.z - game.player.z ) / 10 );
			if ( last.distKey !== d ) { last.distKey = d; digits( 'distance', distanceText( game, d * 10 ) ); }

		}

	}

	function weapon( dt, v ) {

		const c = game.systems.combat, id = c?.weapon || 'fists', ammo = c?.ammo ?? null;
		if ( last.weaponId !== id ) {

			last.weaponId = id;
			$.wpnName.textContent = game.i18n.has( 'hud.weapon.' + id ) ? t( 'hud.weapon.' + id ) : id;
			if ( s.reload > 0 ) s.reload = 0;

		}

		show( 'wpnAmmo', !! ammo ); show( 'rounds', !! ammo );
		// driving with empty hands: the speedometer is enough
		show( 'weapon', ! v || !! ammo );
		if ( ammo ) {

			const clip = num( ammo.clip ), size = num( ammo.clipSize, clip ), reserve = num( ammo.reserve );
			if ( last.clip !== clip || last.size !== size ) {

				last.clip = clip; last.size = size; $.clip.textContent = clip;
				$.rounds.style.setProperty( '--n', Math.max( 1, size ) ); $.rounds.style.setProperty( '--c', clip );

			}

			if ( last.reserve !== reserve ) { last.reserve = reserve; $.reserve.textContent = ' / ' + reserve; }
			flag( 'weapon', 'empty', clip === 0 );

		}

		if ( s.reload > 0 ) s.reload -= dt;
		flag( 'rounds', 'reloading', s.reload > 0 );
		if ( s.reload > 0 ) ratio( 'rounds', 1 - s.reload / s.reloadTotal );

	}

	function driving( v, dt ) {

		show( 'drive', !! v );
		if ( ! v ) return;
		// ten times a second is as fast as anybody reads digits
		if ( ( s.speedT -= dt ) <= 0 ) {

			s.speedT = 0.1;
			const kmh = Math.round( num( v.velocity ) * 3.6 );
			if ( last.kmh !== kmh ) { last.kmh = kmh; digits( 'speed', kmh ); }

		}

		const hp = num( v.health, 100 ) / ( num( v.maxHealth ) || num( v.def?.health ) || Math.max( 100, num( v.health, 100 ) ) );
		ratio( 'vehicle', hp );
		flag( 'vehicle', 'low', hp < 0.35 );
		let st = game.systems.audio?.station ?? null;
		if ( st && typeof st === 'object' ) st = st.station ?? st.title ?? null;
		if ( last.radioKey !== st || last.radioTitle !== s.stationTitle ) {

			last.radioKey = st; last.radioTitle = s.stationTitle;
			$.radio.textContent = st ? ( s.stationTitle && s.stationTitle !== st ? `${ st } · ${ s.stationTitle }` : st ) : t( 'hud.radioOff' );

		}

	}

	function crosshair( dt, c ) {

		const id = last.weaponId, armed = id !== 'fists', on = armed && ! c.dead && ( ( c.aiming === true && ! c.vehicle ) || game.systems.combat?.hipFire === true );
		show( 'cross', on );
		s.kick = Math.max( 0, s.kick - dt * 5 );
		if ( ! on ) return;
		const combat = game.systems.combat, own = combat?.spread;
		const base = typeof own === 'number' && own > 0 ? own : ( SPREAD[ id ] ?? 0.02 ) * ( 1 + Math.min( 1, num( c.moveSpeed ) / 3 ) * 0.6 + s.kick * 0.9 ) * ( combat?.hipFire === true ? 1.9 : 1 );
		const px = Math.round( Math.max( 4, Math.tan( base ) / Math.tan( game.render.camera.fov * Math.PI / 360 ) * s.height / 2 ) );
		if ( px !== s.spread ) { s.spread = px; $.cross.style.setProperty( '--gap', px + 'px' ); }

	}

	/** Browsers may refuse the pointer lock after Esc; tell the player how to get the view back. */
	function lookHint( dt ) {

		const i = game.input;
		s.look = ! i.locked && ! i.lockRefused && ! i.dragging && ! game.manual ? s.look + dt : 0;
		show( 'look', s.look > 1 );

	}

	/** The shop list (systems/interaction-menu.js) sits where a hint would reach on small frames. */
	let shop = null;
	function shopOpen() {

		if ( ! shop?.isConnected ) shop = game.ui.querySelector( '.lx-menu' );
		return shop !== null && shop.style.display === 'block';

	}

	function timers( dt ) {

		if ( s.subtitle > 0 && ( s.subtitle -= dt ) <= 0 ) show( 'subtitle', false );
		// messages wait while a full-screen moment covers them
		if ( ! moments.busy ) for ( let i = 0; i < toasts.length; i ++ ) { const q = toasts[ i ]; if ( q.left > 0 && ( q.left -= dt ) <= 0 ) q.e.classList.add( 'off' ); }
		if ( s.strip > 0 && ( s.strip -= dt ) <= 0 ) show( 'strip', false );
		if ( s.style > 0 && ( s.style -= dt ) <= 0 ) show( 'style', false );
		if ( s.saved > 0 ) { s.saved -= dt; show( 'saved', s.saved > 0 ); }
		const fps = game.settings.showFps === true;
		show( 'fps', fps );
		if ( fps && ( s.fps -= dt ) <= 0 ) { s.fps = 0.5; $.fps.textContent = `${ Math.round( num( game.fps ) ) } fps`; }

	}

	function clearTransient() {

		prompts.clear(); showPrompts();
		s.subtitle = 0; show( 'subtitle', false );
		held.length = 0;
		for ( const q of toasts ) { q.left = 0; q.e.classList.add( 'off' ); }
		s.reload = 0; s.kick = 0;
		s.strip = s.style = 0; show( 'strip', false ); show( 'style', false );
		for ( const a of hurts ) a.left = 0;

	}

	return {

		/** Hides the whole HUD (cutscenes, screenshots). */
		setVisible( on ) { root.style.visibility = on ? '' : 'hidden'; },
		/** Mount points for the other UI modules. */
		slots: $,

		init() {

			build();
			s.height = window.innerHeight;
			new ResizeObserver( () => { s.height = root.clientHeight || window.innerHeight; } ).observe( root );
			const on = ( name, fn ) => game.events.on( name, fn );
			const mine = ( c ) => c && c === game.player.character;

			on( 'prompt:set', ( p ) => p && setPrompt( p ) );
			on( 'prompt:clear', ( { id } ) => { if ( prompts.delete( id ) ) showPrompts(); } );
			on( 'toast', ( p ) => p && toast( p ) );
			on( 'subtitle', ( p ) => p && subtitle( p ) );
			on( 'cash:change', cashDelta );
			on( 'district:enter', ( { district: d, name } ) => district( d, name, true ) );
			on( 'radio:change', ( p ) => { s.stationTitle = typeof p?.title === 'string' ? p.title : ''; if ( game.state === 'playing' && game.player.vehicle ) animate( $.radio, [ { opacity: 0, transform: 'translateX(1rem)' }, { opacity: 1, transform: 'none' } ], { duration: 260 } ); } );
			on( 'save:written', ( p ) => { if ( p?.slot !== 'settings' ) s.saved = 1.8; } );
			on( 'trace:change', ( { level, previous, escaped } ) => {

				if ( game.state !== 'playing' ) return;
				if ( level > previous ) strip( t( 'strip.level', { n: level } ), t( 'strip.level' + level ), false, level );
				else if ( level === 0 && escaped ) strip( t( 'strip.escaped' ), t( 'strip.escapedText' ), true );

			} );
			on( 'weapon:fire', ( { shooter, hit, pellet, head } ) => {

				if ( ! mine( shooter ) ) return;
				if ( ! pellet ) s.kick = Math.min( 1.6, s.kick + 0.55 );
				if ( hit?.kind === 'character' || hit?.kind === 'vehicle' ) hitMarker( hit.entity?.dead === true ? 'kill' : head ? 'head' : '' );

			} );
			on( 'weapon:reload', ( { shooter, weapon: id, seconds } ) => { if ( mine( shooter ) ) s.reload = s.reloadTotal = num( seconds, 0 ) || RELOAD[ id ] || 1.5; } );
			on( 'character:die', ( { character, source } ) => { if ( mine( source ) && ! mine( character ) ) hitMarker( 'kill' ); } );
			on( 'character:damage', ( { character, source, amount } ) => { if ( mine( character ) ) hurt( source, amount ); } );
			on( 'vehicle:enter', ( { character } ) => { if ( mine( character ) && prompts.delete( 'vehicle' ) ) showPrompts(); } );
			on( 'player:spawn', () => { prompts.clear(); showPrompts(); } );
			on( 'state:change', ( { to } ) => root.classList.toggle( 'shown', to === 'playing' ) );
			on( 'settings:change', ( { key } ) => { if ( key === 'language' ) relabel(); } );

		},

		update( dt, rawDt = dt ) {

			const c = game.player?.character;
			if ( ! c || game.state !== 'playing' ) return;
			const v = c.vehicle;
			// what has to follow the view does so in every frame; the rest is read in two halves that take turns, about 30 times a second each
			crosshair( rawDt, c );
			turnHurts( rawDt );
			s.sinceA += rawDt; s.sinceB += rawDt; s.simB += dt;
			if ( ( s.due += rawDt ) < 1 / 64 && ! s.fresh ) return;
			s.due = 0; s.half ^= 1;
			const slow = rawDt > 1 / 40 || s.fresh; // few frames, or the first one of a game: both at once
			s.fresh = false;
			if ( slow || s.half === 0 ) {

				const since = s.sinceA;
				s.sinceA = 0;
				vitals( c ); trace(); clock(); lookHint( since ); timers( since );
				moments.update( since );
				if ( held.length && ! moments.visible ) for ( const p of held.splice( 0 ) ) toast( p );
				hints.update( since, s.subtitle > 0 || moments.busy || shopOpen() );

			}

			if ( slow || s.half === 1 ) {

				const since = s.sinceB, sim = s.simB;
				s.sinceB = s.simB = 0;
				cash( since ); objective(); weapon( sim, v ); driving( v, since );

			}

		},

		reset() {

			if ( ! root ) return;
			clearTransient();
			s.cash = s.cashShown = num( game.profile.cash ); s.cashT = 1;
			// nothing of the last game: the first update writes everything anew, both halves
			for ( const key in last ) last[ key ] = undefined;
			s.fresh = true; s.speedT = 0;
			moments.reset(); hints.reset();

		},
		dispose() { root?.remove(); }

	};

}

const POP = [ { transform: 'scale(1.35)' }, { transform: 'none' } ], POP_TIME = { duration: 260, easing: 'cubic-bezier(.2,.8,.3,1)' };
const LEVEL_COLOR = [ '#27d9c8', '#27d9c8', '#55bbe6', '#9d93f0', '#e06bc4', '#ff3d8b' ];
const BAR = [ '', 'bar1', 'bar2', 'bar3', 'bar4', 'bar5' ];
