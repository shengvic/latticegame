import { Color, DirectionalLight, HemisphereLight, Mesh, SphereGeometry, BackSide, MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import { Fn, vec2, vec3, float, floor, fract, mix, max, dot, smoothstep, pow, positionWorld, cameraPosition, normalize, exp, fog, sin, abs, clamp, step } from 'three/tsl';
import { TIME } from '../core/config.js';
import { clamp as clampN, lerp, smoothstep as smoothstepN } from '../core/math.js';
import { U, skyGradient, valueNoise } from './tsl/common.js';

/**
 * Day/night cycle, sun/moon light with a shadow map that follows the player, sky dome, fog and weather state.
 * Everything visual is pushed into the shared uniforms `U`, so materials never talk to this class.
 */

const C = ( hex, k = 1 ) => { const c = new Color( hex ); return [ c.r * k, c.g * k, c.b * k ]; };
// hour, zenith, horizon, glow, sun colour, sun intensity, hemi sky, hemi ground, hemi intensity, exposure, night, lamp, lit windows
const KEYS = [
	[ 0, C( 0x0b1230 ), C( 0x35224f ), C( 0x3a1a4a, 0.4 ), C( 0x9db4ff ), 0.7, C( 0x5360a8 ), C( 0x3a2a44 ), 1.05, 1.25, 1, 1, 0.24 ],
	[ 4.8, C( 0x0c1434 ), C( 0x35264f ), C( 0x3a1a4a, 0.4 ), C( 0x9db4ff ), 0.6, C( 0x5360a8 ), C( 0x3a2a44 ), 1.0, 1.25, 1, 1, 0.16 ],
	[ 5.7, C( 0x25386e ), C( 0xb8767c ), C( 0xff6a3a, 0.7 ), C( 0xffa070 ), 0.0, C( 0x7a86b8 ), C( 0x5a4450 ), 1.0, 1.1, 0.7, 0.8, 0.22 ],
	[ 6.6, C( 0x3a66a8 ), C( 0xf0b48c ), C( 0xff8a40, 0.9 ), C( 0xffb27a ), 2.4, C( 0x9fb4d8 ), C( 0x7a6250 ), 1.15, 0.95, 0.1, 0.05, 0.12 ],
	[ 8.5, C( 0x2e6cb8 ), C( 0xbdd3dc ), C( 0x6a4a2a, 0.5 ), C( 0xffe6c2 ), 4.0, C( 0xb4cbe6 ), C( 0x86786a ), 1.35, 0.8, 0, 0, 0.05 ],
	[ 12, C( 0x2468bc ), C( 0xa9cbdf ), C( 0x3a2a18, 0.4 ), C( 0xfff2dc ), 4.4, C( 0xb9d0ea ), C( 0x8c8072 ), 1.4, 0.76, 0, 0, 0.05 ],
	[ 15.8, C( 0x2f6ab4 ), C( 0xc6cfc8 ), C( 0x7a5024, 0.6 ), C( 0xffe2b0 ), 4.1, C( 0xb6c6dc ), C( 0x8c7a66 ), 1.35, 0.82, 0, 0, 0.08 ],
	[ 17.3, C( 0x3a5a9c ), C( 0xf0b078 ), C( 0xff8a34, 1.1 ), C( 0xffb066 ), 3.3, C( 0xa6a8c8 ), C( 0x86644c ), 1.25, 0.92, 0.12, 0.2, 0.2 ],
	[ 18.1, C( 0x323c7c ), C( 0xe87f5e ), C( 0xff5c28, 1.2 ), C( 0xff7a40 ), 1.3, C( 0x8a80b0 ), C( 0x6a4648 ), 1.2, 1.05, 0.5, 0.85, 0.42 ],
	[ 18.8, C( 0x1c2250 ), C( 0x7c4270 ), C( 0xd8384a, 0.6 ), C( 0xc06070 ), 0.0, C( 0x646aac ), C( 0x4a3450 ), 1.15, 1.2, 0.85, 1, 0.55 ],
	[ 20, C( 0x0d1434 ), C( 0x3c2656 ), C( 0x4a1e50, 0.45 ), C( 0x9db4ff ), 0.65, C( 0x5866b0 ), C( 0x3c2c48 ), 1.1, 1.25, 1, 1, 0.52 ],
	[ 22.5, C( 0x0b1230 ), C( 0x37244f ), C( 0x3a1a4a, 0.4 ), C( 0x9db4ff ), 0.7, C( 0x5360a8 ), C( 0x3a2a44 ), 1.05, 1.25, 1, 1, 0.38 ],
	[ 24, C( 0x0b1230 ), C( 0x35224f ), C( 0x3a1a4a, 0.4 ), C( 0x9db4ff ), 0.7, C( 0x5360a8 ), C( 0x3a2a44 ), 1.05, 1.25, 1, 1, 0.24 ]
];

const WEATHER = {
	clear: { rain: 0, clouds: 0.38, fog: 1, dim: 1, wind: 0.3 },
	rain: { rain: 1, clouds: 0.95, fog: 2.1, dim: 0.42, wind: 0.8 }
};

export class Environment {

	constructor( game, scene ) {

		this.game = game;
		this.scene = scene;
		/** Hour of day 0..24. */
		this.hour = TIME.startHour;
		this.day = 1;
		/** false freezes the clock (cutscenes, screenshots). */
		this.running = true;
		/** Read-only for others; change it with setWeather(). `rain`, `wet` and `wind` are blended 0..1. */
		this.weather = { type: 'clear', target: 'clear', rain: 0, wet: 0, wind: 0.3, clouds: 0.38, fog: 1, dim: 1, rate: 0.1 };
		this.night = 0;
		this.exposure = 1;
		this.lightDir = new Vector3( 0, 1, 0 );

		const q = game.quality;
		const sun = this.sun = new DirectionalLight( 0xffffff, 3 );
		sun.castShadow = q.shadows;
		sun.shadow.mapSize.set( q.shadowSize, q.shadowSize );
		const cam = sun.shadow.camera;
		cam.left = cam.bottom = - q.shadowRange; cam.right = cam.top = q.shadowRange; cam.near = 1; cam.far = 620;
		// back faces are drawn into the map, so little bias is needed and contact shadows stay attached
		sun.shadow.bias = - 0.00006; sun.shadow.normalBias = 0.015 + q.shadowRange / q.shadowSize * 0.6;
		sun.shadow.radius = 1.6;
		this.hemi = new HemisphereLight( 0xffffff, 0x888888, 1 );
		scene.add( sun, sun.target, this.hemi );

		this.dome = new Mesh( new SphereGeometry( 1, 32, 20 ), createSkyMaterial() );
		this.dome.scale.setScalar( 2300 );
		this.dome.frustumCulled = false; this.dome.renderOrder = - 10; this.dome.name = 'sky';
		scene.add( this.dome );

		const dist = positionWorld.sub( cameraPosition ).length();
		const dir = positionWorld.sub( cameraPosition ).div( max( dist, 0.01 ) );
		const d = dist.mul( U.fogDensity ).mul( smoothstep( 400, 0, positionWorld.y ).mul( 0.55 ).add( 0.45 ) );
		scene.fogNode = fog( skyGradient( normalize( vec3( dir.x, max( dir.y, 0.015 ), dir.z ) ) ), float( 1 ).sub( exp( d.mul( d ).negate() ) ) );

		this._k = {};
		this._apply();

	}

	/** @param {number} h hour 0..24 */
	setTimeOfDay( h ) { this.hour = ( ( h % 24 ) + 24 ) % 24; this._apply(); }

	get isNight() { return this.night > 0.5; }

	/** "HH:MM" */
	clock() { const m = Math.floor( this.hour * 60 ); return `${ String( Math.floor( m / 60 ) ).padStart( 2, '0' ) }:${ String( m % 60 ).padStart( 2, '0' ) }`; }

	/** @param {'clear'|'rain'} type  @param {number} seconds blend duration */
	setWeather( type, seconds = 12 ) {

		if ( ! WEATHER[ type ] ) return;
		const w = this.weather, from = w.target;
		w.target = type;
		w.rate = 1 / Math.max( 0.01, seconds );
		if ( from !== type ) this.game.events.emit( 'weather:change', { from, to: type } );

	}

	/** Advances the clock and weather with simulated time. */
	fixedUpdate( dt ) {

		if ( this.running ) {

			const before = Math.floor( this.hour );
			this.hour += dt / TIME.secondsPerHour;
			if ( this.hour >= 24 ) { this.hour -= 24; this.day ++; }
			const now = Math.floor( this.hour );
			if ( now !== before ) this.game.events.emit( 'time:hour', { hour: now } );

		}

		const w = this.weather, t = WEATHER[ w.target ], s = dt * w.rate;
		const go = ( a, b ) => a + clampN( b - a, - s, s );
		w.rain = go( w.rain, t.rain ); w.clouds = go( w.clouds, t.clouds ); w.dim = go( w.dim, t.dim ); w.wind = go( w.wind, t.wind ); w.fog = go( w.fog, t.fog );
		// streets soak quickly and dry slowly
		w.wet = clampN( w.wet + ( w.rain > 0.2 ? dt / 14 : - dt / 70 ), 0, 1 );
		if ( Math.abs( w.rain - t.rain ) < 0.01 ) w.type = w.target;

	}

	/** Per frame: uniforms, light placement around the focus point. */
	update( focus ) {

		this._apply();
		// fog closes exactly at the preset's draw distance so chunks never pop; from high up the air is clearer
		U.fogDensity.value = Math.max( 1.5 / this.game.quality.drawDistance, 0.0014 * this._fog ) * lerp( 1, 0.4, smoothstepN( 90, 420, this.game.render.camera.position.y ) );
		const { sun } = this, range = sun.shadow.camera.right, texel = range * 2 / sun.shadow.mapSize.x;
		// Snap the shadow frustum to whole texels in light space so edges do not crawl while moving.
		const d = this.lightDir;
		_right.set( d.z, 0, - d.x ).normalize(); _up.crossVectors( d, _right );
		const a = Math.round( ( focus.x * _right.x + focus.z * _right.z ) / texel ) * texel;
		const b = Math.round( ( focus.x * _up.x + focus.y * _up.y + focus.z * _up.z ) / texel ) * texel;
		const c = focus.x * d.x + focus.y * d.y + focus.z * d.z;
		sun.target.position.set( 0, 0, 0 ).addScaledVector( _right, a ).addScaledVector( _up, b ).addScaledVector( d, c );
		sun.position.copy( sun.target.position ).addScaledVector( d, 330 );
		sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
		this.dome.position.copy( this.game.render.camera.position );

	}

	_apply() {

		const h = this.hour, w = this.weather;
		let i = 0;
		while ( i < KEYS.length - 2 && KEYS[ i + 1 ][ 0 ] <= h ) i ++;
		const a = KEYS[ i ], b = KEYS[ i + 1 ], t = clampN( ( h - a[ 0 ] ) / ( b[ 0 ] - a[ 0 ] ), 0, 1 );
		const col = ( out, k, m = 1 ) => out.setRGB( lerp( a[ k ][ 0 ], b[ k ][ 0 ], t ) * m, lerp( a[ k ][ 1 ], b[ k ][ 1 ], t ) * m, lerp( a[ k ][ 2 ], b[ k ][ 2 ], t ) * m );
		const num = ( k ) => lerp( a[ k ], b[ k ], t );
		const grey = 1 - w.dim;

		col( U.zenith.value, 1, lerp( 1, 0.55, grey ) ); col( U.horizon.value, 2, lerp( 1, 0.6, grey ) ); col( U.glow.value, 3, 1 - grey );
		if ( grey > 0 ) for ( const c of [ U.zenith.value, U.horizon.value ] ) { const l = ( c.r + c.g + c.b ) / 3; c.lerp( _tmp.setRGB( l * 0.95, l, l * 1.08 ), grey * 0.8 ); }

		const sunA = ( h - 6 ) / 12 * Math.PI;
		U.sunDir.value.set( Math.cos( sunA ), Math.sin( sunA ) * 0.9, 0.42 ).normalize();
		U.moonDir.value.set( - Math.cos( sunA ) * 0.8, - Math.sin( sunA ) * 0.8 + 0.25, - 0.5 ).normalize();
		const day = h > 5.7 && h < 18.8;
		this.lightDir.copy( day ? U.sunDir.value : U.moonDir.value );
		this.lightDir.y = Math.max( this.lightDir.y, 0.2 ); this.lightDir.normalize();

		col( this.sun.color, 4 ); this.sun.intensity = num( 5 ) * lerp( 1, 0.12, grey );
		U.sunColor.value.copy( this.sun.color ).multiplyScalar( day ? this.sun.intensity / 4 : 0 );
		col( this.hemi.color, 6 ); col( this.hemi.groundColor, 7 ); this.hemi.intensity = num( 8 ) * 1.75 * lerp( 1, 0.85, grey );
		this.exposure = num( 9 ) * lerp( 1, 1.12, grey );
		this.night = clampN( num( 10 ) + grey * 0.3, 0, 1 );
		U.night.value = this.night;
		U.lamp.value = clampN( num( 11 ) + grey * 0.6, 0, 1 );
		U.lit.value = clampN( num( 12 ) + grey * 0.1, 0, 1 );
		U.wet.value = w.wet; U.clouds.value = w.clouds;
		this._fog = w.fog;
		this.game.render.baseExposure = this.exposure;

	}

	reset() { this.hour = TIME.startHour; this.day = 1; Object.assign( this.weather, { type: 'clear', target: 'clear', rain: 0, wet: 0, wind: 0.3, clouds: 0.38, fog: 1, dim: 1 } ); this._apply(); }

}

const _right = new Vector3(), _up = new Vector3(), _tmp = new Color();

function createSkyMaterial() {

	const m = new MeshBasicNodeMaterial( { name: 'sky', side: BackSide, fog: false, depthWrite: false } );
	m.colorNode = Fn( () => {

		const dir = normalize( positionWorld.sub( cameraPosition ) ).toVar();
		const col = skyGradient( dir ).toVar();
		const up = smoothstep( 0, 0.12, dir.y ).toVar();

		// stars, in cells on a cube-ish projection
		const q = dir.mul( 90 ), c = floor( q ), f = fract( q ).sub( 0.5 );
		const r = fract( sin( dot( c, vec3( 12.99, 78.23, 37.72 ) ) ).mul( 43758.5 ) );
		const star = smoothstep( 0.24, 0, f.length() ).mul( step( 0.972, r ) ).mul( sin( U.time.mul( 1.5 ).add( r.mul( 900 ) ) ).mul( 0.25 ).add( 0.75 ) );
		col.addAssign( vec3( 0.85, 0.9, 1 ).mul( star ).mul( U.night.mul( U.night ) ).mul( up ).mul( 1.3 ) );

		// the weave behind the sky: faint threads that only show at night, crossing overhead
		const w = dir.xz.div( max( dir.y, 0.05 ) );
		const thread = ( x ) => exp( abs( fract( x ).sub( 0.5 ) ).mul( - 90 ) );
		const weave = thread( w.x.mul( 0.8 ) ).add( thread( w.y.mul( 0.8 ) ) ).mul( smoothstep( 0.16, 0.6, dir.y ) );
		const shimmer = valueNoise( w.mul( 0.7 ).add( U.time.mul( 0.03 ) ) );
		col.addAssign( mix( vec3( 0.1, 0.55, 0.6 ), vec3( 0.7, 0.4, 0.15 ), shimmer ).mul( weave ).mul( smoothstep( 0.45, 0.9, shimmer ) ).mul( U.night ).mul( 0.22 ) );

		// sun and moon
		const s = max( dot( dir, U.sunDir ), 0 );
		col.addAssign( U.sunColor.mul( smoothstep( 0.99965, 0.9999, s ).mul( 14 ).add( pow( s, 700 ).mul( 1.4 ) ).add( pow( s, 40 ).mul( 0.16 ) ) ).mul( smoothstep( - 0.01, 0.02, dir.y ) ) );
		const mo = max( dot( dir, U.moonDir ), 0 );
		const face = valueNoise( dir.xy.mul( 160 ) ).mul( 0.35 ).add( 0.65 );
		col.addAssign( vec3( 0.95, 0.93, 0.85 ).mul( smoothstep( 0.99955, 0.9997, mo ).mul( face ).add( pow( mo, 900 ).mul( 0.18 ) ) ).mul( U.night ) );

		// clouds on a plane above the city, lit from the sun side and from the city below at night
		const p = dir.xz.div( dir.y.max( 0 ).add( 0.12 ) ).mul( 1.35 ).add( vec2( U.time.mul( 0.004 ), U.time.mul( 0.002 ) ) ).toVar();
		const n = valueNoise( p ).mul( 0.5 ).add( valueNoise( p.mul( 2.1 ).add( 7 ) ).mul( 0.27 ) ).add( valueNoise( p.mul( 4.7 ).add( 3 ) ).mul( 0.15 ) ).add( valueNoise( p.mul( 10.3 ) ).mul( 0.08 ) ).toVar();
		const cover = float( 0.82 ).sub( U.clouds.mul( 0.6 ) );
		const dens = smoothstep( cover, cover.add( 0.28 ), n ).mul( smoothstep( 0.015, 0.2, dir.y ) );
		const litSide = pow( s, 3 ).mul( 0.6 ).add( 0.25 );
		const cloud = mix( U.horizon.mul( 0.75 ), U.sunColor.mul( 0.75 ).add( U.horizon.mul( 0.45 ) ), clamp( litSide.add( n.sub( 0.5 ).mul( - 0.8 ) ), 0, 1 ) ).add( U.glow.mul( litSide ).mul( 0.45 ) );
		col.assign( mix( col, cloud, dens.mul( 0.8 ) ) );
		return col;

	} )();
	return m;

}
