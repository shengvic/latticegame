import { Texture, SRGBColorSpace, NoColorSpace, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter, DataArrayTexture, DataTexture, RGBAFormat, RedFormat, UnsignedByteType, Group } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Rough download size per kind (a character is about 900 kB), so the progress bar follows the bytes, not the file count. */
const WEIGHT = [ [ /^char_/, 9 ], [ /^veh_/, 5 ], [ /^tex_|^ui_/, 3 ], [ /./, 0.7 ] ];
/** Load order: what the title screen shows first, then the player, then the crowd. */
const ORDER = [ /^ui_/, /^tex_/, /^prop_/, /^char_player$/, /^(veh_|wpn_)/, /./ ];
const rank = ( id ) => ORDER.findIndex( ( r ) => r.test( id ) );
const weight = ( id ) => WEIGHT.find( ( [ r ] ) => r.test( id ) )[ 1 ];

/**
 * Loads `assets/manifest.json` and everything it lists. Nothing in here ever rejects: a missing or
 * broken entry logs one warning and `getX(id)` returns null, which means "use the procedural fallback".
 *
 * A slow connection does not hold the title screen back: preload() resolves after `timing.models` ms even when models are
 * still on their way. Those arrive in the background and are announced with the event `assets:model { id }`; props,
 * vehicles and characters then swap their fallback for the real model.
 */
export class Assets {

	constructor( game ) {

		this.game = game;
		this.manifest = { version: 1 };
		this._models = new Map();
		this._textures = new Map();
		this._images = new Map();
		// No meshopt decoder: our files do not use it, and it compiles WebAssembly on import, which a strict content security policy forbids.
		this._loader = new GLTFLoader();
		this._loader.register( ( parser ) => modelImages( parser, () => this.timing.stall ) );
		/** Milliseconds: longest wait for models / for textures (the city is built from them) / without any byte before a file is given up. */
		this.timing = { models: 12000, textures: 30000, stall: 20000 };
		/** { total, done, failed } files, for the settings screen and tests. `pending` ids are still loading. */
		this.status = { total: 0, done: 0, failed: [], pending: new Set() };
		this._late = false;

	}

	async loadManifest() {

		let m = null;
		try { m = JSON.parse( new TextDecoder().decode( await fetchBuffer( 'assets/manifest.json', this.timing.stall ) ) ); } catch ( err ) { if ( err?.status !== 404 ) console.warn( '[assets] no manifest, using procedural fallbacks:', err?.message ?? err ); }
		if ( m && typeof m === 'object' ) this.manifest = m;
		m = this.manifest;
		m.models ??= {}; m.textures ??= {}; m.images ??= {}; m.audio ??= {}; m.audio.music ??= {}; m.audio.sfx ??= {};
		return m;

	}

	/**
	 * Loads models, textures and images with progress (0..1, what has really arrived). Audio is left to the audio system.
	 * Resolves when everything is settled or the time limits are up, never rejects.
	 */
	async preload( onProgress = () => {} ) {

		const { models, textures, images } = this.manifest, st = this.status;
		const jobs = [
			...Object.keys( models ).map( ( id ) => ( { id, load: () => this._loadModel( id ), kind: 'model' } ) ),
			...Object.keys( textures ).map( ( id ) => ( { id, load: () => this._loadTexture( id ), kind: 'texture' } ) ),
			...Object.keys( images ).map( ( id ) => ( { id, load: () => this.loadImage( id ), kind: 'image' } ) )
		].sort( ( a, b ) => rank( a.id ) - rank( b.id ) );
		const all = jobs.reduce( ( s, j ) => s + weight( j.id ), 0 ) || 1, waiting = { model: 0, texture: 0, image: 0 };
		let done = 0, check = () => {};
		st.total = jobs.length;
		for ( const j of jobs ) { st.pending.add( j.id ); waiting[ j.kind ] ++; }

		const next = async () => {

			while ( jobs.length ) {

				const j = jobs.shift();
				await j.load();
				st.pending.delete( j.id ); st.done ++; done += weight( j.id );
				waiting[ j.kind ] --;
				if ( ! this._late ) { try { onProgress( Math.min( 1, done / all ) ); } catch ( err ) { console.error( err ); } } else if ( j.kind === 'model' && this._models.has( j.id ) ) this.game.events.emit( 'assets:model', { id: j.id } );
				check();

			}

		};

		for ( let k = 0; k < 6; k ++ ) next();
		await new Promise( ( resolve ) => {

			const t0 = performance.now(), { timing } = this;
			const timer = setInterval( () => check(), 100 );
			check = () => {

				const t = performance.now() - t0;
				if ( ( waiting.model && t < timing.models ) || ( waiting.texture && t < timing.textures ) ) return; // pictures of the menus may come later
				clearInterval( timer ); check = () => {}; resolve();

			};

			check();

		} );
		this._late = true;

	}

