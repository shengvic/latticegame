import { RenderTarget, QuadMesh, NodeMaterial, DepthTexture, HalfFloatType, UnsignedByteType, RGBAFormat, RGFormat, LinearFilter, NearestFilter, Vector2 } from 'three/webgpu';
import { Fn, If, hash, texture, uniform, screenUV, vec2, vec3, vec4, float, min, max, mix, dot, cross, abs, sin, cos, normalize, smoothstep, step, select, luminance, interleavedGradientNoise, screenCoordinate } from 'three/tsl';

/**
 * The passes behind the final picture. Each one is a full-screen triangle into a target of its own and is drawn by an explicit call of
 * postfx.js, so a pass that is switched off costs nothing at all. What each one reads and writes is noted at its function: "per pixel"
 * always means per pixel of the full picture.
 */

/** Uniforms every pass needs to turn a depth value into a position in view space. */
export const VIEW = { near: uniform( 0.1 ), far: uniform( 1000 ), tan: uniform( new Vector2( 1, 1 ) ) };

export function updateView( camera ) {

	VIEW.near.value = camera.near; VIEW.far.value = camera.far;
	const p = camera.projectionMatrix.elements;
	VIEW.tan.value.set( 1 / p[ 0 ], 1 / p[ 5 ] );

}

/** Metres in front of the camera from a depth value 0..1 (the same formula on both backends). */
export const metres = ( z ) => VIEW.near.mul( VIEW.far ).div( VIEW.far.sub( z.mul( VIEW.far.sub( VIEW.near ) ) ) );

/** Reads the scene depth. With MSAA on WebGPU this is a load of the first sample, otherwise a plain fetch. */
export const depthAt = ( depth, q ) => depth.sample( q ).level( 0 ).r;

/** The picture of the scene: HDR colour plus a depth texture the other passes read. */
export function createSceneTarget( samples ) {

	const depthTexture = new DepthTexture();
	depthTexture.isRenderTargetTexture = true; depthTexture.name = 'post_depth';
	const rt = new RenderTarget( 1, 1, { type: HalfFloatType, samples, depthTexture } );
	rt.texture.name = 'post_scene';
	return rt;

}

function target( name, { format = RGBAFormat, type = HalfFloatType, filter = LinearFilter } = {} ) {

	const rt = new RenderTarget( 1, 1, { depthBuffer: false, format, type, minFilter: filter, magFilter: filter } );
	rt.texture.name = name; rt.texture.generateMipmaps = false;
	return rt;

}

/** A full-screen draw with its target; `scale` is a share of the picture's width and height. */
export class ScreenPass {

	constructor( name, scale, fragmentNode, options ) {

		this.scale = scale;
		this.target = target( name, options );
		const material = new NodeMaterial();
		material.name = name; material.fragmentNode = fragmentNode;
		material.depthTest = material.depthWrite = false;
		this.quad = new QuadMesh( material );
		this.quad.name = name;

	}

	get texture() { return this.target.texture; }
	setSize( w, h ) { this.target.setSize( Math.max( 1, Math.round( w * this.scale ) ), Math.max( 1, Math.round( h * this.scale ) ) ); }
	render( renderer ) { renderer.setRenderTarget( this.target ); this.quad.render( renderer ); }
	dispose() { this.target.dispose(); this.quad.material.dispose(); }

}

// ---- ambient occlusion -----------------------------------------------------------------------------------------------------------------

/**
 * Ambient occlusion at half resolution: `samples` + 5 depth reads per half-size pixel, then one 9-tap blur that respects edges, so
 * ( samples + 14 ) / 4 reads per pixel. Normals come from the depth itself; there is no second drawing of the scene.
 * Output of both passes: x = light that remains 0..1, y = distance in metres (the final pass uses it to upsample without halos).
 */
