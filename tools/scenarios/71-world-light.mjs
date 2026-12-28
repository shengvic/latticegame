/**
 * The light of the world: the sky map exists, follows the hour and lights the materials; TRACE drives U.weave and the time scale drives
 * U.stretch, both eased and back to exactly 0; the loom's pulse runs out by itself and is weaker with reduced flashing; the damp and rain
 * uniforms follow the weather; a preset change is one uniform; a game started on low is built without the dear shaders. Any shader error fails the run (see smoke.mjs).
 */
export const options = { width: 480, height: 270, quality: 'medium' };

export async function run( page, h ) {

	const near = ( a, b, e, what ) => { if ( ! ( Math.abs( a - b ) <= e ) ) throw new Error( `${ what }: ${ a }, wanted ${ b } +- ${ e }` ); };
	const ok = ( c, what ) => { if ( ! c ) throw new Error( what ); };
	await h.debug( 'startNewGame', { hour: 12 } );
	await page.evaluate( async () => {

		const { U, ENV } = await import( new URL( 'src/world/tsl/common.js', document.baseURI ).href );
		window.__light = { U, ENV, env: window.__game.world.env };

	} );
	await h.debug( 'frames', 2 );

	// --- sky map
	const sky = await page.evaluate( () => { const { env, ENV } = window.__light, s = window.__game.render.scene; return { node: s.environmentNode?.type, fog: !! s.fogNode, count: env.skyLight.count, size: ENV.width }; } );
	ok( sky.node === 'SkyEnvironmentNode' && sky.fog, `environment or air node missing: ${ JSON.stringify( sky ) }` );
	ok( sky.count > 0, 'the sky map was never drawn' );
	/** Mean colour of the middle of the sky map (the zenith side) as plain numbers. */
	const zenith = () => page.evaluate( async () => {

		const { ENV } = window.__light, { renderer } = window.__game.render;
		const px = await renderer.readRenderTargetPixelsAsync( ENV, 112, 112, 32, 32 );
		const half = ( v ) => { const e = v >> 10 & 31, m = v & 1023; return ( v & 32768 ? - 1 : 1 ) * ( e ? 2 ** ( e - 15 ) * ( 1 + m / 1024 ) : m * 2 ** - 24 ); };
		const sum = [ 0, 0, 0 ], n = 32 * 32;
		for ( let i = 0; i < n; i ++ ) for ( let k = 0; k < 3; k ++ ) sum[ k ] += half( px[ i * 4 + k ] ) / n;
		return sum;

	} );
	const noon = await zenith();
	ok( noon[ 2 ] > 0.15 && noon[ 2 ] > noon[ 0 ], `noon sky in the map: ${ noon }` );
	await h.debug( 'startNewGame', { hour: 23 } );
	await h.debug( 'frames', 2 );
	const night = await zenith();
	ok( night[ 2 ] > 0 && night[ 2 ] < noon[ 2 ] * 0.5, `night sky in the map: ${ night }, noon ${ noon }` );
	const idle = await page.evaluate( () => window.__light.env.skyLight.count );
	await h.step( 0.5 );
	const drawn = await page.evaluate( () => window.__light.env.skyLight.count ) - idle;
	ok( drawn <= 2, `the sky map was drawn ${ drawn } times in half a second of the same light` );

	// --- weave, stretch and pulse: the driver alone, with made-up inputs, so that no enforcer or ability is needed
	const w = await page.evaluate( () => {

		const { U, env } = window.__light, g = window.__game, out = {};
		const run = ( s ) => { for ( let k = 0; k < s * 60; k ++ ) { env._driveWeave( 1 / 60 ); env._drivePulse( 1 / 60 ); } };
		env.reset(); run( 1 );
		out.rest = U.weave.value; out.restStretch = U.stretch.value;
		g.debug.setTrace( 5 );
		run( 0.1 ); out.early = U.weave.value;
		run( 8 ); out.high = U.weave.value;
		g.debug.setTrace( 0 ); run( 40 ); out.after = U.weave.value;
		const scale = g.timeScale;
		g.timeScale = 0.35; run( 0.05 ); out.stretchEarly = U.stretch.value; run( 3 ); out.stretch = U.stretch.value;
		g.timeScale = 1; run( 4 ); out.stretchAfter = U.stretch.value;
		g.timeScale = scale;

		// strongest gain and largest step per frame, with and without reduced flashing
		const ring = ( calm ) => {

			const before = g.settings.reduceFlashing;
			g.settings.reduceFlashing = calm;
			env.pulse( 1 );
			let top = 0, step = 0, last = 0, t = 0;
			while ( env._pulse >= 0 && t < 1200 ) { env._drivePulse( 1 / 60 ); const v = U.pulseGain.value; top = Math.max( top, v ); step = Math.max( step, Math.abs( v - last ) ); last = v; t ++; }
			g.settings.reduceFlashing = before;
			return { top, step, seconds: t / 60, end: U.pulseGain.value };

		};
		out.calm = ring( true ); out.full = ring( false );
		return out;

	} );
	near( w.rest, 0, 0, 'weave at rest' ); near( w.restStretch, 0, 0, 'stretch at rest' );
	ok( w.early > 0 && w.early < 0.4, `weave jumps instead of easing: ${ w.early } after 0.1 s` );
	ok( w.high > 0.85 && w.high <= 1, `weave at TRACE 5: ${ w.high }` );
	near( w.after, 0, 0, 'weave after TRACE is gone' );
	ok( w.stretchEarly > 0 && w.stretchEarly < 0.6, `stretch jumps: ${ w.stretchEarly }` );
	near( w.stretch, 1, 0.01, 'stretch in Overclock' ); near( w.stretchAfter, 0, 0, 'stretch afterwards' );
	for ( const [ name, p ] of [ [ 'calm', w.calm ], [ 'full', w.full ] ] ) { near( p.end, 0, 0, `${ name } pulse at its end` ); near( p.seconds, 6.5, 0.1, `${ name } pulse, seconds` ); ok( p.step < 0.05, `${ name } pulse steps by ${ p.step } in one frame` ); }
	ok( w.calm.top < w.full.top * 0.6, `reduced flashing does not calm the pulse: ${ w.calm.top } of ${ w.full.top }` );

	// --- every state that switches a branch of the shaders is drawn once
	await h.debug( 'setWeather', 'rain' );
	await h.step( 1 ); // the weather blends with simulated time
	await page.evaluate( () => { window.__light.env.weather.wet = 1; window.__game.debug.setTrace( 5 ); window.__light.env.weaveLevel = 1; window.__light.env.pulse( 1 ); } );
	await h.debug( 'view', 'street' );
	await h.debug( 'frames', 2 );
	const rain = await page.evaluate( () => { const { U } = window.__light; return { rain: U.rain.value, damp: U.damp.value, weave: U.weave.value }; } );
	ok( rain.rain > 0.9 && rain.damp > 0.9 && rain.weave > 0.8, `rain at night with TRACE 5: ${ JSON.stringify( rain ) }` );
	// the new picture takes over when its shaders are ready; returns what was built outside of that preparation
	const change = ( preset ) => page.evaluate( async ( p ) => {

		const g = window.__game, R = g.render, B = R.renderer.backend, make = B.createRenderPipeline, blocked = [];
		B.createRenderPipeline = function ( o, promises ) { if ( ! R._compiling ) blocked.push( o.material.name || o.material.type ); return make.call( this, o, promises ); };
		g.applyQuality( p );
		for ( let k = 0; k < 2000 && ( k < 2 || R._old || R._pending ); k ++ ) await g.debug.frames( 1 );
		await g.debug.frames( 3 );
		B.createRenderPipeline = make;
		const world = [ ...R.renderer._objects._renderObjects ].filter( ( o ) => o.scene === R.scene && o.camera === R.camera );
		return { blocked, lite: g.world.env.lite, node: !! R.scene.environmentNode, lights: R.fxLights.filter( ( l ) => l.visible ).length, mixed: world.filter( ( o ) => o.lite !== g.world.env.lite ).length, objects: world.length };

	}, preset );
	for ( const [ preset, detail ] of [ [ 'high', 2 ], [ 'low', 0 ], [ 'medium', 1 ] ] ) {

		await change( preset );
		near( await page.evaluate( () => window.__light.U.detail.value ), detail, 0, `U.detail on ${ preset }` );

	}

	// --- low has a build of the shaders without the dear parts: a start on it, up from it and back, without a reload
	await page.goto( page.url().replace( /#.*/, '' ) + '?low#quality=low' );
	await page.waitForFunction( () => window.__game?.state === 'menu' || ! document.getElementById( 'fatal' ).hidden, null, { timeout: 300000, polling: 200 } );
	await h.debug( 'startNewGame', { hour: 21 } );
	const low = await page.evaluate( () => { const { env } = window.__game.world; return { lite: env.lite, node: !! window.__game.render.scene.environmentNode }; } );
	ok( low.lite && ! low.node, `the build for low: ${ JSON.stringify( low ) }` );
	await h.debug( 'setWeather', 'rain' );
	await h.step( 1 );
	await h.debug( 'view', 'street' );
	await h.debug( 'frames', 2 );
	for ( const preset of [ 'medium', 'low', 'high', 'low' ] ) {

		const r = await change( preset ), lite = preset === 'low';
		ok( r.lite === lite && r.node === ! lite && r.lights === ( lite ? 0 : 2 ) && r.objects > 0 && ! r.mixed && ! r.blocked.length, `change to ${ preset }: ${ JSON.stringify( r ) }` );

	}

}
