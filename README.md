# LATTICE — Thành phố giả lập Hải Đăng

Game hành động thế giới mở chạy thẳng trên trình duyệt: three.js r188, WebGPU (tự lùi về WebGL2 khi máy
không có WebGPU). Lối chơi thuộc thể loại “thành phố mở”: đi bộ, lấy xe và lái, giao hàng, bắn súng, bị truy đuổi,
làm nhiệm vụ cốt truyện.

Thế giới, tên gọi, nhân vật và hình ảnh đều là **sáng tác gốc**. Thành phố nhiệt đới **Hải Đăng** là một bản giả lập do
AI **Khung Cửi** dệt nên; người chơi là **Linh**, một shipper bắt đầu nhìn thấy những “đường may” của thế giới. Nhóm
ngầm **Chỉ Rối** giúp Linh; **Cảnh vệ** và **Thợ Dệt** (áo choàng ngà, mặt nạ trơn, chỉ vàng) truy đuổi. Thanh truy nã
là **ĐỘ LỆCH** (năm vạch sóng). Kẻ địch bị hạ sẽ tan thành mảnh dữ liệu (không có máu me).

## Chơi

```
node tools/serve.mjs 8080        # rồi mở http://localhost:8080/
```

Không có bước build: `game/` là thư mục xuất bản nguyên trạng (ES modules + import map).

Game tự chọn WebGPU khi trình duyệt có, và tự khởi động lại bằng WebGL2 nếu WebGPU hỏng ngay lúc mở. Muốn ép WebGL2:
**Thiết lập → Bộ dựng hình → WebGL2 (tương thích) → Tải lại**, hoặc mở trang với `#webgl2` (ghép được với mức đồ hoạ:
`#low,webgl2`).

| Phím | Tác dụng |
|---|---|
| W A S D, Shift, Space | đi, chạy, nhảy / phanh tay |
| Chuột, chuột phải, chuột trái | nhìn, ngắm, đánh / bắn |
| F, E | lên xuống xe, tương tác |
| E (giữ) | trong 90 giây sau khi thua một nhiệm vụ cốt truyện: thử lại ngay từ điểm lưu gần nhất |
| 1–4, R | đổi vũ khí, nạp đạn |
| Q, C | Lướt Nhiễu (dash), Ép Xung (làm chậm thời gian) |
| M, T, H, L, V, B | bản đồ, radio, còi, đèn, đổi camera, nhìn sau |
| Esc / P | tạm dừng, thiết lập (ngôn ngữ Việt / Anh, chất lượng đồ hoạ, bộ dựng hình, giảm chớp sáng) |

Nội dung: 6 nhiệm vụ cốt truyện (Đơn hàng cuối ngày → Bám đuôi → Đường may → Nhiễu sóng → Thợ Dệt → Tháp Thoi),
2 việc làm thêm (giao hàng nhanh, ca taxi), 6 loại xe, 3 loại súng và đánh tay không, 2 kỹ năng, 5 cấp ĐỘ LỆCH, chu kỳ
ngày đêm, thời tiết, 5 kênh radio. Game lưu trong `localStorage` của trình duyệt.

## Bản cập nhật: hình ảnh, lối chơi, hiệu năng

Bản này làm lại phần nhìn, cảm giác chơi và chi phí mỗi khung hình. Nội dung (nhiệm vụ, xe, vũ khí, asset) và định
dạng lưu game không đổi: bản lưu của bản trước vẫn nạp được.

**Hình ảnh**

- Ánh sáng môi trường lấy từ chính bầu trời của game; không khí có sương theo khoảng cách, quầng sáng quanh đèn đường
  và biển neon, tia nắng khi mặt trời thấp; cửa sổ để lộ căn phòng sáng đèn phía sau; đổ bóng tiếp xúc.
- Mưa làm mặt đường ngấm nước dần rồi phản chiếu đèn, biển hiệu và đèn xe; mặt nước ở cảng và hồ phản chiếu bờ, tàu
  và đèn, ban ngày có màu xanh ngọc và lấp lánh nắng ở gần.
