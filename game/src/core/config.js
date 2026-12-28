/**
 * Tuning tables shared by every module. Plain data: change numbers here, not in the code.
 */

export const FIXED_DT = 1 / 60;
export const MAX_SUBSTEPS = 4;

/**
 * Quality presets. Distances in metres. `lodScale` multiplies the LOD distances of the manifest; `propShadow`,
 * `vehicleShadow` and `characterShadow` limit how far from the player something still casts a shadow (buildings always do,
 * within `shadowRange`). `traffic` and `pedestrians` are the population caps for the AI systems.
 * `textureSize`: edge of one wall tile in the array textures (read when the city is built, like `lightMapSize`).
 * `mirror`: steps of the search for what [ wet ground, water ] mirrors, one texture read each, and the share of the mirror in the
 * picture below which wet ground does without it (world/tsl/reflect.js).
 */
export const QUALITY = {
	low: {
		pixelRatio: 0.85, antialias: false, shadows: true, shadowSize: 1024, shadowRange: 45, drawDistance: 420,
		propDistance: 100, characterDistance: 75, lodScale: 0.55, propShadow: 26, vehicleShadow: 40, characterShadow: 20, detailShadows: false,
		traffic: 14, pedestrians: 16, postfx: false, extraLights: 0, lightMapSize: 1024, detail: 0, mirror: [ 0, 0, 0 ], textureSize: 512
	},
	medium: {
		pixelRatio: 1, antialias: true, shadows: true, shadowSize: 2048, shadowRange: 70, drawDistance: 620,
		propDistance: 150, characterDistance: 115, lodScale: 0.8, propShadow: 45, vehicleShadow: 65, characterShadow: 35, detailShadows: true,
		traffic: 24, pedestrians: 28, postfx: true, extraLights: 2, lightMapSize: 1024, detail: 1, mirror: [ 8, 8, 0.03 ], textureSize: 512
	},
	high: {
		pixelRatio: 1.5, antialias: true, shadows: true, shadowSize: 2048, shadowRange: 90, drawDistance: 900,
		propDistance: 210, characterDistance: 155, lodScale: 1, propShadow: 70, vehicleShadow: 90, characterShadow: 55, detailShadows: true,
		traffic: 36, pedestrians: 44, postfx: true, extraLights: 2, lightMapSize: 2048, detail: 2, mirror: [ 12, 8, 0.03 ], textureSize: 1024
	},
	ultra: {
		pixelRatio: 2, antialias: true, shadows: true, shadowSize: 4096, shadowRange: 130, drawDistance: 1500,
		propDistance: 300, characterDistance: 220, lodScale: 1.6, propShadow: 110, vehicleShadow: 130, characterShadow: 90, detailShadows: true,
		traffic: 50, pedestrians: 64, postfx: true, extraLights: 4, lightMapSize: 2048, detail: 2, mirror: [ 15, 15, 0 ], textureSize: 1024
	}
};

export const WORLD = {
	seed: 20260,
	/** Outer ring road centre line (+-). */
	half: 560,
	/** Where the pavement starts dissolving into the grid void. */
	edge: 574,
	/** Hard limit for anything that moves. */
	bounds: 596,
	/** Height of kerbs, sidewalks and block interiors above the road surface (visual only). */
	kerb: 0.14,
	sidewalk: 3.5,
	/** Road half widths by class. */
	roadHalf: { avenue: 8, street: 5.8, alley: 1.5 },
	laneWidth: 3.4,
	speedLimit: { avenue: 14, street: 9.5, alley: 5, connector: 6.5 }
};

export const TIME = {
	startHour: 17.2,
	/** Real seconds per in-game hour. */
	secondsPerHour: 60
};

export const PLAYER = {
	radius: 0.35, height: 1.75,
	walkSpeed: 1.9, jogSpeed: 4.4, sprintSpeed: 7.4, aimSpeed: 2.0,
	accel: 26, decel: 34, airControl: 0.25,
	turnRate: 13, jumpSpeed: 4.6, gravity: 14,
	enterRange: 4.2, exitMaxSpeed: 7,
	health: 100, armor: 0
};

export const CAMERA = {
	fov: 62, near: 0.12,
	foot: { distance: 4.1, height: 1.62, side: 0.42, pitchMin: - 1.15, pitchMax: 1.05, sprintFov: 4, landing: 0.16 },
	aim: { distance: 1.9, height: 1.6, side: 0.62, fov: 48 },
	/** Per vehicle distances scale with the vehicle length. */
	vehicle: {
		distance: 4.4, lengthScale: 0.72, height: 1.35, pitch: 0.17, speedFov: 21, speedDistance: 0.032, speedDistanceMax: 34,
		/** surge: metres back per m/s2 of thrust; lookAhead: seconds of the turn seen in advance; lean: rad per m/s2 sideways; turnRate: rad/s at most */
		surge: 0.045, lookAhead: 0.16, lean: 0.0016, turnRate: 2.8
	},
	sensitivity: 0.0023, padSensitivity: 2.6
};

/** Asset ids the game knows about (used for progress + documentation); every one is optional. */
export const CHARACTER_IDS = [ 'char_player', 'char_ped_office', 'char_ped_vendor', 'char_ped_student', 'char_ped_elder', 'char_guard', 'char_weaver' ];
export const VEHICLE_IDS = [ 'veh_scooter', 'veh_hatch', 'veh_taxi', 'veh_sport', 'veh_van', 'veh_patrol' ];

/** Facade source per building style: 'auto' = manifest tiles when they exist, 'procedural' = always the shader version. */
export const FACADES = { tube: 'auto', old: 'auto', apart: 'auto', glass: 'auto', warehouse: 'auto', shopfront: 'auto' };
