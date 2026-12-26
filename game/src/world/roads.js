import { WORLD } from '../core/config.js';

/**
 * Road network data: intersections, edges, lanes with turn connectors, traffic lights, sidewalk graph.
 * Pure data, no rendering. North is -Z, east is +X.
 *
 * Direction index: 0:+Z(S) 1:+X(E) 2:-Z(N) 3:-X(W). Quadrants: 0:(+x,+z) 1:(+x,-z) 2:(-x,-z) 3:(-x,+z).
 */
export const DIRS = [ [ 0, 1 ], [ 1, 0 ], [ 0, - 1 ], [ - 1, 0 ] ];
const QUAD = [ [ 1, 1 ], [ 1, - 1 ], [ - 1, - 1 ], [ - 1, 1 ] ];

/** Base grid; streets get a seeded jitter, avenues stay put. */
const LINES = [ [ - 560, 'avenue' ], [ - 455, 'street' ], [ - 350, 'avenue' ], [ - 255, 'street' ], [ - 165, 'street' ], [ - 72, 'avenue' ],
	[ 72, 'avenue' ], [ 165, 'street' ], [ 255, 'street' ], [ 350, 'avenue' ], [ 455, 'street' ], [ 560, 'avenue' ] ];

/** Merged cells [i0, i1, j0, j1] (inclusive) that swallow the roads between them. */
export const SUPERBLOCKS = [
	{ id: 'lake', i0: 8, i1: 9, j0: 1, j1: 3 },
	{ id: 'dock', i0: 9, i1: 10, j0: 9, j1: 10 },
	{ id: 'yard', i0: 9, i1: 10, j0: 6, j1: 7 },
	{ id: 'depot', i0: 6, i1: 7, j0: 10, j1: 10 }
];

const LANE_OFFSETS = { avenue: [ 1.95, 5.35 ], street: [ 1.8 ] };
export const PARKING_OFFSET = 4.65;
/** Distance from the intersection border to the stop line (the crosswalk sits in between). */
export const STOP_LINE = 4.3;

export const SIGNAL = { green: 11, yellow: 2.4, clear: 1.6 };
SIGNAL.half = SIGNAL.green + SIGNAL.yellow + SIGNAL.clear;
SIGNAL.cycle = SIGNAL.half * 2;

/** @returns network with intersections, edges and road lanes (alleys and sidewalks are added later). */
export function createNetwork( rng ) {

	const mk = ( stream ) => LINES.map( ( [ pos, cls ] ) => ( {
		pos: cls === 'street' ? Math.round( pos + stream.range( - 11, 11 ) ) : pos, cls, half: WORLD.roadHalf[ cls ]
	} ) );
	const xLines = mk( rng.fork( 'x' ) ), zLines = mk( rng.fork( 'z' ) );
	const nx = xLines.length, nz = zLines.length;
	const net = { xLines, zLines, intersections: [], edges: [], lanes: [], alleys: [], walk: { nodes: [] } };

	for ( let j = 0; j < nz; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		net.intersections.push( { id: j * nx + i, i, j, x: xLines[ i ].pos, z: zLines[ j ].pos, hx: xLines[ i ].half, hz: zLines[ j ].half, edges: [ - 1, - 1, - 1, - 1 ], corners: [ - 1, - 1, - 1, - 1 ], signal: null } );

	}

	const insideV = ( i, j ) => SUPERBLOCKS.some( ( s ) => i > s.i0 && i <= s.i1 && j >= s.j0 && j <= s.j1 );
	const insideH = ( i, j ) => SUPERBLOCKS.some( ( s ) => j > s.j0 && j <= s.j1 && i >= s.i0 && i <= s.i1 );

	const addEdge = ( a, b, axis, line ) => {

		const e = { id: net.edges.length, a: a.id, b: b.id, axis, cls: line.cls, half: line.half, lanes: [],
			x0: axis === 'x' ? a.x + a.hx : a.x, z0: axis === 'z' ? a.z + a.hz : a.z,
			x1: axis === 'x' ? b.x - b.hx : b.x, z1: axis === 'z' ? b.z - b.hz : b.z };
		e.length = Math.abs( e.x1 - e.x0 ) + Math.abs( e.z1 - e.z0 );
		net.edges.push( e );
		a.edges[ axis === 'x' ? 1 : 0 ] = e.id;
		b.edges[ axis === 'x' ? 3 : 2 ] = e.id;

	};

	for ( let j = 0; j < nz; j ++ ) for ( let i = 0; i < nx; i ++ ) {

		const n = net.intersections[ j * nx + i ];
		if ( i < nx - 1 && ! insideH( i, j ) ) addEdge( n, net.intersections[ j * nx + i + 1 ], 'x', zLines[ j ] );
		if ( j < nz - 1 && ! insideV( i, j ) ) addEdge( n, net.intersections[ ( j + 1 ) * nx + i ], 'z', xLines[ i ] );

	}

	const sig = rng.fork( 'signals' );
	for ( const n of net.intersections ) {

		n.degree = n.edges.filter( ( e ) => e >= 0 ).length;
		const avenue = n.edges.some( ( e ) => e >= 0 && net.edges[ e ].cls === 'avenue' );
		if ( n.degree >= 3 && avenue ) n.signal = { offset: sig.range( 0, SIGNAL.cycle ) };

	}

	buildRoadLanes( net );
	return net;

}

