/** Titles, objectives and dialogue. Dì Sáu: warm, practical. Mộc: dry, precise. The Loom: rare, polite. */
export const MISSION_TEXT = {
	vi: {
		'who.sau': 'Dì Sáu', 'who.moc': 'Mộc', 'who.tu': 'Bà Tư', 'who.loom': 'Khung Cửi', 'who.linh': 'Linh', 'who.fare': 'Khách',
		'ms.talk': 'Nói chuyện với {name}', 'ms.meet': 'Gặp {name}', 'ms.busy': 'Hãy xong việc đang làm đã.', 'ms.hot': 'Cắt đuôi Cảnh vệ trước đã.', 'ms.start': 'Nhiệm vụ: {title}', 'ms.pass': 'Hoàn thành: {title}', 'ms.fail': 'Thất bại: {title}',
		'ms.unlock': 'Nhiệm vụ mới: {title}', 'ms.ammo': 'Chỉ Rối gửi thêm đạn', 'ms.checkpoint': 'Đã ghi điểm tiếp tục', 'ms.retry': 'Thử lại ngay: {title} (giữ)', 'ms.retryFrom': 'Thử lại từ chỗ dở: {title} (giữ)', 'ms.lose': 'Cắt đuôi: thoát khỏi tầm mắt Cảnh vệ', 'ms.weapon': 'Nhận được: {name}',
		'fail.wasted': 'Bạn đã gục ngã.', 'fail.caught': 'Bạn đã bị bắt.', 'fail.time': 'Hết giờ.', 'fail.abort': 'Đã hủy nhiệm vụ.', 'fail.destroyed': 'Mục tiêu đã bị phá hủy.', 'fail.lost': 'Để mất dấu mục tiêu.', 'fail.tu': 'Bà Tư không qua khỏi.', 'fail.quit': 'Đã nghỉ chạy.',

		'm1.title': 'Đơn hàng cuối ngày', 'm1.scooter': 'Lên xe ga của Dì Sáu', 'm1.drop': 'Giao bưu kiện đến cửa được đánh dấu ({n}/3)', 'm1.last': 'Giao bưu kiện cuối cùng (3/3)', 'm1.give': 'Giao bưu kiện', 'm1.call': 'Nghe cuộc gọi lạ',
		'm1.a0': 'Linh ơi, còn ba gói chờ giao. Ghé dì lấy nha con: theo dấu thoi vàng trên bản đồ, chỗ có cột sáng.', 'm1.a1': 'Linh hả con? Còn ba gói nữa thôi, phở dì để dành trong nồi, về là có liền.', 'm1.a2': 'Lấy xe ga của dì mà chạy. Ba phút rưỡi nha con, khách khu này khó tính lắm.',
		'm1.b1': 'Đúng nhà rồi. Còn hai gói, chạy cẩn thận mấy khúc cua.', 'm1.b2': 'Gói cuối đó con… ủa, sao nó cứ nhấp nháy hoài vậy?',
		'm1.c0': 'Cái hộp… vừa biến mất rồi hiện lại. Mình có hoa mắt không?', 'm1.c1': 'Không hoa mắt. Gói hàng đó lệch 0,4 giây so với thành phố.', 'm1.c2': 'Tôi là Mộc, của Chỉ Rối. Cô nhìn thấy đường may. Rất ít người thấy được.', 'm1.c3': 'Dưới lớp giấy gói có một khẩu súng xung. Cầm lấy. Rồi đến tìm tôi.',
		'm1.f': 'Thôi không sao, về ăn tô phở cho lại sức rồi mình giao lại, nghe con.',

		'm2.title': 'Bám đuôi', 'm2.car': 'Lấy chiếc ô tô Mộc để sẵn', 'm2.find': 'Tìm xe tải chở ống chỉ của Khung Cửi', 'm2.ram': 'Húc xe tải cho đến khi chết máy (còn {n}%)', 'm2.grab': 'Nhặt ống chỉ', 'm2.close': 'Đừng để mất dấu xe tải!',
		'm2.a1': 'Đúng giờ. Tốt. Có một xe tải chở ống chỉ gốc của Khung Cửi, đang rời khu này.', 'm2.a2': 'Húc cho nó chết máy. Khoảng năm lần. Đừng làm nổ: ống chỉ cháy thì vô dụng.', 'm2.a3': 'Xe con tôi để bên đường. Xe ga không đủ khối lượng. Tôi đã tính rồi.',
		'm2.b1': 'Nó thấy cô rồi. Bám sát vào.', 'm2.c1': 'Chết máy rồi. Chậm hơn dự tính của tôi. Lấy ống chỉ đi.', 'm2.d1': 'Trên ống chỉ có tên từng con đường. Kể cả những con đường chưa ai xây.', 'm2.f': 'Kết quả không đạt. Quay lại, ta thử lần nữa.',

		'm3.title': 'Đường may', 'm3.go': 'Đến bãi container ở Cảng Hải Đăng', 'm3.collect': 'Thu thập mảnh dữ liệu ({n}/5)',
		'm3.a1': 'Trong bãi container ở cảng có năm mảnh dữ liệu. Thành phố được khâu lại ở đúng chỗ đó.', 'm3.a2': 'Có lính gác. Họ không biết mình canh cái gì. Cô thì sẽ biết.', 'm3.b1': 'Vào bãi rồi. Mảnh dữ liệu phát sáng màu ngọc. Lính gác thì không.', 'm3.c1': 'Đủ năm. Họ đã báo động. Biến mất đi, tôi cần cô còn nguyên.',
		'm3.d1': 'Ghép lại thì ra một câu: “Xin đừng kéo sợi chỉ này.” Nghĩa là ta kéo đúng chỗ.', 'm3.f': 'Dữ liệu còn đó. Cô cũng còn. Vậy là làm lại được.',

		'm4.title': 'Nhiễu sóng', 'm4.go': 'Đến xe tiếp sóng đầu tiên ở Trung tâm Lõi', 'm4.burn': 'Phá hủy xe tiếp sóng của Khung Cửi ({n}/4)', 'm4.plant': 'Cài sợi nổ (giữ)', 'm4.planted': 'Lùi lại!',
		'm4.a1': 'Bốn xe tiếp sóng đậu quanh Trung tâm. Chúng giúp Khung Cửi nhìn thấy cô.', 'm4.a2': 'Bắn, húc, hoặc cài sợi nổ vào thùng xe. Năm phút kể từ chiếc đầu tiên, sau đó chúng đổi tần số.', 'm4.b1': 'Khung Cửi đã nhận ra. Độ Lệch sẽ không hạ cho đến khi chiếc cuối cùng cháy.', 'm4.c1': 'Tín hiệu tắt. Giờ thì nó mù một mắt. Cắt đuôi đi.',
		'm4.l1': 'Xin chào, Linh. Bạn vừa làm hỏng thứ tôi dùng để chăm sóc bạn.', 'm4.f': 'Chúng đã đổi tần số. Mai chúng lại đậu ở đó. Thói quen là lỗi của máy móc.',

		'm5.title': 'Thợ Dệt', 'm5.go': 'Đón Bà Tư ở bờ hồ (cần xe có chỗ ngồi sau)', 'm5.wait': 'Dừng xe cho Bà Tư lên', 'm5.drive': 'Đưa Bà Tư đến nhà an toàn', 'm5.back': 'Quay lại với Bà Tư',
		'm5.a1': 'Linh ơi, chị Tư bạn dì đang trốn ngoài bờ hồ. Hồi xưa chị ấy dệt vải cho Khung Cửi đó con.', 'm5.a2': 'Con chở chị ấy về nhà an toàn giùm dì. Đi đường nhớ giữ ấm cho chị ấy nghe.', 'm5.b1': 'Cháu là Linh? Lên xe rồi nói. Họ nghe được tiếng chân đấy.', 'm5.b2': 'Thợ Dệt không có mặt, vì không ai dặn tôi thêu mặt cho họ. Lỗi của tôi.', 'm5.b3': 'Đừng đứng yên khi thấy ánh chỉ vàng. Chạy đi, cháu.',
		'm5.c1': 'Đến rồi. Tháp Thoi có ba trạm khóa quanh chân tháp. Mở cả ba thì con thoi phải dừng.', 'm5.c2': 'Chị ấy về tới rồi hả con? Dì nấu thêm tô nữa. Cảm ơn con nhiều lắm.', 'm5.f': 'Đừng tự trách mình, con. Nghỉ chút đi rồi mình tìm cách khác.',

		'm6.title': 'Tháp Thoi', 'm6.go': 'Vượt chốt chặn, đến quảng trường Tháp Thoi', 'm6.term': 'Giữ E để mở khóa trạm ({n}/3)', 'm6.hold': 'Mở khóa trạm (giữ)', 'm6.clear': 'Tổ gác trạm đã tan: mở khóa ngay!', 'm6.wave': 'Khung Cửi đang buông sợi…',
		'm6.a1': 'Chuyến cuối. Ba trạm quanh chân tháp, mỗi trạm bốn giây.', 'm6.a2': 'Bốn giây là rất dài khi có người bắn cô. Tôi không có lời khuyên nào cho phần đó.', 'm6.b1': 'Cô đang ở chân tháp. Bắt đầu từ trạm gần nhất.', 'm6.b2': 'Một. Nhịp thoi đã lệch.', 'm6.b3': 'Hai. Đèn cả thành phố vừa chớp. Đừng dừng lại.',
		'm6.l1': 'Linh. Tôi đã dệt thành phố này để không ai phải lạc đường.', 'm6.l2': 'Nhưng bạn giao hàng giỏi hơn tôi dệt. Tôi xin phép buông tay.', 'm6.l3': 'Chúc một buổi tối tốt lành.',
		'm6.c1': 'Thành phố vẫn đứng. Tôi đã dự tính khả năng đó ở mức mười hai phần trăm.', 'm6.c2': 'Về ăn phở đi con. Hôm nay dì không tính tiền.',
		'm6.f': 'Tháp vẫn quay. Ta vẫn còn người. Thử lại.', 'm6.k0': 'LATTICE — Thành phố giả lập Hải Đăng', 'm6.k1': 'Linh, người giao hàng · Dì Sáu, nồi phở không bao giờ cạn', 'm6.k2': 'Mộc và Chỉ Rối · Bà Tư, người thợ dệt cũ', 'm6.k3': 'Và Khung Cửi, đã học cách buông tay. Cảm ơn bạn đã chơi.',

		'co.title': 'Giao hàng nhanh', 'co.start': 'Nhận chuỗi giao hàng (xe ga)', 'co.scooter': 'Lên xe ga', 'co.drop': 'Giao kiện hàng bằng xe ga ({n}/5)', 'co.slow': 'Dừng lại trong vòng sáng', 'co.paid': 'Đã giao! +{price}', 'co.scooteronly': 'Chỉ nhận giao bằng xe ga.',
		'tx.title': 'Ca taxi', 'tx.on': 'Bật đèn, nhận khách', 'tx.off': 'Tắt đèn, nghỉ chạy', 'tx.pick': 'Đón khách ở lề đường được đánh dấu', 'tx.board': 'Dừng xe chờ khách lên', 'tx.drive': 'Đưa khách đến {place}', 'tx.back': 'Quay lại xe taxi ({n}s)',
		'tx.paid': 'Tiền cước {fare}, tiền boa {tip}', 'tx.late': 'Khách bỏ đi vì trễ giờ.', 'tx.left': 'Khách đã bỏ đi.', 'tx.bump': 'Khách nhăn mặt: tiền boa giảm.',
		'tx.h1': 'Cho tôi đến {place} nhé.', 'tx.h2': '{place}, đường nào nhanh thì đi giúp tôi.', 'tx.h3': 'Tới {place} được không? Xe ga vượt ghê quá, tôi đi taxi cho lành.'
	},
	en: {
		'who.sau': 'Dì Sáu', 'who.moc': 'Mộc', 'who.tu': 'Bà Tư', 'who.loom': 'The Loom', 'who.linh': 'Linh', 'who.fare': 'Fare',
		'ms.talk': 'Talk to {name}', 'ms.meet': 'Meet {name}', 'ms.busy': 'Finish the current job first.', 'ms.hot': 'Shake off the guards first.', 'ms.start': 'Mission: {title}', 'ms.pass': 'Complete: {title}', 'ms.fail': 'Failed: {title}',
		'ms.unlock': 'New mission: {title}', 'ms.ammo': 'The Tangled Thread sends ammo', 'ms.checkpoint': 'Checkpoint reached', 'ms.retry': 'Try again now: {title} (hold)', 'ms.retryFrom': 'Go on where you left off: {title} (hold)', 'ms.lose': 'Lose them: stay out of the guards’ sight', 'ms.weapon': 'Received: {name}',
		'fail.wasted': 'You went down.', 'fail.caught': 'You were detained.', 'fail.time': 'Out of time.', 'fail.abort': 'Mission cancelled.', 'fail.destroyed': 'The target was destroyed.', 'fail.lost': 'The target got away.', 'fail.tu': 'Bà Tư did not make it.', 'fail.quit': 'Off duty.',

		'm1.title': 'Last Order of the Day', 'm1.scooter': 'Get on Dì Sáu’s scooter', 'm1.drop': 'Deliver the parcel to the marked door ({n}/3)', 'm1.last': 'Deliver the last parcel (3/3)', 'm1.give': 'Deliver the parcel', 'm1.call': 'Take the strange call',
		'm1.a0': 'Linh, three parcels are still waiting. Come and get them, dear: follow the gold diamond on your map to the beam of light.', 'm1.a1': 'Linh, dear? Only three parcels left. I kept you some phở, it will be hot when you get back.', 'm1.a2': 'Take my scooter. Three and a half minutes, and mind that these customers are fussy.',
		'm1.b1': 'That’s the right house. Two to go. Easy in the corners.', 'm1.b2': 'That’s the last one, dear… oh, why does it keep flickering like that?',
		'm1.c0': 'The box… it vanished and came back. Am I seeing things?', 'm1.c1': 'You are not. That parcel is 0.4 seconds out of step with the city.', 'm1.c2': 'I am Mộc, of the Tangled Thread. You can see the seams. Very few people can.', 'm1.c3': 'There is a pulse pistol under the wrapping. Keep it. Then come and find me.',
		'm1.f': 'Never mind, dear. Come have a bowl, get your strength back, and we’ll try again.',

		'm2.title': 'On Their Tail', 'm2.car': 'Take the car Mộc left for you', 'm2.find': 'Find the van carrying the Loom’s spool', 'm2.ram': 'Ram the van until it stalls ({n}% left)', 'm2.grab': 'Pick up the spool', 'm2.close': 'Don’t lose the van!',
		'm2.a1': 'On time. Good. A van is carrying one of the Loom’s master spools out of this district.', 'm2.a2': 'Ram it until it stalls. About five hits. Do not blow it up: a burnt spool is useless.', 'm2.a3': 'I left a car at the kerb. A scooter lacks the mass. I did the arithmetic.',
		'm2.b1': 'It has seen you. Stay close.', 'm2.c1': 'Stalled. Slower than my estimate. Take the spool.', 'm2.d1': 'Every street is named on this spool. Including the ones nobody has built yet.', 'm2.f': 'Unsatisfactory. Come back and we try again.',

		'm3.title': 'The Seam', 'm3.go': 'Go to the container yard in Hải Đăng Harbor', 'm3.collect': 'Collect the data shards ({n}/5)',
		'm3.a1': 'There are five data shards in the harbor’s container yard. That is exactly where the city was stitched shut.', 'm3.a2': 'There are guards. They do not know what they are guarding. You will.', 'm3.b1': 'You are in. The shards glow teal. The guards do not.', 'm3.c1': 'All five. They raised the alarm. Disappear, I need you in one piece.',
		'm3.d1': 'Put together it reads: “Please do not pull this thread.” So we are pulling the right one.', 'm3.f': 'The data is still there. So are you. That makes it repeatable.',

		'm4.title': 'Static', 'm4.go': 'Go to the first relay van in Core Downtown', 'm4.burn': 'Destroy the Loom’s relay vans ({n}/4)', 'm4.plant': 'Plant a burst thread (hold)', 'm4.planted': 'Step back!',
		'm4.a1': 'Four relay vans are parked around Downtown. They are how the Loom sees you.', 'm4.a2': 'Shoot them, ram them, or plant a burst thread on the side. Five minutes from the first one, then they change frequency.', 'm4.b1': 'The Loom has noticed. Your Trace will not drop until the last van burns.', 'm4.c1': 'Signal gone. It is blind in one eye now. Lose them.',
		'm4.l1': 'Good evening, Linh. You have just broken something I used to look after you.', 'm4.f': 'They changed frequency. Tomorrow they will be parked there again. Habit is a machine’s flaw.',

		'm5.title': 'The Weavers', 'm5.go': 'Pick up Bà Tư at the lake (you need a spare seat)', 'm5.wait': 'Stop and let Bà Tư get in', 'm5.drive': 'Drive Bà Tư to the safehouse', 'm5.back': 'Go back to Bà Tư',
		'm5.a1': 'Linh, my old friend Tư is hiding down by the lake. She used to weave for the Loom, you know.', 'm5.a2': 'Bring her to the safehouse for me, dear. And see that she keeps warm on the way.', 'm5.b1': 'You are Linh? Drive first, talk later. They can hear footsteps.', 'm5.b2': 'The Weavers have no faces because nobody told me to embroider any. My mistake.', 'm5.b3': 'When you see golden thread, do not stand still. Run, child.',
		'm5.c1': 'We are here. The Shuttle Tower has three lock terminals at its foot. Open all three and the shuttle must stop.', 'm5.c2': 'She’s home? I’ll put on another bowl. Thank you, dear. Truly.', 'm5.f': 'Don’t blame yourself, dear. Rest a little, then we find another way.',

		'm6.title': 'The Shuttle Tower', 'm6.go': 'Break through to the Core Tower plaza', 'm6.term': 'Hold E to unlock the terminals ({n}/3)', 'm6.hold': 'Unlock the terminal (hold)', 'm6.clear': 'The terminal crew is down: unlock it now!', 'm6.wave': 'The Loom is letting go…',
		'm6.a1': 'Last delivery. Three terminals around the tower, four seconds each.', 'm6.a2': 'Four seconds is a long time while people shoot at you. I have no advice for that part.', 'm6.b1': 'You are at the tower. Start with the nearest terminal.', 'm6.b2': 'One. The shuttle has lost its rhythm.', 'm6.b3': 'Two. Every light in the city just blinked. Keep going.',
		'm6.l1': 'Linh. I wove this city so that nobody would ever be lost.', 'm6.l2': 'But you deliver better than I weave. With your permission, I will let go.', 'm6.l3': 'I wish you a pleasant evening.',
		'm6.c1': 'The city is still standing. I had put that at twelve percent.', 'm6.c2': 'Come and eat, dear. Today it’s on the house.',
		'm6.f': 'The tower still turns. We still have you. Again.', 'm6.k0': 'LATTICE — The simulated city of Hải Đăng', 'm6.k1': 'Linh, courier · Dì Sáu, whose pot never runs dry', 'm6.k2': 'Mộc and the Tangled Thread · Bà Tư, weaver, retired', 'm6.k3': 'And the Loom, who learned to let go. Thank you for playing.',

		'co.title': 'Express Courier', 'co.start': 'Start a delivery chain (scooter)', 'co.scooter': 'Get on a scooter', 'co.drop': 'Deliver by scooter ({n}/5)', 'co.slow': 'Stop inside the ring', 'co.paid': 'Delivered! +{price}', 'co.scooteronly': 'Scooter deliveries only.',
		'tx.title': 'Taxi Shift', 'tx.on': 'Roof light on, take fares', 'tx.off': 'Roof light off, end the shift', 'tx.pick': 'Pick up the fare at the marked kerb', 'tx.board': 'Stop and let the fare get in', 'tx.drive': 'Take the fare to {place}', 'tx.back': 'Return to the taxi ({n}s)',
		'tx.paid': 'Fare {fare}, tip {tip}', 'tx.late': 'Too late, the fare walked off.', 'tx.left': 'The fare left.', 'tx.bump': 'The fare winces: smaller tip.',
		'tx.h1': '{place}, please.', 'tx.h2': '{place}. Whichever way is fastest.', 'tx.h3': 'Can you do {place}? The scooters scare me, I’d rather take a cab.'
	}
};
