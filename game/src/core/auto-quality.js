/**
 * Automatic quality: a starting level from what is cheap to know about the machine, then small steps from measured frame
 * times. Pure logic without three.js or DOM access (feed it with frame()), so tests can inject any frame sequence.
 *
 * Rules against thrashing: every change is followed by a pause, going down needs two bad windows, going up needs a long
 * good stretch, a level that failed after a step up is blocked for minutes (the third time for good), and when stepping
 * down does not help (a 30 Hz display, a throttled tab, a slow CPU) the old level comes back and the target is relaxed.
 * A step down that would not make the frame cheaper on this display is passed over, and one that cannot be enough as well.
 */

/**
 * Levels from cheap to expensive: [ preset, resolution scale, ...what is switched off ]. The scale multiplies the preset's pixel ratio.
 * Within a preset the light shafts and the sharpening go first (nobody misses them), then resolution, which saves by far the
 * most, then ambient occlusion, then the smooth edges (the only switch that needs new pipelines). The lights in the air carry
 * the night, so they stay until the very end. Medium has no sharpening, low has none of the passes.
 */
export const LADDER = [
	[ 'low', 0.65, 'air' ], [ 'low', 0.65 ], [ 'low', 0.8 ], [ 'low', 1 ],
	[ 'medium', 0.8, 'shafts', 'ao', 'msaa' ], [ 'medium', 0.8, 'shafts', 'ao' ], [ 'medium', 0.8, 'shafts' ], [ 'medium', 1, 'shafts' ], [ 'medium', 1 ],
	[ 'high', 0.75, 'shafts', 'sharpen', 'ao', 'msaa' ], [ 'high', 0.75, 'shafts', 'sharpen', 'ao' ], [ 'high', 0.75, 'shafts', 'sharpen' ], [ 'high', 1, 'shafts', 'sharpen' ], [ 'high', 1, 'shafts' ], [ 'high', 1 ],
	[ 'ultra', 0.8 ], [ 'ultra', 1 ]
];
export const SWITCHES = [ 'shafts', 'sharpen', 'ao', 'msaa', 'air' ];
const PRESETS = [ 'low', 'medium', 'high', 'ultra' ];
export const levelOf = ( preset ) => LADDER.findIndex( ( l ) => l[ 0 ] === preset && l[ 1 ] === 1 && l.length === 2 );
const samePicture = ( a, b ) => LADDER[ a ][ 0 ] === LADDER[ b ][ 0 ] && LADDER[ a ][ 1 ] === LADDER[ b ][ 1 ]; // but for a switch

/** Cost of a pixel per preset and the share each switch saves; measured with the software renderer, good enough to compare levels. */
const PIXEL = { low: 0.27, medium: 0.84, high: 1, ultra: 1.15 }, SAVES = { shafts: 0.04, sharpen: 0.04, ao: 0.07, msaa: 0.05, air: 0.01 };
/** Pixel ratio of a preset on a display that is fine enough for all of them. */
const RATIO = { low: 0.85, medium: 1, high: 1.5, ultra: 2 };

/** Milliseconds. slow: below 45 fps; fast: 57 fps or more; spare: visible headroom on fast displays. */
const T = { slow: 22, awful: 40, fast: 17.6, spare: 11, window: 1500, windowFrames: 20, settle: 2000, start: 2500, up: 25000, upSpare: 10000, upSwitch: 0.4, trial: 15000, patience: 12000, block: 120000 };

/**
 * Best guess for the preset of a machine.
 * @param {{ vendor?: string, architecture?: string, renderer?: string, fallback?: boolean, cores?: number, memory?: number, mobile?: boolean, width?: number, height?: number, dpr?: number }} m
 *   vendor / architecture from GPUAdapterInfo, renderer = WebGL renderer string, width / height in CSS pixels
 * @returns {'low'|'medium'|'high'}
 */
