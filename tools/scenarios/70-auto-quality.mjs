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

		// a GPU for which 'low' is too much at full resolution only; every level has its own cost
		const cost = [ 9, 10, 13, 19, 24, 25, 27, 34, 36, 40, 42, 45, 57, 58, 60, 80, 100 ];
		out.levels = LADDER.length === cost.length;
		let q = make( 'high' );
		sim( q, 60, ( l ) => vsync( cost[ l ] ) );
		out.weak = { settled: q.level, seconds: q.log.at( - 1 ).t / 1000, steps: q.log.length, first: q.log[ 0 ].t };
		sim( q, 1800, ( l ) => vsync( cost[ l ] ) );
		out.weakLong = { changes: q.log.length, level: q.level };

		// a scene that gets heavier and heavier, always a little too slow again: every level in turn; and all of them again on the way up
		const heavier = () => q.t - ( q.log.at( - 1 )?.t ?? - 9999 ) < 4500 ? 20 : 22.7;
		q = make( 'high' );
		const top = q.level;
		for ( let k = 0; k < 60000 && q.level > 0; k ++ ) q.frame( heavier(), 3 );
		out.down = q.log.map( ( e ) => e.to ); out.why = [ ...new Set( q.log.map( ( e ) => e.why ) ) ];
		const n0 = q.log.length, t0 = q.t;
		for ( let k = 0; k < 60000 && q.level < top; k ++ ) q.frame( 16.67, 3 );
		out.up = q.log.slice( n0 ).map( ( e ) => e.to ); out.upSeconds = ( q.t - t0 ) / 1000; out.top = top;

		// a display with coarse pixels: 'high' at 0.75 draws less than 'medium' at 1, so that is no step down
		q = make( 'high' ); q.ratio = ( p ) => p === 'low' ? 0.85 : 1;
		const seen = [ q.cost( q.level ) ];
		for ( let k = 0; k < 60000 && q.level > 0; k ++ ) { const l = q.level; q.frame( heavier(), 3 ); if ( q.level < l ) seen.push( q.cost( q.level ) ); }
		out.coarse = seen.every( ( c, i ) => i === 0 || c < seen[ i - 1 ] );

		// a strong one started low climbs slowly and stays on top
		q = make( 'medium' );
		sim( q, 20, () => 16.67 ); out.climbEarly = q.preset;
		sim( q, 300, () => 16.67 ); out.climb = { level: q.level, changes: q.log.length };

		// single hitches and one bad second change nothing
		q = make( 'high' );
		sim( q, 60, ( l, t ) => ( t % 4000 < 20 ? 180 : 16.67 + ( t > 20000 && t < 21000 ? 30 : 0 ) ) );
		out.hitches = q.log.filter( ( e ) => e.to < e.from ).length;

		// 30 Hz display: nothing helps, so the level comes back and stays
		q = make( 'high' );
		sim( q, 600, () => 33.3 );
		out.capped = { level: q.level, changes: q.log.length, top };

		// hopeless: goes to the bottom once and stays there
		q = make( 'medium' );
		sim( q, 600, () => 120 );
		out.hopeless = { level: q.level, changes: q.log.length };

		// a noisy machine right at the limit must not swing
		q = make( 'medium' );
		let seed = 7; const rnd = () => ( seed = seed * 16807 % 2147483647 ) / 2147483647;
		sim( q, 1800, ( l ) => ( l <= 6 ? 16.67 : 20 + l * 0.6 ) + ( rnd() < 0.15 ? 12 : 0 ) );
		out.noisy = { changes: q.log.length };

		// busy CPU: skip the resolution steps
		q = make( 'high' );
		for ( let k = 0; k < 400 && ! q.log.length; k ++ ) q.frame( 30, 27 );
		out.cpu = q.calls[ 0 ];
		// in a fight the preset stays for a while (a change clears the sparks); the cheap steps do not wait
		q = make( 'high' ); q.busy = () => true;
		for ( let k = 0; k < 4000 && q.preset === 'high'; k ++ ) q.frame( 60, 3 );
		out.fight = { first: q.calls[ 0 ], seconds: Math.round( q.t / 1000 ), then: q.preset };
		q.enabled = false; const n = q.log.length; for ( let k = 0; k < 2000; k ++ ) q.frame( 80 ); out.off = q.log.length - n;
		return out;

	} );
	h.log( JSON.stringify( r ) );
	const g = r.guess;
	h.assert( g.swift === 'low' && g.uhd === 'low' && g.phone === 'low' && g.iris === 'medium' && g.arc === 'high' && g.rtx === 'high' && g.apple === 'high' && g.uhd4k === 'low' && g.unknown === 'medium', 'starting presets' );
	h.assert( r.levels && r.weak.settled === 2 && r.weak.seconds < 45 && r.weak.steps <= 4 && r.weak.first < 6000, 'a weak GPU settles on the level it can hold' );
	h.assert( r.weakLong.changes <= r.weak.steps + 6 && r.weakLong.level <= 3, 'few retries in half an hour' );
	h.assert( r.down.length === r.top && r.down.every( ( l, i ) => l === r.top - 1 - i ) && r.why.join() === 'slow', 'a little too slow for long: every level in turn' );
	h.assert( r.up.length === r.top && r.up.every( ( l, i ) => l === i + 1 ) && r.upSeconds < 330, 'and back up through every level' );
	h.assert( r.coarse, 'no step down makes a frame dearer' );
	h.assert( r.climbEarly === 'medium' && r.climb.level === 16 && r.climb.changes === 8, 'climbs slowly' );
	h.assert( r.hitches === 0, 'hitches are ignored' );
	h.assert( r.capped.level === r.capped.top && r.capped.changes <= 5, 'a capped display keeps the quality' );
	h.assert( r.hopeless.level === 0 && r.hopeless.changes <= 2, 'far too slow: lowest level, no moves' );
	h.assert( r.noisy.changes <= 8, 'no swinging at the limit' );
	h.assert( r.fight.first === 'high@0.75' && r.fight.seconds > 12 && r.fight.seconds < 30 && r.fight.then !== 'high', 'a preset change waits for the end of a fight, but not for ever' );
	h.assert( r.cpu === 'medium@1' && r.off === 0, 'CPU bound, disabled' );

	// wired into the game: manual choice from the URL is off, 'auto' switches it on, a preset switches it off again
	await h.debug( 'startNewGame', { hour: 21 } );
	const w = await page.evaluate( async () => {

		const { LADDER, levelOf } = await import( './src/core/auto-quality.js' );
		const G = window.__game, R = G.render, a = R.auto, { postfx, effects } = G.systems, out = { start: a.enabled, steps: [], wrong: [], dark: [], late: [], drift: [] };
		const dpr = () => R.renderer.getPixelRatio(), P = R.renderer._pipelines;
		const list = [ 'shafts', 'sharpen', 'ao', 'msaa' ];

		// what the picture on the canvas is like: mean brightness of a small copy, read in the frame that drew it
		const small = document.createElement( 'canvas' ); small.width = 32; small.height = 18;
		const c2d = small.getContext( '2d', { willReadFrequently: true } ), canvas = R.renderer.domElement;
		const light = () => { c2d.drawImage( canvas, 0, 0, 32, 18 ); const d = c2d.getImageData( 0, 0, 32, 18 ).data; let s = 0; for ( let i = 0; i < d.length; i += 4 ) s += d[ i ] + d[ i + 1 ] + d[ i + 2 ]; return s / d.length / 3 * 4; };
		let frames = 0, last = 0; const seen = [], waiting = [], draw = R.render;
		R.render = function () { draw.call( this ); frames ++; const l = light(); seen.push( l ); if ( R._old ) waiting.push( l ); };
		// programs made while playing, outside of the change of the pipeline (which compiles without holding up the picture)
		const make = R.renderer.backend.createRenderPipeline; let blocked = 0, free = 0;
		R.renderer.backend.createRenderPipeline = function ( o, promises ) { if ( R._compiling ) free ++; else { blocked ++; out.late.push( `${ o.material.name || o.material.type } ${ o.object.name }` ); } return make.call( this, o, promises ); };
		const settled = async () => { await G.debug.frames( 2 ); for ( let k = 0; k < 2000 && ( R._old || R._pending || R._warm.length ); k ++ ) await G.debug.frames( 1 ); await G.debug.frames( 2 ); };

		G.setQuality( 'auto' ); out.on = a.enabled; out.stored = G.settings.quality;
		a.begin( 'high' ); G.applyQuality( 'high' ); await settled();
		out.shadow0 = G.world.env.sun.shadow.mapSize.x;
		blocked = 0; out.late.length = 0;
		// the state of the game must be the one the level describes
		const check = () => {

			const [ preset, scale, ...off ] = LADDER[ a.level ], ratio = Math.min( devicePixelRatio, G.quality.pixelRatio ) * scale;
			const ok = G.qualityName === preset && Math.abs( dpr() - ratio ) < 1e-6 && list.every( ( n ) => postfx.features[ n ] === ! off.includes( n ) ) && effects.air.on === ! off.includes( 'air' );
			if ( ! ok ) out.wrong.push( LADDER[ a.level ].join( ' ' ) + ' != ' + G.qualityName + ' ' + dpr() + ' ' + JSON.stringify( postfx.features ) + effects.air.on );

		};
		const walk = async ( to, way ) => {

			while ( a.level !== to ) {

				const from = a.level;
				a._go( from + way, 20, 'test' );
				seen.length = waiting.length = 0; blocked = free = 0; const p0 = P.caches.size;
				await settled(); check();
				const lo = Math.min( ...seen );
				// until the new picture is there the old one stays as it was
				const off = Math.max( 0, ...waiting.map( ( l ) => Math.abs( l / last - 1 ) ) ); last = seen.at( - 1 );
				if ( off > 0.02 ) out.drift.push( `${ LADDER[ a.level ].join( ' ' ) } ${ off.toFixed( 3 ) }` );
				out.steps.push( { to: LADDER[ a.level ].join( ' ' ), frames: seen.length, free, blocked, light: [ Math.round( lo * 10 ) / 10, Math.round( seen.at( - 1 ) * 10 ) / 10 ] } );
				if ( lo < seen.at( - 1 ) * 0.6 ) out.dark.push( LADDER[ a.level ].join( ' ' ) );

			}

		};
		last = seen.at( - 1 );
		await walk( 0, - 1 ); out.shadow = G.world.env.sun.shadow.mapSize.x; out.still = G.settings.quality;
		await walk( levelOf( 'high' ), 1 );

		// fed with frames it really moves, and a manual choice takes back everything
		const n = a.log.length; let k = 0;
		a.restart(); while ( a.log.length < n + 1 && k ++ < 2000 ) a.frame( 22.7, 3 );
		await settled(); check(); out.fed = LADDER[ a.level ].join( ' ' );
		a._go( levelOf( 'high' ) - 5, 20, 'test' ); await settled(); check();
		G.setQuality( 'medium' ); out.off = a.enabled; await settled(); out.reset = list.every( ( f ) => postfx.features[ f ] ) && effects.air.on && R.resolutionScale === 1; out.preset = G.qualityName;
		// presets changed faster than their shaders are ready: in the end the picture is whole
		const calls = async ( name ) => { G.applyQuality( name ); await settled(); G.debug.refresh(); await G.debug.frames( 2 ); return R.renderer.info.render.drawCalls; };
		out.calls = {}; for ( const name of [ 'low', 'medium' ] ) out.calls[ name ] = [ await calls( name ) ];
		for ( const n of [ 1, 3, 6, 12 ] ) for ( const last of [ 'low', 'medium' ] ) {

			for ( const name of [ 'high', 'low', 'medium', 'high' ] ) { G.applyQuality( name ); await G.debug.frames( n ); }
			out.calls[ last ].push( await calls( last ) );

		}

		R.render = draw; R.renderer.backend.createRenderPipeline = make;
		out.late = [ ...new Set( out.late ) ].slice( 0, 12 );
		return out;

	} );
	const { steps, ...rest } = w;
	h.log( JSON.stringify( rest ) );
	for ( const s of steps ) h.log( JSON.stringify( s ) );
	h.assert( ! w.start && w.on && w.stored === 'auto' && ! w.off && w.preset === 'medium' && w.reset, 'manual choice switches the automatic off and everything back on' );
	h.assert( steps.length === 28 && ! w.wrong.length, 'every level sets what it says' );
	h.assert( w.still === 'auto' && w.shadow0 === 2048 && w.shadow === 1024 && w.fed === 'high 1 shafts', 'presets follow, the setting stays automatic, frames move it' );
	h.assert( ! w.dark.length, 'no dark frame at any step' );
	h.assert( ! w.drift.length, 'the old picture does not change while the new one is being made' );
	h.assert( Object.values( w.calls ).every( ( l ) => Math.min( ...l ) === Math.max( ...l ) ), `quick changes leave nothing out: ${ JSON.stringify( w.calls ) }` );
	h.assert( ! w.late.length, 'nothing is compiled in the middle of a frame' );
	h.assert( steps.every( ( s ) => ! s.free || /msaa/.test( s.to ) || steps[ steps.indexOf( s ) - 1 ]?.to.includes( 'msaa' ) || ! s.to.startsWith( steps[ steps.indexOf( s ) - 1 ]?.to.split( ' ' )[ 0 ] ?? '' ) ), 'new pipelines only for the smooth edges and a new preset' );

}

export const options = { quality: 'high', width: 480, height: 270 };
