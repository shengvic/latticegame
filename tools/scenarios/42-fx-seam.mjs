/**
 * Medium preset: a seam tears open on the event, throws light, bends the picture and is gone afterwards; many seams at once stay within the
 * pool; a new game clears them. Also the threads of Overclock, the light in the air, the switches of the post chain, that idle pools draw
 * nothing, and that the film grain is even.
 * Screenshots: shots/fx-<backend>-seam.png, shots/fx-<backend>-seam-full.png (reduced flashing off)
 */
export const options = { quality: 'medium', width: 640, height: 360 };

/**
 * Runs in the page: draws the grain term alone into a W x H target and reads it back. In units of the scatter that pure chance gives:
 * worst column / row mean (about 3 to 4.5 is normal for a thousand of them), scatter of all column / row means (1 = chance), and the
 * strongest correlation between a pixel and one 1, 2, 8 or 10 steps away.
 */
export const grainStats = async ( { W, H, ticks } ) => {

	const T = await import( 'three/webgpu' ), { vec4, uniform } = await import( 'three/tsl' ), { grainAt } = await import( new URL( 'src/fx/post-passes.js', document.baseURI ).href );
	const r = window.__game.render.renderer, target = new T.RenderTarget( W, H, { depthBuffer: false } ), m = new T.NodeMaterial(), t = uniform( 0 ), quad = new T.QuadMesh( m ), out = [];
	m.fragmentNode = vec4( grainAt( t ), 0, 0, 1 );
	for ( const tick of ticks ) {

		t.value = tick;
		r.setRenderTarget( target ); quad.render( r ); r.setRenderTarget( null );
		const px = await r.readRenderTargetPixelsAsync( target, 0, 0, W, H ), stride = px.length === W * H * 4 ? W * 4 : Math.ceil( W * 4 / 256 ) * 256, v = new Float32Array( W * H );
		const col = new Float64Array( W ), row = new Float64Array( H ), one = Math.sqrt( 1 / 12 );
		let sum = 0;
		for ( let y = 0; y < H; y ++ ) for ( let x = 0; x < W; x ++ ) { const g = px[ y * stride + x * 4 ] / 255 - 0.5; v[ y * W + x ] = g; col[ x ] += g; row[ y ] += g; sum += g; }
		const worst = ( a, n ) => a.reduce( ( w, q ) => Math.max( w, Math.abs( q ) ), 0 ) / Math.sqrt( n ) / one, scatter = ( a, n ) => Math.sqrt( a.reduce( ( w, q ) => w + q * q, 0 ) / a.length / n ) / one;
		let near = 0;
		for ( const [ dx, dy ] of [ [ 1, 0 ], [ 2, 0 ], [ 8, 0 ], [ 10, 0 ], [ 0, 1 ], [ 0, 2 ], [ 1, 1 ] ] ) { let c = 0, n = 0; for ( let y = 0; y < H - dy; y ++ ) for ( let x = 0; x < W - dx; x ++ ) { c += v[ y * W + x ] * v[ ( y + dy ) * W + x + dx ]; n ++; } near = Math.max( near, Math.abs( c ) * 12 / Math.sqrt( n ) ); }
		const f = ( q ) => Math.round( q * 1000 ) / 1000;
		out.push( { tick, mean: Math.round( ( sum / W / H + 0.5 ) * 1e5 ) / 1e5, column: f( worst( col, H ) ), columns: f( scatter( col, H ) ), row: f( worst( row, W ) ), rows: f( scatter( row, W ) ), near: f( near ) } );

	}
	target.dispose(); m.dispose();
	return out;

};

