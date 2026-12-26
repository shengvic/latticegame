import { Group, Mesh, LatheGeometry, TorusGeometry, Vector2, MeshStandardNodeMaterial, MeshBasicNodeMaterial, CylinderGeometry, PlaneGeometry, AdditiveBlending } from 'three/webgpu';
import { Fn, vec3, float, floor, fract, mix, max, abs, smoothstep, clamp, positionLocal, normalWorld, fwidth, step, exp, uv } from 'three/tsl';
import { U, TEAL, GOLD, MAGENTA, rand3, applyShade, skyReflection } from './tsl/common.js';
import { MeshBuilder } from './mesh-builder.js';
import { WORLD } from '../core/config.js';
import { createVoidMaterial, createEdgeMaterial, createCurtainMaterial, createWaterMaterial } from './tsl/ground.js';

/** Radius of the Core Tower ("Tháp Thoi", a loom shuttle standing on its tip) at height fraction t. */
const spindle = ( t ) => 1.1 + 15.5 * Math.pow( Math.sin( Math.PI * Math.pow( t, 0.8 ) ), 1.15 ) * ( 1 - t * 0.25 ) + 10.5 * Math.exp( - t * 26 );

const line = ( x, w ) => { // glowing line at integer x, width in the same units, fades when thinner than a pixel

	const f = fwidth( x ).max( 1e-4 );
	const d = abs( fract( x.sub( 0.5 ) ).sub( 0.5 ) );
	return smoothstep( max( float( w ), f ), 0, d ).mul( clamp( float( w ).div( f ), 0.08, 1 ) );

};

function towerMaterial() {

	const m = new MeshStandardNodeMaterial( { name: 'core_tower' } );
	return applyShade( m, () => {

		// uv.x runs once around the tower; the seam sits at a multiple of every pattern below
		const p = uv(), y = positionLocal.y;
		const a = p.x;
		const h1 = line( a.mul( 10 ).add( y.div( 26 ) ), 0.035 ), h2 = line( a.mul( 10 ).sub( y.div( 26 ) ), 0.035 );
		const floors = line( y.div( 3.9 ), 0.09 );
		const run = exp( fract( y.div( 90 ).sub( U.time.mul( 0.06 ) ).add( floor( a.mul( 10 ).add( y.div( 26 ) ).add( 0.5 ) ).mul( 0.37 ) ) ).mul( - 5 ) );
		const cell = rand3( floor( a.mul( 60 ) ), floor( y.div( 3.9 ) ), float( 11 ) );
		const window = step( cell, U.lit.mul( 0.7 ) ).mul( float( 1 ).sub( floors ) ).mul( step( 9, y ) );
		const weave = max( h1, h2 );
		const albedo = mix( mix( vec3( 0.5, 0.47, 0.42 ), vec3( 0.09, 0.1, 0.13 ), smoothstep( 3, 14, y ) ), vec3( 0.55, 0.36, 0.12 ), weave ).toVar();
		albedo.mulAssign( float( 1 ).sub( floors.mul( 0.4 ) ) );
		const threads = GOLD.mul( h1.mul( run.mul( 2.2 ).add( 0.35 ) ) ).add( mix( TEAL, MAGENTA, smoothstep( 40, 210, y ) ).mul( h2 ).mul( run.mul( 0.9 ).add( 0.3 ) ) );
		const emit = threads.mul( U.night.mul( 1.9 ).add( 0.35 ) ).add( vec3( 1, 0.78, 0.5 ).mul( window ).mul( U.night ).mul( 0.55 ) );
		return { albedo, rough: float( 0.3 ), metal: float( 0.15 ), emit: emit.add( skyReflection( normalWorld, 0.1 ).mul( smoothstep( 3, 14, y ) ).mul( 0.8 ) ) };

	} );

}

function plazaMaterial( radius ) {

	const m = new MeshStandardNodeMaterial( { name: 'plaza_disc', polygonOffset: true, polygonOffsetFactor: - 2, polygonOffsetUnits: - 2 } );
	return applyShade( m, () => {

		const q = positionLocal.xz, r = q.length();
		const a = q.x.atan( q.y ).div( Math.PI * 2 ).add( 0.5 );
		const rings = line( r.div( 4 ), 0.012 ), rays = line( a.mul( 24 ), 0.012 ).mul( step( 14, r ) );
		const tile = rand3( floor( a.mul( 48 ) ), floor( r.div( 2 ) ), float( 3 ) );
		const albedo = mix( vec3( 0.3, 0.28, 0.25 ), vec3( 0.13, 0.13, 0.15 ), step( 0.5, fract( floor( r.div( 4 ) ).mul( 0.5 ) ) ) ).mul( tile.mul( 0.2 ).add( 0.85 ) );
		const wave = exp( fract( r.div( 30 ).sub( U.time.mul( 0.12 ) ) ).mul( - 6 ) );
		return { albedo, rough: float( 0.4 ), emit: GOLD.mul( max( rings, rays ) ).mul( wave.mul( 1.4 ).add( 0.25 ) ).mul( U.night.mul( 1.3 ).add( 0.25 ) ).mul( smoothstep( radius, radius - 1, r ) ) };

	} );

}

