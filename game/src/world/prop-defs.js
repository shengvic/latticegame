/**
 * Collision and behaviour of every prop kind. `r` = circle radius, `box` = [hx, hz] oriented box, `h` = height.
 * breakable: knocked over by vehicles faster than `breakSpeed` m/s and removed from collision; `drag` = speed lost by the vehicle (m/s).
 */
export const PROP_DEFS = {
	prop_lamp: { r: 0.14, h: 6, breakable: true, breakSpeed: 7, drag: 2.2 },
	prop_trafficlight: { r: 0.13, h: 5, breakable: true, breakSpeed: 7, drag: 2 },
	prop_tree_a: { r: 0.32, h: 7, breakable: false },
	prop_tree_palm: { r: 0.24, h: 9, breakable: false },
	prop_bench: { box: [ 0.85, 0.28 ], h: 0.85, breakable: true, breakSpeed: 4, drag: 1.4 },
	prop_bin: { r: 0.3, h: 0.95, breakable: true, breakSpeed: 2, drag: 0.5 },
	prop_stall: { box: [ 1.2, 0.6 ], h: 2.3, breakable: true, breakSpeed: 6, drag: 2.8 },
	prop_booth: { box: [ 0.6, 0.6 ], h: 2.4, breakable: false },
	prop_pole: { r: 0.17, h: 8, breakable: false },
	prop_hydrant: { r: 0.18, h: 0.75, breakable: true, breakSpeed: 5, drag: 1.2 },
	prop_cone: { r: 0.18, h: 0.7, breakable: true, breakSpeed: 0.5, drag: 0.1 },
	prop_crate: { box: [ 0.5, 0.5 ], h: 1, breakable: true, breakSpeed: 3, drag: 1.2 },
	prop_vending: { box: [ 0.5, 0.4 ], h: 1.9, breakable: true, breakSpeed: 8, drag: 3 },
	prop_busstop: { box: [ 1.7, 0.35 ], h: 2.5, breakable: true, breakSpeed: 8, drag: 3 },
	prop_planter: { box: [ 0.7, 0.35 ], h: 0.8, breakable: true, breakSpeed: 7, drag: 2.4 },
	/** Steel posts at alley mouths: gap wide enough for scooters only. */
	prop_bollard: { r: 0.12, h: 0.9, breakable: false },
	/** Rooftop only, no collision. */
	prop_watertank: { h: 2.2, roof: true },
	prop_ac: { h: 1.2, roof: true }
};