export function guessPreset( m ) {

	const s = `${ m.vendor ?? '' } ${ m.architecture ?? '' } ${ m.renderer ?? '' }`.toLowerCase();
	let n = 1; // unknown: medium
	if ( m.fallback || /swiftshader|llvmpipe|softpipe|software|basic render/.test( s ) ) return 'low';
	if ( m.mobile || /adreno|mali|powervr|qualcomm|\barm\b|img-tec|immortalis|xclipse/.test( s ) ) n = /adreno.{0,6}x\d|adreno-[78]xx/.test( s ) ? 1 : 0;
	else if ( /nvidia|geforce|quadro|\brtx\b/.test( s ) ) n = /kepler|fermi|\bgt \d|\bmx\d|geforce (6|7|9)\d\d\b/.test( s ) ? 1 : 2;
	else if ( /apple/.test( s ) ) n = 2;
	else if ( /intel/.test( s ) ) n = /\barc\b.{0,8}[ab]\d|gen-12hp|xe-2hpg|xe-hpg/.test( s ) ? 2 : /xe|iris|gen-12|\barc\b/.test( s ) ? 1 : 0;
	else if ( /amd|radeon|\bati\b/.test( s ) ) n = /rdna|\brx \d{4}/.test( s ) ? 2 : 1;
	// pixels the preset would have to fill, in millions
	const px = ( m.width ?? 1920 ) * ( m.height ?? 1080 ) / 1e6, ratio = Math.min( m.dpr ?? 1, [ 0.85, 1, 1.5 ][ n ] ), load = px * ratio * ratio;
	if ( load > [ 2.2, 3.8, 6.5 ][ n ] ) n --;
	if ( ( m.cores ?? 8 ) <= 2 || ( m.memory ?? 8 ) <= 2 ) n = 0; else if ( ( m.cores ?? 8 ) <= 4 ) n = Math.min( n, 1 );
	return [ 'low', 'medium', 'high' ][ Math.max( 0, n ) ];

}

export class AutoQuality {

	/**
	 * @param {( preset: string, scale: number, info: { from: string, why: string, off: string[] } ) => void} apply called for every change
	 * @param {( preset: string ) => number} ratio pixel ratio a preset gets on this display
	 */
	constructor( apply, ratio = ( p ) => RATIO[ p ] ) {

		this.apply = apply;
		this.ratio = ratio;
		/** Says whether a change of preset would be noticed now (it clears sparks, smoke and skid marks): it then waits, but not for ever. */
		this.busy = () => false;
		this._waited = 0;
		this.enabled = false;
		this.level = levelOf( 'medium' );
		/** Every change: { t, from, to, ms, why }. */
		this.log = [];
		this._failed = LADDER.map( () => 0 ); this._blocked = LADDER.map( () => 0 );
		this.t = 0;
		this.restart();

	}

	get preset() { return LADDER[ this.level ][ 0 ]; }
	get scale() { return LADDER[ this.level ][ 1 ]; }

	/** What is switched off at this level. */
	get off() { return LADDER[ this.level ].slice( 2 ); }

	/** Expected cost of a level: work per pixel times pixels, plus the part that does not depend on them. */
	cost( level ) {

		const l = LADDER[ level ], r = l[ 1 ] * this.ratio( l[ 0 ] );
		let pixel = PIXEL[ l[ 0 ] ];
		for ( let i = 2; i < l.length; i ++ ) pixel -= PIXEL[ l[ 0 ] ] * SAVES[ l[ i ] ];
		return pixel * ( r * r + 0.1 );

	}

	/** Sets the level without calling apply(). */
	begin( preset ) { this.level = Math.max( 0, levelOf( preset ) ); this.restart(); }

	/** Forgets the running measurement, e.g. after a pause or when the page was hidden. */
	restart( settle = T.start ) {

		this._wait = settle; this._ms = []; this._cpu = 0; this._sum = 0;
		this._bad = 0; this._good = 0;

	}

	/** One displayed frame of `ms` milliseconds, of which `cpu` were spent in our own code. */
	frame( ms, cpu = 0 ) {

		if ( ! this.enabled || ! ( ms > 0 ) ) return;
		ms = Math.min( ms, 1000 );
		this.t += ms;
		if ( this._wait > 0 ) { this._wait -= ms; return; }
		this._ms.push( ms ); this._sum += ms; this._cpu += Math.min( cpu, ms );
		if ( this._sum < T.window || ( this._ms.length < T.windowFrames && this._sum < T.window * 3 ) ) return;

		// mean of the window without its slowest tenth: single hitches say nothing about the level
		const list = this._ms.sort( ( a, b ) => a - b ), n = Math.max( 1, Math.floor( list.length * 0.9 ) );
		let mean = 0;
		for ( let i = 0; i < n; i ++ ) mean += list[ i ] / n;
		const span = this._sum, cpuBound = this._cpu / this._sum > 0.7;
		this._ms = []; this._sum = 0; this._cpu = 0;
		this._window( mean, span, cpuBound );

	}