/** Builds the Core Tower, water bodies, harbour set pieces and the simulation edge. Returns { group, update(dt) }. */
export function createLandmarks( city, detailMaterial ) {

	const group = new Group();
	group.name = 'landmarks';
	const L = city.landmarks;
	const spinning = [];

	if ( L.coreTower ) {

		const { x, z, height, plazaRadius } = L.coreTower;
		const pts = [];
		for ( let k = 0; k <= 72; k ++ ) { const t = k / 72; pts.push( new Vector2( Math.max( 0.02, spindle( t ) * ( t > 0.985 ? ( 1 - t ) / 0.015 : 1 ) ), t * height ) ); }
		const tower = new Mesh( new LatheGeometry( pts, 48 ), towerMaterial() );
		tower.position.set( x, WORLD.kerb, z );
		tower.castShadow = tower.receiveShadow = true;
		tower.name = 'core_tower';
		group.add( tower );

		const disc = new Mesh( new CylinderGeometry( plazaRadius, plazaRadius, 0.02, 64 ), plazaMaterial( plazaRadius ) );
		disc.position.set( x, WORLD.kerb + 0.012, z ); disc.receiveShadow = true;
		group.add( disc );

		const gold = new MeshStandardNodeMaterial( { name: 'tower_rings', metalness: 0.6, roughness: 0.3, color: 0xc08a3c } );
		gold.emissiveNode = GOLD.mul( U.night.mul( 2.2 ).add( 0.25 ) );
		for ( const [ t, r, tilt, speed ] of [ [ 0.3, 24, 0.16, 0.12 ], [ 0.52, 27, - 0.12, - 0.09 ], [ 0.74, 19, 0.2, 0.16 ] ] ) {

			const ring = new Mesh( new TorusGeometry( r, 0.55, 6, 72 ), gold );
			ring.rotation.set( Math.PI / 2 + tilt, 0, 0, 'YXZ' );
			ring.position.set( x, t * height, z );
			group.add( ring );
			spinning.push( { ring, speed } );

		}

		// beacon thread rising from the tip
		const beam = new MeshBasicNodeMaterial( { name: 'tower_beam', transparent: true, depthWrite: false, fog: false, blending: AdditiveBlending } );
		beam.colorNode = Fn( () => GOLD.mul( smoothstep( 1, 0, uv().y ) ).mul( U.night.mul( 0.8 ).add( 0.08 ) ) )();
		const beacon = new Mesh( new CylinderGeometry( 0.15, 0.5, 300, 6, 1, true ), beam );
		beacon.position.set( x, height + 148, z );
		group.add( beacon );

	}

	const water = createWaterMaterial();
	if ( L.lake ) {

		const w = new Mesh( new PlaneGeometry( 170, 240 ).rotateX( - Math.PI / 2 ), water );
		w.position.set( L.lake.x, - 0.3, L.lake.z );
		group.add( w );

	}

	if ( L.dock ) {

		const b = L.dock.basin;
		const w = new Mesh( new PlaneGeometry( b.x1 - b.x0 + 2, b.z1 - b.z0 + 2 ).rotateX( - Math.PI / 2 ), water );
		w.position.set( ( b.x0 + b.x1 ) / 2, - 0.55, ( b.z0 + b.z1 ) / 2 );
		group.add( w );
		const mb = new MeshBuilder();
		mb.setInfo( 0, 0, 0, 0 ).setColor( 0x6a675f );
		mb.wall( b.x0, b.z0, b.x1, b.z0, - 1.4, 0.14 ); mb.wall( b.x1, b.z1, b.x0, b.z1, - 1.4, 0.14 );
		mb.wall( b.x0, b.z1, b.x0, b.z0, - 1.4, 0.14 ); mb.wall( b.x1, b.z0, b.x1, b.z1, - 1.4, 0.14 );
		for ( const c of [ L.crane1, L.crane2 ] ) if ( c ) crane( mb, c );
		if ( L.ship ) ship( mb, L.ship );
		const mesh = new Mesh( mb.build(), detailMaterial );
		mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'harbour';
		group.add( mesh );

	}

	// ---- simulation edge
	const E = WORLD.edge - 2, O = WORLD.bounds + 4;
	const voidPlane = new Mesh( new PlaneGeometry( 4800, 4800 ).rotateX( - Math.PI / 2 ), createVoidMaterial() );
	voidPlane.position.y = - 1.6; voidPlane.name = 'void';
	group.add( voidPlane );

	const rim = new MeshBuilder();
	const y = WORLD.kerb;
	const R0 = WORLD.half + WORLD.roadHalf.avenue;
	rim.setInfo( 0, 0, 0, 0 );
	rim.flat( - O, O, R0, O, y ); rim.flat( - O, O, - O, - R0, y ); rim.flat( - O, - R0, - R0, R0, y ); rim.flat( R0, O, - R0, R0, y );
	rim.wall( R0, R0, - R0, R0, 0, y ); rim.wall( - R0, - R0, R0, - R0, 0, y ); rim.wall( - R0, R0, - R0, - R0, 0, y ); rim.wall( R0, - R0, R0, R0, 0, y );
	const edge = new Mesh( rim.build(), createEdgeMaterial() );
	edge.receiveShadow = true; edge.name = 'edge';
	group.add( edge );

	const cur = new MeshBuilder();
	const C = E + 16;
	cur.wall( - C, C, C, C, 0, 50 ); cur.wall( C, C, C, - C, 0, 50 ); cur.wall( C, - C, - C, - C, 0, 50 ); cur.wall( - C, - C, - C, C, 0, 50 );
	const curtain = new Mesh( cur.build(), createCurtainMaterial() );
	curtain.name = 'curtain'; curtain.renderOrder = 5;
	group.add( curtain );

	return {
		group,
		update( dt ) { for ( const s of spinning ) s.ring.rotation.y += s.speed * dt; }
	};

}