	/**
	 * @returns {{ root: import('three').Group, animations: import('three').AnimationClip[], lods: { root: import('three').Group, distance: number }[],
	 *   mask: Texture | null, tints: string[] | null, anchors: object | null } | null} shared source: clone it (SkeletonUtils) before adding to the scene.
	 */
	getModel( id ) { return this._models.get( id ) ?? null; }

	/** Point `[x, y, z]` (or number) in model space from the manifest, or null; only while the real model is in use. */
	anchor( id, name ) { return this._models.get( id )?.anchors?.[ name ] ?? null; }

	/** @returns {{ texture: Texture, meters: number[], image: ImageBitmap|HTMLImageElement } | null} */
	getTexture( id ) { return this._textures.get( id ) ?? null; }

	/** Decoded UI image or null. */
	getImage( id ) { return this._images.get( id ) ?? null; }

	/** URL for CSS backgrounds, or null. */
	imageUrl( id ) { return this.manifest.images[ id ]?.url ?? null; }

	/** Raw manifest entry of an audio asset ('music' | 'sfx'), or null. */
	audioEntry( kind, id ) { return this.manifest.audio?.[ kind ]?.[ id ] ?? null; }

	/** Ids `prefix<number>` that have loaded, in the order of their numbers. Gaps are fine: the set is simply smaller. */
	textureSet( prefix ) {

		const n = ( id ) => ( id.startsWith( prefix ) && /^\d+$/.test( id.slice( prefix.length ) ) ? Number( id.slice( prefix.length ) ) : - 1 );
		return [ ...this._textures.keys() ].filter( ( id ) => n( id ) >= 0 ).sort( ( a, b ) => n( a ) - n( b ) );

	}

	/**
	 * Packs several texture tiles into one sRGB array texture so a single material can pick a variant per building.
	 * Ids without a loaded texture are left out; `ids[ k ]` and `meters[ k ]` of the result belong to layer k.
	 * @returns {{ texture: DataArrayTexture, ids: string[], meters: number[][], count: number } | null}
	 */
	buildTextureArray( ids, size = this.game.quality.textureSize ) {

		ids = ids.filter( ( id ) => this._textures.has( id ) );
		const entries = ids.map( ( id ) => this._textures.get( id ) );
		if ( ! entries.length ) return null;
		try {

			const canvas = document.createElement( 'canvas' );
			canvas.width = canvas.height = size;
			const ctx = canvas.getContext( '2d', { willReadFrequently: true } );
			const data = new Uint8Array( size * size * 4 * entries.length );
			entries.forEach( ( e, i ) => {

				ctx.setTransform( 1, 0, 0, - 1, 0, size ); // v axis points up in world space
				ctx.drawImage( e.image, 0, 0, size, size );
				data.set( ctx.getImageData( 0, 0, size, size ).data, i * size * size * 4 );

			} );
			const texture = new DataArrayTexture( data, size, size, entries.length );
			texture.format = RGBAFormat; texture.type = UnsignedByteType; texture.colorSpace = SRGBColorSpace;
			texture.wrapS = texture.wrapT = RepeatWrapping;
			texture.magFilter = LinearFilter; texture.minFilter = LinearMipmapLinearFilter; texture.generateMipmaps = true;
			texture.anisotropy = 8;
			texture.needsUpdate = true;
			dropAfterUpload( texture );
			return { texture, ids, meters: entries.map( ( e ) => e.meters ), count: entries.length };

		} catch ( err ) { console.warn( '[assets] texture array failed', ids, err ); return null; }

	}

