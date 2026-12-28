/** Detail levels, culling and shadow limits: counts fall with distance, the switch has hysteresis, big crowds stay in budget. */
export async function run( page, h ) {

	await h.debug( 'startNewGame', { hour: 14 } );
	const r = await page.evaluate( async () => {

		const g = window.__game, { SHADOW_LAYER } = await import( './src/core/culling.js' ), models = g.assets.manifest.models;
		for ( const n of [ 'traffic', 'pedestrians', 'enforcers', 'missions' ] ) for ( const f of [ 'update', 'fixedUpdate' ] ) if ( g.systems[ n ][ f ] ) g.systems[ n ][ f ] = () => {};
		for ( const v of [ ...g.entities.vehicles ] ) g.entities.remove( v );
		for ( const c of [ ...g.entities.characters ] ) if ( c !== g.player.character ) g.entities.remove( c );
		g.entities.flush();
		const lane = g.world.city.nearestLane( 76, 330, { heading: Math.PI } ), out = { lods: Object.values( models ).filter( ( m ) => m.lods ).length };
		const tris = ( o ) => o.geometry.index.count / 3 * ( o.isInstancedMesh ? o.count : o.geometry.instanceCount ?? 1 );
		const sum = ( root, shadow ) => { let t = 0; root.traverseVisible( ( o ) => { if ( o.isMesh && ( o.layers.isEnabled( SHADOW_LAYER ) === shadow || ( shadow && o.castShadow ) ) && ( shadow || o.layers.isEnabled( 0 ) ) ) t += tris( o ); } ); return t; };
		const man_ = ( shadow ) => { const { visual } = man, parts = shadow ? visual.model.shadow : visual.model.levels.flat(); return parts.reduce( ( t, p ) => t + ( p.mesh.visible ? tris( p.mesh ) : 0 ), 0 ); }; // the only office worker around
		const view = ( v ) => { g.debug.view( v ); g.visuals.commit(); }; // people are handed over right before drawing
		const look = ( d ) => view( { eye: [ lane.x, 1.7, lane.z + d ], target: [ lane.x, 1, lane.z ], fov: 62 } );
		g.debug.teleport( lane.x + 1, lane.z, 0 );

		// one car and one person at growing distances
		const car = g.entities.spawnVehicle( 'veh_hatch', lane, 0 ), man = g.entities.spawnCharacter( 'char_ped_office', { x: lane.x - 1.6, z: lane.z }, 0 );
		out.car = []; out.man = []; out.real = g.vehicleRenderer.sets.veh_hatch.real;
		for ( const d of [ 5, 12, 20, 30, 60, 100 ] ) { look( d ); out.car.push( [ d, car.lod, sum( g.vehicleRenderer.group, false ) ] ); out.man.push( [ d, man.visual.lod, man_( false ) ] ); }

		// hysteresis: walking to and fro around the switch distance does not flicker
		const D = ( models.veh_hatch?.lods?.[ 0 ].distance ?? 40 ) * g.quality.lodScale;
		look( D * 0.8 ); let flips = 0, last = car.lod;
		for ( let k = 0; k < 40; k ++ ) { look( D * ( k % 2 ? 1.03 : 0.97 ) ); if ( car.lod !== last ) { flips ++; last = car.lod; } }
		look( D * 1.2 ); out.hysteresis = { flips, far: car.lod }; look( D * 0.8 ); out.hysteresis.near = car.lod;

		// zooming in brings the detail back
		g.debug.view( { eye: [ lane.x, 1.7, lane.z + D * 1.3 ], target: [ lane.x, 1, lane.z ], fov: 62 } ); const wide = car.lod;
		g.debug.view( { eye: [ lane.x, 1.7, lane.z + D * 1.3 ], target: [ lane.x, 1, lane.z ], fov: 25 } ); out.zoom = [ wide, car.lod ];

		// behind the camera nothing is drawn, but a close caster keeps its shadow
		look( 4 ); const e = [ lane.x, 1.7, lane.z + 4 ];
		view( { eye: e, target: [ e[ 0 ], 1, e[ 2 ] + 10 ], fov: 62 } );
		out.behind = [ sum( g.vehicleRenderer.group, false ), man_( false ) ];
		look( 6 ); out.shadow = [ sum( g.vehicleRenderer.group, true ), man_( true ) ];

		// the body on the GPU is the one three.js would skin from the same bones, in both detail levels: compare a few hundred
		// vertices, worked out from the crowd texture, with SkinnedMesh.getVertexPosition() of the model file
		const { Vector3, Matrix4 } = await import( 'three/webgpu' ), v = man.visual, crowd = g.visuals.crowd;
		const files = [ g.assets.getModel( 'char_ped_office' ), ...( g.assets.getModel( 'char_ped_office' )?.lods ?? [] ) ];
		man.setMove( 0, 1, 1.5 ); g.debug.step( 0.5 ); look( 6 );
		if ( ! v.blocky ) {

			v.nodes[ 0 ].updateWorldMatrix( true, true ); v.root.updateMatrix();
			for ( const n of v.nodes ) n.updateWorldMatrix( true, false );
			const mesh = v.model.levels[ v.lod ][ 0 ].mesh, rows = mesh.geometry.attributes.iRow.array, data = crowd.texture.image.data, stride = crowd.width * 4;
			out.crowd = { rows: crowd.used, instances: mesh.geometry.instanceCount };
			out.pose = files.map( ( f ) => {

				let skin; f.root.traverse( ( o ) => { if ( o.isSkinnedMesh ) skin ??= o; } );
				const bones = v.model.skins[ 0 ].skeleton.bones.map( ( b ) => v.bones[ b.name ] ), index = skin.geometry.attributes.skinIndex, weight = skin.geometry.attributes.skinWeight, position = skin.geometry.attributes.position;
				const inverses = v.model.skins[ 0 ].skeleton.boneInverses, names = v.model.skins[ 0 ].skeleton.bones.map( ( b ) => b.name ), own = skin.skeleton.bones.map( ( b ) => names.indexOf( b.name ) );
				let worst = 0;
				const p = new Vector3(), want = new Vector3(), t = new Vector3(), m = new Matrix4(), body = new Vector3(), got = new Vector3();
				for ( let i = 0; i < position.count; i += 17 ) {

					p.fromBufferAttribute( position, i ); want.set( 0, 0, 0 ); body.set( 0, 0, 0 );
					for ( let k = 0; k < 4; k ++ ) {

						const w = weight.getComponent( i, k ), j = own[ index.getComponent( i, k ) ];
						if ( ! w ) continue;
						want.addScaledVector( t.copy( p ).applyMatrix4( skin.bindMatrix ).applyMatrix4( m.multiplyMatrices( bones[ j ].matrixWorld, inverses[ j ] ) ), w );
						const o = rows[ 0 ] * stride + 16 + j * 12, line = ( r ) => data[ o + r ] * p.x + data[ o + r + 1 ] * p.y + data[ o + r + 2 ] * p.z + data[ o + r + 3 ];
						body.x += line( 0 ) * w; body.y += line( 4 ) * w; body.z += line( 8 ) * w;

					}

					const o = rows[ 0 ] * stride, line = ( r ) => data[ o + r ] * body.x + data[ o + r + 1 ] * body.y + data[ o + r + 2 ] * body.z + data[ o + r + 3 ];
					worst = Math.max( worst, got.set( line( 0 ), line( 4 ), line( 8 ) ).distanceTo( want ) );

				}

				return worst;

			} );

		}

		// a weapon in the hand points where the body looks
		g.systems.combat.arm( man, 'pistol' ); man.stop(); man.face( 0.7 ); man.setAim( true, 0 ); g.debug.step( 1 );
		const gun = v.attached[ 0 ], back = new Vector3(), front = new Vector3();
		gun.updateWorldMatrix( true, false );
		back.set( 0, 0, 0 ).applyMatrix4( gun.matrixWorld ); front.set( 0, 0, 1 ).applyMatrix4( gun.matrixWorld ).sub( back ).normalize();
		out.barrel = [ front.x * Math.sin( man.heading ) + front.z * Math.cos( man.heading ), front.y ];

		// props: all visible ones are drawn once, the detailed level only close by
		const P = g.world.props, near = {};
		g.debug.view( 'street' );
		for ( const k in P.kinds ) if ( P.kinds[ k ].levels.length > 1 ) near[ k ] = [ ...P.kinds[ k ].counts, P.kinds[ k ].shadowCount ];
		out.props = near; out.propTris = [ sum( P.group, false ), sum( P.group, true ) ];

		// more vehicles than the cap in one spot: no overflow, the nearest are kept
		const many = []; for ( let k = 0; k < 150; k ++ ) many.push( g.entities.spawnVehicle( 'veh_scooter', { x: lane.x - 6 + ( k % 10 ) * 1.2, z: lane.z - 10 - Math.floor( k / 10 ) * 2.5 }, 0 ) );
		look( 3 ); const part = g.vehicleRenderer.sets.veh_scooter;
		out.cap = { drawn: part.levels.reduce( ( s, l ) => s + l[ 0 ].n, 0 ), capacity: part.levels[ 0 ][ 0 ].mesh.instanceMatrix.count, visible: many.filter( ( q ) => q.seen ).length };
		await g.debug.frames( 2 );
		for ( const q of many ) g.entities.remove( q ); g.entities.flush();
		return out;

	} );
	h.log( JSON.stringify( r ) );
	const falls = ( l ) => l.every( ( q, i ) => i === 0 || q[ 2 ] <= l[ i - 1 ][ 2 ] );
	if ( r.real ) {

		h.assert( falls( r.car ) && r.car[ 0 ][ 2 ] > 3 * r.car.at( - 1 )[ 2 ], 'vehicle triangles fall with distance' );
		h.assert( falls( r.man ) && r.man[ 0 ][ 2 ] > 3 * r.man[ 3 ][ 2 ] && r.man[ 3 ][ 2 ] > 0, 'character triangles fall with distance' );
		h.assert( r.hysteresis.flips === 0 && r.hysteresis.far === 1 && r.hysteresis.near === 0, 'hysteresis' );
		h.assert( r.zoom[ 0 ] === 1 && r.zoom[ 1 ] === 0, 'zoom' );
		h.assert( r.pose.length > 1 && Math.max( ...r.pose ) < 0.002 && r.crowd.instances === 1, `all levels follow the bones: ${ JSON.stringify( [ r.pose, r.crowd ] ) }` );

	}

	h.assert( r.barrel[ 0 ] > 0.97, `the pistol points forward: ${ r.barrel }` );
	h.assert( r.behind[ 0 ] === 0 && r.behind[ 1 ] === 0, 'nothing drawn behind the camera' );
	h.assert( r.shadow[ 0 ] > 0 && r.shadow[ 1 ] > 0, 'shadows near the player' );
	h.assert( r.cap.drawn === Math.min( r.cap.visible, r.cap.capacity * 2 ) && r.cap.drawn <= 150, 'a crowd of one type is drawn' );

	// budget: 36 vehicles and 40 people around the player, on the low preset
	const s = await page.evaluate( async () => {

		const g = window.__game, d = g.debug;
		g.camera.override = null; d.startNewGame( { hour: 14 } );
		const p = g.player, rng = new g.rng.constructor( 77 ), V = [ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ], C = [ 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder', 'char_guard' ];
		for ( let k = 0; k < 36; k ++ ) { const q = g.world.city.randomLanePoint( rng, p.x, p.z, { min: 8, max: 110 } ); d.spawnVehicle( V[ k % 6 ], q.x, q.z, q.heading ); }
		for ( let k = 0; k < 40; k ++ ) { const q = g.world.city.randomWalkNode( rng, p.x, p.z, { min: 3, max: 70 } ); d.spawnCharacter( C[ k % 5 ], q.x, q.z, k ); }
		d.step( 0.5 ); await d.frames( 3 );
		return d.stats();

	} );
	h.log( JSON.stringify( s ) );
	h.assert( s.triangles < 650000 && s.drawCalls < 220, `low preset budget (${ s.triangles } triangles, ${ s.drawCalls } calls)` );
	await h.shot( `70-${ h.backend }-lod` );

}
