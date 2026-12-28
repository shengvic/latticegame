import { Color, DirectionalLight, HemisphereLight, Mesh, SphereGeometry, BackSide, MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import { TIME } from '../core/config.js';
import { calmFlashes } from '../fx/flash-guard.js';
import { clamp as clampN, lerp, smoothstep as smoothstepN } from '../core/math.js';
import { setMarch } from './tsl/reflect.js';
import { U, setLite, SkyEnvironmentNode, createAirNode } from './tsl/common.js';
import { skyDome } from './tsl/sky.js';
import { SkyLight } from './sky-light.js';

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

/** Share of the hemisphere light that stays beside the light of the sky map: [ day, night ]. */
const HEMI = [ 0.8, 0.68 ];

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

		scene.fogNode = createAirNode();
		this._skyNode = new SkyEnvironmentNode();
		this.build( q.detail === 0 );
		/** Draws the sky map that reflections and coloured ambient light come from. */
		this.skyLight = new SkyLight( game );
		const core = game.world?.city?.landmarks.coreTower;
		if ( core ) U.tower.value.set( core.x, core.height + 0.14, core.z );
		/** The loom's pulse: seconds since it left the tower, < 0 = at rest. */
		this._pulse = - 1;
		game.events.on( 'trace:change', ( e ) => { if ( e.level > e.previous ) this.pulse( 0.5 + e.level * 0.1 ); } );
		/** Unbreathed, eased TRACE share 0..1 behind `U.weave`. */
		this.weaveLevel = 0;
		this._real = 0;
		this._apply();

	}

	/** Which build of the shaders is made and drawn from now on: low (`lite`) leaves out the dear parts, the light of the sky map on standard materials and the lights of effects. */
	build( lite ) {

		setLite( lite );
		this.scene.environmentNode = lite ? null : this._skyNode;
		const lights = this.game.render.fxLights;
		if ( lights ) for ( const l of lights ) l.visible = ! lite;

	}

	/** The preset on the screen; while another one is being prepared this is not yet game.quality. */
	get quality() { return this.game.render.shown ?? this.game.quality; }

	get lite() { return this.quality.detail === 0; }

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
		w.rain = towards( w.rain, t.rain, s ); w.clouds = towards( w.clouds, t.clouds, s ); w.dim = towards( w.dim, t.dim, s ); w.wind = towards( w.wind, t.wind, s ); w.fog = towards( w.fog, t.fog, s );
		// streets soak quickly and dry slowly
		w.wet = clampN( w.wet + ( w.rain > 0.2 ? dt / 14 : - dt / 70 ), 0, 1 );
		if ( Math.abs( w.rain - t.rain ) < 0.01 ) w.type = w.target;

	}

	/**
	 * `U.weave` from the TRACE level and `U.stretch` from the time scale, eased in real time so that both also settle while
	 * time itself is slow. The breath is far too slow (9 s) and too small to count as flashing.
	 */
	_driveWeave( rawDt ) {

		const g = this.game, level = g.systems.trace?.level ?? 0;
		this._real += rawDt;
		const goal = level / 5, k = goal > this.weaveLevel ? 1.1 : 0.35;
		this.weaveLevel += ( goal - this.weaveLevel ) * ( 1 - Math.exp( - rawDt * k ) );
		if ( Math.abs( goal - this.weaveLevel ) < 0.002 ) this.weaveLevel = goal;
		const breath = Math.sin( this._real * 0.7 ) * 0.5 + 0.5;
		U.weave.value = clampN( this.weaveLevel * ( 0.9 + breath * 0.1 ), 0, 1 );
		// the time scale is 1 in normal play and about 0.35 in Overclock
		const stretch = g.state === 'menu' ? 0 : clampN( ( 1 - g.timeScale ) / 0.6, 0, 1 );
		U.stretch.value += ( stretch - U.stretch.value ) * ( 1 - Math.exp( - rawDt * 5 ) );
		if ( Math.abs( stretch - U.stretch.value ) < 0.002 ) U.stretch.value = stretch;

	}

	/** Sends a ring of light out from the Core Tower over windows, lamps and threads. @param strength 0..1 */
	pulse( strength = 1 ) { this._pulse = 0; this._pulsePower = strength * ( calmFlashes( this.game ) ? 0.45 : 1 ); }

	/** The ring crosses the city in about six seconds and swells and fades with distance: at any place a slow rise and fall, no flash. */
	_drivePulse( rawDt ) {

		if ( this._pulse < 0 ) return;
		this._pulse += rawDt;
		const t = this._pulse / 6.5;
		if ( t >= 1 ) { this._pulse = - 1; U.pulseGain.value = 0; return; }
		U.pulse.value = t * 900;
		U.pulseGain.value = this._pulsePower * Math.min( 1, t * 8 ) * ( 1 - t ) ** 0.6;

	}

	/** Per frame: uniforms, light placement around the focus point. */
	update( focus, rawDt = 1 / 60 ) {

		this._driveWeave( rawDt );
		this._drivePulse( rawDt );
		this._apply();
		U.detail.value = this.quality.detail; setMarch( this.quality.mirror ); U.far.value = this.quality.drawDistance;
		// fog closes exactly at the preset's draw distance so chunks never pop; from high up the air is clearer
		U.fogDensity.value = Math.max( 1.5 / this.quality.drawDistance, 0.0014 * this._fog ) * lerp( 1, 0.4, smoothstepN( 90, 420, this.game.render.camera.position.y ) );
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
		this.skyLight.update( rawDt );

	}

	_apply() {

		const h = this.hour, w = this.weather;
		let i = 0;
		while ( i < KEYS.length - 2 && KEYS[ i + 1 ][ 0 ] <= h ) i ++;
		_from = KEYS[ i ]; _to = KEYS[ i + 1 ]; _mix = clampN( ( h - _from[ 0 ] ) / ( _to[ 0 ] - _from[ 0 ] ), 0, 1 );
		const grey = 1 - w.dim;

		col( U.zenith.value, 1, lerp( 1, 0.55, grey ) ); col( U.horizon.value, 2, lerp( 1, 0.6, grey ) ); col( U.glow.value, 3, 1 - grey );
		if ( grey > 0 ) { overcast( U.zenith.value, grey ); overcast( U.horizon.value, grey ); }

		const sunA = ( h - 6 ) / 12 * Math.PI;
		U.sunDir.value.set( Math.cos( sunA ), Math.sin( sunA ) * 0.9, 0.42 ).normalize();
		U.moonDir.value.set( - Math.cos( sunA ) * 0.8, - Math.sin( sunA ) * 0.8 + 0.25, - 0.5 ).normalize();
		const day = h > 5.7 && h < 18.8;
		this.lightDir.copy( day ? U.sunDir.value : U.moonDir.value );
		this.lightDir.y = Math.max( this.lightDir.y, 0.2 ); this.lightDir.normalize();

		col( this.sun.color, 4 ); this.sun.intensity = num( 5 ) * lerp( 1, 0.12, grey );
		U.sunColor.value.copy( this.sun.color ).multiplyScalar( day ? this.sun.intensity / 4 : 0 );
		col( this.hemi.color, 6 ); col( this.hemi.groundColor, 7 ); this.hemi.intensity = num( 8 ) * 1.75 * lerp( 1, 0.85, grey );
		// the ground sends the ambient light back up; reflections and the undersides of things show it
		const g = this.hemi.groundColor, gi = this.hemi.intensity * 0.07;
		U.ground.value.setRGB( g.r * gi, g.g * gi, g.b * gi );
		// the sky map brings the coloured half of the ambient light
		if ( ! this.lite ) this.hemi.intensity *= lerp( HEMI[ 0 ], HEMI[ 1 ], num( 10 ) );
		this.exposure = num( 9 ) * lerp( 1, 1.12, grey );
		this.night = clampN( num( 10 ) + grey * 0.3, 0, 1 );
		U.night.value = this.night;
		U.lamp.value = clampN( num( 11 ) + grey * 0.6, 0, 1 );
		U.lit.value = clampN( num( 12 ) + grey * 0.1, 0, 1 );
		U.wet.value = w.wet; U.clouds.value = w.clouds; U.rain.value = w.rain;
		// sea air: at night the streets of the harbour city are never quite dry
		// (low: only rain makes them wet, the mirror is paid for by every pixel of road)
		U.damp.value = this.quality.detail > 0 ? Math.max( w.wet, 0.12 + smoothstepN( 0.15, 0.9, this.night ) * 0.4 ) : w.wet;
		const dawn = Math.max( 0, 1 - Math.abs( h - 6.2 ) / 2.2 ), dusk = Math.max( 0, 1 - Math.abs( h - 18 ) / 1.8 );
		// a low sun lights the house fronts, and they light the street
		const s = U.sunColor.value, bounce = 0.05 * dusk;
		U.ground.value.r += s.r * bounce; U.ground.value.g += s.g * bounce; U.ground.value.b += s.b * bounce;
		U.envGain.value = lerp( 1.3, 1, this.night ) + dusk * 0.7;
		U.haze.value = 0.0005 + dawn * 0.0017 + dusk * 0.0011 + this.night * 0.0007 + w.rain * 0.0026;
		this._fog = w.fog;
		this.game.render.baseExposure = this.exposure;

	}

	reset() { this.weaveLevel = U.weave.value = U.stretch.value = U.pulseGain.value = 0; this._pulse = - 1; this.hour = TIME.startHour; this.day = 1; Object.assign( this.weather, { type: 'clear', target: 'clear', rain: 0, wet: 0, wind: 0.3, clouds: 0.38, fog: 1, dim: 1 } ); this._apply(); }

}

const _right = new Vector3(), _up = new Vector3(), _tmp = new Color();
/** The two rows of KEYS around the current hour and the way between them, set by _apply(). */
let _from = KEYS[ 0 ], _to = KEYS[ 1 ], _mix = 0;
const num = ( k ) => lerp( _from[ k ], _to[ k ], _mix );
const col = ( out, k, m = 1 ) => out.setRGB( lerp( _from[ k ][ 0 ], _to[ k ][ 0 ], _mix ) * m, lerp( _from[ k ][ 1 ], _to[ k ][ 1 ], _mix ) * m, lerp( _from[ k ][ 2 ], _to[ k ][ 2 ], _mix ) * m );
const overcast = ( c, grey ) => { const l = ( c.r + c.g + c.b ) / 3; c.lerp( _tmp.setRGB( l * 0.95, l, l * 1.08 ), grey * 0.8 ); };
const towards = ( a, b, s ) => a + clampN( b - a, - s, s );

function createSkyMaterial() {

	const m = new MeshBasicNodeMaterial( { name: 'sky', side: BackSide, fog: false, depthWrite: false } );
	m.colorNode = skyDome();
	return m;

}
