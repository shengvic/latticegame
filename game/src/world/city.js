import { RNG } from '../core/rng.js';
import { WORLD } from '../core/config.js';
import { createNetwork, connectAlley, buildSidewalks, sampleLane, signalState } from './roads.js';
import { createBlocks, districtOfCell, DISTRICTS } from './blocks.js';
import { placeStreetFurniture, placePois, placeRoofProps } from './placements.js';
import { PropField } from './prop-field.js';
import { PointGrid } from './point-grid.js';

/**
 * The generated city as plain data plus query helpers. Same seed -> same city.
 * Rendering, AI, minimap and missions all read this object; nobody mutates it after generation
 * (props that get knocked over keep their record and set `alive = false`).
 */
export class City {

	constructor( seed = WORLD.seed ) {

		this.seed = seed;
		const rng = new RNG( seed );
		/** Signal clock in seconds, advanced by World.fixedUpdate. */
		this.time = 0;
		this.net = createNetwork( rng.fork( 'network' ) );
		this.props = new PropField();
		this.solids = [];
		this.water = [];
		this.landmarks = {};
		this.parking = [];
		this.wires = [];
		this.signalHeads = [];
		this.pois = [];

		const ctx = { props: this.props, solids: this.solids, water: this.water, landmarks: this.landmarks };
		const { blocks, buildings } = createBlocks( this.net, rng.fork( 'blocks' ), ctx );
		/** Rectangular blocks with district, ground kind, inner rect, alleys. */
		this.blocks = blocks;
		this.buildings = buildings;
		this._cellBlock = new Map();
		for ( const b of blocks ) for ( let j = b.j0; j <= b.j1; j ++ ) for ( let i = b.i0; i <= b.i1; i ++ ) this._cellBlock.set( j * 64 + i, b );
		for ( const b of blocks ) for ( const a of b.alleys ) connectAlley( this.net, a );
		buildSidewalks( this.net, blocks );
		placeStreetFurniture( this, ctx, rng );
		placePois( this, ctx, rng );
		placeRoofProps( this, ctx, rng, WORLD.kerb );
		this._index();

	}

	_index() {

		this.laneGrid = new PointGrid( 40 );
		const p = { x: 0, z: 0, heading: 0 };
		for ( const l of this.net.lanes ) {

			if ( l.kind === 'connector' ) continue;
			for ( let s = 2; s < l.length; s += 8 ) { sampleLane( l, s, p ); this.laneGrid.insert( p.x, p.z, { lane: l, s, x: p.x, z: p.z, heading: p.heading } ); }

		}

		this.walkGrid = new PointGrid( 40 );
		for ( const n of this.net.walk.nodes ) this.walkGrid.insert( n.x, n.z, n );

	}

	// ---- roads -----------------------------------------------------------------------------------------------

	/** Road under a point: { type: 'edge'|'inter'|'alley', ref } or null. Reuses one result object. */
	roadAt( x, z ) {

		const { xLines, zLines, intersections, edges } = this.net;
		const i = lineAt( xLines, x ), j = lineAt( zLines, z );
		const nx = xLines.length;
		let edge = - 1;
		if ( i >= 0 && j >= 0 ) {

			const n = intersections[ j * nx + i ];
			if ( n.degree > 0 ) { _road.type = 'inter'; _road.ref = n; return _road; }

		} else if ( i >= 0 ) {

			const c = cellOf( zLines, z );
			if ( c >= 0 ) edge = intersections[ c * nx + i ].edges[ 0 ];

		} else if ( j >= 0 ) {

			const c = cellOf( xLines, x );
			if ( c >= 0 ) edge = intersections[ j * nx + c ].edges[ 1 ];

		}

		if ( edge >= 0 ) { _road.type = 'edge'; _road.ref = edges[ edge ]; return _road; }
		const b = this.blockAt( x, z );
		if ( b ) for ( const a of b.alleys ) if ( x > a.x0 - ( a.x0 === a.x1 ? a.half : 0 ) && x < a.x1 + ( a.x0 === a.x1 ? a.half : 0 ) && z > a.z0 - ( a.z0 === a.z1 ? a.half : 0 ) && z < a.z1 + ( a.z0 === a.z1 ? a.half : 0 ) ) { _road.type = 'alley'; _road.ref = a; return _road; }
		return null;

	}

	/** True on avenues, streets and intersections (not alleys). */
	isOnRoad( x, z ) { const r = this.roadAt( x, z ); return r !== null && r.type !== 'alley'; }

	/** Block that contains a point (sidewalk included) or null. */
	blockAt( x, z ) {

		const i = cellOf( this.net.xLines, x ), j = cellOf( this.net.zLines, z );
		if ( i < 0 || j < 0 ) return null;
		const b = this._cellBlock.get( j * 64 + i );
		return b && x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 ? b : null;

	}