- “Tấm dệt” của giả lập lộ ra trong cảnh: lưới chỉ toả từ Tháp Thoi trên bầu trời, sáng dần theo ĐỘ LỆCH; ở vạch 5
  các toà nhà hiện viền chỉ phát sáng; Thợ Dệt bước ra từ những **đường may** bị xé giữa phố; Ép Xung kéo giãn và làm
  nhạt màu thế giới.
- Hậu kỳ: bloom, chỉnh màu, hạt phim, vệt tốc độ khi lái nhanh, làm nét (mức cao trở lên). Khói và tia lửa nằm trong
  cùng lớp sương với nhà cửa.

Mức **thấp** không có hậu kỳ và phản chiếu, và dựng shader không kèm các phần đắt. Game đổi được giữa bản shader nhẹ
và bản đầy đủ ngay khi đang chơi (kể cả khi tự hạ mức), không cần tải lại trang.

**Lối chơi**

- Lái xe: tay lái mới cho người chơi, trượt đuôi giữ được, quẹt vào xe khác thì trượt dọc thay vì khựng lại, camera
  không chui vào tường, đường phía trước có xe sớm hơn khi chạy nhanh, người đi bộ né xe bằng cách chọn hướng còn trống.
- Truy đuổi: HUD nói rõ chúng đang thấy hay đang tìm bạn, vì sao ĐỘ LỆCH tăng và mỗi vạch nghĩa là gì. Thợ Dệt đến qua
  đường may (báo trước 1,25 giây); chỉ vàng của họ nhìn thấy được và né được.
- Lái sát sườn xe khác, trượt đuôi, né chỉ vàng, hạ địch hay cắt đuôi truy đuổi đều nạp năng lượng cho Ép Xung.
- Thua một nhiệm vụ cốt truyện thì thử lại được ngay từ điểm lưu trong 90 giây (giữ E). Nhiệm vụ 6 có thêm điểm lưu,
  chỗ tiếp đạn và quãng yên tĩnh sau khi hạ một tổ gác.

**Hiệu năng**

- Rác bộ nhớ mỗi khung hình giảm 60–70 %, bộ nhớ JS giảm hơn một nửa, thời gian luồng chính cho một khung hình giảm
  35–50 % (bảng dưới). Người đi đường được vẽ gộp thành một lệnh, vật tĩnh không còn được làm mới mỗi lần vẽ.
- Bậc thang chất lượng tự động có 17 nấc: khi máy chậm, game tắt dần từng phần (tia nắng, làm nét, độ phân giải, đổ
  bóng tiếp xúc, khử răng cưa) trước khi hạ cả mức, và giữ hình cũ trên màn hình cho tới khi bản mới dựng xong.

Đo bằng `tools/perf.mjs` trên cùng một máy, bản trước → bản này, WebGL2, đồ hoạ phần mềm, ba vòng đo luân phiên (cảnh
lái xe: hai vòng); thời gian là trung vị trên luồng chính cho một khung hình (hai bước mô phỏng và một lần vẽ):

| Mức, cảnh | Mô phỏng (ms) | Vẽ (ms) | Rác bộ nhớ mỗi khung hình (KB) | Bộ nhớ JS (MB) |
|---|---|---|---|---|
| Thấp, đi bộ | 2,1–2,5 → 1,3–1,6 | 4,6–5,1 → 2,5–2,9 | 332–365 → 128–134 | 137 → 62 |
| Thấp, lái xe đêm | 2,6–3,4 → 1,4–1,7 | 3,8–4,9 → 2,6–2,7 | 328–398 → 131–133 | 137 → 63 |
| Thấp, bị truy đuổi | 3,0–3,9 → 1,6–2,0 | 4,1–5,7 → 2,5–3,0 | 451–479 → 155–171 | 138 → 64 |
| Cao, đi bộ | 3,5–4,3 → 2,3–2,6 | 7,8–8,3 → 4,0–4,3 | 618–635 → 163–188 | 212 → 90 |
| Cao, lái xe đêm | 3,7–4,3 → 2,6–2,9 | 5,7–6,2 → 3,4–3,7 | 565–576 → 178–188 | 212 → 90 |
| Cao, bị truy đuổi | 4,4–5,6 → 3,1–3,7 | 6,5–7,4 → 4,2–4,8 | 692–776 → 213–246 | 213 → 91 |

