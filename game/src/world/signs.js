import { CanvasTexture, Color, SRGBColorSpace, MeshStandardNodeMaterial, LinearMipmapLinearFilter } from 'three/webgpu';
import { texture, uv, float, attribute, floor, sin, step, dot, vec3, mix } from 'three/tsl';
import { U, rand3, applyShade } from './tsl/common.js';
import { RNG } from '../core/rng.js';

const SIZE = 2048;
/** Atlas cells (canvas pixels, y down). */
const H = { cols: 4, rows: 8, w: 512, h: 128, y: 0 };
const V = { cols: 16, w: 128, h: 512, y: 1024 };
const B = { cols: 4, rows: 2, w: 512, h: 256, y: 1536 };

const NAMES = [ 'PHỞ GIA TRUYỀN', 'CÀ PHÊ SƯƠNG', 'BÁNH MÌ NÓNG', 'TẠP HÓA CÔ BA', 'SỬA XE MÁY', 'NHÀ THUỐC 24H', 'KARAOKE SAO BIỂN', 'TRÀ ĐÁ VỈA HÈ',
	'CƠM TẤM ĐÊM', 'TIỆM VÀNG KIM', 'HẢI SẢN TƯƠI', 'NET ĐÊM KHUYA', 'MAY ĐO ÁO DÀI', 'HOA TƯƠI', 'BÚN CHẢ', 'GIẶT LÀ NHANH',
	'ĐIỆN TỬ VẠN PHÚC', 'CHÈ BỐN MÙA', 'NHÀ NGHỈ', 'LẨU MỘT NGƯỜI', 'KÍNH MẮT', 'TIỆM SÁCH CŨ', 'ĐỒ CHƠI', 'CẮT TÓC NAM',
	'BIA HƠI', 'XÔI LẠC', 'GỐM SỨ', 'ĐÈN LỒNG', 'VÉ SỐ', 'ỐC ĐÊM', 'NƯỚC MÍA', 'SỢI & VẢI' ];
const BLADES = [ 'PHỞ', 'CÀ PHÊ', 'KARAOKE', 'BÚN', 'HOTEL', 'TRÀ', 'LẨU', 'GAME', 'THUỐC', 'VÀNG', 'BIA', 'SPA', 'NEM', 'ỐC', 'CHÈ', 'SÁCH' ];
const ADS = [ [ 'SỢI VÀNG', 'Dệt nên ngày mới' ], [ 'HẢI ĐĂNG AIR', 'Bay qua mọi rìa' ], [ 'TRÀ SEN SỐ 9', 'Tươi như bản gốc' ], [ 'MÂY VIỄN THÔNG', 'Không một nhịp trễ' ],
	[ 'THOI BANK', 'Tiền luôn khớp' ], [ 'XE ĐIỆN ÉN', 'Lướt êm trong hẻm' ], [ 'KHUNG CỬI', 'Mọi thứ đều ổn' ], [ 'MÌ GÓI BA CÔ', 'Ba phút, một đời' ] ];
const INK = [ [ '#b3202c', '#ffe9b8' ], [ '#0d5c63', '#ffe08a' ], [ '#f2c14e', '#7a1022' ], [ '#132a4f', '#8df0ff' ], [ '#efe6d2', '#a3162b' ], [ '#3b1148', '#ff9bd2' ], [ '#17402a', '#d9ffb0' ], [ '#1a1420', '#ff7a4d' ] ];