	/** Visual height of the walkable surface: 0 on roads, WORLD.kerb on blocks and the outer promenade. */
	groundHeight( x, z ) {

		if ( Math.abs( x ) > WORLD.edge || Math.abs( z ) > WORLD.edge ) return 0;
		const r = this.roadAt( x, z );
		return r === null || r.type === 'alley' ? WORLD.kerb : 0;

	}

	/** 'downtown'|'oldquarter'|'residential'|'lakeside'|'harbor'|'void' */
	districtAt( x, z ) {

		const i = cellOf( this.net.xLines, x ), j = cellOf( this.net.zLines, z );
		return i < 0 || j < 0 ? 'void' : districtOfCell( i, j );

	}

	districtInfo( id ) { return DISTRICTS[ id ] ?? DISTRICTS.void; }

	// ---- lanes -----------------------------------------------------------------------------------------------

	/**
	 * Closest drivable lane point. opts: { heading, max = 80, alleys = false }: with a heading only lanes that run
	 * roughly the same way are considered.
	 * @returns {{ lane, s, x, z, heading } | null} shared record, do not mutate
	 */
	nearestLane( x, z, opts = {} ) {

		const { heading, max = 80, alleys = false } = opts;
		return this.laneGrid.nearest( x, z, max, ( it ) => ( alleys || ! it.lane.scooterOnly ) && ( heading === undefined || Math.cos( it.heading - heading ) > 0.5 ) );

	}

	/**
	 * Random lane point whose distance to (x, z) lies in [min, max].
	 * opts: { min, max, alleys, filter(record, x, z) }. Returns { lane, s, x, z, heading } (new object) or null.
	 */
	randomLanePoint( rng, x, z, opts = {} ) { return this._randomIn( this.laneGrid, rng, x, z, opts, ( it ) => opts.alleys || ! it.lane.scooterOnly ); }

	/** Random sidewalk graph node with distance in [min, max]; returns the node or null. */
	randomWalkNode( rng, x, z, opts = {} ) { return this._randomIn( this.walkGrid, rng, x, z, opts, null, true ); }

	_randomIn( grid, rng, x, z, { min = 0, max = 200, filter = null }, base, raw = false ) {

		const min2 = min * min;
		let n = 0, pick = null, px = 0, pz = 0;
		grid.query( x, z, max, ( it, d2, ix, iz ) => { // reservoir sampling
			if ( d2 < min2 || ( base && ! base( it ) ) || ( filter && ! filter( it, ix, iz ) ) ) return;
			if ( rng.next() * ++ n < 1 ) { pick = it; px = ix; pz = iz; }
		} );
		return pick === null || raw ? pick : { lane: pick.lane, s: pick.s, x: px, z: pz, heading: pick.heading };

	}

	lane( id ) { return this.net.lanes[ id ]; }
	sampleLane( lane, s, out ) { return sampleLane( lane, s, out ); }

	/** 'green' | 'yellow' | 'red' | 'none' for traffic arriving on `axis` ('ns'|'ew') right now. */
	signal( interId, axis ) { return signalState( this.net.intersections[ interId ], axis, this.time ); }

	// ---- pedestrians and places ------------------------------------------------------------------------------

	walkNode( id ) { return this.net.walk.nodes[ id ]; }
	nearestWalkNode( x, z, max = 120, filter = null ) { return this.walkGrid.nearest( x, z, max, filter ); }

	/** Points of interest of a kind: spawn clinic guardpost scrub contact courier vendor garage shard. */
	poisOf( kind ) { return this.pois.filter( ( p ) => p.kind === kind ); }

	nearestPoi( kind, x, z ) {

		let best = null, bd = Infinity;
		for ( const p of this.pois ) if ( p.kind === kind ) { const d = ( p.x - x ) ** 2 + ( p.z - z ) ** 2; if ( d < bd ) { bd = d; best = p; } }
		return best;

	}

}

const _road = { type: 'edge', ref: null };

/** Index of the line whose carriageway covers `v`, or -1. */
function lineAt( lines, v ) {

	for ( let i = 0; i < lines.length; i ++ ) if ( Math.abs( v - lines[ i ].pos ) <= lines[ i ].half ) return i;
	return - 1;

}

/** Index of the grid cell between two line centres, or -1 outside the ring road. */
function cellOf( lines, v ) {

	if ( v < lines[ 0 ].pos || v > lines[ lines.length - 1 ].pos ) return - 1;
	let i = 0;
	while ( i < lines.length - 2 && v >= lines[ i + 1 ].pos ) i ++;
	return i;

}