Trên WebGPU (một vòng đo) xu hướng giống vậy: mức cao, đi bộ, mô phỏng 4,9 → 2,3 ms, vẽ 9,7 → 5,3 ms, số khung hình
chậm hơn 16 ms giảm từ 114 xuống 6 trên 300.

Cái giá của hình ảnh mới, cũng đo bằng đồ hoạ phần mềm:

- Ở mức **cao**, mỗi điểm ảnh tốn hơn bản trước: gần như bằng vào buổi trưa (1,03 lần), khoảng 1,3–1,5 lần vào ban đêm
  và trên mặt nước. Ở mức **thấp**, mỗi khung hình rẻ hơn bản trước khoảng 30 %.
- Màn hình tiêu đề hiện ra chậm hơn khoảng 1 giây (WebGL2 mức cao 7,7 → 8,7 giây; WebGPU mức thấp 4,5 → 5,7 và mức
  cao 5,6 → 6,5 giây; WebGL2 mức thấp không đổi): shader dài hơn, và game “diễn tập” đường phố sau màn hình tải để
  những giây đầu không bị giật vì trình duyệt còn đang biên dịch mã.
- Bộ nhớ GPU ngay sau khi tải cao hơn khoảng 40–45 MB (219 → 260 MB ở mức thấp, 351 → 396 MB ở mức cao). Phần lớn là
  vì toàn bộ hình khối thành phố được nạp lên GPU ngay sau màn hình tải thay vì nạp dần khi nhìn thấy lần đầu (tổng
  hình khối chỉ lớn hơn bản trước khoảng 5 %); ở mức cao còn thêm khoảng 30 MB texture cho phản chiếu và ánh sáng bầu
  trời. Bộ nhớ phía JS thì giảm 75–120 MB.
- Khoảng 20 giây sau khi tải vẫn có một hai lần dọn rác lớn (30–50 ms trong các lần đo), như ở bản trước; sau đó, trong
  1 800 khung hình được đo tiếp theo, không còn lần nào.

Tất cả các số trên là so sánh giữa hai bản trên cùng một máy không có GPU. Chúng không phải tốc độ khung hình mà người
chơi sẽ thấy; chưa ai đo game này trên card đồ hoạ thật.

## Ai / công cụ nào làm phần nào

| Phần | Công cụ thực tế |
|---|---|
| Toàn bộ mã game (`game/src`, 122 file, khoảng 27 700 dòng) | Các agent **Claude Opus** viết; một agent điều phối giao việc, ghép và kiểm thử. |
| Ảnh concept cho mọi model, texture mặt tiền nhà và cửa hàng, mặt đường / vỉa hè / cỏ / mái, tranh trên 8 bảng quảng cáo, ảnh nền màn hình tiêu đề | **Qwen-Image-2.1-Turbo** chạy trên GPU Kaggle (2× T4) — `pipeline/kaggle/images/`. Chữ tiếng Việt trên bảng quảng cáo và biển hiệu do script viết lên sau (`pipeline/postprocess_images.py`), vì model sinh ra chữ vô nghĩa. |
| Ảnh → lưới 3D có texture | **Hunyuan3D-2.1** (hình khối) + **Hunyuan3D-Paint 2.0 turbo** (texture) trên GPU Kaggle — `pipeline/kaggle/shapes/`. |
| Sửa lưới, chỉnh màu, gắn xương, chuyển động, LOD | **Blender chạy không giao diện** qua `bpy` (`pipeline/blender/`). Phiên làm việc này không có Blender MCP, nên mọi thao tác Blender được viết thành script thay vì điều khiển qua MCP. |
| Nhạc (nhạc menu, nhạc truy đuổi, 5 kênh radio) | **ACE-Step 1.5** trên GPU Kaggle — `pipeline/kaggle/music/`, cắt vòng lặp bằng `pipeline/music/ai_loops.py`. |
| Hiệu ứng âm thanh (35) | Tổng hợp DSP bằng numpy — `pipeline/sfx/`. |
| VFX | Mã TSL / three.js trong `game/src/fx/`. |

