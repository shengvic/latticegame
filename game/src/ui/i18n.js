/**
 * String tables and formatting. Any module calls game.i18n.t('key', { name: value }) and adds its own strings with
 * game.i18n.extend('vi' | 'en', { key: 'text' }). Missing keys fall back to Vietnamese, then to the key itself.
 * In UI strings `[X]` is drawn as a key cap by dom.js `rich()`.
 */
const STRINGS = {
	vi: {
		'title.subtitle': 'Thành phố giả lập Hải Đăng',
		'load.engine': 'Khởi động khung cửi…', 'load.assets': 'Kéo sợi tài nguyên…', 'load.city': 'Dệt thành phố…', 'load.physics': 'Đặt vật cản…', 'load.shaders': 'Nhuộm màu ánh sáng…', 'load.ready': 'Sẵn sàng',

		'menu.start': 'Ván mới', 'menu.continue': 'Chơi tiếp', 'menu.resume': 'Tiếp tục', 'menu.quit': 'Về màn hình chính', 'menu.paused': 'Tạm dừng',
		'menu.settings': 'Thiết lập', 'menu.controls': 'Điều khiển', 'menu.credits': 'Đội ngũ thực hiện', 'menu.back': 'Quay lại', 'menu.map': 'Bản đồ', 'menu.abort': 'Bỏ nhiệm vụ',
		'menu.overwrite': 'Ván mới sẽ ghi đè bản lưu hiện có.', 'menu.overwriteYes': 'Bắt đầu lại từ đầu', 'menu.loadFailed': 'Không đọc được bản lưu.', 'menu.updated': 'Trò chơi vừa được cập nhật. Tiến trình của bạn vẫn còn, bấm Chơi tiếp.',
		'menu.touch': 'LATTICE cần bàn phím và chuột, hoặc tay cầm. Trên màn hình cảm ứng bạn chỉ ngắm được thành phố: kéo để nhìn quanh. Hãy mở trang này trên máy tính để chơi trọn vẹn.',
		'menu.nav': '[↑] [↓] chọn   [Enter] mở   [Esc] quay lại',
		'pause.cash': 'Tiền mặt', 'pause.shards': 'Mảnh nhiễu', 'pause.missions': 'Nhiệm vụ đã xong', 'pause.time': 'Giờ Hải Đăng',

		'set.display': 'Hiển thị', 'set.sound': 'Âm thanh', 'set.input': 'Chuột và camera',
		'set.quality': 'Chất lượng', 'set.quality.auto': 'Tự động', 'set.quality.low': 'Thấp', 'set.quality.medium': 'Vừa', 'set.quality.high': 'Cao', 'set.quality.ultra': 'Rất cao',
		'set.renderer': 'Bộ dựng hình', 'set.renderer.auto': 'Tự động (WebGPU nếu có)', 'set.renderer.webgl2': 'WebGL2 (tương thích)', 'set.rendererUsed': 'Đang dùng: {name}.',
		'set.rendererFailed': 'WebGPU không chạy được trên máy này, nên phiên này dùng WebGL2.', 'set.rendererReload': 'Có hiệu lực sau khi tải lại trang.', 'set.reload': 'Tải lại',
		'gpu.lost': 'Mất kết nối với card đồ họa. Hãy tải lại trang để chơi tiếp từ lần lưu gần nhất.\nNếu lặp lại, hãy chọn WebGL2 trong Thiết lập.',
		'set.qualityNote': 'Độ nét mặt tường đổi sau khi tải lại trang.',
		'set.flash': 'Giảm nhấp nháy', 'set.flashForced': 'Hệ thống của bạn đang bật giảm chuyển động, nên mục này luôn bật.',
		'set.language': 'Ngôn ngữ', 'set.music': 'Nhạc', 'set.sfx': 'Hiệu ứng', 'set.sensitivity': 'Độ nhạy chuột', 'set.invertY': 'Đảo trục dọc',
		'set.shake': 'Rung camera', 'set.fps': 'Hiện số khung hình', 'set.mapRotate': 'Xoay bản đồ nhỏ', 'set.hints': 'Gợi ý khi chơi', 'set.on': 'Bật', 'set.off': 'Tắt',

		'ctl.move': 'Di chuyển', 'ctl.foot': 'Đi bộ', 'ctl.vehicle': 'Lái xe', 'ctl.general': 'Chung', 'ctl.look': 'Nhìn quanh', 'ctl.mouse': 'Chuột',
		'ctl.forward': 'Tiến', 'ctl.back': 'Lùi', 'ctl.left': 'Sang trái', 'ctl.right': 'Sang phải', 'ctl.sprint': 'Chạy nhanh', 'ctl.jump': 'Nhảy', 'ctl.handbrake': 'Phanh tay',
		'ctl.aim': 'Ngắm', 'ctl.attack': 'Đánh / bắn', 'ctl.reload': 'Nạp đạn', 'ctl.weapons': 'Chọn vũ khí', 'ctl.cycle': 'Đổi vũ khí',
		'ctl.enter': 'Lên / xuống xe', 'ctl.interact': 'Tương tác', 'ctl.dash': 'Lướt Nhiễu', 'ctl.overclock': 'Ép Xung',
		'ctl.map': 'Bản đồ', 'ctl.pause': 'Tạm dừng', 'ctl.horn': 'Bấm còi', 'ctl.camera': 'Đổi góc nhìn', 'ctl.lookBack': 'Nhìn phía sau', 'ctl.radio': 'Chuyển kênh radio', 'ctl.lights': 'Đèn pha', 'ctl.confirm': 'Xác nhận / ẩn gợi ý',
		'ctl.drive': 'Ga / phanh, lùi', 'ctl.steer': 'Đánh lái', 'ctl.strafe': 'Sang ngang',
		'ctl.pad': 'Tay cầm chuẩn cũng dùng được: cần trái để đi và lái, cò phải để bắn hoặc ga.',
		'key.space': 'Cách', 'key.mouse0': 'Chuột trái', 'key.mouse2': 'Chuột phải', 'key.wheel': 'Con lăn',

		'prompt.enter': 'Lên {name}', 'prompt.jack': 'Cướp {name}',
		'hud.kmh': 'km/h', 'hud.trace': 'ĐỘ LỆCH', 'hud.cooldown': 'Đang mất dấu', 'hud.health': 'Sức khỏe', 'hud.armor': 'Giáp', 'hud.saved': 'Đã lưu', 'hud.reloading': 'Đang nạp',
		'hud.radioOff': 'Radio tắt', 'hud.vehicle': 'Độ bền', 'hud.north': 'B', 'hud.meters': '{n} m', 'hud.km': '{n} km', 'hud.look': 'Nhấp để điều khiển góc nhìn',
		'hud.weapon.fists': 'Tay không', 'hud.weapon.pistol': 'Súng xung', 'hud.weapon.smg': 'Tiểu liên xung', 'hud.weapon.shotgun': 'Súng hoa cải',
		'hud.waypointReached': 'Đã đến điểm đánh dấu',
		'hud.seen': 'Chúng thấy bạn', 'hud.searched': 'Chúng đang tìm',
		'why.gunfire': 'Nổ súng', 'why.hitrun': 'Tông người', 'why.carjack': 'Cướp xe', 'why.vandal': 'Phá đồ', 'why.killGuard': 'Hạ Cảnh vệ', 'why.assault': 'Đánh người', 'why.kill': 'Giết người', 'why.explosion': 'Gây nổ', 'why.assaultGuard': 'Đánh Cảnh vệ', 'why.hitPatrol': 'Tông xe tuần tra', 'why.killWeaver': 'Hạ Thợ Dệt', 'why.mission': 'Vì nhiệm vụ', 'why.alarm': 'Báo động',
		'strip.level': 'ĐỘ LỆCH {n}', 'strip.level1': 'Cảnh vệ đi bắt bạn', 'strip.level2': 'Xe tuần tra vào cuộc', 'strip.level3': 'Chúng chặn đường phía trước', 'strip.level4': 'Thợ Dệt xé không gian mà đến', 'strip.level5': 'Cả Khung Cửi dồn về phía bạn',
		'strip.escaped': 'ĐÃ CẮT ĐUÔI', 'strip.escapedText': 'Chúng mất dấu bạn rồi',
		'style.nearmiss': 'Sát sườn', 'style.drift': 'Trượt đuôi', 'style.air': 'Bay xe', 'style.dodge': 'Né chỉ vàng', 'style.kill': 'Hạ gục', 'style.headshot': 'Trúng đầu', 'style.weaver': 'Gỡ Thợ Dệt', 'style.escape': 'Cắt đuôi',

		'moment.wasted': 'MẤT TÍN HIỆU', 'moment.wastedSub': 'Sợi của bạn đứt. Khung Cửi đang nối lại ở trạm gần nhất.',
		'moment.busted': 'BỊ BẮT GIỮ', 'moment.bustedSub': 'Cảnh vệ đưa bạn về bốt gác và giữ lại một phần tiền.',
		'moment.passed': 'Hoàn thành', 'moment.failed': 'Thất bại',
		'fail.dead': 'Bạn đã mất tín hiệu', 'fail.wasted': 'Bạn đã mất tín hiệu', 'fail.caught': 'Bạn đã bị bắt', 'fail.busted': 'Bạn đã bị bắt', 'fail.time': 'Hết giờ', 'fail.timeout': 'Hết giờ', 'fail.abort': 'Bạn đã bỏ nhiệm vụ', 'fail.aborted': 'Bạn đã bỏ nhiệm vụ',

		'map.title': 'Bản đồ Hải Đăng', 'map.help': 'Kéo để dời, lăn để phóng, nhấp để đánh dấu', 'map.clear': 'Xóa đánh dấu', 'map.center': 'Về chỗ tôi', 'map.close': 'Đóng', 'map.zoomIn': 'Phóng to', 'map.zoomOut': 'Thu nhỏ',
		'map.player': 'Linh', 'map.target': 'Mục tiêu', 'map.waypoint': 'Đánh dấu', 'map.story': 'Nhiệm vụ', 'map.courier': 'Giao hàng', 'map.taxi': 'Taxi',
		'map.clinic': 'Phở và thuốc', 'map.vendor': 'Hàng nóng', 'map.scrub': 'Trạm Xóa Vết', 'map.garage': 'Tiệm sửa xe', 'map.enforcer': 'Truy đuổi', 'map.weaver': 'Thợ Dệt',
		'map.core': 'Tháp Thoi', 'map.lake': 'Hồ Sợi Bạc', 'map.dock': 'Bến cảng',

		'hint.move': '[W] [A] [S] [D] để đi, [Shift] để chạy. Chuột để nhìn quanh.',
		'hint.vehicle': 'Đứng cạnh xe rồi nhấn [F] để lên. Xe ga lách được vào hẻm.',
		'hint.drive': '[Cách] phanh tay khi vào cua, giữ ga để trượt tiếp. [T] đổi kênh radio, [F] xuống xe.',
		'hint.map': '[M] mở bản đồ. Nhấp vào chỗ muốn đến để kẻ đường.',
		'hint.weapon': 'Giữ [Chuột phải] để ngắm, [Chuột trái] để bắn, [R] nạp đạn.',
		'hint.trace': 'Độ Lệch tăng khi có người thấy bạn phạm luật. Nhiều vạch thì đông Cảnh vệ, từ vạch 4 thêm Thợ Dệt. Khuất mắt chúng một lúc để xóa.',
		'hint.abilities': '[Q] Lướt Nhiễu: vụt đi vài mét, né đạn. [C] Ép Xung: cả thành phố chậm lại vài giây.',
		'hint.dismiss': '[Enter] ẩn'
	},
	en: {
		'title.subtitle': 'The simulated city of Hải Đăng',
		'load.engine': 'Starting the loom…', 'load.assets': 'Spinning assets…', 'load.city': 'Weaving the city…', 'load.physics': 'Placing obstacles…', 'load.shaders': 'Dyeing the light…', 'load.ready': 'Ready',

		'menu.start': 'New game', 'menu.continue': 'Continue', 'menu.resume': 'Resume', 'menu.quit': 'Quit to title', 'menu.paused': 'Paused',
		'menu.settings': 'Settings', 'menu.controls': 'Controls', 'menu.credits': 'Credits', 'menu.back': 'Back', 'menu.map': 'Map', 'menu.abort': 'Abandon mission',
		'menu.overwrite': 'A new game overwrites your current save.', 'menu.overwriteYes': 'Start over', 'menu.loadFailed': 'The save could not be read.', 'menu.updated': 'The game was just updated. Your progress is safe, choose Continue.',
		'menu.touch': 'LATTICE needs a keyboard and a mouse, or a gamepad. On a touch screen you can only take in the city: drag to look around. Open this page on a computer to really play.',
		'menu.nav': '[↑] [↓] choose   [Enter] open   [Esc] back',
		'pause.cash': 'Cash', 'pause.shards': 'Glitch shards', 'pause.missions': 'Missions done', 'pause.time': 'Hải Đăng time',

		'set.display': 'Display', 'set.sound': 'Sound', 'set.input': 'Mouse and camera',
		'set.quality': 'Quality', 'set.quality.auto': 'Automatic', 'set.quality.low': 'Low', 'set.quality.medium': 'Medium', 'set.quality.high': 'High', 'set.quality.ultra': 'Ultra',
		'set.renderer': 'Renderer', 'set.renderer.auto': 'Automatic (WebGPU if available)', 'set.renderer.webgl2': 'WebGL2 (compatible)', 'set.rendererUsed': 'In use: {name}.',
		'set.rendererFailed': 'WebGPU did not work on this machine, so this session uses WebGL2.', 'set.rendererReload': 'Takes effect after a page reload.', 'set.reload': 'Reload',
		'gpu.lost': 'The connection to the graphics card was lost. Reload the page to go on from the last save.\nIf it happens again, choose WebGL2 in the settings.',
		'set.qualityNote': 'Wall sharpness changes after a page reload.',
		'set.flash': 'Reduce flashing', 'set.flashForced': 'Your system asks for reduced motion, so this stays on.',
		'set.language': 'Language', 'set.music': 'Music', 'set.sfx': 'Effects', 'set.sensitivity': 'Mouse sensitivity', 'set.invertY': 'Invert vertical look',
		'set.shake': 'Camera shake', 'set.fps': 'Show frame rate', 'set.mapRotate': 'Rotate minimap', 'set.hints': 'Hints while playing', 'set.on': 'On', 'set.off': 'Off',

		'ctl.move': 'Move', 'ctl.foot': 'On foot', 'ctl.vehicle': 'Driving', 'ctl.general': 'General', 'ctl.look': 'Look around', 'ctl.mouse': 'Mouse',
		'ctl.forward': 'Forward', 'ctl.back': 'Back', 'ctl.left': 'Left', 'ctl.right': 'Right', 'ctl.sprint': 'Sprint', 'ctl.jump': 'Jump', 'ctl.handbrake': 'Handbrake',
		'ctl.aim': 'Aim', 'ctl.attack': 'Punch / fire', 'ctl.reload': 'Reload', 'ctl.weapons': 'Pick weapon', 'ctl.cycle': 'Cycle weapons',
		'ctl.enter': 'Enter / leave vehicle', 'ctl.interact': 'Interact', 'ctl.dash': 'Glitch Dash', 'ctl.overclock': 'Overclock',
		'ctl.map': 'Map', 'ctl.pause': 'Pause', 'ctl.horn': 'Horn', 'ctl.camera': 'Change camera', 'ctl.lookBack': 'Look behind', 'ctl.radio': 'Next radio station', 'ctl.lights': 'Headlights', 'ctl.confirm': 'Confirm / hide hint',
		'ctl.drive': 'Throttle / brake, reverse', 'ctl.steer': 'Steer', 'ctl.strafe': 'Sideways',
		'ctl.pad': 'A standard gamepad works too: left stick to walk and steer, right trigger to fire or accelerate.',
		'key.space': 'Space', 'key.mouse0': 'Left mouse', 'key.mouse2': 'Right mouse', 'key.wheel': 'Wheel',

		'prompt.enter': 'Get in {name}', 'prompt.jack': 'Steal {name}',
		'hud.kmh': 'km/h', 'hud.trace': 'TRACE', 'hud.cooldown': 'Losing them', 'hud.health': 'Health', 'hud.armor': 'Armor', 'hud.saved': 'Saved', 'hud.reloading': 'Reloading',
		'hud.radioOff': 'Radio off', 'hud.vehicle': 'Condition', 'hud.north': 'N', 'hud.meters': '{n} m', 'hud.km': '{n} km', 'hud.look': 'Click to control the view',
		'hud.weapon.fists': 'Fists', 'hud.weapon.pistol': 'Pulse pistol', 'hud.weapon.smg': 'Pulse SMG', 'hud.weapon.shotgun': 'Shotgun',
		'hud.waypointReached': 'Waypoint reached',
		'hud.seen': 'They see you', 'hud.searched': 'Searching',
		'why.gunfire': 'Shots fired', 'why.hitrun': 'Hit and run', 'why.carjack': 'Stole a vehicle', 'why.vandal': 'Broke things', 'why.killGuard': 'Guard down', 'why.assault': 'Assault', 'why.kill': 'Killed someone', 'why.explosion': 'Explosion', 'why.assaultGuard': 'Attacked a guard', 'why.hitPatrol': 'Rammed a patrol', 'why.killWeaver': 'Weaver down', 'why.mission': 'Mission', 'why.alarm': 'Alarm',
		'strip.level': 'TRACE {n}', 'strip.level1': 'Guards are coming to arrest you', 'strip.level2': 'Patrol cars join the hunt', 'strip.level3': 'They block the roads ahead', 'strip.level4': 'Weavers tear their way in', 'strip.level5': 'The whole Loom turns on you',
		'strip.escaped': 'YOU LOST THEM', 'strip.escapedText': 'Nobody knows where you are',
		'style.nearmiss': 'Close shave', 'style.drift': 'Drift', 'style.air': 'Airborne', 'style.dodge': 'Thread dodged', 'style.kill': 'Takedown', 'style.headshot': 'Headshot', 'style.weaver': 'Weaver undone', 'style.escape': 'Escaped',

		'moment.wasted': 'SIGNAL LOST', 'moment.wastedSub': 'Your thread snapped. The Loom is splicing it at the nearest clinic.',
		'moment.busted': 'DETAINED', 'moment.bustedSub': 'The guards take you to their post and keep part of your cash.',
		'moment.passed': 'Completed', 'moment.failed': 'Failed',
		'fail.dead': 'You lost your signal', 'fail.wasted': 'You lost your signal', 'fail.caught': 'You were detained', 'fail.busted': 'You were detained', 'fail.time': 'Out of time', 'fail.timeout': 'Out of time', 'fail.abort': 'You abandoned the mission', 'fail.aborted': 'You abandoned the mission',

		'map.title': 'Map of Hải Đăng', 'map.help': 'Drag to pan, scroll to zoom, click to mark', 'map.clear': 'Clear waypoint', 'map.center': 'Find me', 'map.close': 'Close', 'map.zoomIn': 'Zoom in', 'map.zoomOut': 'Zoom out',
		'map.player': 'Linh', 'map.target': 'Objective', 'map.waypoint': 'Waypoint', 'map.story': 'Mission', 'map.courier': 'Courier job', 'map.taxi': 'Taxi',
		'map.clinic': 'Phở and medicine', 'map.vendor': 'Weapon vendor', 'map.scrub': 'Scrub booth', 'map.garage': 'Garage', 'map.enforcer': 'Pursuer', 'map.weaver': 'Weaver',
		'map.core': 'Shuttle Tower', 'map.lake': 'Silver Thread Lake', 'map.dock': 'Docks',

		'hint.move': '[W] [A] [S] [D] to walk, [Shift] to run. Look around with the mouse.',
		'hint.vehicle': 'Stand next to a vehicle and press [F] to get in. Scooters fit through alleys.',
		'hint.drive': '[Space] pulls the handbrake into a corner, keep the gas down to hold the slide. [T] changes the radio, [F] gets you out.',
		'hint.map': '[M] opens the map. Click a place to draw a route there.',
		'hint.weapon': 'Hold [Right mouse] to aim, [Left mouse] to fire, [R] to reload.',
		'hint.trace': 'TRACE rises when someone sees you break the law. More bars, more guards; Weavers join from bar 4. Stay out of sight for a while to clear it.',
		'hint.abilities': '[Q] Glitch Dash: blink a few metres, past any bullet. [C] Overclock: the whole city slows down for a few seconds.',
		'hint.dismiss': '[Enter] hide'
	}
};

/** 12500 -> '₫12.500'; negative amounts get a real minus sign in front. */
export function formatMoney( n ) {

	const v = Math.round( Number( n ) || 0 );
	return `${ v < 0 ? '−' : '' }₫${ String( Math.abs( v ) ).replace( /\B(?=(\d{3})+$)/g, '.' ) }`;

}

export function createI18n( game ) {

	return {

		get language() { return game.settings.language; },
		setLanguage( lang ) { if ( STRINGS[ lang ] ) game.setSetting( 'language', lang ); },
		/** Adds strings: extend('vi', { key: 'text' }). */
		extend( lang, table ) { Object.assign( STRINGS[ lang ] ??= {}, table ); },
		/** True when some language defines the key. */
		has( key ) { return STRINGS.vi[ key ] !== undefined || STRINGS[ game.settings.language ]?.[ key ] !== undefined; },
		money: formatMoney,
		t( key, vars ) {

			let s = STRINGS[ game.settings.language ]?.[ key ] ?? STRINGS.vi[ key ] ?? key;
			if ( vars ) for ( const k in vars ) s = s.replaceAll( `{${ k }}`, vars[ k ] );
			return s;

		}

	};

}