export function createOcclusion( depth, samples ) {

	const radius = 1.15, texel = uniform( new Vector2() ), aspect = uniform( 1 );
	const position = ( q, d ) => vec3( q.x.mul( 2 ).sub( 1 ).mul( VIEW.tan.x ).mul( d ), float( 1 ).sub( q.y.mul( 2 ) ).mul( VIEW.tan.y ).mul( d ), d.negate() );
	const at = ( q ) => position( q, metres( depthAt( depth, q ) ) );

	const ao = new ScreenPass( 'post_ao', 0.5, Fn( () => {

		const q = screenUV, d = metres( depthAt( depth, q ) ).toVar();
		const open = float( 1 ).toVar();
		// sky and far walls keep their light; what is left there would be lost in the haze anyway
		If( d.lessThan( 130 ), () => {

			const p = position( q, d ).toVar();
			// the flatter neighbour on each axis: normals stay right along silhouettes
			const l = at( q.sub( vec2( texel.x, 0 ) ) ).toVar(), r = at( q.add( vec2( texel.x, 0 ) ) ).toVar();
			const t = at( q.sub( vec2( 0, texel.y ) ) ).toVar(), b = at( q.add( vec2( 0, texel.y ) ) ).toVar();
			const dx = select( abs( l.z.sub( p.z ) ).lessThan( abs( r.z.sub( p.z ) ) ), p.sub( l ), r.sub( p ) );
			const dy = select( abs( b.z.sub( p.z ) ).lessThan( abs( t.z.sub( p.z ) ) ), p.sub( b ), t.sub( p ) );
			const n = normalize( cross( dx, dy ) ).toVar();

			const turn = interleavedGradientNoise( screenCoordinate ).toVar();
			// radius on screen, in shares of the picture height; close surfaces must not search half the screen
			const reach = min( float( radius ).div( d.mul( VIEW.tan.y ).mul( 2 ) ), 0.16 ).toVar();
			const sum = float( 0 ).toVar(), bias = d.mul( 0.0022 ).add( 0.012 );
			for ( let i = 0; i < samples; i ++ ) {

				// spiral that is denser near the point: small gaps under cars and kerbs count as much as whole corners
				const s = ( i + 0.5 ) / samples, a = turn.mul( 6.2832 ).add( i * 2.39996 );
				const o = vec2( cos( a ).div( aspect ), sin( a ) ).mul( reach.mul( s * s * 0.94 + 0.06 ) );
				const v = at( q.add( o ) ).sub( p ).toVar(), vv = dot( v, v ).toVar();
				const fall = max( float( 1 ).sub( vv.div( radius * radius * 1.4 ) ), 0 );
				sum.addAssign( max( dot( v, n ).sub( bias ), 0 ).div( vv.add( 0.02 ).sqrt() ).mul( fall ) );

			}

			const dark = sum.div( samples ).mul( 2.1 ).clamp( 0, 1 );
			open.assign( mix( float( 1 ).sub( dark ), float( 1 ), smoothstep( 45, 125, d ) ) );

		} );
		return vec4( open, d, 0, 1 );

	} )(), { format: RGFormat, filter: NearestFilter } );

	const src = texture( ao.texture ), step1 = uniform( new Vector2() );
	const blur = new ScreenPass( 'post_ao_blur', 0.5, Fn( () => {

		const q = screenUV, c = src.sample( q ).level( 0 ).toVar();
		const sum = c.x.toVar(), weight = float( 1 ).toVar(), tol = c.y.mul( 0.035 ).add( 0.06 ).toVar();
		// a 3 x 3 block averages one full period of the gradient noise
		for ( let j = - 1; j <= 1; j ++ ) for ( let i = - 1; i <= 1; i ++ ) {

			if ( ! i && ! j ) continue;
			const s = src.sample( q.add( step1.mul( vec2( i, j ) ) ) ).level( 0 ).toVar();
			const w = max( float( 1 ).sub( abs( s.y.sub( c.y ) ).div( tol ) ), 0 ).toVar();
			sum.addAssign( s.x.mul( w ) ); weight.addAssign( w );

		}

		return vec4( sum.div( weight ), c.y, 0, 1 );

	} )(), { format: RGFormat, filter: NearestFilter } );

	return {

		texture: blur.texture, texel: step1,
		setSize( w, h ) { ao.setSize( w, h ); blur.setSize( w, h ); texel.value.set( 1 / w, 1 / h ); aspect.value = w / h; step1.value.set( 1 / ao.target.width, 1 / ao.target.height ); },
		render( renderer ) { ao.render( renderer ); blur.render( renderer ); },
		dispose() { ao.dispose(); blur.dispose(); }

	};

}

// ---- bloom -----------------------------------------------------------------------------------------------------------------------------

/**
 * Glow: the picture is halved `levels` times and added up again on the way back, which gives the wide soft halos of light in moist air for
 * very little: about 7 texture reads per pixel in all, 5 when the way back ends at a quarter (`fine` = false).
 * The first step weighs bright single pixels down, so thin neon does not sparkle while the camera moves.
 */