**30 / 33 model 3D** trong game đi trọn chuỗi ảnh AI → 3D AI → Blender: cả 7 nhân vật, cả 6 xe, 14 đạo cụ và 3 khẩu súng.
Ba đạo cụ còn lại (cục nóng điều hoà, bồn cây, đèn tín hiệu) dùng bản dựng bằng script Blender vì lưới AI của chúng
không đạt; cả 7 bản nhạc là của ACE-Step 1.5. Danh sách chính xác từng file, cách tạo ra nó và lý do loại từng kết quả AI
nằm ở [`docs/ASSETS.md`](docs/ASSETS.md) (sinh tự động từ `game/assets`).

**Giấy phép của các model sinh asset.** Qwen-Image-2.1 phát hành theo *Qwen Research License* (phi thương mại);
Hunyuan3D theo *Tencent Hunyuan Community License* (có điều khoản hạn chế về mục đích và vùng lãnh thổ). Hãy xem game
này là bản trình diễn / nghiên cứu và đọc kỹ hai giấy phép đó trước khi nghĩ đến phát hành thương mại. Mã ACE-Step 1.5
và three.js dùng giấy phép MIT.

## Cấu trúc

- `game/` — trò chơi: `index.html`, `src/` (mã nguồn), `vendor/three/`, `assets/` (model, âm thanh, ảnh, `manifest.json`).
- `docs/` — `DESIGN.md` (thế giới, quy ước), `ARCHITECTURE.md` (engine), `GAMEPLAY.md` (số liệu, giao kèo giữa các module),
  `ASSETS.md` (nguồn gốc asset).
- `tools/` — máy chủ tĩnh, kiểm thử headless (`smoke.mjs`, `accept.mjs`), chụp ảnh (`shot.mjs`), đo (`perf.mjs`, `budget.mjs`),
  danh sách xuất bản.
- `pipeline/` — dây chuyền tạo asset, xem [`pipeline/README.md`](pipeline/README.md):
  - `kaggle/` — prompt (`prompts.json`) và các stage chạy trên GPU Kaggle: `images` (Qwen-Image), `shapes` (Hunyuan3D),
    `music` (ACE-Step), `relay`; `run.py` đẩy / kiểm tra / tải kết quả.
  - `blender/` — `import_ai.py` (lưới AI → GLB dùng được trong game), `lattice_bl.py` (khung xương, 10 chuyển động, LOD),
    các script dựng bản thay thế bằng tay, `build_ads.py`.
  - `postprocess_images.py` (ảnh → texture lặp), `build_manifest.py` (chép asset vào `game/assets`, ghi `manifest.json`),
    `provenance.py` (ghi `docs/ASSETS.md`), `preview/` (bảng xem trước model, clip, texture).

Model 3D nằm trong `game/assets/models/*.glb.json` — mỗi file là `{"glb": "<base64>"}`. Trang xuất bản game chỉ phục vụ
văn bản, ảnh, âm thanh và script, không phục vụ `.glb`, nên GLB được bọc trong JSON; `build_manifest.py` làm việc đó.

## Kiểm thử

```
node tools/smoke.mjs                     # mọi kịch bản, cả WebGPU và WebGL2 (Chromium không giao diện)
node tools/smoke.mjs 20-combat --backend webgpu
node tools/accept.mjs playthrough        # chơi thử xuyên suốt các hệ thống
node tools/accept.mjs round3             # sợi dệt theo ĐỘ LỆCH, đường may, điểm phong cách
node tools/shot.mjs street@21 --quality high
node tools/perf.mjs low,high --backend webgl2 --tree <thư mục chứa bản khác>   # so hai bản; chạy một mình trên máy rảnh
```

Lần chạy cuối trên bản cập nhật này (Chromium không giao diện, đồ hoạ phần mềm, 4 trình duyệt chạy song song):
**56 / 56 lượt qua** (28 kịch bản × 2 backend). Bài chơi thử `accept.mjs playthrough` và bài kiểm tra chéo
`accept.mjs round3` qua trên cả hai backend.

