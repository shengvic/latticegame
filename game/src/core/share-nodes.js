/**
 * three.js writes the shader of a material once per set of nodes, and tells sets apart by the identity of the nodes. Materials
 * of model files differ only in their textures and numbers, which are no part of the text, but every one of them gets nodes
 * of its own; so the same text used to be written forty times while loading.
 */
const SLOTS = [ 'colorNode', 'aoNode', 'emissiveNode', 'positionNode' ], _sets = new Map();

/**
 * Gives a finished material the nodes of the first one with the same `key`. The key has to name everything the nodes were made
 * from that is not read through the material itself (textures in its slots, colour, roughness ...).
 */
export function shareNodes( material, key ) {

	const k = `${ material.type } ${ material.aoMap ? 'ao' : '' } ${ key }`, first = _sets.get( k );
	if ( first === undefined ) _sets.set( k, Object.fromEntries( SLOTS.map( ( s ) => [ s, material[ s ] ?? null ] ) ) );
	else for ( const s of SLOTS ) if ( material[ s ] !== undefined ) material[ s ] = first[ s ];
	return material;

}
