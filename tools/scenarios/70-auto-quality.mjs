/** Automatic quality with injected frame times: start guess, stepping down and up, no thrashing, manual choice. */
export async function run( page, h ) {

	const r = await page.evaluate( async () => {

		const { AutoQuality, guessPreset, LADDER } = await import( './src/core/auto-quality.js' );
		const out = {};
		const machine = ( renderer, more ) => guessPreset( { renderer, width: 1536, height: 864, dpr: 1.25, cores: 8, ...more } );
		out.guess = {
			swift: machine( 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)' ), uhd: machine( 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' ),
			iris: machine( 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' ), arc: machine( 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics)' ), rtx: machine( 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11)' ),
			apple: guessPreset( { vendor: 'apple', architecture: 'metal-3', width: 1512, height: 982, dpr: 2, cores: 8 } ), phone: machine( 'Adreno (TM) 660', { mobile: true, dpr: 3, width: 390, height: 800 } ),
			uhd4k: machine( 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics)', { width: 3840, height: 2160 } ), unknown: guessPreset( {} )
		};

		/** Plays `seconds` of a machine whose frame time depends on the level. */
		const sim = ( q, seconds, msOf ) => { const end = q.t + seconds * 1000; while ( q.t < end ) { const ms = msOf( q.level, q.t ); q.frame( Math.max( 1, ms ), Math.min( ms, 4 ) ); } };
		const make = ( start ) => { const calls = [], q = new AutoQuality( ( p, s ) => calls.push( `${ p }@${ s }` ) ); q.enabled = true; q.begin( start ); q.calls = calls; return q; };
		const vsync = ( ms ) => Math.ceil( ms / 16.67 - 0.02 ) * 16.67;

		// a GPU that needs 9 ms per ladder step: level 1 fits 60 fps, 2 and above do not
		const cost = [ 9, 13, 19, 27, 36, 47, 60, 80, 100 ];
		let q = make( 'high' );
		sim( q, 40, ( l ) => vsync( cost[ l ] ) );
		out.weak = { settled: q.level, seconds: q.log.at( - 1 ).t / 1000, steps: q.log.length, first: q.log[ 0 ].t };
		sim( q, 1800, ( l ) => vsync( cost[ l ] ) );
		out.weakLong = { changes: q.log.length, level: q.level };

		// a strong one started low climbs slowly and stays on top
		q = make( 'medium' );
		sim( q, 20, () => 16.67 ); out.climbEarly = q.level;
		sim( q, 300, () => 16.67 ); out.climb = { level: q.level, changes: q.log.length };

		// single hitches and one bad second change nothing
		q = make( 'high' );
		sim( q, 60, ( l, t ) => ( t % 4000 < 20 ? 180 : 16.67 + ( t > 20000 && t < 21000 ? 30 : 0 ) ) );
		out.hitches = q.log.filter( ( e ) => e.to < e.from ).length;

		// 30 Hz display: nothing helps, so the level comes back and stays
		q = make( 'high' );
		sim( q, 600, () => 33.3 );
		out.capped = { level: q.level, changes: q.log.length, top: LADDER.findIndex( ( [ p, s ] ) => p === 'high' && s === 1 ) };

		// hopeless: goes to the bottom once and stays there
		q = make( 'medium' );
		sim( q, 600, () => 120 );
		out.hopeless = { level: q.level, changes: q.log.length };

		// a noisy machine right at the limit must not swing
		q = make( 'medium' );
		let seed = 7; const rnd = () => ( seed = seed * 16807 % 2147483647 ) / 2147483647;
		sim( q, 1800, ( l ) => ( l <= 3 ? 16.67 : 20 + l ) + ( rnd() < 0.15 ? 12 : 0 ) );
		out.noisy = { changes: q.log.length };

		// busy CPU: skip the resolution steps
		q = make( 'high' );
		for ( let k = 0; k < 400 && ! q.log.length; k ++ ) q.frame( 30, 27 );
		out.cpu = q.calls[ 0 ];
		q.enabled = false; const n = q.log.length; for ( let k = 0; k < 2000; k ++ ) q.frame( 80 ); out.off = q.log.length - n;
		return out;

	} );
	h.log( JSON.stringify( r ) );
	const g = r.guess;
	h.assert( g.swift === 'low' && g.uhd === 'low' && g.phone === 'low' && g.iris === 'medium' && g.arc === 'high' && g.rtx === 'high' && g.apple === 'high' && g.uhd4k === 'low' && g.unknown === 'medium', 'starting presets' );
	h.assert( r.weak.settled === 1 && r.weak.seconds < 40 && r.weak.first < 6000, 'a weak GPU settles on the level it can hold' );
	h.assert( r.weakLong.changes <= r.weak.steps + 6 && r.weakLong.level <= 2, 'few retries in half an hour' );
	h.assert( r.climbEarly === 4 && r.climb.level === 8 && r.climb.changes === 4, 'climbs slowly' );
	h.assert( r.hitches === 0, 'hitches are ignored' );
	h.assert( r.capped.level === r.capped.top && r.capped.changes <= 5, 'a capped display keeps the quality' );
	h.assert( r.hopeless.level === 0 && r.hopeless.changes <= 2, 'far too slow: lowest level, no moves' );
	h.assert( r.noisy.changes <= 8, 'no swinging at the limit' );
	h.assert( r.cpu === 'medium@1' && r.off === 0, 'CPU bound, disabled' );

	// wired into the game: manual choice from the URL is off, 'auto' switches it on, a preset switches it off again
	await h.debug( 'startNewGame', { hour: 12 } );
	const w = await page.evaluate( async () => {

		const G = window.__game, a = G.render.auto, out = { start: a.enabled }, wait = () => G.debug.frames( 2 );
		G.setQuality( 'auto' ); out.on = a.enabled; out.stored = G.settings.quality;
		a.begin( 'medium' ); G.applyQuality( 'medium' ); await wait();
		const dpr = () => G.render.renderer.getPixelRatio();
		out.r0 = dpr(); let k = 0;
		while ( a.log.length < 1 && k ++ < 500 ) a.frame( 25, 3 );
		await wait(); out.r1 = dpr(); out.p1 = G.qualityName;
		while ( a.log.length < 2 && k ++ < 1000 ) a.frame( 25, 3 );
		await wait(); out.p2 = G.qualityName; out.still = G.settings.quality; out.shadow = G.world.env.sun.shadow.mapSize.x; out.log = a.log;
		G.setQuality( 'low' ); out.off = a.enabled; out.r3 = dpr(); await wait();
		return out;

	} );
	h.log( JSON.stringify( w ) );
	h.assert( ! w.start && w.on && w.stored === 'auto' && ! w.off, 'manual choice switches the automatic off' );
	h.assert( w.r1 < w.r0 && w.p1 === 'medium' && w.p2 === 'low' && w.still === 'auto' && w.shadow === 1024, 'resolution first, then the preset; the setting stays automatic' );

}