	async _loadModel( id ) {

		const e = this.manifest.models[ id ], stall = this.timing.stall;
		const glb = async ( url ) => {

			const gltf = await this._loader.parseAsync( await fetchModel( url, stall ), url.slice( 0, url.lastIndexOf( '/' ) + 1 ) ); // tex/... is relative to the file
			const root = new Group();
			root.name = id;
			gltf.scene.scale.multiplyScalar( e.scale ?? 1 );
			gltf.scene.rotation.y += e.yaw ?? 0;
			root.add( gltf.scene );
			root.updateMatrixWorld( true );
			// props and vehicles are often seen at a flat angle; characters are not worth the extra samples
			if ( ! id.startsWith( 'char_' ) ) root.traverse( ( o ) => { if ( o.material?.map ) o.material.map.anisotropy = 4; } );
			return { root, animations: gltf.animations ?? [] };

		};

		// extras are optional: without them the model still works
		const extra = ( what, promise ) => promise.catch( ( err ) => { this._warn( what, id, err ); return null; } );

		try {

			const lods = ( Array.isArray( e.lods ) ? e.lods : [] ).filter( ( l ) => l?.url && l.distance > 0 );
			const [ model, mask, ...levels ] = await Promise.all( [
				glb( e.url ),
				e.tintMask ? extra( 'tint mask', loadMask( e.tintMask, stall ) ) : null,
				...lods.map( ( l ) => extra( 'lod', glb( l.url ) ) )
			] );
			model.mask = mask && refineMask( mask, model.root );
			model.tints = Array.isArray( e.tints ) && e.tints.length ? e.tints : null;
			model.anchors = e.anchors ?? null;
			model.lods = levels.map( ( l, i ) => l && { root: l.root, distance: lods[ i ].distance } ).filter( Boolean ).sort( ( a, b ) => a.distance - b.distance );
			this._models.set( id, model );

		} catch ( err ) { this._warn( 'model', id, err ); }

	}

	async _loadTexture( id ) {

		const e = this.manifest.textures[ id ];
		try {

			const image = await loadHtmlImage( e.url, this.timing.stall );
			const texture = new Texture( image );
			texture.name = id;
			texture.colorSpace = e.srgb === false ? NoColorSpace : SRGBColorSpace;
			texture.wrapS = texture.wrapT = RepeatWrapping;
			texture.anisotropy = 8;
			texture.needsUpdate = true;
			this._textures.set( id, { texture, meters: e.meters?.length === 2 && e.meters.every( ( v ) => v > 0 ) ? e.meters : [ 4, 4 ], image } );

		} catch ( err ) { this._warn( 'texture', id, err ); }

	}

	async loadImage( id ) {

		try { this._images.set( id, await loadHtmlImage( this.manifest.images[ id ].url, this.timing.stall ) ); this.game.events.emit( 'assets:image', { id } ); } catch ( err ) { this._warn( 'image', id, err ); }

	}

	_warn( kind, id, err ) {

		this.status.failed.push( id );
		console.warn( `[assets] ${ kind } "${ id }" failed, using fallback:`, err?.message ?? err );

	}

}

/** Frees the pixels of a data texture as soon as the GPU has them. Only for textures that are never written again. */
export function dropAfterUpload( texture ) { texture.onUpdate = () => { texture.onUpdate = null; texture.image.data = null; }; }

