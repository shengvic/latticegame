import { seat, warp, near } from './mission-run.js';
import { Companion, leaveController } from './mission-npc.js';
import { money } from './economy.js';

const DROPS = 5;

/** Up to five scooter drops; every drop pays at once and the later ones pay more. */
export const COURIER = {
	id: 'courier', kind: 'courier', title: 'co.title', giver: null, reward: 0,
	steps( m ) {

		const { game, places, data } = m, isScooter = () => game.player.vehicle?.def.kind === 'scooter';
		data.at = m.origin;

		const drop = ( n ) => ( {
			text: 'co.drop', vars: { n },
			enter() {

				const p = data.goal = places.kerb( data.at.x, data.at.z, { min: 170 + n * 25, max: 380 + n * 50, avoid: [ data.at ], gap: 100 } );
				data.metres = places.routeLength( data.at.x, data.at.z, p.x, p.z );
				data.limit = Math.ceil( data.metres / ( 8 + n * 0.45 ) + 16 );
				m.timer( data.limit );
				m.target( p.x, p.z, { radius: 4 } );
				data.told = false;

			},
			update() {

				if ( ! near( game.player, data.goal, 7.5 ) ) { data.told = false; return false; }
				if ( isScooter() && game.player.speed < 3.5 ) return true;
				if ( ! data.told ) { data.told = true; m.toast( isScooter() ? 'co.slow' : 'co.scooteronly' ); }
				return false;

			},
			exit() {

				const pay = Math.round( ( 60 + data.metres * 0.18 ) * ( 0.8 + n * 0.25 ) + ( m.time ?? 0 ) * 1.5 );
				m.stopTimer();
				m.pay( pay );
				game.profile.stats.deliveries = ( game.profile.stats.deliveries ?? 0 ) + 1;
				m.toast( 'co.paid', { price: money( pay ) }, 'good' );
				data.at = data.goal;
				if ( n < DROPS ) m.steps.push( drop( n + 1 ) );

			},
			skip() { if ( ! isScooter() ) seat( m, m.vehicle( 'veh_scooter', game.world.city.nearestLane( game.player.x, game.player.z ) ) ); warp( m, data.goal.x, data.goal.z ); }
		} );

		return [ {
			text: 'co.scooter',
			enter() { if ( isScooter() ) return; const b = data.bike = m.ride( 'scooter', 'veh_scooter', m.origin, 25 ); m.target( b.x, b.z, { kind: 'arrow', y: 1.6, radius: 1 } ); },
			update: isScooter,
			skip() { seat( m, data.bike ); }
		}, drop( 1 ) ];

	}
};

const FARES = [ 'char_ped_office', 'char_ped_student', 'char_ped_elder', 'char_ped_vendor' ];

