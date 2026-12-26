# Dây chuyền asset của LATTICE

Mọi thứ trong `game/assets/` đều do các script ở đây tạo ra. Kết quả trung gian nằm trong `pipeline/work/`
(không đưa vào git); `build_manifest.py` chép bản cuối vào game và ghi `game/assets/manifest.json`.

```
prompts.json ──► [1] Qwen-Image-2.1 ──► ảnh PNG ──┬─► [2] Hunyuan3D ──► lưới + texture ──► [3] Blender ──► GLB
   (Kaggle GPU)                                   │        (Kaggle GPU)                      (import_ai.py)
                                                  └─► postprocess_images.py ──► texture lặp, billboard, key art
tracks.json ───► [4] ACE-Step 1.5 ──► FLAC ──► music/ai_loops.py ──► MP3 lặp liền mạch
   (Kaggle GPU)
sfx/synth_sfx.py ──► 35 hiệu ứng âm thanh (tổng hợp DSP, không dùng model)
blender/build_*.py ──► bộ model dựng tay (dự phòng, và là thước đo kích thước cho model AI)
```

## Các bước chạy trên GPU (Kaggle)

Máy này không có GPU, nên các model AI chạy trong kernel riêng tư trên Kaggle (2 × Tesla T4). `kaggle/run.py`
đóng gói một "stage" thành kernel, đẩy lên, đọc log và tải kết quả về (mỗi stage tự trả kết quả bằng một dataset riêng tư).

| Stage | Model | Ghi chú đo được trên 2 × T4 |
|---|---|---|
| `kaggle/images` | `Qwen/Qwen-Image-2.1-Turbo` (8 bước, CFG 1) | text encoder bf16 chia hai GPU; transformer **fp16** chia hai GPU, khoảng 36 giây một ảnh (bf16 chậm gấp 10 lần vì T4 không có bf16 nhanh); VAE ở GPU thứ hai |
| `kaggle/shapes` | Hunyuan3D shape 2.1 + paint 2.0 turbo (repo `Tencent-Hunyuan/Hunyuan3D-2`) | cần `transformers` 4.57 và `diffusers` 0.32 (bản mới đổi tên lớp Dinov2 và chặn pipeline tùy biến), nên stage tự dựng môi trường riêng với phiên bản ghim |
| `kaggle/music` | ACE-Step 1.5 (`acestep-v15-turbo` + LM 1.7B) | một T4, khoảng 2 phút cho hai phiên bản của một bài |
| `kaggle/relay` | — | kernel CPU: lấy lại file từ kernel khác khi bước trả kết quả lỗi |

```
cd pipeline && . .venv-kaggle/bin/activate
python kaggle/run.py push images --gpu t4 --set ONLY=char,veh --set 'VARIANTS={"char":2,"veh":2}' \
       --set REPO=Qwen/Qwen-Image-2.1-Turbo --set DATASET=lattice-images --set BUDGET=1.0 --set DTYPE=fp16 --set 'SCALE={}'
python kaggle/run.py status images
python kaggle/run.py datasets lattice-images                         # dataset kết quả mới nhất (có log.txt bên trong)
python kaggle/run.py fetch <tên dataset> work/kaggle/images
```

Giới hạn đã gặp: tối đa 2 kernel GPU cùng lúc; kernel không được cập nhật dataset có sẵn (mỗi lần trả kết quả tạo một
dataset mới tên `<slug>-<giờ phút giây>`); API giới hạn tần suất gọi (lỗi 429, chờ vài giây rồi gọi lại), riêng API đọc
log của kernel gần như luôn trả 429, nên mỗi stage tự ghi `log.txt` vào dataset kết quả; T4 có 15 GB nên bước giải mã
VAE của ảnh lớn đi theo bậc thang: GPU → GPU chia ô → CPU (`kaggle/images/images.py`).

Các lần chạy đã dùng cho bản game hiện tại (thư mục trong `work/kaggle/`): `images_r4` (ảnh concept nhân vật, xe),
`images_tex` (mặt tiền), `images_b1` (đạo cụ, vũ khí, mặt đất, billboard, cửa hàng, key art), `shapes_r3`, `shapes_r4`
(nhân vật, xe), `shapes_p1` (đạo cụ, vũ khí), `music`.

## Các bước chạy tại chỗ