	_window( mean, span, cpuBound ) {

		this.mean = mean;
		const slow = Math.max( T.slow, ( this._floor ?? 0 ) * 1.25 );
		if ( mean > slow ) {

			this._good = 0;
			this._bad ++;
			const awful = mean > Math.max( T.awful, slow * 1.6 );
			if ( this._bad < 2 && ! awful ) return;
			if ( this.level === 0 ) { this._judge( mean ); return; }
			if ( this._judge( mean ) ) return;

			const failed = this._raisedAt !== undefined && this.t - this._raisedAt < T.trial + T.settle; // a step up that did not hold
			const preset = LADDER[ this.level ][ 0 ], cost = this.cost( this.level ), same = ( l ) => l >= 0 && LADDER[ l ][ 0 ] === preset;
			let to = this.level - 1;
			// Back to the level that was good before a failed step up. Fewer pixels do not help a busy CPU: go to the next preset at once;
			// the same when it is far too slow
			if ( cpuBound || awful ) while ( to > 0 && same( to ) ) to --;
			else if ( ! failed ) while ( same( to - 1 ) && mean * this.cost( to ) / cost > slow ) to --; // not enough
			if ( ! cpuBound && ! failed ) while ( to > 0 && this.cost( to ) >= cost ) to --; // no gain on this display
			if ( this._later( to, span ) ) {

				// what the preset itself can still give up is given up now
				if ( cpuBound || ! same( this.level - 1 ) ) return;
				to = this.level - 1;
				while ( same( to - 1 ) ) to --;

			}

			if ( failed ) {

				const k = this.level, f = ++ this._failed[ k ];
				this._blocked[ k ] = f >= 3 ? Infinity : this.t + T.block * 4 ** ( f - 1 );

			}

			this._raisedAt = undefined;
			this._chain ??= { level: this.level, mean, cpu: cpuBound };
			this._go( to, mean, cpuBound ? 'cpu' : 'slow' );
			return;

		}

		this._bad = 0;
		this._chain = undefined;
		if ( mean > T.fast ) { this._good = 0; return; }
		this._good += span;
		const up = this.level + 1;
		if ( up >= LADDER.length || this.t < this._blocked[ up ] ) return;
		if ( this._good < ( mean < T.spare ? T.upSpare : T.up ) * ( samePicture( up, this.level ) ? T.upSwitch : 1 ) || this._later( up, span ) ) return;
		this._go( up, mean, 'headroom' );
		this._raisedAt = this.t;

	}

	/** When a good part of the work is gone (or at the bottom) without a gain the graphics are not the limit: restore and accept that speed. */
	_judge( mean ) {

		const c = this._chain;
		if ( ! c || c.level === this.level || mean < c.mean * 0.88 ) return false;
		const tried = c.cpu ? PRESETS.indexOf( LADDER[ c.level ][ 0 ] ) - PRESETS.indexOf( this.preset ) >= 2 : this.cost( this.level ) < this.cost( c.level ) * 0.65;
		if ( ! tried && this.level > 0 ) return false;
		const awful = mean > T.awful; // far too slow: nothing to gain from more detail, whatever the reason is
		if ( awful && this.level > 0 ) return false;
		this._floor = mean;
		this._chain = undefined;
		if ( awful ) return true;
		this._go( c.level, mean, 'futile' );
		return true;

	}

	/** A change of preset in the middle of a fight can wait. */
	_later( to, span ) {

		if ( LADDER[ to ][ 0 ] === this.preset || this._waited >= T.patience || ! this.busy() ) return false;
		this._waited += span;
		return true;

	}

	_go( to, mean, why ) {

		const from = this.level;
		this.level = to;
		this._waited = 0;
		this.log.push( { t: Math.round( this.t ), from, to, ms: Math.round( mean * 10 ) / 10, why } );
		this.restart( T.settle );
		this.apply( LADDER[ to ][ 0 ], LADDER[ to ][ 1 ], { from: LADDER[ from ][ 0 ], why, off: this.off } );

	}

}

/** Asks the browser for the facts guessPreset() wants. Never throws and never takes long. */
export async function readMachine() {

	const m = { cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, dpr: window.devicePixelRatio || 1, width: window.innerWidth, height: window.innerHeight,
		mobile: navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/.test( navigator.userAgent ) };
	try {

		const adapter = await Promise.race( [ navigator.gpu?.requestAdapter( { powerPreference: 'high-performance' } ), new Promise( ( r ) => setTimeout( r, 1500 ) ) ] );
		if ( adapter?.info ) { m.vendor = adapter.info.vendor; m.architecture = adapter.info.architecture; m.fallback = !! ( adapter.info.isFallbackAdapter ?? adapter.isFallbackAdapter ); }

	} catch { /* no WebGPU */ }

	if ( ! m.vendor && ! m.fallback ) try {

		const gl = document.createElement( 'canvas' ).getContext( 'webgl2' ), ext = gl?.getExtension( 'WEBGL_debug_renderer_info' );
		m.renderer = String( gl?.getParameter( ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER ) ?? '' );
		gl?.getExtension( 'WEBGL_lose_context' )?.loseContext();

	} catch { /* unknown machine */ }

	return m;

}
