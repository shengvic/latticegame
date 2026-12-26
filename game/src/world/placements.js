import { DIRS, PARKING_OFFSET } from './roads.js';

/** Street furniture, parking spots, power lines and points of interest. Pure data. */
export function placeStreetFurniture( city, ctx, rng ) {

	const { net } = city;
	const r = rng.fork( 'furniture' );
	const mouths = net.alleys.flatMap( ( a ) => [ [ a.x0, a.z0 ], [ a.x1, a.z1 ] ] );
	const nearMouth = ( x, z, d ) => mouths.some( ( m ) => Math.abs( m[ 0 ] - x ) < d && Math.abs( m[ 1 ] - z ) < d );

	for ( const e of net.edges ) {

		const alongX = e.axis === 'x';
		const at = ( t, off ) => alongX ? [ e.x0 + t, e.z0 + off ] : [ e.x0 + off, e.z0 + t ];
		for ( const side of [ 1, - 1 ] ) {

			// Heading from the kerb towards the road, and the travel direction of the lane on this side.
			const toRoad = alongX ? ( side > 0 ? Math.PI : 0 ) : ( side > 0 ? - Math.PI / 2 : Math.PI / 2 );
			const travel = alongX ? ( side > 0 ? 1 : 3 ) : ( side > 0 ? 2 : 0 );
			const district = city.districtAt( ...at( e.length / 2, side * ( e.half + 8 ) ) );
			const kerb = side * ( e.half + 0.7 );
			const outer = Math.abs( at( 0, kerb )[ alongX ? 1 : 0 ] ) > 565;

			// Lamps, staggered between the two sides, trees (avenues, lakeside) in between.
			const step = 27;
			for ( let t = side > 0 ? 8 : 8 + step / 2; t < e.length - 6; t += step ) {

				const [ x, z ] = at( t, kerb );
				if ( ! nearMouth( x, z, 5 ) ) ctx.props.add( 'prop_lamp', x, z, toRoad );
				const [ tx, tz ] = at( t + step / 2, kerb + side * 0.3 );
				if ( t + step / 2 > e.length - 8 || nearMouth( tx, tz, 7 ) ) continue;
				const green = district === 'lakeside' ? 0.9 : e.cls === 'avenue' ? 0.85 : district === 'residential' ? 0.5 : 0.12;
				if ( r.chance( green ) && district !== 'harbor' ) ctx.props.add( e.cls === 'avenue' && district === 'downtown' ? 'prop_tree_palm' : 'prop_tree_a', tx, tz, r.range( 0, 6.28 ), { scale: r.range( 0.75, 1 ) } );
				else if ( r.chance( 0.55 ) ) ctx.props.add( r.pick( [ 'prop_bin', 'prop_hydrant', 'prop_bin', 'prop_planter' ] ), tx, tz, toRoad );

			}

			if ( outer ) continue;

			// Tangled power lines on one side of the smaller streets.
			if ( side > 0 && e.cls === 'street' && ( district === 'oldquarter' || district === 'residential' || district === 'harbor' ) ) {

				const n = Math.max( 2, Math.round( e.length / 24 ) );
				let prev = null;
				for ( let k = 0; k < n; k ++ ) {

					let t = 4 + ( e.length - 8 ) * k / ( n - 1 );
					let [ x, z ] = at( t, kerb - side * 0.25 );
					if ( nearMouth( x, z, 5 ) ) [ x, z ] = at( t += 6, kerb - side * 0.25 );
					ctx.props.add( 'prop_pole', x, z, alongX ? 0 : Math.PI / 2 );
					if ( prev ) city.wires.push( [ prev[ 0 ], prev[ 1 ], x, z ] );
					prev = [ x, z ];

				}

			}

			// Life against the shopfronts.
			for ( let t = 14; t < e.length - 14; t += r.range( 16, 30 ) ) {

				const [ x, z ] = at( t, side * ( e.half + 2.75 ) );
				if ( nearMouth( x, z, 5 ) ) continue;
				const roll = r.next();
				if ( district === 'oldquarter' && roll < 0.5 ) ctx.props.add( 'prop_stall', x, z, toRoad );
				else if ( district === 'downtown' && roll < 0.4 ) ctx.props.add( roll < 0.2 ? 'prop_vending' : 'prop_bench', x, z, toRoad );
				else if ( district === 'residential' && roll < 0.3 ) ctx.props.add( roll < 0.12 ? 'prop_stall' : 'prop_vending', x, z, toRoad );
				else if ( district === 'harbor' && roll < 0.3 ) ctx.props.add( roll < 0.15 ? 'prop_crate' : 'prop_cone', x, z, toRoad );

			}

			if ( e.cls === 'avenue' && e.length > 60 && r.chance( 0.5 ) ) {

				const [ x, z ] = at( e.length * 0.5 + 5, side * ( e.half + 1.1 ) );
				ctx.props.clear( x, z, 3.2 );
				ctx.props.add( 'prop_busstop', x, z, toRoad );

			}

			// Kerbside parking on streets.
			if ( e.cls === 'street' ) {

				const heading = Math.atan2( DIRS[ travel ][ 0 ], DIRS[ travel ][ 1 ] );
				const scooters = district === 'oldquarter' ? 0.65 : 0.25;
				for ( let t = 13; t < e.length - 13; t += 6.6 ) {

					const [ x, z ] = at( t, side * PARKING_OFFSET );
					if ( nearMouth( x, z, 9 ) ) continue;
					if ( r.chance( scooters ) ) {

						for ( let k = - 2; k <= 2; k ++ ) {

							const [ sx, sz ] = at( t + k * 1.05, side * PARKING_OFFSET );
							city.parking.push( { id: city.parking.length, x: sx, z: sz, heading: toRoad, size: 'scooter', edge: e.id, district } );

						}

					} else city.parking.push( { id: city.parking.length, x, z, heading, size: 'car', edge: e.id, district } );

				}

			}

		}

	}

	// One signal head per approach on the far right corner, facing the traffic it controls.
	for ( const n of net.intersections ) {

		if ( ! n.signal ) continue;
		for ( let d = 0; d < 4; d ++ ) {

			if ( n.edges[ ( d + 2 ) % 4 ] < 0 ) continue;
			const [ fx, fz ] = DIRS[ d ];
			const f = ( fx ? n.hx : n.hz ) + 0.8, s = ( fx ? n.hz : n.hx ) + 0.8;
			const x = n.x + fx * f - fz * s, z = n.z + fz * f + fx * s;
			const yaw = Math.atan2( - fx, - fz );
			const prop = ctx.props.add( 'prop_trafficlight', x, z, yaw );
			city.signalHeads.push( { prop, inter: n.id, axis: d % 2 ? 'ew' : 'ns', x, z, yaw } );

		}

	}

	// Posts that keep cars out of the alleys.
	for ( const a of net.alleys ) for ( const [ x, z ] of [ [ a.x0, a.z0 ], [ a.x1, a.z1 ] ] ) {

		const v = a.x0 === a.x1;
		for ( const o of [ - 0.95, 0.95 ] ) ctx.props.add( 'prop_bollard', x + ( v ? o : 0 ), z + ( v ? 0 : o ), 0 );

	}

}

