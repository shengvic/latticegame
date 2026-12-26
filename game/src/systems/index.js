import { createTraffic } from './traffic.js';
import { createPedestrians } from './pedestrians.js';
import { createCombat } from './combat.js';
import { createTrace } from './trace.js';
import { createEnforcers } from './enforcers.js';
import { createAbilities } from './abilities.js';
import { createMissions } from './missions.js';
import { createPickups } from './pickups.js';
import { createEconomy } from './economy.js';
import { createInteractions } from './interactions.js';
import { createParticles } from '../fx/particles.js';
import { createEffects } from '../fx/effects.js';
import { createPostfx } from '../fx/postfx.js';
import { createWeather } from '../fx/weather.js';
import { createAudio } from '../audio/audio.js';
import { createHud } from '../ui/hud.js';
import { createMinimap } from '../ui/minimap.js';
import { createBigmap } from '../ui/bigmap.js';
import { createMenus } from '../ui/menus.js';

const FACTORIES = {
	menus: createMenus,
	abilities: createAbilities,
	interactions: createInteractions,
	traffic: createTraffic,
	pedestrians: createPedestrians,
	enforcers: createEnforcers,
	combat: createCombat,
	trace: createTrace,
	missions: createMissions,
	pickups: createPickups,
	economy: createEconomy,
	effects: createEffects,
	particles: createParticles,
	weather: createWeather,
	postfx: createPostfx,
	audio: createAudio,
	hud: createHud,
	minimap: createMinimap,
	bigmap: createBigmap
};

/** Update order of all systems, both for fixedUpdate and update. */
export const SYSTEM_ORDER = Object.keys( FACTORIES );

/** @returns {Record<string, object>} one instance of every system; init() is called later by the game. */
export function createSystems( game ) {

	const out = {};
	for ( const name of SYSTEM_ORDER ) out[ name ] = FACTORIES[ name ]( game );
	return out;

}
