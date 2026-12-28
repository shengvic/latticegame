/** Length of a vector. Math.hypot does the same for any number of values and costs many times as much. */
export const hypot = ( x, z, y = 0 ) => Math.sqrt( x * x + z * z + y * y );

/**
 * Shared path data for everyone who hunts the player: distance fields towards one goal, on the intersection graph (cars)
 * and on the sidewalk graph (feet). Each pursuer then just steps to the neighbour with the smallest distance.
 */
export class PursuitNav {

	constructor( game ) {

		this.game = game;
		const { net } = game.world.city;
		this.net = net;
		this.nodes = net.walk.nodes;
		this.roadField = new Float32Array( net.intersections.length ).fill( Infinity );
		this._done = new Uint8Array( net.intersections.length );
		this.walkField = new Float32Array( this.nodes.length ).fill( Infinity );
		// binary heap with lazy deletion for the sidewalk graph
		this._heapN = new Int32Array( this.nodes.length * 8 );
		this._heapD = new Float32Array( this.nodes.length * 8 );
		this._size = 0;
		/** Point on the road closest to the goal and the edge it lies on (-1: none yet). */
		this.goal = { x: 0, z: 0, edge: - 1 };
		this._laneOpts = { max: 170 };
		this._roadX = this._roadZ = this._walkX = this._walkZ = 1e9;
		// visitors of the grid queries, made once
		this._seeds = 0; this._best = - 1; this._bestCost = 0; this._tried = 0;
		this._seed = ( n, d2 ) => {

			if ( this._seeds >= 10 ) return true;
			this._to.x = n.x; this._to.z = n.z;
			if ( d2 > 9 && ! game.physics.lineOfSight( this._eye, this._to ) ) return;
			this._seeds ++;
			this._push( n.id, Math.sqrt( d2 ) );

		};
		this._entry = ( n, d2 ) => {

			const f = this.walkField[ n.id ], c = Math.sqrt( d2 ) + ( f < Infinity ? f : 400 );
			if ( c >= this._bestCost || this._tried > 14 ) return;
			this._tried ++;
			this._to.x = n.x; this._to.z = n.z;
			if ( d2 < 4 || game.physics.lineOfSight( this._eye, this._to ) ) { this._bestCost = c; this._best = n.id; }

		};
		this._eye = { x: 0, y: 0.7, z: 0 }; this._to = { x: 0, y: 0.7, z: 0 };

	}

	/** Road distances from every intersection to the goal point. */
	updateRoads( x, z ) {

		// a goal that has hardly moved keeps its field
		if ( Math.abs( x - this._roadX ) + Math.abs( z - this._roadZ ) < 1 ) return;
		const { net, roadField: f, _done: done } = this;
		const lane = this.game.world.city.nearestLane( x, z, this._laneOpts );
		if ( ! lane || lane.lane.edge < 0 ) return;
		this._roadX = x; this._roadZ = z;
		const e = net.edges[ lane.lane.edge ], g = this.goal;
		g.edge = e.id; g.x = e.axis === 'z' ? e.x0 : lane.x; g.z = e.axis === 'z' ? lane.z : e.z0;
		f.fill( Infinity ); done.fill( 0 );
		const A = net.intersections[ e.a ], B = net.intersections[ e.b ];
		f[ e.a ] = hypot( A.x - g.x, A.z - g.z ); f[ e.b ] = hypot( B.x - g.x, B.z - g.z );
		for ( ;; ) {

			let i = - 1, best = Infinity;
			for ( let k = 0; k < f.length; k ++ ) if ( ! done[ k ] && f[ k ] < best ) { best = f[ k ]; i = k; }
			if ( i < 0 ) return;
			done[ i ] = 1;
			const n = net.intersections[ i ];
			for ( let d = 0; d < 4; d ++ ) {

				if ( n.edges[ d ] < 0 ) continue;
				const q = net.edges[ n.edges[ d ] ], o = q.a === i ? q.b : q.a, c = best + q.length + 14;
				if ( c < f[ o ] ) f[ o ] = c;

			}

		}

	}

	/** Walking distances to the goal for every sidewalk node within `limit` metres of path. */
	updateWalk( x, z, limit = 280 ) {

		if ( Math.abs( x - this._walkX ) + Math.abs( z - this._walkZ ) < 0.6 ) return;
		this._walkX = x; this._walkZ = z;
		const { nodes, walkField: f, _eye: eye } = this;
		f.fill( Infinity );
		this._size = 0;
		eye.x = x; eye.z = z;
		this._seeds = 0;
		this.game.world.city.walkGrid.query( x, z, 45, this._seed );
		if ( ! this._seeds ) { const n = this.game.world.city.nearestWalkNode( x, z, 200 ); if ( ! n ) return; this._push( n.id, hypot( n.x - x, n.z - z ) ); }
		while ( this._size > 0 ) {

			const d = this._heapD[ 0 ], i = this._heapN[ 0 ];
			this._pop();
			if ( d > f[ i ] ) continue;
			const { links } = nodes[ i ];
			for ( let k = 0; k < links.length; k ++ ) { const c = d + links[ k ].length; if ( c < limit && c < f[ links[ k ].to ] ) this._push( links[ k ].to, c ); }

		}

	}

	_push( node, d ) {

		if ( d >= this.walkField[ node ] || this._size >= this._heapN.length ) return;
		this.walkField[ node ] = d;
		const N = this._heapN, D = this._heapD;
		let i = this._size ++;
		while ( i > 0 ) { const p = ( i - 1 ) >> 1; if ( D[ p ] <= d ) break; D[ i ] = D[ p ]; N[ i ] = N[ p ]; i = p; }
		D[ i ] = d; N[ i ] = node;

	}

	_pop() {

		const N = this._heapN, D = this._heapD, n = -- this._size, d = D[ n ], v = N[ n ];
		let i = 0;
		for ( ;; ) { let c = i * 2 + 1; if ( c >= n ) break; if ( c + 1 < n && D[ c + 1 ] < D[ c ] ) c ++; if ( D[ c ] >= d ) break; D[ i ] = D[ c ]; N[ i ] = N[ c ]; i = c; }
		D[ i ] = d; N[ i ] = v;

	}

	/** Sidewalk node to start from: near, visible and with the shortest way to go. */
	entryNode( x, z ) {

		this._eye.x = x; this._eye.z = z;
		this._best = - 1; this._bestCost = Infinity; this._tried = 0;
		this.game.world.city.walkGrid.query( x, z, 34, this._entry );
		return this._best >= 0 ? this._best : this.game.world.city.nearestWalkNode( x, z, 120 )?.id ?? - 1;

	}

	/** Next node towards the goal, or the node itself when none is closer. */
	nextNode( id ) {

		const { links } = this.nodes[ id ];
		let best = id, bd = this.walkField[ id ];
		for ( let k = 0; k < links.length; k ++ ) if ( this.walkField[ links[ k ].to ] < bd ) { bd = this.walkField[ links[ k ].to ]; best = links[ k ].to; }
		return best;

	}

	/** Node away from (x, z), for units that stand down. */
	awayNode( id, x, z ) {

		const { links } = this.nodes[ id ];
		let best = id, bd = - Infinity;
		for ( let k = 0; k < links.length; k ++ ) { const n = this.nodes[ links[ k ].to ], d = hypot( n.x - x, n.z - z ) + this.game.rng.next() * 12; if ( d > bd ) { bd = d; best = links[ k ].to; } }
		return best;

	}

}
