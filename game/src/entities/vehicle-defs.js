/**
 * Vehicle definitions (DESIGN.md 4.2). Collision and handling come from here, never from the mesh.
 *
 *  size [length, width, height] m   mass kg   accel m/s2 at standstill   top m/s   brake m/s2   grip (friction coefficient)
 *  steer max wheel angle rad   drift: rear grip kept while the handbrake is pulled (lower = wilder)
 *  seats: hip points in vehicle space (+X = left side, +Z = front); index 0 is the driver
 *  doors: standing point next to the seat with the same index
 *  wheels: { r, w, x, zf, zr } radius, width, half track, front / rear axle
 *  lamps: headlight / tail light centres (mirrored in X unless x is 0)
 */
const car = ( hw, y, z, zBack ) => ( {
	seats: [ { x: hw * 0.42, y, z }, { x: - hw * 0.42, y, z }, { x: hw * 0.42, y: y + 0.03, z: zBack }, { x: - hw * 0.42, y: y + 0.03, z: zBack } ],
	doors: [ { x: hw + 0.5, z: z + 0.15 }, { x: - hw - 0.5, z: z + 0.15 }, { x: hw + 0.5, z: zBack }, { x: - hw - 0.5, z: zBack } ]
} );

export const VEHICLE_DEFS = {

	veh_scooter: {
		id: 'veh_scooter', name: { vi: 'Xe ga Én', en: 'Swift Scooter' }, kind: 'scooter', open: true,
		size: [ 1.85, 0.7, 1.15 ], mass: 230, accel: 8.5, top: 27, reverse: 2.5, brake: 13, grip: 1.15, steer: 0.55, drift: 0.55, health: 60,
		wheels: { r: 0.25, w: 0.12, x: 0, zf: 0.64, zr: - 0.62 },
		seats: [ { x: 0, y: 0.8, z: - 0.22 }, { x: 0, y: 0.84, z: - 0.6 } ], doors: [ { x: 0.75, z: - 0.1 }, { x: - 0.75, z: - 0.4 } ],
		lamps: { head: { x: 0, y: 0.86, z: 0.62 }, tail: { x: 0, y: 0.68, z: - 0.93 } }, pose: 'ride',
		colors: [ 0xc8352e, 0x1f7f86, 0xe9e2d0, 0x23384f, 0xe0a030, 0x2b2b30, 0x7fb4a0 ], sfx: { horn: 'sfx_horn_scooter', engine: 'sfx_engine_scooter_loop' }
	},

	veh_hatch: {
		id: 'veh_hatch', name: { vi: 'Sẻ 1.2', en: 'Sparrow 1.2' }, kind: 'car', open: false,
		size: [ 3.9, 1.75, 1.5 ], mass: 1050, accel: 6.8, top: 39, reverse: 9, brake: 13, grip: 1.05, steer: 0.6, drift: 0.42, health: 100,
		wheels: { r: 0.31, w: 0.2, x: 0.76, zf: 1.22, zr: - 1.2 }, ...car( 0.87, 0.52, 0.1, - 0.75 ),
		lamps: { head: { x: 0.6, y: 0.68, z: 1.92 }, tail: { x: 0.68, y: 0.85, z: - 1.93 } }, pose: 'drive',
		colors: [ 0xb83a34, 0x3b6fa0, 0xd9d4c8, 0x4d8f7a, 0xd8a23a, 0x5a5f66, 0x8f4b6d ], sfx: { horn: 'sfx_horn_car', engine: 'sfx_engine_car_loop' }
	},

	veh_taxi: {
		id: 'veh_taxi', name: { vi: 'Taxi Sao Mai', en: 'Daystar Taxi' }, kind: 'car', open: false, taxi: true,
		size: [ 4.6, 1.8, 1.45 ], mass: 1350, accel: 7.2, top: 42, reverse: 9, brake: 13, grip: 1.05, steer: 0.58, drift: 0.4, health: 110,
		wheels: { r: 0.32, w: 0.21, x: 0.78, zf: 1.42, zr: - 1.36 }, ...car( 0.9, 0.5, 0.15, - 0.75 ),
		lamps: { head: { x: 0.64, y: 0.66, z: 2.27 }, tail: { x: 0.68, y: 0.78, z: - 2.28 } }, pose: 'drive',
		colors: [ 0x1fa39a ], sfx: { horn: 'sfx_horn_car', engine: 'sfx_engine_car_loop' }
	},

	veh_sport: {
		id: 'veh_sport', name: { vi: 'Hỏa Tuyến GT', en: 'Fireline GT' }, kind: 'car', open: false,
		size: [ 4.4, 1.9, 1.25 ], mass: 1280, accel: 12.5, top: 59, reverse: 11, brake: 17, grip: 1.35, steer: 0.55, drift: 0.36, health: 105,
		wheels: { r: 0.33, w: 0.26, x: 0.82, zf: 1.36, zr: - 1.3 }, ...car( 0.95, 0.4, - 0.1, - 0.7 ),
		lamps: { head: { x: 0.7, y: 0.6, z: 2.14 }, tail: { x: 0.68, y: 0.74, z: - 2.18 } }, pose: 'drive',
		colors: [ 0xd8342b, 0xf0b42a, 0x2a2d38, 0x7a3fb0, 0x20a0b0, 0xe8e4da ], sfx: { horn: 'sfx_horn_car', engine: 'sfx_engine_car_loop' }
	},

	veh_van: {
		id: 'veh_van', name: { vi: 'Xe tải Cóc', en: 'Toad Van' }, kind: 'car', open: false,
		size: [ 5.2, 2.0, 2.2 ], mass: 2100, accel: 5, top: 33, reverse: 7, brake: 10.5, grip: 0.92, steer: 0.58, drift: 0.45, health: 150,
		wheels: { r: 0.36, w: 0.23, x: 0.86, zf: 1.65, zr: - 1.55 }, ...car( 1, 0.86, 1.1, - 0.4 ),
		lamps: { head: { x: 0.78, y: 0.8, z: 2.56 }, tail: { x: 0.88, y: 1, z: - 2.58 } }, pose: 'drive',
		colors: [ 0xe2ddd0, 0x4f7c96, 0x9a5a3a, 0x6d7a55 ], sfx: { horn: 'sfx_horn_car', engine: 'sfx_engine_car_loop' }
	},

	veh_patrol: {
		id: 'veh_patrol', name: { vi: 'Xe Cảnh vệ', en: 'Guard Patrol' }, kind: 'car', open: false, siren: true,
		size: [ 4.7, 1.9, 1.7 ], mass: 1750, accel: 9.6, top: 49, reverse: 10, brake: 15, grip: 1.18, steer: 0.58, drift: 0.42, health: 160,
		wheels: { r: 0.38, w: 0.25, x: 0.82, zf: 1.45, zr: - 1.42 }, ...car( 0.95, 0.72, 0.15, - 0.8 ),
		lamps: { head: { x: 0.7, y: 0.84, z: 2.32 }, tail: { x: 0.78, y: 1.0, z: - 2.33 } }, pose: 'drive',
		colors: [ 0xe9e6dc ], sfx: { horn: 'sfx_horn_car', engine: 'sfx_engine_car_loop' }
	}
};

for ( const d of Object.values( VEHICLE_DEFS ) ) {

	d.wheelbase = d.wheels.zf - d.wheels.zr;
	/** Yaw inertia of a uniform box. */
	d.inertia = d.mass * ( d.size[ 0 ] ** 2 + d.size[ 1 ] ** 2 ) / 12;

}