/** Downloads a file; gives up when no byte arrives for `stall` ms. */
async function fetchBuffer( url, stall ) {

	const ctl = new AbortController();
	let timer = 0;
	const arm = () => { clearTimeout( timer ); timer = setTimeout( () => ctl.abort( new Error( `no data for ${ stall } ms` ) ), stall ); };
	arm();
	try {

		const res = await fetch( url, { signal: ctl.signal } );
		if ( ! res.ok ) throw Object.assign( new Error( `HTTP ${ res.status } for ${ url }` ), { status: res.status } );
		if ( ! res.body ) return await res.arrayBuffer();
		const reader = res.body.getReader(), chunks = [];
		let size = 0;
		for ( ;; ) {

			const { done, value } = await reader.read();
			if ( done ) break;
			arm(); chunks.push( value ); size += value.length;

		}

		const out = new Uint8Array( size );
		let at = 0;
		for ( const c of chunks ) { out.set( c, at ); at += c.length; }
		return out.buffer;

	} finally { clearTimeout( timer ); }

}

/** One more try after a network hiccup or server error; a missing file or a stalled connection is final. */
async function fetchRetry( url, stall ) {

	try { return await fetchBuffer( url, stall ); } catch ( err ) {

		if ( ( err.status >= 400 && err.status < 500 ) || /no data/.test( err.message ) ) throw err;
		await new Promise( ( r ) => setTimeout( r, 600 ) );
		return fetchBuffer( url, stall );

	}

}

/**
 * A model file as GLB bytes. "<name>.glb.json" is { "glb": "<base64>" }: the page the game is published on answers 415 for
 * .glb files but serves JSON. Decoded here and not with fetch( data: ), which its content security policy blocks.
 */
async function fetchModel( url, stall ) {

	const buffer = await fetchRetry( url, stall );
	if ( ! /\.glb\.json(\?|$)/.test( url ) ) return buffer;
	const { glb } = JSON.parse( new TextDecoder().decode( buffer ) ) ?? {};
	if ( typeof glb !== 'string' || ! glb ) throw new Error( `no "glb" in ${ url }` );
	if ( Uint8Array.fromBase64 ) return Uint8Array.fromBase64( glb ).buffer;
	const text = atob( glb ), bytes = new Uint8Array( text.length );
	for ( let i = 0; i < text.length; i ++ ) bytes[ i ] = text.charCodeAt( i );
	return bytes.buffer;

}

/** Raw pixels of an encoded image. Older browsers without the bitmap options go through an <img>. */
async function decodeImage( blob, stall ) {

	try { return await createImageBitmap( blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } ); } catch {

		const url = URL.createObjectURL( blob );
		try { return await loadHtmlImage( url, stall ); } finally { URL.revokeObjectURL( url ); }

	}

}

/**
 * GLTFLoader plugin that supplies the images of a model, embedded or in files next to it. The loader itself would
 * fetch( blob: ) embedded ones, which a content security policy with connect-src 'self' blocks, would wait for ever for a stalled
 * file, and would return a model without its texture when one fails. Here such a model fails as a whole, so the fallback is used.
 */
function modelImages( parser, stall ) {

	const cache = new Map();
	let error = null;

	const load = async ( def ) => {

		let image;
		if ( def.bufferView !== undefined ) image = await decodeImage( new Blob( [ await parser.getDependency( 'bufferView', def.bufferView ) ], { type: def.mimeType } ), stall() );
		else if ( def.uri.startsWith( 'data:' ) ) image = await loadHtmlImage( def.uri, stall() );
		else image = await decodeImage( new Blob( [ await fetchRetry( parser.options.path + def.uri, stall() ) ] ), stall() );
		const texture = new Texture( image );
		if ( def.mimeType ) texture.userData.mimeType = def.mimeType;
		texture.needsUpdate = true;
		return texture;

	};

	parser.loadImageSource = ( index ) => {

		if ( cache.has( index ) ) return cache.get( index ).then( ( t ) => t.clone() );
		const p = load( parser.json.images[ index ] );
		p.catch( ( err ) => { error ??= err; } ); // the parser swallows it: see afterRoot
		cache.set( index, p );
		return p;

	};

	return { name: 'lattice_model_images', afterRoot() { if ( error ) throw error; } };

}

