/**
 * The LATTICE word mark: every letter is a band of three parallel threads, and bands pass over and under each other.
 * Drawn with two masks: painting a wide black stroke before each band cuts the gap where it crosses an older one.
 */
const STROKES = [
	// L, its foot tucks under the first leg of A
	'M12 -6V84Q12 98 26 98H78',
	// A: left leg, cross bar, right leg
	'M66 122L114 2', 'M74 70H168', 'M106 2L154 122',
	// T T: the stems are warp threads, one over and one under the shared bar
	'M204 -14V114', 'M160 14H330', 'M286 -14V114',
	// I
	'M348 -6V114',
	// C
	'M446 30Q438 10 416 10Q384 10 384 54Q384 98 416 98Q438 98 446 78',
	// E: top and foot, stem, then the middle thread that runs off
	'M462 10H546', 'M462 98H546', 'M484 -10V118', 'M462 54H546'
];

let uid = 0;

/** @returns SVG markup; `loose` lets the last core thread run on past the word. */
export function logoSvg( { loose = true } = {} ) {

	const id = `lg${ ++ uid }`;
	const s = ( d, w, c ) => `<path d="${ d }" stroke="${ c }" stroke-width="${ w }"/>`;
	const outer = STROKES.map( ( d ) => s( d, 29, '#000' ) + s( d, 21, '#fff' ) + s( d, 12, '#000' ) ).join( '' );
	const core = STROKES.map( ( d ) => s( d, 29, '#000' ) + s( d, 5, '#fff' ) ).join( '' );
	return `<svg class="logo-svg" viewBox="0 -16 560 140" role="img" aria-label="LATTICE" fill="none" stroke-linejoin="round">
<defs><linearGradient id="${ id }g" x1="0" x2="560" y1="0" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#27d9c8"/><stop offset=".45" stop-color="#ffd24a"/><stop offset="1" stop-color="#ff3d8b"/></linearGradient>
<mask id="${ id }a" maskUnits="userSpaceOnUse" x="-20" y="-20" width="600" height="160"><g>${ outer }</g></mask>
<mask id="${ id }b" maskUnits="userSpaceOnUse" x="-20" y="-20" width="600" height="160"><g>${ core }</g></mask></defs>
<rect x="-20" y="-20" width="600" height="160" fill="#f4efe6" mask="url(#${ id }a)"/>
<rect x="-20" y="-20" width="600" height="160" fill="url(#${ id }g)" mask="url(#${ id }b)"/>${ loose ? '<rect x="545" y="51.5" width="6000" height="5" fill="#ff3d8b"/>' : '' }</svg>`;

}