function addLane( net, props ) {

	const pts = props.points;
	const n = pts.length / 2;
	const cum = new Float32Array( n );
	for ( let k = 1; k < n; k ++ ) cum[ k ] = cum[ k - 1 ] + Math.hypot( pts[ k * 2 ] - pts[ k * 2 - 2 ], pts[ k * 2 + 1 ] - pts[ k * 2 - 1 ] );
	const lane = {
		id: net.lanes.length, kind: 'road', cls: 'street', edge: - 1, dir: 0, index: 0,
		/** Lane ids that follow this one (connectors for road lanes, one road lane for connectors). */
		next: [],
		/** Arc length on the next lane where a connector arrives (0 except when leaving an alley). */
		joinS: 0,
		/** Mid-lane exits into alleys: [{ s, to }]. Scooters only. */
		branches: [],
		/** Intersection at the end of the lane (-1: none) and the signal axis it obeys ('ns'|'ew'). */
		inter: - 1, axis: 'ns', turn: null, scooterOnly: false,
		...props, points: Float32Array.from( pts ), cum, length: cum[ n - 1 ]
	};
	net.lanes.push( lane );
	return lane;

}

function buildRoadLanes( net ) {

	for ( const e of net.edges ) {

		for ( const d of e.axis === 'x' ? [ 1, 3 ] : [ 0, 2 ] ) {

			const [ fx, fz ] = DIRS[ d ];
			const forward = d === 0 || d === 1;
			const sx = forward ? e.x0 : e.x1, sz = forward ? e.z0 : e.z1;
			const len = e.length - STOP_LINE;
			LANE_OFFSETS[ e.cls ].forEach( ( off, index ) => {

				const x = sx - fz * off, z = sz + fx * off;
				const lane = addLane( net, { cls: e.cls, edge: e.id, dir: d, index, inter: forward ? e.b : e.a, axis: e.axis === 'z' ? 'ns' : 'ew',
					speed: WORLD.speedLimit[ e.cls ], points: [ x, z, x + fx * len, z + fz * len ] } );
				e.lanes.push( lane.id );

			} );

		}

	}

	for ( const n of net.intersections ) {

		for ( let d = 0; d < 4; d ++ ) {

			// Lanes arriving while travelling in direction d come from the edge on the opposite side.
			const inEdge = n.edges[ ( d + 2 ) % 4 ];
			if ( inEdge < 0 ) continue;
			const incoming = net.edges[ inEdge ].lanes.map( ( id ) => net.lanes[ id ] ).filter( ( l ) => l.dir === d );
			const outOf = ( dir ) => n.edges[ dir ] < 0 ? [] : net.edges[ n.edges[ dir ] ].lanes.map( ( id ) => net.lanes[ id ] ).filter( ( l ) => l.dir === dir );
			// Right of +Z is -X: turning right means dir index 0->3->2->1->0.
			const straight = outOf( d ), right = outOf( ( d + 3 ) % 4 ), left = outOf( ( d + 1 ) % 4 );
			const last = incoming.length - 1;

			for ( const lane of incoming ) {

				if ( straight.length ) connect( net, n, lane, straight[ Math.min( lane.index, straight.length - 1 ) ], 'straight' );
				if ( right.length && ( lane.index === last || ( ! straight.length && ! left.length ) ) ) connect( net, n, lane, right[ right.length - 1 ], 'right' );
				if ( left.length && ( lane.index === 0 || ( ! straight.length && ! right.length ) ) ) connect( net, n, lane, left[ 0 ], 'left' );

			}

		}

	}

}