function crane( mb, c ) {

	const { x, z } = c;
	mb.setInfo( 0, 0, 0.3, 0 ).setColor( 0xc4682a );
	for ( const sx of [ - 6, 6 ] ) for ( const sz of [ - 4, 4 ] ) mb.box( x + sx - 0.6, x + sx + 0.6, 0.1, 24, z + sz - 0.6, z + sz + 0.6 );
	for ( const sx of [ - 6, 6 ] ) mb.box( x + sx - 0.4, x + sx + 0.4, 9, 10, z - 4, z + 4, 63 );
	for ( const sz of [ - 4, 4 ] ) { mb.box( x - 6, x + 6, 22.4, 24, z + sz - 0.5, z + sz + 0.5, 63 ); mb.beam( [ x - 6, 10, z + sz ], [ x + 6, 22, z + sz ], 0.22 ); }
	mb.box( x - 1.4, x + 1.4, 24, 26, z - 16, z + 34, 63 );
	mb.box( x - 2.4, x + 2.4, 24, 28.5, z - 15, z - 8, 63 );
	mb.beam( [ x, 34, z ], [ x, 26, z + 33 ], 0.12 ); mb.beam( [ x, 34, z ], [ x, 26, z - 15 ], 0.12 );
	mb.box( x - 0.5, x + 0.5, 24, 34, z - 0.5, z + 0.5 );
	mb.setColor( 0x2c3036 ).box( x - 1.5, x + 1.5, 20.5, 23.6, z + 10, z + 13, 63 );
	mb.beam( [ x - 0.8, 20, z + 11.5 ], [ x - 0.8, 9, z + 11.5 ], 0.04 ); mb.beam( [ x + 0.8, 20, z + 11.5 ], [ x + 0.8, 9, z + 11.5 ], 0.04 );
	mb.setInfo( 5, 0.6, 0, 0 ).setColor( 0xff2a18 ).box( x - 0.3, x + 0.3, 34, 34.6, z - 0.3, z + 0.3 );

}

function ship( mb, s ) {

	const { x, z, length: l, width: w } = s, h = l / 2;
	const hull = [ [ - h, - w / 2 ], [ h - 14, - w / 2 ], [ h, 0 ], [ h - 14, w / 2 ], [ - h, w / 2 ] ];
	for ( const [ y0, y1, col ] of [ [ - 1.2, 0.6, 0x7a2a22 ], [ 0.6, 5.2, 0x23384a ] ] ) {

		mb.setInfo( 0, 0, 0.2, 0 ).setColor( col );
		for ( let k = 0; k < 5; k ++ ) { const a = hull[ ( k + 1 ) % 5 ], b = hull[ k ]; mb.wall( x + a[ 0 ], z + a[ 1 ], x + b[ 0 ], z + b[ 1 ], y0, y1 ); }

	}

	mb.setColor( 0x6d5a4c );
	for ( let k = 0; k < 5; k ++ ) { const a = hull[ k ], b = hull[ ( k + 1 ) % 5 ]; mb.tri( [ x, 5, z ], [ x + b[ 0 ], 5, z + b[ 1 ] ], [ x + a[ 0 ], 5, z + a[ 1 ] ] ); }
	mb.setColor( 0xd8d2c4 ).box( x - h + 3, x - h + 13, 5, 17, z - 6, z + 6 ).setColor( 0x1c252c ).box( x - h + 2.8, x - h + 13.2, 14, 15.6, z - 6.2, z + 6.2, 15 );
	mb.setColor( 0xb8542c ).cylinder( x - h + 5, z, 1.5, 1.3, 17, 22, 10 );
	const cols = [ 0x9c4a2f, 0x2f6e8c, 0x3f7f5b, 0xb58a2e, 0x7a7f86 ];
	for ( let i = 0; i < 7; i ++ ) for ( let j = - 2; j <= 2; j ++ ) for ( let k = 0; k < 1 + ( i * 7 + j * 3 + 9 ) % 3; k ++ ) {

		const cx = x - h + 19 + i * 6.4, cz = z + j * 2.6;
		mb.setInfo( 0, 0, 0.2, 2 ).setColor( cols[ ( i * 3 + j + k * 2 + 6 ) % 5 ] ).box( cx - 3, cx + 3, 5 + k * 2.6, 7.58 + k * 2.6, cz - 1.22, cz + 1.22 );

	}

}