/** Draws the shop-sign atlas; manifest images (tex_sign_n, tex_billboard_n) replace the generated cells. */
export function createSignAtlas( assets, seed = 7 ) {

	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = SIZE;
	const c = canvas.getContext( '2d' );
	const r = new RNG( seed );
	const font = '"Segoe UI", Roboto, "Noto Sans", "DejaVu Sans", system-ui, sans-serif';
	const fit = ( text, max, size, weight = 800 ) => { do c.font = `${ weight } ${ size }px ${ font }`; while ( c.measureText( text ).width > max && -- size > 12 ); return size; };
	c.textAlign = 'center'; c.textBaseline = 'middle';
	const colors = { h: [], v: [], b: [] };
	/** What a sign looks like as a light: its ground and its letters together, as saturated and bright as neon is. */
	const neon = ( bg, fg ) => {

		const a = new Color( bg ), b = new Color( fg ), l = {};
		a.getHSL( l );
		if ( l.s < 0.25 ) b.getHSL( l );
		return a.setHSL( l.h, Math.max( 0.9, l.s ), 0.52 ).lerp( b, 0.08 ).getHex();

	};
	const tones = { h: [], v: [], b: [] };

	NAMES.forEach( ( name, k ) => {

		const x = k % H.cols * H.w, y = H.y + Math.floor( k / H.cols ) * H.h;
		const [ bg, fg ] = INK[ ( k * 5 + r.int( 0, 2 ) ) % INK.length ];
		const img = k < 8 ? assets.getTexture( 'tex_sign_' + ( k + 1 ) )?.image : null;
		colors.h.push( img ? '#ffd9a0' : fg ); tones.h.push( img ? 0xffb060 : neon( bg, fg ) );
		if ( img ) { c.drawImage( img, x, y, H.w, H.h ); return; }
		c.fillStyle = bg; c.fillRect( x, y, H.w, H.h );
		c.strokeStyle = fg; c.lineWidth = 5; c.strokeRect( x + 9, y + 9, H.w - 18, H.h - 18 );
		c.fillStyle = fg; fit( name, H.w - 60, 62 ); c.fillText( name, x + H.w / 2, y + 56 );
		c.font = `500 20px ${ font }`; c.fillText( `ĐT 0${ r.int( 200, 999 ) } ${ r.int( 100, 999 ) }  •  Số ${ r.int( 2, 240 ) }`, x + H.w / 2, y + 101 );

	} );

	BLADES.forEach( ( name, k ) => {

		const x = k * V.w, y = V.y;
		const [ bg, fg ] = INK[ ( k * 3 + 1 ) % INK.length ];
		colors.v.push( fg ); tones.v.push( neon( bg, fg ) );
		c.fillStyle = bg; c.fillRect( x, y, V.w, V.h );
		c.strokeStyle = fg; c.lineWidth = 6; c.strokeRect( x + 8, y + 8, V.w - 16, V.h - 16 );
		c.fillStyle = fg;
		const letters = [ ...name.replace( ' ', '' ) ], step = Math.min( 104, ( V.h - 50 ) / letters.length );
		c.font = `800 ${ Math.min( 84, step * 0.92 ) }px ${ font }`;
		letters.forEach( ( l, i ) => c.fillText( l, x + V.w / 2, y + V.h / 2 + ( i - ( letters.length - 1 ) / 2 ) * step ) );

	} );

	ADS.forEach( ( [ title, line ], k ) => {

		const x = k % B.cols * B.w, y = B.y + Math.floor( k / B.cols ) * B.h;
		const img = assets.getTexture( 'tex_billboard_' + ( k + 1 ) )?.image;
		const [ bg, fg ] = INK[ ( k * 3 + 3 ) % INK.length ];
		colors.b.push( img ? '#c9d8ff' : fg ); tones.b.push( img ? 0x9fc0ff : neon( bg, fg ) );
		if ( img ) { c.drawImage( img, x, y, B.w, B.h ); return; }
		const g = c.createLinearGradient( x, y, x + B.w, y + B.h );
		g.addColorStop( 0, bg ); g.addColorStop( 1, INK[ ( k * 3 + 5 ) % INK.length ][ 0 ] );
		c.fillStyle = g; c.fillRect( x, y, B.w, B.h );
		c.save(); c.beginPath(); c.rect( x, y, B.w, B.h ); c.clip();
		c.strokeStyle = fg; c.globalAlpha = 0.28; c.lineWidth = 3;
		for ( let i = 0; i < 16; i ++ ) { c.beginPath(); c.arc( x + B.w * 0.82, y + B.h * 0.5, 14 + i * 16, 0, 7 ); c.stroke(); }
		c.globalAlpha = 1; c.fillStyle = fg;
		c.textAlign = 'left'; fit( title, B.w - 60, 64 ); c.fillText( title, x + 28, y + 112 );
		c.font = `500 28px ${ font }`; c.fillText( line, x + 30, y + 174 ); c.textAlign = 'center';
		c.restore();

	} );

	const tex = new CanvasTexture( canvas );
	tex.colorSpace = SRGBColorSpace; tex.anisotropy = 8; tex.minFilter = LinearMipmapLinearFilter; tex.generateMipmaps = true;

	const rect = ( cell, k ) => {
		const col = k % cell.cols, row = Math.floor( k / cell.cols );
		const pad = 1.5;
		return { u0: ( col * cell.w + pad ) / SIZE, u1: ( ( col + 1 ) * cell.w - pad ) / SIZE, v0: 1 - ( cell.y + ( row + 1 ) * cell.h - pad ) / SIZE, v1: 1 - ( cell.y + row * cell.h + pad ) / SIZE };
	};
	return {
		texture: tex,
		shop: ( k ) => ( { ...rect( H, k % NAMES.length ), color: colors.h[ k % NAMES.length ], tone: tones.h[ k % NAMES.length ] } ),
		blade: ( k ) => ( { ...rect( { ...V, rows: 1 }, k % BLADES.length ), color: colors.v[ k % BLADES.length ], tone: tones.v[ k % BLADES.length ] } ),
		billboard: ( k ) => ( { ...rect( B, k % ADS.length ), color: colors.b[ k % ADS.length ], tone: tones.b[ k % ADS.length ] } )
	};

}

/** aInfo = (seed, night strength, day strength, flicker 0/1) */
export function createSignMaterial( atlas ) {

	const m = new MeshStandardNodeMaterial( { name: 'signs' } );
	return applyShade( m, () => {

		const info = attribute( 'aInfo', 'vec4' );
		const c = texture( atlas.texture, uv() ).rgb;
		const beat = rand3( floor( U.time.mul( 9 ) ), info.x, float( 3 ) );
		const flick = mix( float( 1 ), step( 0.35, beat ).mul( 0.8 ).add( 0.2 ), info.w.mul( step( 0.4, sin( U.time.mul( 0.9 ).add( info.x ) ) ) ).mul( U.steady.oneMinus() ).mul( U.stretch.oneMinus() ) );
		const hot = dot( c, vec3( 0.33 ) ).add( 0.35 );
		return { albedo: c.mul( 0.75 ), rough: float( 0.55 ), emit: c.mul( hot ).mul( info.y.mul( U.lamp ).add( info.z ) ).mul( flick ) };

	} );

}