/** Endless until the player presses E to go off duty or abandons the cab. */
export const TAXI = {
	id: 'taxi', kind: 'taxi', title: 'tx.title', giver: null, reward: 0,
	steps( m ) {

		const { game, places, data } = m, { city } = game.world;
		const cab = data.cab = game.player.vehicle;
		let away = 0, shown = - 1, bumps = 0, bumpPause = 0;
		data.fares = 0;

		m.on( 'vehicle:collide', ( { vehicle, impulse } ) => { if ( vehicle === cab && data.rider?.vehicle === cab && impulse > 2.5 && bumpPause <= 0 ) { bumpPause = 1.5; bumps ++; m.toast( 'tx.bump', undefined, 'bad', 2 ); } } );
		m.on( 'character:die', ( { character } ) => { if ( character === data.rider ) { data.gone = true; } } );
		m.on( 'vehicle:destroyed', ( { vehicle } ) => { if ( vehicle === cab ) m.fail( 'destroyed' ); } );

		/** Common to every step: is the driver still in the cab? */
		const onDuty = ( dt ) => {

			bumpPause -= dt;
			if ( cab.removed ) { m.host.finish( m, data.fares > 0, 'quit' ); return false; }
			if ( game.player.vehicle === cab ) { if ( away > 0 ) { away = 0; shown = - 1; const s = m.step; m.objective( s.text, typeof s.vars === 'function' ? s.vars() : s.vars ); } return true; }
			away += dt;
			const n = Math.ceil( 20 - away );
			if ( n !== shown ) { shown = n; m.objective( 'tx.back', { n: Math.max( 0, n ) }, n < 20 ); }
			if ( away > 20 ) m.host.finish( m, data.fares > 0, 'quit' );
			return false;

		};

		const letGo = () => { const r = data.rider; if ( ! r || r.removed ) return; data.with.mode = 'out'; if ( r.vehicle ) r.leaveVehicle(); r.controller = leaveController( game, 1.5 ); r.faction = 'civilian'; m.release( r ); data.rider = null; };

		const pick = () => ( {
			text: 'tx.pick',
			enter() {

				const p = data.from = places.kerb( cab.x, cab.z, { min: 70, max: 260, avoid: [ cab ], gap: 40 } );
				data.gone = false; bumps = 0; data.close = false;
				data.rider = m.character( game.rng.pick( FARES ), p, { faction: 'contact' } );
				data.with = new Companion( game, data.rider, { seat: 2, reach: 11, only: cab } );
				m.target( p.x, p.z, { radius: 4, color: '#27d9c8' } );

			},
			update( _, dt ) {

				if ( ! onDuty( dt ) ) return false;
				if ( data.gone || data.rider.removed ) { m.toast( 'tx.left', undefined, 'bad' ); data.rider = null; m.steps.push( pick() ); return true; }
				const close = near( cab, data.from, 13 );
				if ( close !== data.close ) { data.close = close; m.objective( close ? 'tx.board' : 'tx.pick' ); }
				if ( data.rider.vehicle !== cab ) return false;
				board();
				return true;

			},
			skip() { cabTo( data.from ); data.rider.enterVehicle( cab, cab.freeSeat( 1 ) ); board(); }
		} );

		const board = () => { data.to = places.kerb( data.from.x, data.from.z, { min: 280, max: 850, avoid: [ data.from ], gap: 200 } ); m.steps.push( drive() ); };
		const place = () => { const d = city.districtInfo( city.districtAt( data.to.x, data.to.z ) ); return { place: d[ game.settings.language ] ?? d.vi }; };

		const drive = () => ( {
			text: 'tx.drive', vars: place,
			enter() {

				const p = data.to;
				data.metres = places.routeLength( data.from.x, data.from.z, p.x, p.z );
				data.limit = Math.ceil( data.metres / 8.5 + 24 );
				data.late = false;
				m.timer( data.limit, () => { data.late = true; } );
				m.target( p.x, p.z, { radius: 4 } );
				m.say( 'fare', 'tx.h' + game.rng.int( 1, 3 ), place() );

			},
			update( _, dt ) {

				if ( data.late || data.gone ) { m.stopTimer(); m.toast( data.late ? 'tx.late' : 'tx.left', undefined, 'bad' ); letGo(); m.steps.push( pick() ); return true; }
				if ( ! onDuty( dt ) ) return false;
				if ( data.rider.vehicle !== cab ) { data.gone = true; return false; }
				if ( ! near( cab, data.to, 8.5 ) || cab.velocity > 1.5 ) return false;
				const fare = Math.round( 45 + data.metres * 0.24 ), tip = Math.round( fare * 0.6 * Math.max( 0, 1 - bumps * 0.2 ) * Math.min( 1, ( m.time ?? 0 ) / data.limit * 2 ) );
				m.stopTimer();
				data.fares ++;
				game.profile.stats.fares = ( game.profile.stats.fares ?? 0 ) + 1;
				m.pay( fare + tip );
				m.toast( 'tx.paid', { fare: money( fare ), tip: money( tip ) }, 'good', 4 );
				letGo();
				m.steps.push( pick() );
				return true;

			},
			skip() { cabTo( data.to ); return false; }
		} );
		const cabTo = ( p ) => { const l = city.nearestLane( p.x, p.z ); cab.teleport( l.x, l.z, l.heading ); };

		m.point( { anywhere: true, where: 'vehicle', maxSpeed: 1.2, enabled: () => game.player.vehicle === cab && m.elapsed > 1.5, text: () => game.i18n.t( 'tx.off' ), onInteract: () => m.host.finish( m, data.fares > 0, 'quit' ) } );
		return [ pick() ];

	}
};