- **Bản lưu cũ.** Một bản lưu do bản trước ghi (tiền, hai nhiệm vụ đã xong, súng, mảnh dữ liệu, chỗ đứng, máu, giáp)
  nạp vào bản này rồi ghi ra lại y nguyên.
- **`20-trace` (truy đuổi)**, kịch bản chỉ qua 12 / 18 lượt ở bản trước: chạy lặp 14 lượt (8 WebGL2, 6 WebGPU), qua cả 14.
  Agent viết phần truy đuổi tự thử trên 80 hạt giống ngẫu nhiên và báo phép kiểm “xe tuần tra bám kịp” trượt 2 lần;
  14 lượt chạy lặp nói trên không gặp lần nào.
- **`20-combat` (bắn súng)**: chạy lặp trượt 1 / 12 lượt. Nhật ký sự kiện của lượt đó cho thấy một xe ga đỗ cách xe mục
  tiêu 5 m bị vụ nổ phá, văng đi rồi tự nổ cạnh người đứng xa: phản ứng dây chuyền, tức là game chạy đúng, còn phép kiểm
  thì đòi “đúng một vụ nổ”. Dọn xe trong bán kính 60 m chưa đủ (trượt 1 / 16 lượt: một xe ga khác chạy tới sau khi
  cảnh đã dựng), nên phần dựng cảnh của kịch bản nay cho đường phố vắng trong lúc thử vụ nổ, như phần kế tiếp của chính
  nó vẫn làm. Sau đó **40 / 40 lượt qua** (30 WebGL2, 10 WebGPU), lượt nào cũng đúng một xe bị phá. Chỉ phần dựng cảnh
  đổi; các phép kiểm giữ nguyên.
- **Buổi diễn tập đường phố lúc tải** (game cho xe và người chạy thử sau màn hình tải để trình duyệt biên dịch sẵn):
  một ván mới theo kịch bản cho kết quả giống hệt nhau khi để nguyên, cắt ngắn, hay bỏ hẳn buổi diễn tập.
- **HUD khi vào ván mới lần hai, lần ba:** không còn sót gì của ván trước (đồng hồ, vạch ĐỘ LỆCH, dòng trạng thái).
- **Ảnh:** 53 ảnh ở bốn mức chất lượng trên hai backend đã được xem, phần lớn đặt cạnh ảnh cùng góc của bản trước;
  không ảnh nào vỡ hình hay sai HUD. Một điểm kém bản trước lộ ra ở bước này: mặt hồ và cảng ban ngày tối và xám (sáng
  bằng 0,67–0,75 lần bầu trời phía trên đường chân trời; bản trước 1,05–1,22). Hàm shader mặt nước được sửa thêm bảy
  dòng: nay là 0,92–1,01 ở mức cao và 0,93–1,00 ở mức thấp; ảnh lúc 18 giờ, 19 giờ, ban đêm và trong mưa không đổi một
  điểm ảnh ở vùng nước; thời gian vẽ một khung hình ở năm cảnh có nước không đổi (0,87–1,07 lần, trong khoảng nhiễu đo).
- **Sau lần sửa mặt nước** (thay đổi duy nhất trong mã game sau bộ kiểm thử trên) đã chạy lại bài chơi thử, bài kiểm
  tra chéo và 12 kịch bản dựng hình, tải, nhiệm vụ trên cả hai backend: cả 28 lượt qua (lượt “tự hạ chất
  lượng” trên WebGPU bị giới hạn 40 phút của hàng đợi cắt khi phải chia CPU với các lượt khác; chạy riêng thì qua sau 14 phút).
- **Hiệu năng:** bảng ở phần “Bản cập nhật” là số của agent engine (ba vòng đo). Một vòng đo riêng của agent điều phối trên
  máy rảnh cho cùng kết quả: thời gian luồng chính giảm 39–46 %, rác bộ nhớ giảm 63–70 %, bộ nhớ JS giảm 54–58 %.

## Những điều chưa được kiểm chứng

