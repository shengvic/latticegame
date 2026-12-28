import { Fn, If, Loop, Break, vec2, vec3, vec4, float, floor, fract, mix, max, exp, step, smoothstep, texture, clamp } from 'three/tsl';
import { U, rand3, getCityMap, mapUV, envSample, CITY_TOP } from './common.js';

/** The march gets this many times as far as its first step, whatever the number of steps is: fewer steps are longer ones. */
const REACH = 1.3 ** 15;

/**
 * `mirror` of the preset: steps on wet ground and on water, threshold for `U.marchFrom`; 0 on low, whose shaders are built without the march. Below 12 the streaks on
 * asphalt get grainy and puddles lose their detail; the ripples of water hide the difference between 8 and 15.
 */
export function setMarch( mirror ) {

	U.marchFrom.value = mirror[ 2 ];
	const v = U.march.value, ground = mirror[ 0 ], water = mirror[ 1 ];
	if ( ground > 0 && ( v.x !== ground || v.z !== water ) ) v.set( ground, REACH ** ( 1 / ground ), water, REACH ** ( 1 / water ) );

}

/**
 * What a wet surface mirrors: marches the reflected ray through the city map (height of the buildings, light sources).
 * Returns the light arriving along `r`: neon and lamps stretched towards the viewer the rougher the water film is, house fronts with
 * their lit windows, and above the roofs the sky. Low samples nothing here (callers branch on U.detail).
 *
 * Cost: one texture read per step (`mirror` of the preset) and four at a wall; the march ends at the first wall or above all roofs.
 * @param p world position  @param r reflected direction, up  @param rough 0 mirror .. 1  @param jitter 0..1, fixed in the world  @param reach 1 for a street (ends near 65 m), more for open water  @param march steps, growth of a step
 */
export const cityReflection = Fn( ( [ p, r, rough, jitter, reach, march ] ) => {

	const map = getCityMap();
	const flat = max( r.xz.length(), 0.04 ).toVar(), d = r.xz.div( flat ).toVar(), rise = max( r.y, 0.012 ).div( flat ).toVar();
	const steps = march.x.toInt().toVar(), grow = march.y.toVar();
	const light = vec3( 0 ).toVar(), t = mix( float( 0.8 ), float( 1.35 ), jitter ).mul( reach ).toVar(), last = float( 0 ).toVar(), wall = float( 0 ).toVar();

	Loop( { start: 0, end: steps, type: 'int', condition: '<' }, () => {

		const q = p.xz.add( d.mul( t ) ), z = p.y.add( rise.mul( t ) ).toVar(), stride = t.sub( last ).toVar();
		const s = texture( map, mapUV( q ) ).level( stride.mul( 0.8 ).log2().clamp( 0, 4 ) ).toVar();
		// signs hang at 3 to 5 m, blades and lamps up to 7; the film smears them up and down, never sideways
		const spread = rough.mul( t ).mul( 0.42 ).add( 1.7 );
		const h = z.sub( 4 ).div( spread ), thin = float( 8 ).div( spread ).min( 1 ); // light smeared over a long streak is weaker
		light.addAssign( s.rgb.mul( exp( h.mul( h ).negate() ) ).mul( stride.min( 5 ) ).mul( thin.mul( thin ) ).mul( 0.42 ) );
		If( s.a.mul( CITY_TOP ).greaterThan( z.add( 0.4 ) ), () => { wall.assign( 1 ); Break(); } );
		If( z.greaterThan( CITY_TOP ), () => { Break(); } );
		last.assign( t );
		t.mulAssign( grow );

	} );

	const col = vec3( 0 ).toVar();
	If( wall.greaterThan( 0.5 ), () => {

		// close in on the wall, so that roof lines stay straight
		const a = last.toVar(), b = t.toVar();
		for ( let k = 0; k < 3; k ++ ) {

			const m = a.add( b ).mul( 0.5 ).toVar();
			const inside = step( p.y.add( rise.mul( m ) ), texture( map, mapUV( p.xz.add( d.mul( m ) ) ) ).level( 0 ).a.mul( CITY_TOP ) );
			b.assign( mix( b, m, inside ) ); a.assign( mix( m, a, inside ) );

		}

		// which way does the wall face? step past it along x alone: still a building there means the ray came through a wall across x
		const q = p.xz.add( d.mul( b.add( 0.7 ) ) ).toVar(), z = p.y.add( rise.mul( b ) ).toVar();
		const acrossX = step( z, texture( map, mapUV( vec2( q.x, q.y.sub( d.y.mul( 1.6 ) ) ) ) ).level( 0 ).a.mul( CITY_TOP ) );
		const along = mix( q.x, q.y, acrossX ).toVar(), side = floor( mix( q.y, q.x, acrossX ).div( 6 ) );
		const cell = rand3( floor( along.div( 2.2 ) ), side, floor( z.div( 3.4 ) ) );
		const box = ( a, f ) => smoothstep( float( 0.2 ).sub( f ), float( 0.2 ).add( f ), a ).mul( smoothstep( float( 0.8 ).add( f ), float( 0.8 ).sub( f ), a ) );
		const soft = b.mul( 0.004 ).add( 0.05 ).min( 0.19 ), blur = clamp( rough.mul( 2.4 ), 0, 1 ).toVar();
		const pane = box( fract( along.div( 2.2 ) ), soft ).mul( box( fract( z.div( 3.4 ) ), soft ) );
		const glow = mix( step( cell, U.lit ).mul( pane ), U.lit.mul( 0.36 ), blur ).mul( U.night ).mul( step( 4, z ) );
		col.assign( U.horizon.mul( 0.16 ).add( U.ground.mul( rand3( floor( along.div( 8 ) ), side, float( 2 ) ).mul( 0.5 ).add( 0.5 ) ) ) );
		col.addAssign( mix( vec3( 1, 0.64, 0.3 ), vec3( 0.7, 0.86, 1 ), step( 0.8, fract( cell.mul( 9.7 ) ) ) ).mul( glow ).mul( 0.5 ) );
		// shop fronts: every one lit in its own way, dark piers between them
		const unit = rand3( floor( along.div( 4.4 ) ), side, float( 7 ) );
		const shop = mix( box( fract( along.div( 4.4 ) ), soft ), float( 0.6 ), blur ).mul( smoothstep( 3.1, 2.5, z ) ).mul( mix( step( 0.3, unit ), float( 0.7 ), blur ) );
		col.addAssign( mix( vec3( 1, 0.6, 0.28 ), vec3( 0.75, 0.9, 1 ), step( 0.75, unit ) ).mul( shop ).mul( U.lamp ).mul( 0.2 ) );

	} ).Else( () => { col.assign( envSample( r, rough ) ); } );

	// overlapping signs would add up to white: compress the sum and keep its colour
	const k = max( light.r, max( light.g, light.b ) );
	return vec4( col.add( light.mul( float( 1.25 ).div( k.mul( 0.7 ).add( 1 ) ) ).mul( U.lamp ) ), wall );

} );