/** Grey mask in the UV layout of a glTF texture: not flipped, raw values. */
async function loadMask( url, stall ) {

	const texture = new Texture( await decodeImage( new Blob( [ await fetchRetry( url, stall ) ] ), stall ) );
	texture.name = url;
	texture.flipY = false;
	texture.colorSpace = NoColorSpace;
	texture.wrapS = texture.wrapT = RepeatWrapping;
	texture.anisotropy = 4;
	texture.needsUpdate = true;
	return texture;

}

/**
 * The mask is coarser than the base texture and leaves hairlines of unpainted (nearly white) texels along lamps,
 * windows and door gaps. Brings it to the size of the base texture and lets the paint grow by up to two texels over
 * neutral, not too dark ones. The result has one channel, a quarter of the memory of an RGBA image.
 */
function refineMask( mask, root ) {

	let base = null;
	root.traverse( ( o ) => { if ( o.isMesh && ! /wheel/i.test( o.name ) ) base ??= o.material.map?.image; } );
	try {

		const w = base?.width ?? mask.image.width, h = base?.height ?? mask.image.height;
		const canvas = document.createElement( 'canvas' );
		canvas.width = w; canvas.height = h;
		const ctx = canvas.getContext( '2d', { willReadFrequently: true } );
		const read = ( image ) => { ctx.drawImage( image, 0, 0, w, h ); return ctx.getImageData( 0, 0, w, h ).data; };
		const m = read( mask.image ), b = base ? read( base ) : null, n = w * h;
		let a = new Uint8Array( n );
		for ( let i = 0; i < n; i ++ ) a[ i ] = m[ i * 4 ];
		for ( let pass = 0; b && pass < 2; pass ++ ) {

			const from = a.slice();
			for ( let y = 1; y < h - 1; y ++ ) for ( let x = 1; x < w - 1; x ++ ) {

				const i = y * w + x;
				if ( from[ i ] > 240 || ( from[ i - 1 ] <= 240 && from[ i + 1 ] <= 240 && from[ i - w ] <= 240 && from[ i + w ] <= 240 ) ) continue;
				const r = b[ i * 4 ], g = b[ i * 4 + 1 ], l = b[ i * 4 + 2 ];
				const chroma = Math.max( r, g, l ) - Math.min( r, g, l );
				// pale blends with a coloured neighbour only in the first pass, so that number plates keep their rim
				if ( ( r + g + l > 210 && chroma < 14 ) || ( pass === 0 && r + g + l > 560 && chroma < 70 ) ) a[ i ] = 255;

			}

		}

		const t = new DataTexture( a, w, h, RedFormat, UnsignedByteType );
		t.name = mask.name; t.wrapS = t.wrapT = RepeatWrapping;
		t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
		t.needsUpdate = true;
		dropAfterUpload( t );
		mask.image.close?.();
		return t;

	} catch ( err ) { console.warn( '[assets] mask not refined:', err.message ); return mask; }

}

async function loadHtmlImage( url, stall = 20000 ) {

	const img = new Image();
	img.decoding = 'async';
	img.src = url;
	let timer = 0;
	const late = new Promise( ( _, no ) => { timer = setTimeout( () => { no( new Error( `not loaded after ${ stall } ms` ) ); }, stall ); } );
	try { await Promise.race( [ img.decode(), late ] ); } finally { clearTimeout( timer ); }
	return img;

}
