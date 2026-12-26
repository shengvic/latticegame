/** Every mission still runs to its end when the optional methods of the other systems are missing; English texts; no unresolved keys. */
export const options = { quality: 'low', width: 480, height: 270 };

export async function run( page, h ) {

	const r = await page.evaluate( () => {

		const g = window.__game, s = g.systems, out = { runs: [], raw: [], removed: [] };
		for ( const [ sys, names ] of Object.entries( { effects: [ 'setMarker', 'glitchBurst', 'realityWave' ], enforcers: [ 'spawnGuards', 'clear' ], trace: [ 'setMinimum', 'addHeat', 'halveCooldown' ], combat: [ 'give', 'addAmmo', 'explode' ] } ) ) for ( const n of names ) if ( typeof s[ sys ][ n ] === 'function' ) { s[ sys ][ n ] = undefined; out.removed.push( `${ sys }.${ n }` ); }
		const check = ( t ) => { if ( typeof t === 'string' && ( /^[a-z]+\d*\.[a-z0-9.]+$/i.test( t ) || /\{\w+\}/.test( t ) ) ) out.raw.push( t ); };
		g.events.on( 'mission:objective', ( p ) => check( p.text ) );
		g.events.on( 'mission:start', ( p ) => check( p.title ) );
		g.events.on( 'subtitle', ( p ) => { check( p.text ); check( p.speaker ); } );
		g.events.on( 'toast', ( p ) => check( p.text ) );
		let end = null;
		g.events.on( 'mission:end', ( p ) => { end = p.id + ' ' + p.result; } );
		for ( const lang of [ 'en', 'vi' ] ) {

			g.setSetting( 'language', lang );
			g.debug.startNewGame( { hour: 12 } );
			for ( const id of s.missions.storyIds ) {

				g.debug.mission( id ); end = null;
				g.player.character.invulnerable = true;
				let t = 0;
				for ( ; t < 120 && ! end; t += 2 ) { g.debug.missionSkip(); g.debug.step( end ? 0 : 2 ); }
				out.runs.push( `${ lang } ${ end } ${ t }s` );

			}

		}

		out.pass = out.runs.filter( ( q ) => / pass /.test( q ) ).length;
		return out;

	} );
	h.log( JSON.stringify( r ) );
	h.assert( r.pass === 12, `12 of 12 runs pass: ${ r.runs }` );
	h.assert( r.raw.length === 0, `unresolved texts: ${ r.raw }` );

}