function connect( net, n, from, to, turn ) {

	const m = from.points.length;
	const c = addLane( net, { kind: 'connector', cls: from.cls, dir: to.dir, inter: n.id, axis: from.axis, turn,
		speed: turn === 'straight' ? from.speed : WORLD.speedLimit.connector,
		points: curve( from.points[ m - 2 ], from.points[ m - 1 ], from.dir, to.points[ 0 ], to.points[ 1 ], to.dir ) } );
	c.next.push( to.id );
	from.next.push( c.id );

}

/** Smooth polyline between two axis-aligned poses. */
function curve( ax, az, da, bx, bz, db ) {

	if ( da === db ) return [ ax, az, bx, bz ];
	const [ fx, fz ] = DIRS[ da ];
	// corner where both axes meet, straight run-up included so wide turns do not cut the kerb
	const cx = fx !== 0 ? bx : ax, cz = fx !== 0 ? az : bz;
	const run = Math.min( Math.hypot( cx - ax, cz - az ), Math.hypot( cx - bx, cz - bz ) );
	const [ gx, gz ] = DIRS[ db ];
	const sx = cx - fx * run, sz = cz - fz * run, ex = cx + gx * run, ez = cz + gz * run;
	const pts = [];
	if ( Math.hypot( sx - ax, sz - az ) > 0.3 ) pts.push( ax, az );
	for ( let k = 0; k <= 8; k ++ ) {

		const t = k / 8, u = 1 - t;
		pts.push( u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sz + 2 * u * t * cz + t * t * ez );

	}

	if ( Math.hypot( ex - bx, ez - bz ) > 0.3 ) pts.push( bx, bz );
	return pts;

}

/**
 * Registers an alley (axis aligned, from sidewalk border to sidewalk border) and links it to the near
 * lanes of the streets at both ends (right turn in, right turn out).
 */
export function connectAlley( net, alley ) {

	alley.id = net.alleys.length;
	net.alleys.push( alley );
	const vertical = alley.x0 === alley.x1;
	alley.lanes = [];
	for ( const d of vertical ? [ 0, 2 ] : [ 1, 3 ] ) {

		const [ fx, fz ] = DIRS[ d ];
		const fwd = d === 0 || d === 1;
		const off = 0.45;
		const sx = ( fwd ? alley.x0 : alley.x1 ) - fz * off, sz = ( fwd ? alley.z0 : alley.z1 ) + fx * off;
		const ex = ( fwd ? alley.x1 : alley.x0 ) - fz * off, ez = ( fwd ? alley.z1 : alley.z0 ) + fx * off;
		const lane = addLane( net, { kind: 'alley', cls: 'alley', dir: d, speed: WORLD.speedLimit.alley, scooterOnly: true, points: [ sx, sz, ex, ez ] } );
		alley.lanes.push( lane.id );

		// Exit: join the lane that runs to our right along the block.
		const out = nearLane( net, ex + fx * 6, ez + fz * 6, ( d + 3 ) % 4 );
		if ( out ) {

			const s = projectOnLane( out, ex, ez ) + 6;
			const p = pointAt( out, s );
			const c = addLane( net, { kind: 'connector', cls: 'alley', dir: out.dir, turn: 'right', speed: 4, scooterOnly: true, joinS: s, points: curve( ex, ez, d, p[ 0 ], p[ 1 ], out.dir ) } );
			c.next.push( out.id );
			lane.next.push( c.id );

		}

		// Entry: from the lane that has the block on its right.
		const inn = nearLane( net, sx - fx * 6, sz - fz * 6, ( d + 1 ) % 4 );
		if ( inn ) {

			const s = Math.max( 0, projectOnLane( inn, sx, sz ) - 6 );
			const p = pointAt( inn, s );
			const c = addLane( net, { kind: 'connector', cls: 'alley', dir: d, turn: 'right', speed: 4, scooterOnly: true, points: curve( p[ 0 ], p[ 1 ], inn.dir, sx, sz, d ) } );
			c.next.push( lane.id );
			inn.branches.push( { s, to: c.id } );

		}

	}

	return alley;

}

