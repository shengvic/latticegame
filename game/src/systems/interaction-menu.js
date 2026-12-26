const KEYS = [ 'weapon1', 'weapon2', 'weapon3', 'weapon4' ];
const CSS = `
.lx-menu{position:absolute;left:50%;bottom:23%;transform:translateX(-50%);min-width:min(340px,86vw);padding:10px 12px 9px;background:#120c1ce6;border-top:3px solid #27d9c8;color:#f4efe6;font-size:15px;line-height:1.25;pointer-events:none;display:none;font-variant-numeric:tabular-nums;z-index:5}
.lx-menu b{display:block;font-size:13px;letter-spacing:.06em;color:#27d9c8;margin:0 0 7px}
.lx-menu div{display:flex;gap:10px;align-items:baseline;padding:5px 8px;border-left:3px solid transparent}
.lx-menu div.lx-sel{background:#f4efe61c;border-left-color:#ffb347}
.lx-menu div.lx-dim{opacity:.5}
.lx-menu i{font-style:normal;color:#ffb347;min-width:1em}
.lx-menu span{flex:1}
.lx-menu em{font-style:normal;font-weight:700;color:#ffd24a}
.lx-menu small{display:block;margin-top:7px;font-size:12px;opacity:.72}`;

/**
 * Small list for places that sell several things. Keys 1-4 buy a row at once, the wheel (d-pad) moves the selection and
 * E buys it; the last row, or walking away, closes the list. While it is open it swallows those keys.
 *
 * open( { x, z, radius, where: 'foot' | 'vehicle', title(), rows() } ), rows() -> [ { label, price, off?, act() } ]
 */
export function createInteractionMenu( game ) {

	let root = null, menu = null, rows = [], sel = 0;
	const eat = ( a ) => { if ( ! game.input.pressed( a ) ) return false; game.input.consume?.( a ); return true; };

	function draw() {

		if ( ! root || ! menu ) return;
		root.textContent = '';
		const add = ( tag, text, parent = root ) => { const e = document.createElement( tag ); e.textContent = text; parent.append( e ); return e; };
		add( 'b', menu.title() );
		rows.forEach( ( r, i ) => {

			const line = add( 'div', '' );
			line.className = `${ i === sel ? 'lx-sel' : '' } ${ r.off ? 'lx-dim' : '' }`;
			add( 'i', r.act ? String( i + 1 ) : '·', line ); add( 'span', r.label, line );
			if ( r.price ) add( 'em', r.price, line );

		} );
		add( 'small', game.i18n.t( 'menu.shop.hint' ) );

	}

	function refresh() { rows = menu.rows(); rows.push( { label: game.i18n.t( 'menu.shop.close' ) } ); sel = Math.min( sel, rows.length - 1 ); draw(); }
	function pick( i ) { const r = rows[ i ]; if ( ! r ) return; if ( ! r.act ) { api.close(); return; } sel = i; r.act(); if ( menu ) refresh(); }

	const api = {

		get isOpen() { return menu !== null; },
		/** Rows on display, for tests. */
		get rows() { return rows; },
		pick,
		open( m ) { menu = m; sel = 0; refresh(); root.style.display = 'block'; game.events.emit( 'sfx', { id: 'sfx_ui_open' } ); },
		close() { menu = null; rows = []; if ( root ) root.style.display = 'none'; },

		init() {

			const style = document.createElement( 'style' );
			style.textContent = CSS;
			root = document.createElement( 'div' );
			root.className = 'lx-menu';
			root.append( style );
			document.head.append( style );
			game.ui.append( root );
			game.events.on( 'settings:change', ( { key } ) => { if ( menu && key === 'language' ) refresh(); } );
			game.events.on( 'state:change', ( { to } ) => { if ( menu ) root.style.display = to === 'playing' ? 'block' : 'none'; } );

		},

		fixedUpdate() {

			const p = game.player, r = menu.radius * 1.25;
			const inside = ( p.x - menu.x ) ** 2 + ( p.z - menu.z ) ** 2 < r * r;
			if ( ! inside || ! p.character || p.character.dead || p.mode !== ( menu.where === 'vehicle' ? 'driving' : 'foot' ) ) { api.close(); return; }
			if ( eat( 'weaponNext' ) ) { sel = ( sel + 1 ) % rows.length; draw(); }
			if ( eat( 'weaponPrev' ) ) { sel = ( sel + rows.length - 1 ) % rows.length; draw(); }
			for ( let i = 0; i < KEYS.length; i ++ ) if ( eat( KEYS[ i ] ) && rows[ i ]?.act ) { pick( i ); return; }
			if ( eat( 'interact' ) ) pick( sel );

		},
		update() {},
		dispose() { root?.remove(); }

	};
	return api;

}
