import { Quaternion, Vector3, Matrix4 } from 'three/webgpu';
import { PROP_DEFS } from '../world/prop-defs.js';

const GRAVITY = 14;
const RESTORE_AFTER = 40, RESTORE_DISTANCE = 90;
const _q = new Quaternion(), _axis = new Vector3(), _p = new Vector3(), _s = new Vector3();

/** Props that were hit by a vehicle: tall ones topple about their foot, small ones fly and tumble. */
export class LooseProps {

	constructor( game, statics ) {

		this.game = game;
		this.statics = statics;
		/** Active bodies; the prop renderer draws them from `matrix`. */
		this.list = [];

	}

	/** Breaks `prop` with the velocity (vx, vz) of whatever hit it. */
	knock( prop, vx, vz, by = null ) {

		if ( ! prop.alive ) return;
		prop.alive = false;
		this.statics.remove( prop.collider );
		prop.collider = null;
		const speed = Math.hypot( vx, vz );
		const h = PROP_DEFS[ prop.kind ].h * prop.scale;
		const tall = h > 1.6;
		const k = tall ? 0.35 : 0.95;
		this.list.push( {
			prop, tall, h, age: 0, x: prop.x, z: prop.z, y: this.game.world.city.groundHeight( prop.x, prop.z ),
			vx: vx * k, vz: vz * k, vy: tall ? 0 : Math.min( 7, 1.2 + speed * 0.28 ),
			// falls away from the impact: rotation axis is up x velocity
			ax: speed > 0 ? vz / speed : 1, az: speed > 0 ? - vx / speed : 0, angle: 0.05, spin: tall ? Math.min( 3.2, speed * 0.2 ) : Math.min( 14, speed * 0.9 ), rest: false, matrix: new Matrix4()
		} );
		this._compose( this.list[ this.list.length - 1 ] );
		this.game.world.city.props.version ++;
		this.game.events.emit( 'prop:broken', { prop, x: prop.x, z: prop.z, speed, by } );

	}

	step( dt ) {

		const px = this.game.view.x, pz = this.game.view.z;
		for ( let i = this.list.length - 1; i >= 0; i -- ) {

			const b = this.list[ i ];
			b.age += dt;
			if ( ! b.rest ) this._move( b, dt );
			else if ( b.age > RESTORE_AFTER && ( b.x - px ) ** 2 + ( b.z - pz ) ** 2 > RESTORE_DISTANCE ** 2 && ( b.prop.x - px ) ** 2 + ( b.prop.z - pz ) ** 2 > RESTORE_DISTANCE ** 2 ) this._restore( i );

		}

	}

	_move( b, dt ) {

		const ground = this.game.world.city.groundHeight( b.x, b.z );
		b.x += b.vx * dt; b.z += b.vz * dt;
		if ( b.tall ) {

			b.spin += Math.sin( b.angle ) * 4.5 * dt;
			b.angle += b.spin * dt;
			const f = Math.exp( - 2.6 * dt );
			b.vx *= f; b.vz *= f;
			b.y += ( ground - b.y ) * Math.min( 1, 10 * dt );
			if ( b.angle >= 1.53 ) { b.angle = 1.53; b.spin = b.spin > 0.8 ? - b.spin * 0.22 : 0; if ( b.vx * b.vx + b.vz * b.vz < 0.02 && b.spin === 0 ) b.rest = true; }

		} else {

			b.vy -= GRAVITY * dt; b.y += b.vy * dt; b.angle += b.spin * dt;
			const floor = ground + 0.12;
			if ( b.y < floor && b.vy < 0 ) {

				b.y = floor; b.vy = b.vy < - 1.6 ? - b.vy * 0.36 : 0;
				b.vx *= 0.7; b.vz *= 0.7; b.spin *= 0.6;
				if ( b.vy === 0 ) {

					const f = Math.exp( - 5 * dt );
					b.vx *= f; b.vz *= f;
					// settle on the closest side
					const side = Math.max( 1, Math.round( b.angle / ( Math.PI / 2 ) ) ) * Math.PI / 2;
					b.angle += ( side - b.angle ) * Math.min( 1, 12 * dt );
					if ( b.vx * b.vx + b.vz * b.vz < 0.03 ) b.rest = true;

				}

			}

		}

		this._compose( b );

	}

	_compose( b ) {

		_axis.set( b.ax, 0, b.az );
		b.matrix.makeRotationY( b.prop.yaw );
		_q.setFromAxisAngle( _axis, b.angle );
		const s = b.prop.scale;
		b.matrix.premultiply( _m.compose( _p.set( b.x, b.y, b.z ), _q, _s.set( s, s, s ) ) );

	}

	_restore( i ) {

		const { prop } = this.list[ i ];
		this.list[ i ] = this.list[ this.list.length - 1 ]; this.list.pop();
		prop.alive = true;
		this.statics.addProp( prop );
		this.game.world.city.props.version ++;

	}

	reset() { while ( this.list.length ) this._restore( this.list.length - 1 ); }

}

const _m = new Matrix4();