/** Outermost road lane with direction `dir` closest to a point. */
function nearLane( net, x, z, dir ) {

	let best = null, bd = 12;
	for ( const l of net.lanes ) {

		if ( l.kind !== 'road' || l.dir !== dir || l.edge < 0 ) continue;
		const e = net.edges[ l.edge ];
		const along = e.axis === 'x' ? x : z, lo = e.axis === 'x' ? e.x0 : e.z0, hi = e.axis === 'x' ? e.x1 : e.z1;
		if ( along < lo || along > hi ) continue;
		const d = Math.abs( e.axis === 'x' ? z - l.points[ 1 ] : x - l.points[ 0 ] );
		if ( d < bd ) { bd = d; best = l; }

	}

	return best;

}

const projectOnLane = ( l, x, z ) => ( x - l.points[ 0 ] ) * DIRS[ l.dir ][ 0 ] + ( z - l.points[ 1 ] ) * DIRS[ l.dir ][ 1 ];
const pointAt = ( l, s ) => { s = Math.min( Math.max( s, 0 ), l.length ); return [ l.points[ 0 ] + DIRS[ l.dir ][ 0 ] * s, l.points[ 1 ] + DIRS[ l.dir ][ 1 ] * s ]; };

/**
 * Samples a lane polyline at arc length `s`.
 * @param out {x, z, heading}
 */
export function sampleLane( lane, s, out ) {

	const { points: p, cum } = lane;
	const last = cum.length - 1;
	let k = 1;
	while ( k < last && cum[ k ] < s ) k ++;
	const seg = cum[ k ] - cum[ k - 1 ];
	const t = seg > 1e-6 ? Math.min( 1, Math.max( 0, ( s - cum[ k - 1 ] ) / seg ) ) : 0;
	const ax = p[ k * 2 - 2 ], az = p[ k * 2 - 1 ], bx = p[ k * 2 ], bz = p[ k * 2 + 1 ];
	out.x = ax + ( bx - ax ) * t; out.z = az + ( bz - az ) * t;
	out.heading = Math.atan2( bx - ax, bz - az );
	return out;

}

/** Traffic light colour for an approach axis ('ns'|'ew') at simulation time t. */
export function signalState( inter, axis, t ) {

	if ( ! inter.signal ) return 'none';
	let p = ( t + inter.signal.offset ) % SIGNAL.cycle;
	if ( axis === 'ew' ) p = ( p + SIGNAL.half ) % SIGNAL.cycle;
	return p < SIGNAL.green ? 'green' : p < SIGNAL.green + SIGNAL.yellow ? 'yellow' : 'red';

}

/**
 * Pedestrian graph. Node: { id, x, z, kind: corner|side|alley|park, edge?, nx?, nz?, links: [{ to, kind: walk|cross|alley|park, inter, axis, length }] }.
 * A `cross` link may be used while the traffic of `axis` at `inter` is red (or when there is no signal, when clear).
 */