/** Targets are rough map positions; each POI snaps to the nearest free sidewalk spot. */
const POI_TARGETS = {
	spawn: [ [ - 300, - 300 ] ],
	clinic: [ [ - 260, - 250 ], [ 120, 120 ], [ 300, - 90 ], [ 250, 400 ], [ - 380, 300 ] ],
	guardpost: [ [ - 110, - 120 ], [ 200, 260 ], [ - 300, 180 ], [ 400, - 400 ] ],
	scrub: [ [ - 400, - 420 ], [ 200, - 200 ], [ - 150, 300 ], [ 420, 200 ], [ 60, 480 ], [ - 480, 40 ] ],
	contact: [ [ - 330, - 330 ], [ - 210, - 60 ], [ 180, 60 ], [ 380, 330 ], [ 300, - 480 ], [ 90, - 90 ] ],
	courier: [ [ - 290, - 400 ], [ 130, 200 ], [ - 400, 200 ] ],
	vendor: [ [ - 420, - 260 ], [ 30, 200 ], [ - 200, 420 ], [ 460, 60 ] ],
	garage: [ [ - 200, - 260 ], [ 270, 180 ], [ - 300, 420 ], [ 450, 420 ] ]
};
const POI_PROP = { clinic: 'prop_stall', scrub: 'prop_booth', vendor: 'prop_vending' };