- Game mới chỉ chạy trong Chromium không giao diện với **đồ hoạ phần mềm** (không có GPU thật): tốc độ khung hình thực
  tế, và WebGPU trên card đồ hoạ thật, chưa ai đo. Điều này gồm cả cái giá của hình ảnh mới ở mức cao (mỗi điểm ảnh đắt
  hơn 1,03–1,54 lần tuỳ cảnh): trên GPU thật nó nặng nhẹ thế nào là chưa biết. Thang tự hạ chất lượng 17 nấc mới qua
  kiểm thử bằng tải giả.
- Trên WebGPU, chưa xác nhận được rằng mức thấp sau khi game tự hạ từ mức cao rẻ ngang với mức thấp chọn từ đầu (trên
  WebGL2 thì đã đo: ngang nhau).
- Cảm giác lái, camera và độ khó mới qua bot, chưa qua người chơi. Bot thắng nhiệm vụ 4 ngay lần đầu 1 / 8 lượt và trong
  bốn lần thử 7 / 8 lượt; nhiệm vụ 6 lần đầu 10 / 16, trong ba lần thử 16 / 16. Chưa thử tay cầm thật.
- Chưa có người nào **nghe** nhạc và hiệu ứng âm thanh, kể cả các tiếng mới của bản này; chúng chỉ được kiểm bằng số đo
  (độ to, phổ, điểm nối vòng lặp).
- Cân bằng (sát thương, tiền thưởng, độ gắt của truy đuổi) mới qua kiểm thử tự động.
- Tuỳ chọn “Giảm chớp sáng” bật sẵn và được kiểm bằng cách đếm tham số hiệu ứng, không phải đo điểm ảnh trên màn hình.
- Hai việc đã định mà chưa làm: làm mờ dần bóng đổ ở rìa vùng đổ bóng (kèm bóng tròn rẻ tiền dưới chân người và gầm
  xe ở nơi không có bóng đổ), và dời lần dọn rác lớn sau khi tải vào sau màn hình tải.

## Khiếm khuyết đã biết của asset do AI sinh

- Xe do AI sinh cao hơn hộp va chạm của chúng khoảng 19–27 % (hộp va chạm giữ kích thước bản dựng tay; Blender đã ép
  bề ngang và phần thân trên về gần hộp, ép nữa thì méo hình).
- Bảy nhân vật do bảy ảnh concept riêng sinh ra nên nét vẽ không hoàn toàn đồng nhất: tỉ lệ đầu to, chân ngắn kiểu
  hoạt hình, mỗi người một mức. Khung xương đặt khớp hông, gối theo đúng chỗ hai chân tách nhau trên từng lưới; riêng
  Thợ Dệt mặc áo choàng che mất chỗ đó nên vị trí hông là ước lượng. Khi ngồi lái xe, phần lưới giữa hai đùi (ông cụ,
  Thợ Dệt) bị kéo giãn lộ mảng màu lạ.
- Vài lưới còn lỗi nhỏ, ví dụ vết lõm trên thân xe van. Khối trắng thừa phía sau tấm quảng cáo của trạm xe buýt
  đã được cắt bỏ trong Blender (853 mặt), mép tấm quảng cáo nhìn từ phía sau vì thế hơi lởm chởm.
- Kích thước một số đạo cụ AI khác bản dựng tay (xe hàng rong, trạm xe buýt, bồn nước hẹp hơn) trong khi hộp va chạm
  của game vẫn theo bản dựng tay. Hai cây đã được chỉnh trong Blender cho khớp (thân thon lại theo vòng va chạm, tán
  nới rộng, bỏ ụ cỏ dưới gốc cây dừa), nên hình dáng của chúng không còn nguyên như AI sinh ra.
- Model ảnh viết chữ thành nét nguệch ngoạc vô nghĩa: chữ trên bảng quảng cáo, biển cửa hàng `tex_shopfront_4` và ba
  biển hiệu cùng biển số xe trong ảnh nền màn hình tiêu đề đã được script viết lại; các texture cửa hàng và mặt tiền khác vẫn còn biển chữ giả.
