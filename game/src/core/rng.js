/** Small seeded RNG (mulberry32). Same seed -> same sequence on every machine. */
export class RNG {

	constructor( seed = 1 ) { this.state = seed >>> 0; }

	/** @returns {number} float in [0,1) */
	next() {

		let t = this.state = ( this.state + 0x6D2B79F5 ) >>> 0;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	}

	range( min, max ) { return min + ( max - min ) * this.next(); }

	/** Integer in [min, max] inclusive. */
	int( min, max ) { return min + Math.floor( this.next() * ( max - min + 1 ) ); }

	chance( p ) { return this.next() < p; }

	pick( list ) { return list[ Math.floor( this.next() * list.length ) ]; }

	/** Independent stream derived from this seed and a label, so adding draws in one place does not shift another. */
	fork( label ) {

		let h = 2166136261 ^ this.state;
		for ( let i = 0; i < label.length; i ++ ) h = Math.imul( h ^ label.charCodeAt( i ), 16777619 );
		return new RNG( h >>> 0 );

	}

}