export async function run( page, h ) {

	await page.evaluate( () => {

		const g = window.__game, d = g.debug;
		d.startNewGame( { hour: 21 } ); g.world.env.running = false;
		window.__fx = {
			// effect objects and lights only: people who walk into range join the scene at any moment
			children: () => { const out = []; g.render.scene.traverse( ( o ) => { if ( o.isLight || /^fx_/.test( o.name ) ) out.push( o.name || o.type ); } ); return out.sort().join( ' ' ); },
			state: () => { const fx = g.systems.effects, s = fx.seams; return { count: s.count, drawn: s.mesh.geometry.instanceCount, capacity: s.ring.capacity, k: Math.max( ...s.live.map( ( q ) => q.k ) ), pull: g.systems.postfx.get( 'seamPull' ), light: Math.max( ...g.render.fxLights.map( ( l ) => l.intensity ) ) }; },
			open: ( seconds = 1.25, off = 0, kind = 'weaver' ) => { const p = g.player, s = Math.sin( p.heading ), c = Math.cos( p.heading ); g.events.emit( 'seam:open', { x: p.x + s * 7 + c * off, y: g.world.city.groundHeight( p.x + s * 7, p.z + c * 7 ), z: p.z + c * 7 - s * off, heading: p.heading + Math.PI, seconds, kind } ); }
		};
		const p = g.player; g.camera.yaw = p.heading; g.camera.pitch = 0;
		d.step( 0.5 );

	} );
	await h.debug( 'frames', 14 );
	const life = await page.evaluate( () => {

		const { debug: d } = window.__game, f = window.__fx; d.step( 1 / 60 ); const out = { children: f.children(), before: f.state() };
		f.open(); d.step( 0.4 ); out.early = f.state(); d.step( 1.15 ); out.open = f.state();
		return out;

	} );
	await h.shot( `fx-${ h.backend }-seam` );
	Object.assign( life, await page.evaluate( () => { const { debug: d } = window.__game, f = window.__fx; d.step( 2.2 ); return { after: f.state(), childrenAfter: f.children() }; } ) );
	h.log( JSON.stringify( life ) );
	h.assert( life.before.count === 0 && life.before.drawn === 0, 'no seam before the event' );
	h.assert( life.early.count === 1 && life.early.drawn > 0 && life.early.k > 0 && life.early.k < 0.5, 'the event starts a seam that is still narrow' );
	h.assert( life.open.k > 0.95 && life.open.light > 5 && life.open.pull > 0.5, 'open after `seconds`: wide, lit, bends the picture' );
	h.assert( life.after.count === 0 && life.after.drawn === 0 && life.after.pull === 0 && life.after.light < 1, 'closes by itself and leaves nothing behind' );
	h.assert( life.children.includes( 'fx_seams' ) && life.children === life.childrenAfter, `the seam adds no object and no light: ${ life.children } -> ${ life.childrenAfter }` );

	const many = await page.evaluate( () => {

		const g = window.__game, d = g.debug, f = window.__fx, parts = g.systems.particles.capacity, bytes = g.systems.effects.seams.ring.array.length;
		for ( let i = 0; i < 40; i ++ ) { f.open( 0.6 + i % 3 * 0.4, ( i % 9 ) - 4, i % 2 ? 'weaver' : 'shortcut' ); d.step( 1 / 60 ); }
		const flood = f.state();
		// missing fields must not stop the loop
		g.events.emit( 'seam:open', { x: g.player.x + 5, z: g.player.z } ); d.step( 0.5 );
		const bare = f.state();
		d.startNewGame( { hour: 21 } ); d.step( 0.05 );
		return { flood, bare, cleared: f.state(), same: parts === g.systems.particles.capacity && bytes === g.systems.effects.seams.ring.array.length };

	} );
	h.log( JSON.stringify( many ) );
	h.assert( many.flood.count <= many.flood.capacity && many.same, 'forty seams at once stay in the pool' );
	h.assert( many.bare.count > 0 && many.cleared.count === 0 && many.cleared.drawn === 0, 'a new game clears open seams' );

	// the full form, with reduced flashing off
	await page.evaluate( () => { const g = window.__game, d = g.debug; g.settings.reduceFlashing = false; g.world.env.running = false; g.camera.yaw = g.player.heading; g.camera.pitch = 0; window.__fx.open(); d.step( 1.6 ); } );
	await h.shot( `fx-${ h.backend }-seam-full` );
	await page.evaluate( () => { window.__game.settings.reduceFlashing = true; window.__game.debug.step( 3 ); } );

	const rest = await page.evaluate( () => {

		const g = window.__game, d = g.debug, fx = g.systems.effects, out = {}, tap = ( k, more = {} ) => { d.setInput( { ...more, [ k ]: true } ); d.step( 1 / 60 ); d.setInput( more ); };
		out.night = fx.air.mesh.geometry.instanceCount;
		// a lamp that is knocked over goes dark, and is lit again in a new game
		const lamps = g.world.props.lamps, a = fx.air.mesh.geometry.attributes.lA.data.array, stride = 16;
		out.lit = a[ 4 ]; g.events.emit( 'prop:broken', { prop: lamps.list[ 0 ], x: 0, z: 0, speed: 9 } ); out.dark = a[ 4 ];
		tap( 'overclock', { forward: true } ); d.step( 0.7 );
		out.following = fx.trails.following; out.threads = fx.trails.mesh.geometry.instanceCount; out.stretch = g.systems.postfx.get( 'overclock' );
		g.systems.abilities.stop(); d.setInput( null ); d.step( 2.5 );
		out.later = fx.trails.following; out.gone = fx.trails.mesh.geometry.instanceCount;
		d.startNewGame( { hour: 12 } ); d.step( 0.2 ); out.relit = a[ 4 ]; out.day = fx.air.mesh.geometry.instanceCount;
		const p = g.systems.postfx; out.ao = p.get( 'ao' ); out.particles = g.systems.particles.capacity;
		for ( const k of [ 'ao', 'shafts', 'sharpen' ] ) p.toggle( k, false );
		d.step( 0.1 ); out.off = [ p.get( 'ao' ), p.get( 'shafts' ), p.get( 'sharpen' ) ];
		return out;

	} );
	h.log( JSON.stringify( rest ) );
	h.assert( rest.night > 0 && rest.day === 0, 'light hangs in the air at night only' );
	h.assert( rest.lit > 0 && rest.dark === 0 && rest.relit > 0, 'a broken lamp loses its halo until the next game' );
	h.assert( rest.following > 0 && rest.threads > 0 && rest.stretch > 0.3, 'Overclock: moving things pull threads' );
	h.assert( rest.later === 0 && rest.gone === 0, 'threads are gone after Overclock' );
	h.assert( rest.ao === 1 && rest.off.every( ( v ) => v === 0 ), 'the dear passes can be switched off' );

	// what does not fly is not drawn: no call without a living instance, and a count that follows the living ones
	const idle = await page.evaluate( () => {

		const g = window.__game, d = g.debug, fx = g.systems.effects, parts = g.systems.particles, p = g.player, out = {};
		const drawn = () => { const list = []; g.render.scene.traverse( ( o ) => { if ( /^fx_/.test( o.name ) && o.visible && o.geometry.instanceCount > 0 ) list.push( `${ o.name }:${ o.geometry.instanceCount }` ); } ); return list; };
		d.startNewGame( { hour: 12 } ); g.world.env.running = false;
		for ( const n of [ 'traffic', 'pedestrians', 'missions', 'enforcers' ] ) g.systems[ n ].update = g.systems[ n ].fixedUpdate = () => {};
		for ( const e of [ ...g.entities.vehicles, ...g.entities.characters ] ) if ( e !== p.character ) g.entities.remove( e );
		out.warming = fx.warming; d.step( 1 ); out.start = drawn(); d.step( 20 ); out.later = drawn();
		parts.emit( 'spark', p.x, 1, p.z + 2, { count: 8 } ); d.step( 1 / 60 ); out.few = parts.mesh().geometry.instanceCount;
		// a steady trickle stays at the bottom of the pool instead of walking through all of it
		for ( let i = 0; i < 600; i ++ ) { parts.emit( 'spark', p.x, 1, p.z + 2, { count: 2 } ); d.step( 1 / 60 ); }
		out.steady = parts.mesh().geometry.instanceCount; d.step( 3 ); out.end = drawn();
		return out;

	} );
	h.log( JSON.stringify( idle ) );
	const pools = ( list ) => list.filter( ( n ) => ! /^fx_markers/.test( n ) ); // the objective of the mission is meant to be there
	h.assert( ! idle.warming && pools( idle.start ).length === 0 && pools( idle.later ).length === 0 && pools( idle.end ).length === 0, 'idle effects draw nothing' );
	h.assert( idle.few > 0 && idle.few < 300 && idle.steady < 500, `instances follow what is alive: ${ idle.few }, ${ idle.steady } of ${ rest.particles }` );

	// film grain: noise without columns, rows or neighbours that hang together (a hash with a sine drew stripes)
	const grain = await page.evaluate( grainStats, { W: 1280, H: 720, ticks: [ 0, 7, 60 ] } );
	h.log( JSON.stringify( grain ) );
	for ( const s of grain ) h.assert( Math.abs( s.mean - 0.5 ) < 0.003 && s.column < 5.5 && s.row < 5.5 && s.columns < 1.12 && s.rows < 1.12 && s.near < 5.5, `grain has no structure: ${ JSON.stringify( s ) }` );

	// without multisampling the chain ends in FXAA; the picture must still be there
	await page.evaluate( () => { const p = window.__game.systems.postfx; p.toggle( 'msaa', false ); } );
	await h.debug( 'frames', 3 );
	await h.shot( `fx-${ h.backend }-fxaa` );
	h.assert( await page.evaluate( () => window.__game.systems.postfx.active ), 'pipeline runs without multisampling' );

}
