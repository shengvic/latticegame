import { Fn, attribute, uv, vec2, vec3, vec4, float, max, min, mix, smoothstep, step, abs, select, exp, cross, normalize, uniform, cameraPosition, varyingProperty } from 'three/tsl';
import { Color } from 'three/webgpu';
import { FX, InstanceRing, createInstancedMesh, showInstances, createFxMaterial, fogAt } from './fx-core.js';
import { calmFlashes } from './flash-guard.js';
import { U, valueNoise } from '../world/tsl/common.js';

/**
 * Light that hangs in the air: halos around street lamps and neon, the cones under the lamps, headlight beams and the red and blue glow
 * of patrol cars. Dim in clear air, strong in haze and rain. Two draw calls for the whole city: one buffer that is written once (lamps and
 * signs never move; the vertex shader folds away what is far or dark) and a small one that is refilled every frame with the closest vehicles.
 */
const CARS = { low: 0, medium: 12, high: 24, ultra: 32 }, MAX = 80;
/** Metres beyond which the haze around lamps / vehicles is not drawn. */
const FAR = 190, CAR_FAR = 75;

export function createAirLights( game ) {

	const air = uniform( 0 ), reach = uniform( FAR );
	let still = null, moving = null, lamps = null, slots = null, on = true, look = 0;
	const siren = { x: 0, y: 0, z: 0, k: 0, r: 1, g: 0, b: 0 };

	/** One light: halo of `radius`, cone along (dx, dy, dz) that is `length` long and `width` wide at its end, disc = share of light on the ground below. */
	function put( ring, x, y, z, radius, r, g, b, disc, dx, dy, dz, length, width, floor ) {

		const o = ring.alloc(), a = ring.array;
		a[ o ] = x; a[ o + 1 ] = y; a[ o + 2 ] = z; a[ o + 3 ] = radius;
		a[ o + 4 ] = r; a[ o + 5 ] = g; a[ o + 6 ] = b; a[ o + 7 ] = disc;
		a[ o + 8 ] = dx; a[ o + 9 ] = dy; a[ o + 10 ] = dz; a[ o + 11 ] = length;
		a[ o + 12 ] = width; a[ o + 13 ] = floor; a[ o + 14 ] = ( x * 0.37 + z * 0.61 ) % 40; a[ o + 15 ] = 0;
		return o;

	}

	function build() {

		const props = game.world.props?.lamps, neon = ( game.world.mesh?.emitters ?? [] ).filter( ( e ) => e.y !== undefined ), c = new Color();
		const count = ( props?.list.length ?? 0 ) + neon.length;
		still = new InstanceRing( [ Math.max( 1, count ) ], [ 'lA', 'lB', 'lC', 'lD' ], [] );
		slots = new Map(); lamps = props;
		if ( props ) for ( let i = 0; i < props.list.length; i ++ ) {

			slots.set( props.list[ i ], i );
			put( still, 0, 0, 0, 0, 0, 0, 0, 0, 0, - 1, 0, 1, 0, 0 );

		}

		for ( const e of neon ) {

			c.set( e.color );
			const k = 0.36 * ( e.power ?? 0.6 );
			put( still, e.x, e.y, e.z, Math.min( 6.5, 1.6 + e.radius * 0.3 ), c.r * k, c.g * k, c.b * k, 0, 0, - 1, 0, 0, 0, 0 );

		}

		placeLamps();

	}

	/** (Re)writes every street lamp: at the start, when the real model with its own lamp head has arrived, and after a new game. */
	function placeLamps() {

		if ( ! lamps ) return;
		const a = still.array, p = lamps.points;
		for ( let i = 0; i < lamps.list.length; i ++ ) {

			const o = i * still.stride, q = lamps.list[ i ], lit = q.alive !== false ? 1 : 0, y = p[ i * 3 + 1 ], floor = game.world.city.groundHeight( p[ i * 3 ], p[ i * 3 + 2 ] );
			a[ o ] = p[ i * 3 ]; a[ o + 1 ] = y; a[ o + 2 ] = p[ i * 3 + 2 ]; a[ o + 3 ] = 2.7;
			a[ o + 4 ] = 0.42 * lit; a[ o + 5 ] = 0.24 * lit; a[ o + 6 ] = 0.095 * lit; a[ o + 7 ] = 0;
			a[ o + 8 ] = 0; a[ o + 9 ] = - 1; a[ o + 10 ] = 0; a[ o + 11 ] = Math.max( 0.5, y - floor ); a[ o + 12 ] = 2.5; a[ o + 13 ] = floor; a[ o + 14 ] = i % 40; a[ o + 15 ] = 1;
			still.touch( i );

		}

	}

	/** Lamps that were knocked over are put up again out of sight, without an event. */
	function checkLamps() {

		if ( lamps ) for ( let i = 0; i < lamps.list.length; i ++ ) if ( ( still.array[ i * still.stride + 4 ] > 0 ) !== ( lamps.list[ i ].alive !== false ) ) { placeLamps(); return; }

	}

	/** Vehicles with their lamps on: beams for the closest ones, and the glow around patrol cars. */
	function vehicles() { // writes the buffer itself: a call with this many fractions would leave them all on the heap

		const limit = CARS[ game.qualityName ] ?? 24, dark = U.lamp.value, cam = game.render.camera.position, list = game.entities.vehicles, a = moving.array;
		siren.k = 0;
		let n = 0, best = 60 * 60;
		const calm = calmFlashes( game );
		for ( let i = 0; i < list.length && n < limit; i ++ ) {

			const v = list[ i ];
			if ( v.removed || v.hidden || ! v.seen ) continue;
			const r = v.render, dx = r.x - cam.x, dz = r.z - cam.z, d2 = dx * dx + dz * dz;
			if ( d2 > CAR_FAR * CAR_FAR ) continue;
			const s = Math.sin( r.heading ), c = Math.cos( r.heading ), lamp = game.vehicleRenderer.lamps( v.def ), fade = 1 - d2 / ( CAR_FAR * CAR_FAR );
			if ( v.lights && dark > 0.05 && ! v.destroyed ) {

				const { x, y, z } = lamp.head, k = dark * fade * ( v === game.player.vehicle ? 0.5 : 1 );
				for ( let side = - 1; side <= 1; side += 2 ) {

					if ( x === 0 && side > 0 ) break;
					const lx = side * x;
					const o = n * moving.stride, px = r.x + c * lx + s * z, pz = r.z - s * lx + c * z;
					a[ o ] = px; a[ o + 1 ] = r.y + y; a[ o + 2 ] = pz; a[ o + 3 ] = 0.95;
					a[ o + 4 ] = 0.5 * k; a[ o + 5 ] = 0.42 * k; a[ o + 6 ] = 0.3 * k; a[ o + 7 ] = 0;
					a[ o + 8 ] = s * 0.996; a[ o + 9 ] = - 0.045; a[ o + 10 ] = c * 0.996; a[ o + 11 ] = 13;
					a[ o + 12 ] = 1.5; a[ o + 13 ] = 0; a[ o + 14 ] = ( px * 0.37 + pz * 0.61 ) % 40; a[ o + 15 ] = 0;
					moving.touch( n ++ );

				}

			}

			if ( v.sirenOn && lamp.siren ) {

				// two lamps that take turns; with reduced flashing they swell slowly and neither goes dark
				const w = Math.sin( game.time * ( calm ? 2.6 : 9 ) + v.id ), red = calm ? 0.55 + 0.45 * w : w > 0 ? 1 : 0.1, blue = calm ? 0.55 - 0.45 * w : w > 0 ? 0.1 : 1;
				const y = r.y + lamp.siren.y, z = lamp.siren.z, k = ( 0.4 + 0.6 * dark ) * fade, g = game.world.city.groundHeight( r.x, r.z );
				for ( let side = - 1; side <= 1; side += 2 ) {

					const q = side * v.def.size[ 1 ] * 0.42, l = side < 0 ? red : blue;
					const o = n * moving.stride;
					a[ o ] = r.x + c * q + s * z; a[ o + 1 ] = y; a[ o + 2 ] = r.z - s * q + c * z; a[ o + 3 ] = 3.4;
					a[ o + 4 ] = ( side < 0 ? 0.62 : 0.03 ) * l * k; a[ o + 5 ] = ( side < 0 ? 0.02 : 0.1 ) * l * k; a[ o + 6 ] = ( side < 0 ? 0.03 : 0.7 ) * l * k; a[ o + 7 ] = 1;
					a[ o + 8 ] = 0; a[ o + 9 ] = - 1; a[ o + 10 ] = 0; a[ o + 11 ] = 0;
					a[ o + 12 ] = 0; a[ o + 13 ] = g; a[ o + 14 ] = 0; a[ o + 15 ] = 0;
					moving.touch( n ++ );

				}

				if ( d2 < best ) { best = d2; siren.x = r.x + s * z; siren.y = y + 0.7; siren.z = r.z + c * z; siren.k = k; siren.r = red * red; siren.g = 0.08 * blue; siren.b = blue * blue; }

			}

		}

		moving.count = n;

	}

	return {

		/** Closest siren in view, for a pooled light (see effects.js). k = 0: none. */
		siren,
		/** Switch for slow machines. */
		get on() { return on; }, set on( v ) { on = v; },
		get count() { return ( still?.capacity ?? 0 ) + ( moving?.count ?? 0 ); },

		init() {

			build();
			moving = new InstanceRing( [ MAX ], [ 'lA', 'lB', 'lC', 'lD' ], [] );
			const material = createMaterial( air, reach ), geometry = buildGeometry();
			this.mesh = createInstancedMesh( 'fx_air_still', geometry, still, material, 3 );
			this.meshMoving = createInstancedMesh( 'fx_air_moving', geometry, moving, material, 3 );
			game.render.scene.add( this.mesh, this.meshMoving );
			game.events.on( 'assets:model', ( e ) => { if ( e.id === 'prop_lamp' ) placeLamps(); } );
			game.events.on( 'prop:broken', ( { prop } ) => {

				const i = slots.get( prop );
				if ( i === undefined ) return;
				const o = i * still.stride;
				still.array[ o + 4 ] = still.array[ o + 5 ] = still.array[ o + 6 ] = 0;
				still.touch( i );

			} );

		},

		update( dt, warm ) {

			const w = game.world.env.weather, show = on && game.qualityName !== 'low';
			// clear air shows a hint of light, moist air a lot
			air.value = 0.3 + 0.7 * Math.min( 1, w.rain + 0.35 * w.wet + 0.25 * Math.max( 0, ( w.fog ?? 1 ) - 1 ) );
			showInstances( this.mesh, show && U.lamp.value > 0.03 ? still.capacity : warm ? 1 : 0 );
			if ( show ) { vehicles(); moving.flush(); } else { moving.count = 0; siren.k = 0; }
			showInstances( this.meshMoving, moving.count || ( warm ? 1 : 0 ) );
			if ( ( look -= dt ) < 0 ) { look = 2; checkLamps(); }
			still.flush();

		},

		reset() { placeLamps(); siren.k = 0; },
		dispose() { for ( const m of [ this.mesh, this.meshMoving ] ) { m?.removeFromParent(); m?.geometry.dispose(); } this.mesh?.material.dispose(); }

	};

}

