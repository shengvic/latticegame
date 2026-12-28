/** Paint goes exactly where the tint mask says; lenses and lamp glow sit on the real models. Leaves close-up shots. */
export const options = { width: 960, height: 540, async route( page ) {

	// the game frees the pixels of the tint masks once the GPU has them (dropAfterUpload); this test compares pictures with them
	await page.route( '**/src/core/assets.js', async ( r ) => { const res = await r.fetch(); await r.fulfill( { response: res, body: ( await res.text() ).replace( 'texture.image.data = null;', '' ) } ); } );

} };

const VEHICLES = [ 'veh_hatch', 'veh_sport', 'veh_van', 'veh_scooter' ];

export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 12 } );
	const info = await page.evaluate( ( ids ) => {

		const g = window.__game, a = g.assets, out = {};
		document.getElementById( 'ui' ).style.display = 'none';
		const rgb = ( c ) => [ c.r, c.g, c.b ].map( ( v ) => v.toFixed( 3 ) ).join();
		for ( const id of ids ) {

			const m = a.getModel( id ), set = g.vehicleRenderer.sets[ id ];
			if ( ! m ) continue;
			const Color = g.entities.vehicles[ 0 ].color.constructor, nice = m.tints.map( ( t ) => rgb( new Color( t ) ) );
			const picked = Array.from( { length: 12 }, () => { const v = g.entities.spawnVehicle( id, { x: 0, z: 500 }, 0 ), c = rgb( v.color ); g.entities.remove( v ); return c; } );
			out[ id ] = { real: set.real, mask: !! m.mask, flipY: m.mask?.flipY, space: m.mask?.colorSpace, fromTints: picked.every( ( c ) => nice.includes( c ) ), different: new Set( picked ).size };

		}

		g.entities.flush();
		return out;

	}, VEHICLES );
	h.log( JSON.stringify( info ) );
	const ids = Object.keys( info );
	if ( ! ids.length ) { h.log( 'no real models in the manifest: skipped' ); return; }
	for ( const id of ids ) h.assert( info[ id ].real && info[ id ].mask && info[ id ].flipY === false && info[ id ].space === '' && info[ id ].fromTints && info[ id ].different > 1, `${ id } uses its mask and tints` );

	// an open, evenly lit place far away from traffic
	const spot = await page.evaluate( () => {

		const g = window.__game;
		for ( const n of [ 'traffic', 'pedestrians', 'enforcers', 'missions', 'pickups' ] ) for ( const f of [ 'update', 'fixedUpdate' ] ) if ( g.systems[ n ][ f ] ) g.systems[ n ][ f ] = () => {};
		const e = g.world.city.net.edges.filter( ( q ) => q.axis === 'z' && q.length > 80 ).sort( ( a, b ) => b.half - a.half )[ 0 ];
		const s = { x: ( e.x0 + e.x1 ) / 2, z: ( e.z0 + e.z1 ) / 2 };
		g.debug.teleport( s.x + 30, s.z + 40 );
		for ( const v of [ ...g.entities.vehicles ] ) g.entities.remove( v );
		for ( const c of [ ...g.entities.characters ] ) if ( c !== g.player.character ) g.entities.remove( c );
		g.entities.flush();
		return s;

	} );

	for ( const id of ids ) {

		const views = [ [ 1, 1 ], [ - 1, - 1 ] ], agree = { paint: 0, paintAll: 0, rest: 0, restAll: 0 };
		for ( const [ sx, sz ] of views ) {

			const near = id === 'veh_scooter' ? 0.55 : 1, eye = [ spot.x + sx * 3.6 * near, 0.7 + 1.4 * near, spot.z + sz * 4.4 * near ], target = [ spot.x, 0.7, spot.z ];
			const grab = async ( color ) => {

				await page.evaluate( ( [ i, s, c ] ) => {

					const g = window.__game;
					if ( g.testCar ) { g.entities.remove( g.testCar ); g.entities.flush(); }
					g.testCar = g.entities.spawnVehicle( i, s, 0.3, { color: c } );

				}, [ id, spot, color ] );
				await h.debug( 'view', { eye, target, fov: 50 } );
				await h.debug( 'frames', 3 );
				return ( await page.screenshot() ).toString( 'base64' );

			};

			const red = await grab( 0xff2010 ), blue = await grab( 0x1030ff );
			const r = await page.evaluate( async ( [ i, a, b ] ) => {

				const { Raycaster, Vector2, Mesh, Matrix4 } = await import( 'three/webgpu' );
				const g = window.__game, model = g.assets.getModel( i ), W = 960, H = 540;
				const pixels = async ( s, w, hh ) => { const c = document.createElement( 'canvas' ); c.width = w; c.height = hh; const x = c.getContext( '2d', { willReadFrequently: true } ); if ( typeof s === 'string' ) { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); s = im; } x.drawImage( s, 0, 0 ); return x.getImageData( 0, 0, w, hh ).data; };
				const A = await pixels( a, W, H ), B = await pixels( b, W, H ), img = model.mask.image, M = img.data;
				g.testCar.group.updateMatrixWorld( true );
				const list = [];
				model.root.traverse( ( o ) => { if ( o.isMesh ) { const m = new Mesh( o.geometry, o.material ); m.matrixAutoUpdate = false; m.matrixWorld = new Matrix4().multiplyMatrices( g.testCar.group.matrixWorld, o.matrixWorld ); m.body = ! /wheel/.test( o.name ); list.push( m ); } } );
				const ray = new Raycaster(), p = new Vector2(), out = { paint: 0, paintAll: 0, rest: 0, restAll: 0, bad: [] };
				for ( let y = 6; y < H; y += 9 ) for ( let x = 6; x < W; x += 9 ) {

					ray.setFromCamera( p.set( ( x + 0.5 ) / W * 2 - 1, 1 - ( y + 0.5 ) / H * 2 ), g.render.camera );
					let hit = null;
					for ( const m of list ) { const q = []; m.raycast( ray, q ); for ( const k of q ) if ( ! hit || k.distance < hit.distance ) hit = k; }
					if ( ! hit ) continue;
					let want = 0;
					if ( hit.object.body ) {

						// skip points close to a border of the mask, one pixel covers several texels there
						let lo = 255, hi = 0;
						const u = Math.floor( hit.uv.x * img.width ), v = Math.floor( hit.uv.y * img.height );
						for ( let dy = - 4; dy <= 4; dy ++ ) for ( let dx = - 4; dx <= 4; dx ++ ) { const k = M[ ( Math.min( img.height - 1, Math.max( 0, v + dy ) ) * img.width + Math.min( img.width - 1, Math.max( 0, u + dx ) ) ) ]; lo = Math.min( lo, k ); hi = Math.max( hi, k ); }
						if ( hi - lo > 40 ) continue;
						want = hi > 128 ? 1 : 0;

					}

					const o = ( y * W + x ) * 4, d = ( A[ o ] - A[ o + 2 ] ) - ( B[ o ] - B[ o + 2 ] ); // red car minus blue car
					if ( want ) { out.paintAll ++; if ( d > 25 ) out.paint ++; else out.bad.push( [ 'unpainted', x, y, d ] ); } else { out.restAll ++; if ( Math.abs( d ) < 12 ) out.rest ++; else out.bad.push( [ hit.object.body ? 'painted' : 'painted wheel', x, y, d ] ); }

				}

				out.bad = out.bad.slice( 0, 6 );
				return out;

			}, [ id, red, blue ] );
			for ( const k in agree ) agree[ k ] += r[ k ];
			if ( r.bad.length ) h.log( id, JSON.stringify( r.bad ) );

		}

		h.log( id, JSON.stringify( agree ) );
		h.assert( agree.paintAll > 80 && agree.restAll > 80, `${ id }: enough samples` );
		h.assert( agree.paint / agree.paintAll > 0.96 && agree.rest / agree.restAll > 0.96, `${ id }: paint only where the mask is` );
		await h.shot( `70-${ h.backend }-paint-${ id }` );

	}

	// --- anchors: a lens is exactly at anchor * prop matrix, and the model has its surface there
	const a = await page.evaluate( async () => {

		const { Raycaster, Vector3, Matrix4, Mesh } = await import( 'three/webgpu' );
		const g = window.__game, P = g.world.props, S = P.signals, out = { lens: 0, surface: [], lamp: 0 };
		g.entities.remove( g.testCar ); g.entities.flush();
		const s = g.world.city.poisOf( 'spawn' )[ 0 ];
		const i = S.heads.map( ( q, k ) => [ Math.hypot( q.x - s.x, q.z - s.z ), k ] ).sort( ( q, w ) => q[ 0 ] - w[ 0 ] )[ 0 ][ 1 ], head = S.heads[ i ];
		const world = new Matrix4().fromArray( P.matrices, head.prop.id * 16 );
		const meshes = []; g.assets.getModel( 'prop_trafficlight' ).root.traverse( ( o ) => { if ( o.isMesh ) { const m = new Mesh( o.geometry, o.material ); m.matrixWorld = world.clone().multiply( o.matrixWorld ); meshes.push( m ); } } );
		[ 'red', 'amber', 'green' ].forEach( ( n, k ) => {

			const q = new Vector3( ...g.assets.manifest.models.prop_trafficlight.anchors[ n ] ).applyMatrix4( world );
			const m = new Matrix4().fromArray( S.matrices, ( i * 3 + k ) * 16 ), at = new Vector3().setFromMatrixPosition( m );
			out.lens = Math.max( out.lens, at.distanceTo( q ) );
			const dir = new Vector3( 0, 0, 1 ).transformDirection( world ), hits = [];
			for ( const o of meshes ) o.raycast( new Raycaster( q.clone().addScaledVector( dir, 1 ), dir.clone().negate() ), hits );
			out.surface.push( hits.length ? + ( 1 - Math.min( ...hits.map( ( t ) => t.distance ) ) ).toFixed( 3 ) : null );

		} );
		const L = P.lamps, lamp = L.list[ 0 ], q = new Vector3( ...g.assets.manifest.models.prop_lamp.anchors.light ).applyMatrix4( new Matrix4().fromArray( P.matrices, lamp.id * 16 ) );
		out.lamp = q.distanceTo( new Vector3().fromArray( L.points, 0 ) );
		const dir = new Vector3( 0, 0, 1 ).transformDirection( world ), near = P.lamps.list.map( ( p ) => [ Math.hypot( p.x - head.x, p.z - head.z ), p ] ).sort( ( x, y ) => x[ 0 ] - y[ 0 ] )[ 0 ][ 1 ];
		const c = new Vector3( Math.sin( near.yaw + 0.9 ), 0, Math.cos( near.yaw + 0.9 ) );
		out.eye = [ head.x + dir.x * 2.2 - dir.z * 0.9, 4.1, head.z + dir.z * 2.2 + dir.x * 0.9 ]; out.target = [ head.x, 4.15, head.z ];
		out.lampEye = [ near.x + c.x * 4.5, 4.6, near.z + c.z * 4.5 ]; out.lampTarget = [ near.x + Math.sin( near.yaw ) * 0.8, 5.8, near.z + Math.cos( near.yaw ) * 0.8 ];
		return out;

	} );
	h.log( JSON.stringify( a ) );
	h.assert( a.lens < 0.001 && a.lamp < 0.001, 'lenses and glow use the anchors' );
	h.assert( a.surface.every( ( d ) => d !== null && Math.abs( d ) < 0.08 ), 'the anchors lie on the surface of the model' );
	for ( const hour of [ 12, 22 ] ) {

		await h.debug( 'setTimeOfDay', hour );
		await h.debug( 'view', { eye: a.eye, target: a.target, fov: 40 } );
		await h.shot( `70-${ h.backend }-signal-${ hour }` );
		await h.debug( 'view', { eye: a.lampEye, target: a.lampTarget, fov: 45 } );
		await h.shot( `70-${ h.backend }-lamp-${ hour }` );

	}

}
