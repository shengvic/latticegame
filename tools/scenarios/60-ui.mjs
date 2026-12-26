/** Every HUD, menu and map state in both languages (UI_SIZE=all: at six frame sizes); checks overflow, "undefined" and update cost. */
const SIZES = [ [ 800, 450 ], [ 1920, 1080 ], [ 480, 760 ] ];
/** Checked for overflow and overlap as well, without screenshots of the 3D view. */
const EXTREMES = [ [ 640, 360 ], [ 3440, 1440 ], [ 3840, 2160 ] ];
export const options = { width: 800, height: 450 };

export async function run( page, h ) {

	const g = ( fn, arg ) => page.evaluate( fn, arg );
	// The plain suite checks 800x450 only. UI_SIZE=0|1|2 picks one size, 3 the extremes, `all` everything (slow in software rendering).
	const pick = process.env.UI_SIZE ?? '0';
	const sizes = SIZES.filter( ( _, i ) => pick === 'all' || pick === String( i ) );
	const vis = ( sel ) => page.evaluate( ( q ) => { const e = document.querySelector( q ); if ( ! e ) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle( e ).visibility === 'visible'; }, sel );

	/** Visible text that leaves the frame, is cut by its own box or shows a broken value. */
	const audit = async ( name ) => {

		const bad = await g( () => {

			const out = [], W = innerWidth, H = innerHeight;
			for ( const e of document.querySelectorAll( '#ui *' ) ) {

				const own = [ ...e.childNodes ].some( ( n ) => n.nodeType === 3 && n.data.trim() );
				if ( ! own ) continue;
				const c = getComputedStyle( e );
				if ( c.visibility !== 'visible' || e.closest( '.delta' ) || e.closest( '.scroll' )?.scrollHeight > e.closest( '.scroll' )?.clientHeight + 1 ) continue;
				const range = document.createRange(); range.selectNodeContents( e );
				const r = range.getBoundingClientRect();
				if ( ! r.width ) continue;
				const label = `${ e.className || e.tagName } "${ e.textContent.slice( 0, 40 ) }"`;
				if ( r.left < - 1 || r.top < - 1 || r.right > W + 1 || r.bottom > H + 1 ) out.push( `outside the frame: ${ label } ${ [ r.left, r.top, r.right, r.bottom ].map( Math.round ) }` );
				if ( c.overflow !== 'visible' && ( e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2 ) ) out.push( `clipped: ${ label }` );
				if ( /undefined|NaN|\[object|null|^(menu|hud|set|ctl|map|hint|moment|pause)\.\w/.test( e.textContent ) ) out.push( `broken text: ${ label }` );

			}

			return out;

		} );
		h.assert( ! bad.length, `${ name }: ${ bad.join( '; ' ) }` );

	};
	const apart = async ( name, a, b ) => {

		const hit = await g( ( [ p, q ] ) => {

			for ( const x of document.querySelectorAll( p ) ) for ( const y of document.querySelectorAll( q ) ) {

				if ( getComputedStyle( x ).visibility === 'hidden' || getComputedStyle( y ).visibility === 'hidden' ) continue;
				const r = x.getBoundingClientRect(), s = y.getBoundingClientRect();
				if ( r.width && s.width && Math.min( r.right, s.right ) - Math.max( r.left, s.left ) > 2 && Math.min( r.bottom, s.bottom ) - Math.max( r.top, s.top ) > 2 ) return `${ x.className } over ${ y.className }`;

			}

			return null;

		}, [ a, b ] );
		h.assert( ! hit, `${ name }: ${ hit }` );

	};
	// the 3D frame is only drawn for screenshots: software rendering would dominate the run otherwise
	await g( () => { const r = window.__game.render, real = r.render; window.__draw = ( on ) => { r.render = on ? real : () => {}; }; window.__draw( false ); } );
	let plain = false;
	const snap = async ( name ) => { if ( plain ) { if ( /busy|title|map$/.test( name ) && ! /3840-en/.test( name ) ) await page.screenshot( { path: new URL( `../../shots/${ name }.png`, import.meta.url ).pathname, timeout: 300000 } ); return; } await g( () => window.__draw( true ) ); await h.shot( name ); await g( () => window.__draw( false ) ); };
	const settle = () => page.waitForTimeout( 700 );
	const paint = () => g( () => window.__game.variableUpdate( 0, 1 / 60 ) );

	// fakes on top of whatever state the real systems are in
	await g( () => {

		const game = window.__game, S = game.systems;
		const real = { trace: S.trace, combat: S.combat, missions: S.missions, abilities: S.abilities, audio: S.audio, enforcers: S.enforcers };
		const over = ( name, props ) => { S[ name ] = Object.create( real[ name ], Object.fromEntries( Object.entries( props ).map( ( [ k, v ] ) => [ k, { value: v, writable: true, configurable: true } ] ) ) ); };
		window.__ui = { over, restore() { Object.assign( S, real ); } };

	} );

	const drawn = async ( size, lang ) => {

		const tag = `ui-${ h.backend }-${ size[ 0 ] }-${ lang }`;
		await page.setViewportSize( { width: size[ 0 ], height: size[ 1 ] } );
		await g( ( l ) => { const game = window.__game; if ( game.state !== 'menu' ) game.quitToMenu(); game.i18n.setLanguage( l ); }, lang );
		await settle();

		// ---- title and pages
		await audit( `${ tag } title` );
		if ( lang === 'vi' ) await snap( `${ tag }-title` );
		for ( const p of [ 'settings', 'controls', 'credits' ] ) {

			await page.click( `#btn-${ p }` );
			await audit( `${ tag } ${ p }` );
			await snap( `${ tag }-${ p }` );
			await page.keyboard.press( 'Escape' );
			h.assert( await vis( '#btn-start' ), 'Esc returns to the title' );

		}

		// ---- on foot, noon, calm; the real systems with whatever they have
		await g( () => { window.__game.save.set( 'hints', [ 'move', 'vehicle', 'drive', 'map', 'weapon', 'trace', 'abilities' ] ); } );
		await h.debug( 'startNewGame', { hour: 12 } );
		await h.step( 0.3 ); await settle();
		await audit( `${ tag } calm` );
		await snap( `${ tag }-foot` );

		// ---- everything at once
		await g( ( en ) => {

			const game = window.__game, { over } = window.__ui, e = game.events, p = game.player, c = p.character;
			c.health = 24; c.armor = 60;
			over( 'trace', { level: 3, heat: 0.4, cooldown: { active: false, remaining: 0, total: 42 } } );
			over( 'combat', { weapon: 'smg', ammo: { clip: 17, clipSize: 30, reserve: 240 }, fixedUpdate() {}, update() {} } );
			over( 'abilities', { state: { dash: { cooldown: 1.4, max: 4 }, overclock: { energy: 0.6, active: true } }, fixedUpdate() {} } );
			over( 'missions', { active: { id: 'm1_last_order', title: en ? 'Last order of the day' : 'Đơn hàng cuối ngày', objective: en ? 'Deliver the second parcel to the marked door' : 'Giao kiện hàng thứ hai đến cánh cửa được đánh dấu', target: { x: p.x + 260, z: p.z + 190 }, timeLeft: 187 }, fixedUpdate() {}, update() {}, list: () => [ { id: 'a', title: 'Bám đuôi', x: p.x + 50, z: p.z + 30, state: 'available', kind: 'story' }, { id: 'b', title: '', x: p.x - 40, z: p.z, state: 'available', kind: 'courier' }, { id: 'c', state: 'available' }, null ] } );
			over( 'enforcers', { list: [ { type: 'character', x: p.x + 20, z: p.z - 30, faction: 'guard' }, { type: 'vehicle', x: p.x - 120, z: p.z + 60 }, { type: 'character', x: p.x - 25, z: p.z + 35, faction: 'weaver' }, { removed: true, x: 0, z: 0 } ], fixedUpdate() {}, update() {} } );
			game.systems.economy.add( 12500, 'test' );
			e.emit( 'prompt:set', { id: 't1', key: 'E', text: en ? 'Bowl of phở, full health, ₫60' : 'Bát phở, hồi đầy sức khỏe, ₫60' } );
			e.emit( 'prompt:set', { id: 't2', key: 'F', text: game.i18n.t( 'prompt.enter', { name: en ? 'Swift Scooter' : 'Xe ga Én' } ) } );
			e.emit( 'subtitle', { speaker: 'Dì Sáu', text: en ? 'Three more parcels before dark, Linh. And if the last one flickers, do not look inside it.' : 'Còn ba kiện nữa trước khi trời tối nghe Linh. Kiện cuối mà nhấp nháy thì đừng có nhìn vào trong.', seconds: 60 } );
			e.emit( 'toast', { text: en ? 'Glitch shard 4 / 20' : 'Mảnh nhiễu 4 / 20', kind: 'good', seconds: 60 } );
			e.emit( 'toast', { text: en ? 'Not enough cash for the scrub booth' : 'Không đủ tiền dùng Trạm Xóa Vết', kind: 'bad', seconds: 60 } );
			e.emit( 'toast', { text: en ? 'New contact on the map' : 'Có người liên lạc mới trên bản đồ', kind: 'info', seconds: 60 } );
			e.emit( 'save:written', { slot: 'slot1' } );

		}, lang === 'en' );
		await h.step( 1 ); await settle();
		await audit( `${ tag } busy` );
		await apart( `${ tag } busy`, '.objective, .prompt, .subtitle, .toast, .trace, .cash, .clock-row', '.vital, .gem, .patch, .district, .weapon' );
		await apart( `${ tag } busy`, '.objective', '.toast, .trace, .cash' );

		await snap( `${ tag }-busy` );
		h.assert( await vis( '.bar.b3.lit' ) && ! await vis( '.bar.b4.lit' ), 'three bars lit' );
		h.assert( await g( () => document.querySelector( '.cash' ).textContent === window.__game.i18n.money( window.__game.profile.cash ) ), 'cash counted up' );

		// ---- hint, aiming, damage and hits at night
		await g( () => {

			const game = window.__game, c = game.player.character, e = game.events;
			game.world.env.setTimeOfDay( 23 );
			window.__ui.over( 'trace', { level: 5, heat: 0, cooldown: { active: true, remaining: 21, total: 58 } } );
			game.save.set( 'hints', [] ); game.setSetting( 'hints', true );
			for ( const id of [ 't1', 't2' ] ) e.emit( 'prompt:clear', { id } );
			e.emit( 'subtitle', { speaker: '', text: '' } );
			e.emit( 'player:weapon', { id: 'smg' } );
			game.input.inject( { aim: true } );

		} );
		await h.step( 2.2 );
		await g( () => { const game = window.__game, c = game.player.character, e = game.events; e.emit( 'weapon:reload', { shooter: c, weapon: 'smg' } ); } );
		await h.step( 0.5 );
		await g( () => { const game = window.__game, c = game.player.character, e = game.events; e.emit( 'weapon:fire', { shooter: c, weapon: 'smg', from: { x: c.x, y: 1.4, z: c.z }, to: { x: c.x + 9, y: 1.2, z: c.z }, hit: { kind: 'character', entity: game.entities.characters.find( ( q ) => q !== c ) ?? c, x: c.x + 9, y: 1.2, z: c.z, nx: 0, ny: 0, nz: 1 } } ); e.emit( 'character:damage', { character: c, amount: 5, source: { x: c.x + 10, y: 0, z: c.z + 3 }, kind: 'bullet' } );
			for ( const a of document.getAnimations() ) if ( a.effect?.target?.closest?.( '.hit, .hurt' ) ) { a.pause(); a.currentTime = 60; } } );
		h.assert( await vis( '.cross i' ), 'crosshair while aiming' );
		h.assert( await vis( '.trace.cooling .trace-cool' ), 'cooldown label' );
		await audit( `${ tag } night` );
		h.assert( await vis( '.hint' ), 'a hint shows once nobody speaks' );
		await apart( `${ tag } night`, '.hint', '.objective, .prompt, .gem, .district, .toast, .cross i' );
		await snap( `${ tag }-night` );
		await g( () => { window.__game.input.inject( null ); for ( const a of document.getAnimations() ) if ( a.playState === 'paused' ) a.cancel(); } );

		// ---- driving
		await g( () => { window.__game.world.env.setTimeOfDay( 13 ); window.__ui.over( 'audio', { station: 'Sóng Vỉa Hè 88.8', update() {} } ); window.__game.events.emit( 'radio:change', { station: 'Sóng Vỉa Hè 88.8', title: 'Mưa trên mái tôn' } ); } );
		await h.debug( 'enterNearestVehicle' );
		await h.debug( 'setInput', { throttle: 1 } ); await h.step( 2 );
		await settle();
		h.assert( await vis( '.speed' ), 'speedometer' );
		await audit( `${ tag } drive` );
		await apart( `${ tag } drive`, '.drive, .weapon', '.vital, .gem, .prompt, .subtitle' );
		await snap( `${ tag }-drive` );
		await h.debug( 'setInput', null );

		// ---- pause and the big map
		await g( () => window.__game.pause() );
		await audit( `${ tag } pause` );
		await snap( `${ tag }-pause` );
		await page.click( '#btn-map' );
		await paint();
		h.assert( await vis( '.map-canvas' ) && ! await vis( '#btn-resume' ), 'the map replaces the pause menu' );
		await page.mouse.click( size[ 0 ] * 0.62, size[ 1 ] * 0.4 );
		await paint();
		h.assert( await g( () => window.__game.systems.bigmap.waypoint !== null ), 'click sets a waypoint' );
		await audit( `${ tag } map` );
		await apart( `${ tag } map`, '.map-side', '.map-help, .map-btn' );
		await snap( `${ tag }-map` );
		await page.mouse.click( size[ 0 ] * 0.62, size[ 1 ] * 0.4 );
		h.assert( await g( () => window.__game.systems.bigmap.waypoint === null ), 'a click on the waypoint clears it' );
		for ( let i = 0; i < 6; i ++ ) await page.mouse.wheel( 0, 300 );
		await paint(); await snap( `${ tag }-map-far` );
		await page.keyboard.press( 'Escape' );
		h.assert( await vis( '#btn-resume' ), 'Esc on the map returns to the pause menu' );
		await page.keyboard.press( 'Escape' );
		h.assert( await g( () => window.__game.state ) === 'playing', 'Esc resumes' );
		await page.keyboard.press( 'm' );
		h.assert( await g( () => window.__game.systems.bigmap.open && window.__game.state === 'paused' ), 'M opens the map and pauses' );
		await page.keyboard.press( 'm' );
		h.assert( await g( () => ! window.__game.systems.bigmap.open && window.__game.state === 'playing' ), 'M closes it' );

		// ---- moments
		await g( () => { const e = window.__game.events; e.emit( 'mission:end', { id: 'm1_last_order', result: 'pass' } ); window.__game.systems.economy.add( 1200, 'mission' ); } );
		await settle(); await audit( `${ tag } passed` );
		h.assert( ( await page.textContent( '.band-info' ) ).includes( '1.200' ), 'reward shown' );
		await snap( `${ tag }-passed` );
		await g( () => window.__game.events.emit( 'mission:end', { id: 'm1_last_order', result: 'fail', reason: 'time' } ) );
		await settle(); await audit( `${ tag } failed` ); await snap( `${ tag }-failed` );
		for ( const [ ev, n ] of [ [ 'player:wasted', 'wasted' ], [ 'player:caught', 'busted' ] ] ) {

			await g( ( q ) => window.__game.events.emit( q, { source: null } ), ev );
			await page.waitForTimeout( 1200 ); await audit( `${ tag } ${ n }` ); await snap( `${ tag }-${ n }` );
			await g( () => window.__game.events.emit( 'player:spawn', { x: 0, z: 0, heading: 0, reason: 'wasted' } ) );
			await page.waitForFunction( () => document.querySelector( '.moment' ).classList.contains( 'off' ), null, { timeout: 60000 } );

		}

		await g( () => window.__ui.restore() );

	};
	for ( const size of sizes ) for ( const lang of [ 'vi', 'en' ] ) await drawn( size, lang );

	// ---- the first minute: objective line, order of the hints, on a desktop frame and on both phone frames
	const newcomer = async ( size, lang ) => {

		const tag = `ui-${ h.backend }-new-${ size[ 0 ] }-${ lang }`, away = '.patch, .district, .toast, .trace, .cash, .clock-row, .prompt, .gem, .vital, .weapon';
		await page.setViewportSize( { width: size[ 0 ], height: size[ 1 ] } );
		await g( ( l ) => { const game = window.__game; if ( game.state !== 'menu' ) game.quitToMenu(); game.i18n.setLanguage( l ); game.save.set( 'hints', [] ); game.setSetting( 'hints', true ); }, lang );
		await h.debug( 'startNewGame', { hour: 12 } );
		// nothing to get into near the player, until a scooter is put there
		await g( () => { const { debug, player: p, entities: e } = window.__game; debug.setAmbient( 0 ); for ( const v of [ ...e.vehicles ] ) if ( Math.hypot( v.x - p.x, v.z - p.z ) < 25 ) e.remove( v ); } );
		/** Steps until `what` is true for the page; returns the hint on screen. */
		const wait = ( what, seconds ) => g( ( [ q, s ] ) => { const test = new Function( 'hint', 'said', 'return ' + q ), box = document.querySelector( '.hint' ); for ( let t = 0; t < s; t += 0.25 ) { const hint = box.matches( '.off, .waiting' ) ? null : document.querySelector( '.hint-text' ).textContent, said = ! document.querySelector( '.subtitle.off' ); if ( test( hint, said ) ) return hint ?? true; window.__game.debug.step( 0.25 ); } return null; }, [ what, seconds ] );
		const plainText = ( id ) => g( ( k ) => window.__game.i18n.t( 'hint.' + k ).replace( /[[\]]/g, '' ), id );
		const look = async ( name ) => {

			await settle(); await audit( `${ tag } ${ name }` );
			h.assert( await vis( '.objective' ) && await vis( '.objective .distance' ), `${ tag } ${ name }: the objective stands` );
			await apart( `${ tag } ${ name }`, '.objective', away + ', .hint, .subtitle' );
			await apart( `${ tag } ${ name }`, '.hint', away + ', .subtitle' );
			await snap( `${ tag }-${ name }` );

		};
		h.assert( await wait( 'said', 6 ), 'the contact calls' );
		h.assert( await g( () => document.querySelector( '.obj-text' ).textContent ) === ( lang === 'vi' ? 'Gặp Dì Sáu' : 'Meet Dì Sáu' ), 'the objective says whom to meet' );
		await look( 'call' );
		for ( const id of [ 'move', 'abilities', 'vehicle', 'trace' ] ) {

			if ( id === 'vehicle' ) { h.assert( await wait( 'hint', 9 ) === null, 'no word about vehicles without one' ); await g( () => { const { debug, player: p } = window.__game; debug.spawnVehicle( 'veh_scooter', p.x + 1.6, p.z, 0 ); } ); }
			if ( id === 'trace' ) await g( () => window.__game.systems.trace.report( { kind: 'kill' } ) );
			const text = await wait( 'hint', 14 );
			h.assert( text === await plainText( id ), `${ tag }: hint "${ id }" is next, not "${ text }"` );
			await look( id );
			if ( id === 'vehicle' ) await g( () => { const e = window.__game.entities; for ( const v of [ ...e.vehicles ] ) e.remove( v ); } );
			h.assert( await wait( '! hint', 14 ), `${ id } leaves by itself` );

		}

		h.assert( await g( () => [ 'move', 'abilities', 'vehicle', 'trace' ].every( ( id ) => window.__game.save.get( 'hints' ).includes( id ) ) ), 'the hints are remembered' );

	};
	for ( const size of [ [ 800, 450 ], [ 390, 844 ], [ 844, 390 ] ] ) for ( const lang of [ 'vi', 'en' ] ) await newcomer( size, lang );
	await page.setViewportSize( { width: 800, height: 450 } );
	plain = true;
	if ( pick === 'all' || pick === '3' ) for ( const size of EXTREMES ) for ( const lang of [ 'vi', 'en' ] ) await drawn( size, lang );
	plain = false;

	// ---- settings apply live, arrow keys and sliders
	await g( () => window.__game.quitToMenu() );
	await page.click( '#btn-settings' );
	const before = await g( () => window.__game.settings.musicVolume );
	await page.focus( '[data-key=musicVolume]' ); await page.keyboard.press( 'ArrowLeft' );
	h.assert( await g( () => window.__game.settings.musicVolume ) < before, 'arrow keys move a slider' );
	await page.focus( '[data-key=invertY]' ); await page.keyboard.press( 'Space' );
	h.assert( await g( () => window.__game.settings.invertY === true ), 'Space toggles once' );
	await page.click( '[data-key=language]' );
	h.assert( ( await page.textContent( '.page-title' ) ) === 'Thiết lập', 'the language switch redraws the page' );
	await page.keyboard.press( 'Escape' );

	// ---- every trace level, stub-like and broken data, and the cost of update()
	await h.debug( 'startNewGame', { hour: 17 } );
	for ( let i = 0; i <= 5; i ++ ) {

		await g( ( l ) => window.__ui.over( 'trace', { level: l, heat: 0.5, fixedUpdate() {}, update() {} } ), i );
		await h.step( 0.05 );
		h.assert( await page.locator( '.bar.lit' ).count() === i, `level ${ i } lights ${ i } bars` );

	}

	await g( () => { const { over } = window.__ui; over( 'trace', { level: undefined, heat: undefined, cooldown: undefined, fixedUpdate() {}, update() {} } ); over( 'combat', { weapon: undefined, ammo: undefined, fixedUpdate() {}, update() {} } ); over( 'abilities', { state: undefined, fixedUpdate() {} } ); over( 'missions', { active: {}, list: () => undefined, fixedUpdate() {}, update() {} } ); over( 'audio', { station: undefined, update() {} } ); over( 'enforcers', { list: [ undefined, null, {} ], count: undefined, fixedUpdate() {}, update() {} } );
		const { hud, minimap } = window.__game.systems; for ( let i = 0; i < 90; i ++ ) { hud.update( 1 / 60, 1 / 60 ); minimap.update( 1 / 60, 1 / 60 ); }
		const e = window.__game.events; e.emit( 'prompt:set', { id: 'hold', key: 'E', text: 'Giữ  35%', hold: 4, progress: 0.35 } ); e.emit( 'toast', {} ); e.emit( 'subtitle', {} ); e.emit( 'mission:end', { id: 'nope', result: 'fail', reason: 'E_INTERNAL' } ); e.emit( 'cash:change', { cash: undefined } ); e.emit( 'radio:change', {} ); for ( let i = 0; i < 30; i ++ ) hud.update( 1 / 60, 1 / 60 ); } );
	await audit( 'broken data' );
	h.assert( await g( () => [ ...document.querySelectorAll( '.prompt span' ) ].some( ( e ) => e.textContent === 'Giữ' ) ), 'hold progress is a bar, not text' );
	await g( () => window.__ui.restore() );
	// ---- the vendor's list (owned by the missions role, styled here), then save, confirm, continue
	await page.setViewportSize( { width: 800, height: 450 } );
	const vendor = await g( () => { const v = window.__game.world.city.poisOf( 'vendor' )[ 0 ]; return [ v.x, v.z, v.heading ]; } );
	await h.debug( 'startNewGame', { hour: 19 } );
	await h.debug( 'teleport', ...vendor ); await h.step( 0.5 );
	await h.debug( 'setInput', { interact: true } ); await h.step( 0.1 ); await h.debug( 'setInput', null );
	if ( await vis( '.lx-menu' ) ) {

		await h.step( 0.1 ); await audit( 'vendor list' );
		await apart( 'vendor list', '.lx-menu', '.hint, .prompt, .gem, .vital, .weapon, .minimap' );
		h.assert( await g( () => { const e = document.querySelector( '.hint' ); return ! e || getComputedStyle( e ).visibility === 'hidden' || getComputedStyle( e ).display === 'none'; } ), 'hints wait while a shop list is open' );
		await snap( `ui-${ h.backend }-shop` ); } else h.log( 'vendor list did not open' );
	await g( () => { window.__game.pause(); window.__game.quitToMenu(); } );
	h.assert( await vis( '#btn-continue' ), 'Continue is offered once a save exists' );
	await page.click( '#btn-start' );
	h.assert( await vis( '#btn-start-over' ), 'a new game over a save asks first' );
	await audit( 'overwrite question' );
	await page.keyboard.press( 'Escape' );
	await page.click( '#btn-continue' );
	h.assert( await g( () => window.__game.state ) === 'playing', 'Continue starts the saved game' );
	await h.debug( 'startNewGame', { hour: 19 } );
	await g( () => window.__game.resume() );
	h.assert( await g( () => window.__game.state ) === 'playing', 'playing while the cost is measured' );

	const cost = await g( () => {

		const game = window.__game, { hud, minimap } = game.systems, n = 300;
		const time = ( s, move ) => { const t0 = performance.now(); for ( let i = 0; i < n; i ++ ) { if ( move ) game.camera.yaw += 0.01; s.update( 1 / 60, 1 / 60 ); } return ( performance.now() - t0 ) / n; };
		return { hud: time( hud, false ), minimap: time( minimap, true ), minimapIdle: time( minimap, false ) };

	} );
	h.log( `update cost per frame, ms: ${ JSON.stringify( cost ) }` );
	h.assert( cost.hud < 0.5, `HUD update costs ${ cost.hud } ms` );

}