/** Part 0: halo that faces the camera, 1: cone along its axis, 2: disc on the ground. */
function buildGeometry() {

	const position = [], uvs = [], part = [], index = [];
	for ( let k = 0; k < 3; k ++ ) { const b = k * 4; position.push( - 0.5, - 0.5, 0, 0.5, - 0.5, 0, 0.5, 0.5, 0, - 0.5, 0.5, 0 ); uvs.push( 0, 0, 1, 0, 1, 1, 0, 1 ); part.push( k, k, k, k ); index.push( b, b + 1, b + 2, b, b + 2, b + 3 ); }
	return { position, uv: uvs, part, index };

}

function createMaterial( air, reach ) {

	const m = createFxMaterial( 'fx_air' );
	const A = attribute( 'lA', 'vec4' ), B = attribute( 'lB', 'vec4' ), C = attribute( 'lC', 'vec4' ), D = attribute( 'lD', 'vec4' ), P = attribute( 'aPart', 'float' );
	const vA = varyingProperty( 'vec4', 'vAirA' ), vCol = varyingProperty( 'vec4', 'vAirCol' );

	m.positionNode = Fn( () => {

		const q = uv().sub( 0.5 ).toVar(), isHalo = step( P, 0.5 ), isCone = step( abs( P.sub( 1 ) ), 0.5 ), isDisc = step( 1.5, P );
		const toCam = cameraPosition.sub( A.xyz ).toVar(), dist = max( toCam.length(), 0.01 ).toVar(), dir = toCam.div( dist ).toVar();
		const right = normalize( vec3( dir.z, 0.00001, dir.x.negate() ) ), up = cross( dir, right );

		// halo: moved towards the camera so that the wall or lamp behind does not cut it in half, and shrunk to look the same size
		const pull = min( A.w.mul( 0.55 ), dist.mul( 0.4 ) ), shrink = float( 1 ).sub( pull.div( dist ) );
		const halo = A.xyz.add( dir.mul( pull ) ).add( right.mul( q.x ).sub( up.mul( q.y ) ).mul( A.w.mul( 2 ).mul( shrink ) ) );

		// cone: a flat strip that turns around its axis; it disappears when one looks along it
		const v = uv().y, axis = C.xyz, sideways = cross( axis, dir ).toVar(), edge = sideways.length().toVar();
		const side = sideways.div( max( edge, 0.001 ) );
		const cone = A.xyz.add( axis.mul( v.mul( C.w ) ) ).add( side.mul( q.x.mul( 2 ).mul( mix( float( 0.14 ), D.x, v ) ).mul( 1.5 ) ) );

		const disc = vec3( A.x, D.y.add( 0.04 ).add( dist.mul( 0.0012 ) ), A.z ).add( vec3( q.x, 0, q.y ).mul( A.w.mul( 2.6 ) ) );
		const p = halo.mul( isHalo ).add( cone.mul( isCone ) ).add( disc.mul( isDisc ) ).toVar();

		const far = smoothstep( reach, reach.mul( 0.6 ), dist );
		// close up the halo would only be a veil over the picture
		const near = smoothstep( 0.6, 1.8, dist.div( A.w ) );
		// a headlight shines one way: from behind there is no halo, or it would show through the body of the car
		const ahead = mix( smoothstep( - 0.2, 0.35, axis.dot( dir ) ), float( 1 ), max( step( C.y, - 0.5 ), step( C.w, 0.01 ) ) );
		const strength = isHalo.mul( air ).mul( near ).mul( ahead ).add( isCone.mul( max( air.sub( 0.22 ), 0 ) ).mul( smoothstep( 0.12, 0.6, edge ) ).mul( smoothstep( 1, 4, dist ) ).mul( 0.8 ) ).add( isDisc.mul( B.w ).mul( 0.55 ) );
		const lit = mix( U.lamp, float( 1 ), B.w ).mul( far ).mul( strength ).toVar();
		const fog = fogAt( A.xyz );
		vA.assign( vec4( uv(), P, D.z ) );
		vCol.assign( vec4( B.xyz.mul( lit ).mul( float( 1 ).sub( fog.w.mul( 0.7 ) ) ), v.mul( C.w ) ) );
		const used = lit.mul( max( B.x, max( B.y, B.z ) ) ).greaterThan( 0.002 ).and( isCone.mul( step( C.w, 0.01 ) ).lessThan( 0.5 ) );
		return select( used, p, vec3( 0, - 3000, 0 ) );

	} )();

	m.colorNode = Fn( () => {

		const q = vA.xy.sub( 0.5 ).mul( 2 ), r2 = q.x.mul( q.x ).add( q.y.mul( q.y ) ), part = vA.z;
		const isCone = step( abs( part.sub( 1 ) ), 0.5 );
		// two gaussians: a bright heart and a wide skirt that ends exactly at the rim
		const round = exp( r2.mul( - 14 ) ).mul( 0.8 ).add( exp( r2.mul( - 3.6 ) ).mul( 0.36 ) ).sub( 0.0098 ).max( 0 );
		// moist air is not even: slow swathes drift through the cone
		const drift = valueNoise( vec2( q.x.mul( 1.6 ).add( vA.w ), vCol.w.mul( 0.55 ).add( FX.time.mul( 0.35 ) ) ) ).mul( 0.7 ).add( 0.62 );
		const v = vA.y, along = smoothstep( 0, 0.05, v ).mul( exp( v.mul( - 1.9 ) ).sub( 0.1496 ).max( 0 ) );
		const cone = exp( q.x.mul( q.x ).mul( - 5.5 ) ).sub( 0.0041 ).max( 0 ).mul( along ).mul( drift );
		return vec4( vCol.xyz.mul( mix( round, cone.mul( 0.75 ), isCone ) ), 0 );

	} )();
	return m;

}