| Script | Việc |
|---|---|
| `postprocess_images.py <thư mục ảnh> [id ...]` | mặt tiền: cắt lề trắng, giữ đúng số tầng nguyên, khử chênh sáng, làm khớp mép để lặp; cửa hàng: cắt bỏ nền (màu bất kỳ) quanh mặt tiền, cắt thêm vài cột điểm ảnh còn ám màu nền ở hai mép và dải lòng đường dưới vỉa hè (nếu để lại sẽ thành sọc tím và vệt đường dán lên tường), và sơn lại rồi viết chữ tiếng Việt lên biển hiệu nếu mục trong `prompts.json` có `signs` (model sinh ra chữ vô nghĩa); mặt đất: cắt theo chu kỳ hoa văn rồi trộn nửa bước cho liền mạch, `mean` / `contrast` để đưa màu trung bình về màu mong muốn và tăng chi tiết (thảm cỏ AI ra màu xanh neon phẳng); billboard: đặt tên thương hiệu và khẩu hiệu tiếng Việt (ảnh AI không có chữ); key art: `mirror` để lật ngang cho hợp bố cục menu, `quads` để viết lại chữ trên các biển nhìn nghiêng (tô lại bảng theo ánh sáng cũ, vẽ chữ phẳng rồi bẻ theo phối cảnh bốn góc) |
| `blender/import_ai.py <thư mục lưới> work/ai [id ...] [--yaw=<độ>] [--tex=<px>]` | Blender không giao diện (`bpy`): hàn đỉnh, bỏ mảnh vụn, xoay về trục của game, co giãn theo model dựng tay, giảm lưới, chỉnh texture, LOD. Nhân vật: dựng 18 xương từ mốc tự dò, tính trọng số, 10 chuyển động; khớp chân đo trên bề mặt lưới (không theo đỉnh, vì lưới đã giảm có đỉnh thưa): háng là chỗ khe giữa hai chân khép lại, nếu khe khép đột ngột thì đó là gấu áo choàng và háng được ước lượng; bàn tay buông cạnh hông bị loại khỏi phép đo; mắt cá lấy theo ống chân chứ không theo bàn chân; bảng `CROTCH` để ghi đè khi cần. Xe: ép bề ngang và phần thân phía trên bánh về gần kích thước hộp va chạm của game, tìm bánh, thay bằng bánh quay được, tạo mặt nạ sơn và điểm đặt đèn. Đạo cụ: bảng `FRONT_WIDE` (mặt trước là cạnh dài), `MATCH_HEIGHT` (co giãn theo chiều cao bản chuẩn thay vì cạnh lớn nhất), `ROOTED` (đặt gốc toạ độ tại chân trụ: đèn, cột, cây), `DEFAULT_YAW` (model sinh ra quay ngược), `TREE` (cây: hệ số làm thon thân, tỉ lệ nới tán, cắt ụ đất dưới gốc; bản LOD của cây giữ nguyên thân), `REPAIR` (sửa riêng từng lưới: trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, chọn mặt theo màu texture trong một hộp giới hạn), bản LOD được kéo về đúng kích thước model gần, và đo vị trí bóng đèn đường ghi vào `prop_lamp_anchors.json`. Vũ khí: báng cầm về gốc toạ độ, đo đầu nòng |
| `music/ai_loops.py <thư mục FLAC> work/music_ai` | dò nhịp, chọn đoạn dài bội số 4 ô nhịp có đầu và cuối giống nhau nhất, nối chéo thành vòng lặp, cân âm lượng, nén MP3 128 kbit/s; chọn bản tốt hơn trong hai bản bằng số đo (không ai nghe thử) |
| `blender/build_people.py`, `build_vehicles.py`, `build_props.py`, `build_ads.py` | bộ model dựng tay bằng SDF trong Blender: điêu khắc, UV, sơn, xương, chuyển động, LOD |
| `sfx/synth_sfx.py`, `music/render.py` | hiệu ứng âm thanh và bộ nhạc dự phòng, tổng hợp DSP |
| `build_manifest.py` | chép vào `game/assets`, ghi manifest. `ai_models.json` quyết định: `use` = model lấy từ `work/ai/` (còn lại là model dựng tay), `skip_textures` = texture AI không dùng, `rejected` = lý do loại (in vào `docs/ASSETS.md`). Model được ghi thành `<id>.glb.json` = `{"glb": "<base64>"}` (trang hiển thị artifact không phục vụ `.glb`), texture của model nằm riêng trong `models/tex/`; tệp cũ không còn được manifest nhắc tới sẽ bị xoá. Tuỳ chọn: `--no-ai-models`, `--no-ai-textures`, `--skip-tex=<tiền tố>`, `--dsp-music`, `--plain-glb` (ghi `.glb` thường), `--embed-textures`, `--dry`; biến môi trường `LATTICE_ASSETS` (ghi vào thư mục khác để dựng thử), `LATTICE_AI_DIR` (lấy model AI từ thư mục khác thay cho `work/ai`, để thử model vừa dựng lại), `LATTICE_AI_USE` |
| `provenance.py` | ghi `docs/ASSETS.md` từ đúng những gì đang nằm trong `game/assets`: asset nào do model nào tạo, asset nào dựng tay |

## Giấy phép của model

- Qwen-Image-2.1: Qwen Research License (phi thương mại).
- Hunyuan3D: Tencent Hunyuan Community License (có giới hạn vùng và mục đích sử dụng).
- ACE-Step 1.5: mã nguồn MIT.

Ảnh, lưới và nhạc sinh ra chỉ nên dùng cho mục đích thử nghiệm, phi thương mại, trừ khi đã kiểm tra lại giấy phép.
