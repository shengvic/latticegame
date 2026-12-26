const PREFIX = 'lattice:';
/** What a player would miss: the save game, the settings and the hints already seen. Never rename a key, saves in browsers use them. */
const KEYS = [ 'slot1', 'settings', 'hints' ];

/**
 * localStorage wrapper. Storage may be blocked (sandboxed iframe), full or edited by hand: every access is guarded and
 * falls back to an in-memory map, so callers never need a try/catch.
 */
export class SaveStore {

	constructor() {

		this.memory = new Map();
		/** Keys whose last write did not reach the storage: the copy in memory is newer. */
		this._unsaved = new Set();
		this.persistent = false;
		try {

			const probe = PREFIX + 'probe';
			window.localStorage.setItem( probe, '1' );
			window.localStorage.removeItem( probe );
			this.persistent = true;

		} catch { /* memory only */ }

	}

	/** @returns parsed JSON value or `fallback`. */
	get( key, fallback = null ) {

		let raw = null;
		if ( this.persistent && ! this._unsaved.has( key ) ) try { raw = window.localStorage.getItem( PREFIX + key ); } catch { raw = this.memory.get( key ); } else raw = this.memory.get( key );
		if ( raw == null ) return fallback;
		try { return JSON.parse( raw ) ?? fallback; } catch { return fallback; }

	}

	/** @returns {boolean} true when the value survives a reload. */
	set( key, value ) {

		let raw;
		try { raw = JSON.stringify( value ); } catch { return false; }
		if ( raw === undefined ) return false;
		this.memory.set( key, raw );
		if ( ! this.persistent ) return false;
		try { window.localStorage.setItem( PREFIX + key, raw ); this._unsaved.delete( key ); return true; } catch { this._unsaved.add( key ); return false; }

	}

	/** Everything stored for this game as plain JSON: { at, data: { key: value } }. Goes through a page reload by the host. */
	snapshot() {

		const data = {};
		for ( const k of KEYS ) { const v = this.get( k ); if ( v !== null ) data[ k ] = v; }
		return { at: Date.now(), data };

	}

	/** Takes over a snapshot(). The same one is applied only once when the storage works, so it can never undo later progress. */
	restore( snap ) {

		if ( ! snap?.data || typeof snap.data !== 'object' || ! Number.isFinite( snap.at ) || snap.at <= this.get( 'restored', 0 ) ) return false;
		for ( const k of KEYS ) if ( snap.data[ k ] !== undefined && snap.data[ k ] !== null ) this.set( k, snap.data[ k ] );
		this.set( 'restored', snap.at );
		return true;

	}

	remove( key ) {

		this.memory.delete( key ); this._unsaved.delete( key );
		try { window.localStorage.removeItem( PREFIX + key ); } catch { /* ignore */ }

	}

}

export const DEFAULT_SETTINGS = {
	quality: 'auto', language: 'vi', musicVolume: 0.6, sfxVolume: 0.8,
	sensitivity: 1, invertY: false, cameraShake: 1, showFps: false, minimapRotate: true, hints: true,
	reduceFlashing: true, renderer: 'auto'
};
