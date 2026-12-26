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
| 1–4, R | đổi vũ khí, nạp đạn |
| Q, C | Lướt Nhiễu (dash), Ép Xung (làm chậm thời gian) |
| M, T, H, L, V, B | bản đồ, radio, còi, đèn, đổi camera, nhìn sau |
| Esc / P | tạm dừng, thiết lập (ngôn ngữ Việt / Anh, chất lượng đồ hoạ, bộ dựng hình, giảm chớp sáng) |

Nội dung: 6 nhiệm vụ cốt truyện (Đơn hàng cuối ngày → Bám đuôi → Đường may → Nhiễu sóng → Thợ Dệt → Tháp Thoi),
2 việc làm thêm (giao hàng nhanh, ca taxi), 6 loại xe, 3 loại súng và đánh tay không, 2 kỹ năng, 5 cấp ĐỘ LỆCH, chu kỳ
ngày đêm, thời tiết, 5 kênh radio. Game lưu trong `localStorage` của trình duyệt.

## Ai / công cụ nào làm phần nào

| Phần | Công cụ thực tế |
|---|---|
| Toàn bộ mã game (`game/src`, 109 file, khoảng 22 600 dòng) | Các agent **Claude Opus** viết; một agent điều phối giao việc, ghép và kiểm thử. |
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
- `tools/` — máy chủ tĩnh, kiểm thử headless (`smoke.mjs`, `accept.mjs`), chụp ảnh (`shot.mjs`), danh sách xuất bản.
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
node tools/shot.mjs street@21 --quality high
```

Lần chạy cuối trên bản asset cuối cùng (Chromium không giao diện, đồ hoạ phần mềm, 4 trình duyệt chạy song song):
**46 / 48 lượt qua** (24 kịch bản × 2 backend); bài chơi thử `accept.mjs playthrough` qua trên cả hai backend.

- `20-combat` trượt 1 lượt trên WebGPU, chạy lại qua 4 / 4. Lượt trượt đếm được hai vụ nổ thay vì một; nhiều khả năng
  một xe trong luồng giao thông phía sau xe mục tiêu trúng đạn lạc rồi nổ theo (người đứng cách xe mục tiêu 14 m bị
  thương, điều vụ nổ đầu không gây ra được). Kịch bản không dọn giao thông quanh chỗ bắn.
- `20-trace` (truy đuổi) **không ổn định**: tính cả các lần chạy lại là 12 / 18 lượt qua (WebGL2 6 / 11, WebGPU 6 / 7).
  Game lấy hạt giống ngẫu nhiên theo đồng hồ nên mỗi lần lực lượng truy đuổi xuất hiện một kiểu; các lượt trượt rơi vào
  bốn phép kiểm khác nhau: xe thử tự lái cán phải Thợ Dệt làm ĐỘ LỆCH lên vạch 5 (3 lần), lực lượng cấp 2 không áp sát
  trong 34 giây, xe tuần tra không bám kịp, đồng hồ xoá vết. Chưa xác định được là ngưỡng của kịch bản quá chặt hay
  hành vi truy đuổi thật sự thất thường. Trước lần đổi model nhân vật cuối cùng, kịch bản này qua 8 / 8 lượt; mô phỏng
  chỉ đọc từ model nhân vật đúng một thứ là vị trí đầu nòng súng của người đang hiển thị, nên nhiều khả năng chênh lệch
  đó là do ngẫu nhiên chứ không do model, nhưng điều này chưa được chứng minh bằng thử nghiệm đối chứng.

## Những điều chưa được kiểm chứng

- Game mới chỉ chạy trong Chromium không giao diện với **đồ hoạ phần mềm** (không có GPU thật): tốc độ khung hình thực
  tế, và WebGPU trên card đồ hoạ thật, chưa ai đo.
- Chưa có người nào **nghe** nhạc và hiệu ứng âm thanh; chúng chỉ được kiểm bằng số đo (độ to, phổ, điểm nối vòng lặp).
- Cân bằng độ khó (sát thương, tiền thưởng, độ gắt của truy đuổi) mới qua kiểm thử tự động, chưa qua người chơi.
- Tuỳ chọn “Giảm chớp sáng” bật sẵn và được kiểm bằng cách đếm tham số hiệu ứng, không phải đo điểm ảnh trên màn hình.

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