export function buildSidewalks( net, blocks ) {

	const { nodes } = net.walk;
	const add = ( x, z, kind ) => { const n = { id: nodes.length, x, z, kind, links: [] }; nodes.push( n ); return n.id; };
	const link = ( a, b, kind = 'walk', inter = - 1, axis = null ) => {

		if ( a < 0 || b < 0 || a === b ) return;
		const length = Math.hypot( nodes[ a ].x - nodes[ b ].x, nodes[ a ].z - nodes[ b ].z );
		nodes[ a ].links.push( { to: b, kind, inter, axis, length } );
		nodes[ b ].links.push( { to: a, kind, inter, axis, length } );

	};

	const sw = WORLD.sidewalk / 2;
	for ( const n of net.intersections ) {

		if ( n.degree === 0 ) continue;
		QUAD.forEach( ( [ sx, sz ], q ) => { n.corners[ q ] = add( n.x + sx * ( n.hx + sw ), n.z + sz * ( n.hz + sw ), 'corner' ); } );
		const c = n.corners, has = ( d ) => n.edges[ d ] >= 0;
		link( c[ 0 ], c[ 3 ], has( 0 ) ? 'cross' : 'walk', n.id, 'ns' );
		link( c[ 1 ], c[ 2 ], has( 2 ) ? 'cross' : 'walk', n.id, 'ns' );
		link( c[ 0 ], c[ 1 ], has( 1 ) ? 'cross' : 'walk', n.id, 'ew' );
		link( c[ 2 ], c[ 3 ], has( 3 ) ? 'cross' : 'walk', n.id, 'ew' );

	}

	// Alley mouths split the sidewalk chains they touch.
	const mouths = [];
	for ( const al of net.alleys ) {

		const v = al.x0 === al.x1;
		al.nodes = [ add( al.x0 - ( v ? 0 : sw ), al.z0 - ( v ? sw : 0 ), 'alley' ), add( al.x1 + ( v ? 0 : sw ), al.z1 + ( v ? sw : 0 ), 'alley' ) ];
		mouths.push( ...al.nodes );

	}

	for ( const e of net.edges ) {

		const a = net.intersections[ e.a ], b = net.intersections[ e.b ];
		const sides = e.axis === 'z' ? [ [ 0, 1 ], [ 3, 2 ] ] : [ [ 0, 3 ], [ 1, 2 ] ];
		sides.forEach( ( [ qa, qb ], side ) => {

			const out = side === 0 ? 1 : - 1;
			const A = nodes[ a.corners[ qa ] ], B = nodes[ b.corners[ qb ] ];
			const key = e.axis === 'z' ? 'z' : 'x', other = e.axis === 'z' ? 'x' : 'z';
			const chain = [];
			const len = B[ key ] - A[ key ], parts = Math.max( 1, Math.round( len / 28 ) );
			const cuts = mouths.map( ( id ) => nodes[ id ] ).filter( ( m ) => Math.abs( m[ other ] - A[ other ] ) < 0.6 && m[ key ] > A[ key ] && m[ key ] < B[ key ] );
			for ( let k = 1; k < parts; k ++ ) {

				const p = A[ key ] + len * k / parts;
				if ( cuts.some( ( c ) => Math.abs( c[ key ] - p ) < 9 ) ) continue;
				const n = nodes[ e.axis === 'z' ? add( A.x, p, 'side' ) : add( p, A.z, 'side' ) ];
				n.edge = e.id; n.nx = e.axis === 'z' ? out : 0; n.nz = e.axis === 'z' ? 0 : out; // unit vector away from the road
				chain.push( n );

			}

			chain.push( ...cuts );
			chain.sort( ( p, q ) => p[ key ] - q[ key ] );
			let prev = A.id;
			for ( const n of chain ) { link( prev, n.id ); prev = n.id; }
			link( prev, B.id );

		} );

	}

	// Through the alleys, meeting in the middle where two of them cross inside a block.
	for ( const al of net.alleys ) {

		if ( al.done ) continue;
		const cross = net.alleys.find( ( o ) => o !== al && o.block === al.block && ( o.x0 === o.x1 ) !== ( al.x0 === al.x1 ) );
		if ( ! cross ) { link( al.nodes[ 0 ], al.nodes[ 1 ], 'alley' ); continue; }
		const v = al.x0 === al.x1 ? al : cross, h = v === al ? cross : al;
		const m = add( v.x0, h.z0, 'alley' );
		for ( const id of [ ...al.nodes, ...cross.nodes ] ) link( id, m, 'alley' );
		cross.done = true;

	}

	// Park / plaza loops with links to the surrounding sidewalk.
	for ( const b of blocks ) {

		for ( const loop of b.loops ?? [] ) {

			const ids = loop.points.map( ( [ x, z ] ) => add( x, z, 'park' ) );
			ids.forEach( ( id, k ) => link( id, ids[ ( k + 1 ) % ids.length ], 'park' ) );
			for ( const [ ex, ez ] of loop.entries ) {

				const near = ( list ) => list.reduce( ( m, id ) => { const d = Math.hypot( nodes[ id ].x - ex, nodes[ id ].z - ez ); return d < m.d ? { d, id } : m; }, { d: 1e9, id: - 1 } ).id;
				const outer = near( nodes.filter( ( n ) => n.kind === 'side' || n.kind === 'corner' ).map( ( n ) => n.id ) );
				link( outer, near( ids ), 'park' );

			}

		}

	}

}