export function createBloom( scene, levels, fine ) {

	const threshold = uniform( 0.85 ), knee = uniform( 0.5 ), spread = uniform( 0.7 );
	const down = [], up = [], sizes = [];
	const size = ( i ) => sizes[ i ] ??= uniform( new Vector2() ); // one texel of level i; 0 is the full picture

	for ( let i = 0; i < levels; i ++ ) {

		const src = i ? texture( down[ i - 1 ].texture ) : scene, texel = size( i ), first = i === 0;
		down.push( new ScreenPass( `post_bloom_down_${ i }`, 0.5 ** ( i + 1 ), Fn( () => {

			const q = screenUV, sum = vec3( 0 ).toVar(), weight = float( 0 ).toVar();
			const tap = ( x, y, w ) => {

				const c = min( src.sample( q.add( texel.mul( vec2( x, y ) ) ) ).level( 0 ).rgb, vec3( 24 ) ).toVar();
				if ( first ) {

					const l = luminance( c ).toVar(), m = max( l, max( c.r, max( c.g, c.b ) ).mul( 0.55 ) );
					c.mulAssign( smoothstep( threshold.sub( knee ), threshold.add( knee ), m ) );
					const k = float( w ).div( l.mul( 0.6 ).add( 1 ) ).toVar();
					sum.addAssign( c.mul( k ) ); weight.addAssign( k );

				} else { sum.addAssign( c.mul( w ) ); weight.addAssign( w ); }

			};
			tap( 0, 0, 4 );
			tap( - 1, - 1, 2 ); tap( 1, - 1, 2 ); tap( - 1, 1, 2 ); tap( 1, 1, 2 );
			if ( ! first || fine ) { tap( - 2, 0, 1 ); tap( 2, 0, 1 ); tap( 0, - 2, 1 ); tap( 0, 2, 1 ); }
			return vec4( sum.div( weight ), 1 );

		} )() ) );

	}

	const last = fine ? 0 : 1;
	for ( let i = levels - 2; i >= last; i -- ) {

		const small = texture( i === levels - 2 ? down[ levels - 1 ].texture : up[ up.length - 1 ].texture ), own = texture( down[ i ].texture ), texel = size( i + 2 );
		up.push( new ScreenPass( `post_bloom_up_${ i }`, 0.5 ** ( i + 1 ), Fn( () => {

			const q = screenUV, sum = vec3( 0 ).toVar();
			for ( let y = - 1; y <= 1; y ++ ) for ( let x = - 1; x <= 1; x ++ ) sum.addAssign( small.sample( q.add( texel.mul( vec2( x, y ) ) ) ).level( 0 ).rgb.mul( ( 2 - Math.abs( x ) ) * ( 2 - Math.abs( y ) ) / 16 ) );
			return vec4( own.sample( q ).level( 0 ).rgb.add( sum.mul( spread ) ), 1 );

		} )() ) );

	}

	const all = [ ...down, ...up ];
	return {

		texture: up[ up.length - 1 ].texture, threshold, knee, spread, passes: all.length,
		setSize( w, h ) { for ( const p of all ) p.setSize( w, h ); size( 0 ).value.set( 1 / w, 1 / h ); for ( let i = 1; i <= levels; i ++ ) { const t = down[ i - 1 ].target; size( i ).value.set( 1 / t.width, 1 / t.height ); } },
		render( renderer ) { for ( let i = 0; i < all.length; i ++ ) all[ i ].render( renderer ); },
		dispose() { for ( const p of all ) p.dispose(); }

	};

}

// ---- light shafts ----------------------------------------------------------------------------------------------------------------------

/**
 * Shafts of low sun between the houses, at a quarter of the resolution: `steps` depth reads per small pixel, steps / 16 per pixel.
 * A pixel is as bright as the share of open sky on its way to the sun. Only drawn while the sun is low and near the view.
 */
export function createShafts( depth, steps ) {

	const sun = uniform( new Vector2( 0.5, 0.5 ) ), aspect = uniform( 1 );
	const pass = new ScreenPass( 'post_shafts', 0.25, Fn( () => {

		const q = screenUV, ray = sun.sub( q ).toVar(), far = vec2( ray.x.mul( aspect ), ray.y ).length();
		// never march more than 0.7 of the screen height, however far away the sun is
		ray.mulAssign( min( float( 1 ), float( 0.7 ).div( max( far, 0.001 ) ) ).div( steps ) );
		const p = q.add( ray.mul( interleavedGradientNoise( screenCoordinate ) ) ).toVar(), sum = float( 0 ).toVar();
		for ( let i = 0; i < steps; i ++ ) {

			const inside = step( abs( p.x.sub( 0.5 ) ), 0.5 ).mul( step( abs( p.y.sub( 0.5 ) ), 0.5 ) );
			// beyond the rim of the picture nothing is known: count it as half open
			sum.addAssign( mix( float( 0.4 ), step( 0.999995, depthAt( depth, p.clamp( 0.001, 0.999 ) ) ), inside ).mul( 1 - i / steps * 0.45 ) );
			p.addAssign( ray );

		}

		const near = smoothstep( 1.15, 0, far );
		return vec4( sum.div( steps * 0.79 ).mul( near.mul( near ) ), 0, 0, 1 );

	} )(), { type: UnsignedByteType } );
	return { texture: pass.texture, sun, setSize( w, h ) { pass.setSize( w, h ); aspect.value = w / h; }, render( r ) { pass.render( r ); }, dispose() { pass.dispose(); } };

}

/** Film grain 0..1, the same for all channels, a new pattern for every whole `t`. Integer hash: a sine of large arguments draws stripes on some GPUs. */
export const grainAt = ( t ) => hash( screenCoordinate.x.toUint().add( screenCoordinate.y.toUint().mul( 16411 ) ).add( t.toUint().mul( 2654435761 ) ) );