export function placePois( city, ctx, rng ) {

	const sides = city.net.walk.nodes.filter( ( n ) => n.kind === 'side' && Math.abs( n.x ) < 545 && Math.abs( n.z ) < 545 );
	const used = new Set();
	const add = ( kind, x, z, heading, extra ) => city.pois.push( { id: `${ kind }_${ city.pois.filter( ( p ) => p.kind === kind ).length + 1 }`, kind, x, z, heading, ...extra } );

	for ( const [ kind, targets ] of Object.entries( POI_TARGETS ) ) for ( const [ tx, tz ] of targets ) {

		let best = null, bd = 1e9;
		for ( const n of sides ) { const d = Math.hypot( n.x - tx, n.z - tz ); if ( d < bd && ! used.has( n.id ) ) { bd = d; best = n; } }
		if ( ! best ) continue;
		used.add( best.id );
		const heading = Math.atan2( - best.nx, - best.nz );
		const px = best.x + best.nx * 1, pz = best.z + best.nz * 1;
		if ( POI_PROP[ kind ] ) {

			ctx.props.clear( px, pz, 2.6 );
			const prop = ctx.props.add( POI_PROP[ kind ], px, pz, heading, { fixed: true } );
			add( kind, best.x, best.z, heading, { node: best.id, prop } );

		} else add( kind, best.x, best.z, heading, { node: best.id } );

	}

	// Twenty hidden shards: alleys, courtyards, park shore, quay, edge.
	const r = rng.fork( 'shards' );
	const spots = [];
	for ( const a of city.net.alleys ) spots.push( [ ( a.x0 + a.x1 ) / 2 + ( a.x0 === a.x1 ? 0 : r.range( - 12, 12 ) ), ( a.z0 + a.z1 ) / 2 + ( a.x0 === a.x1 ? r.range( - 12, 12 ) : 0 ) ] );
	const pickA = spots.sort( () => r.next() - 0.5 ).slice( 0, 7 );
	const nodes = city.net.walk.nodes.filter( ( n ) => n.kind === 'park' || n.kind === 'side' );
	while ( pickA.length < 20 ) {

		const n = r.pick( nodes );
		if ( pickA.every( ( p ) => Math.hypot( p[ 0 ] - n.x, p[ 1 ] - n.z ) > 90 ) ) pickA.push( [ n.x + ( n.nx ?? 0 ), n.z + ( n.nz ?? 0 ) ] );

	}

	for ( const [ x, z ] of pickA ) add( 'shard', x, z, 0 );

}

/** Water tanks and AC units on flat roofs (props with an explicit `y`, no collision). */
export function placeRoofProps( city, ctx, rng, kerb ) {

	const r = rng.fork( 'roofs' );
	for ( const b of city.buildings ) {

		if ( b.roof === 'pitch' || b.roof === 'helipad' ) continue;
		const t = b.tiers[ b.tiers.length - 1 ];
		const n = b.style === 'tube' ? ( r.chance( 0.6 ) ? 1 : 0 ) : b.style === 'glass' ? 2 : r.int( 2, 5 );
		for ( let k = 0; k < n; k ++ ) {

			const m = 1.3, sx = t.w / 2 - m, sz = t.d / 2 - m;
			if ( sx < 0.3 || sz < 0.3 ) break;
			// tube houses keep theirs in the front half, the stair hut takes the back
			const fx = [ 0, 0.5, 0, - 0.5 ][ b.front ], fz = [ 0.5, 0, - 0.5, 0 ][ b.front ];
			const x = t.x + r.range( - 0.8, 0.8 ) * sx * ( b.style === 'tube' && fx ? 0.4 : 1 ) + ( b.style === 'tube' ? fx * sx : 0 );
			const z = t.z + r.range( - 0.8, 0.8 ) * sz * ( b.style === 'tube' && fz ? 0.4 : 1 ) + ( b.style === 'tube' ? fz * sz : 0 );
			ctx.props.add( b.style !== 'glass' && r.chance( 0.65 ) ? 'prop_watertank' : 'prop_ac', x, z, r.int( 0, 3 ) * Math.PI / 2, { y: t.y1 + kerb } );

		}

	}

}
