import { reducedMotion } from '../ui/dom.js';

/**
 * Photosensitivity guard, used by postfx, effects and weather while flashes are to be reduced
 * (setting `reduceFlashing`, on by default; forced by the system preference `prefers-reduced-motion`).
 *
 * - allow(): everything that lights up a large part of the screen at once asks first. Grants are at least GAP apart, so at
 *   most three fall into any second; requests of the same instant count as one flash.
 * - follow(): moves a screen effect smoothly. Fast enough to be felt when it rises, slow when it falls, so a change of 0.1
 *   or more needs over a third of a second to come and go: never more than three per second.
 */
const GAP = 0.5;
/** Change per second while flashes are reduced. */
const RISE = 2.5, FALL = 0.3;

export const calmFlashes = ( game ) => reducedMotion() || game.settings.reduceFlashing !== false;

export function createFlashGuard( game ) {

	let last = - GAP;
	return {

		allow() {

			const t = game.time; // simulated time never runs faster than real time
			if ( t < last ) last = - GAP; // a new game
			if ( t === last ) return true;
			if ( t - last < GAP ) return false;
			last = t;
			return true;

		}

	};

}

export const follow = ( from, to, dt, rise = RISE, fall = FALL ) => ( to > from ? Math.min( to, from + rise * dt ) : Math.max( to, from - fall * dt ) );
