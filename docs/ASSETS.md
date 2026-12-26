# LATTICE — nguồn gốc từng asset

Bảng này do `pipeline/provenance.py` sinh ra từ đúng những gì đang nằm trong `game/assets` (không gõ tay từng dòng). Cột “Cách làm” ghi công cụ đã thực sự tạo ra file đó.

## Model 3D

| Asset | Loại | Cách làm | Dung lượng |
|---|---|---|---|
| `char_guard` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.3 MB |
| `char_ped_elder` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.3 MB |
| `char_ped_office` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.3 MB |
| `char_ped_student` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.4 MB |
| `char_ped_vendor` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.3 MB |
| `char_player` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.4 MB |
| `char_weaver` | Nhân vật | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, LOD | 1.3 MB |
| `prop_ac` | Đạo cụ | Blender (dựng tay bằng script): điêu khắc SDF, trải UV, sơn texture, LOD — chưa qua model AI | 16 KB |
| `prop_bench` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 99 KB |
| `prop_bin` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 57 KB |
| `prop_booth` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 129 KB |
| `prop_busstop` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 141 KB |
| `prop_cone` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 24 KB |
| `prop_crate` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 27 KB |
| `prop_hydrant` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 95 KB |
| `prop_lamp` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 51 KB |
| `prop_planter` | Đạo cụ | Blender (dựng tay bằng script): điêu khắc SDF, trải UV, sơn texture, LOD — chưa qua model AI | 55 KB |
| `prop_pole` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 170 KB |
| `prop_stall` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 280 KB |
| `prop_trafficlight` | Đạo cụ | Blender (dựng tay bằng script): điêu khắc SDF, trải UV, sơn texture, LOD — chưa qua model AI | 54 KB |
| `prop_tree_a` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 365 KB |
| `prop_tree_palm` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 91 KB |
| `prop_vending` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 65 KB |
| `prop_watertank` | Đạo cụ | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, LOD | 97 KB |
| `veh_hatch` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 751 KB |
| `veh_patrol` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 655 KB |
| `veh_scooter` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 770 KB |
| `veh_sport` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 870 KB |
| `veh_taxi` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 595 KB |
| `veh_van` | Xe | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, LOD | 860 KB |
| `wpn_pistol` | Vũ khí | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, tìm báng cầm và đầu nòng, LOD | 52 KB |
| `wpn_shotgun` | Vũ khí | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, tìm báng cầm và đầu nòng, LOD | 45 KB |
| `wpn_smg` | Vũ khí | ảnh concept Qwen-Image-2.1-Turbo → Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture) → Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, tìm báng cầm và đầu nòng, LOD | 48 KB |

**30 / 33 model** đi trọn chuỗi ảnh AI → 3D AI → Blender; 3 model còn lại là bản dựng bằng script Blender.

Đã sinh bằng AI nhưng **không dùng** (bản trong game là bản dựng tay hoặc không có):

- `prop_ac`: lưới quạt bị nhoè thành mảng đen; cục nóng dựng tay sạch hơn
- `prop_market`: sạp chợ: game hiện không đặt đạo cụ này
- `prop_planter`: lá cây ra thành các mảnh rời, hộp bồn bị sụp khi giảm lưới
- `prop_trafficlight`: cả ba đèn đều được vẽ sẵn ở trạng thái sáng và có thêm một mặt đèn phụ, trong khi game tự bật từng đèn
- `tex_facade_apart_3`: model vẽ một toà nhà nhỏ giữa khung hình trống, phần tường chỉ rộng 100 px nên quá mờ
- `tex_shopfront_5`: là mặt tiền cả một toà văn phòng ba tầng, sai tỉ lệ khi đặt làm tầng trệt
- `tex_shopfront_6`: là bến bốc hàng của nhà kho, lạc lõng giữa dãy cửa hàng

## Texture và ảnh

| Asset | Dùng cho | Cách làm | Kích thước thật |
|---|---|---|---|
| `tex_billboard_1` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_2` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_3` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_4` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_5` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_6` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_7` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_billboard_8` | Bảng quảng cáo | Qwen-Image-2.1-Turbo → tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm | 12 × 6 m |
| `tex_facade_apart_1` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 14.08 × 6.2 m |
| `tex_facade_apart_2` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 10.79 × 6.2 m |
| `tex_facade_glass_1` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 6.68 × 7.8 m |
| `tex_facade_glass_2` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 7.28 × 7.8 m |
| `tex_facade_glass_3` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 4.82 × 3.9 m |
| `tex_facade_old_1` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 7.87 × 7.6 m |
| `tex_facade_old_2` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 9.57 × 11.4 m |
| `tex_facade_tube_1` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 4.95 × 6.8 m |
| `tex_facade_tube_2` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 5.62 × 6.8 m |
| `tex_facade_tube_3` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 5.77 × 6.8 m |
| `tex_facade_tube_4` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 6.84 × 6.8 m |
| `tex_facade_tube_5` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 5.33 × 6.8 m |
| `tex_facade_tube_6` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 5.77 × 6.8 m |
| `tex_facade_warehouse_1` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 12.0 × 9.0 m |
| `tex_facade_warehouse_2` | Mặt tiền nhà | Qwen-Image-2.1-Turbo → cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow) | 10.67 × 4.5 m |
| `tex_park_ground` | Mặt đất / mái | Qwen-Image-2.1-Turbo → cắt theo chu kỳ hoa văn, cân sáng, trộn nửa bước cho liền mép (numpy + Pillow) | 5 × 5 m |
| `tex_road_asphalt` | Mặt đất / mái | Qwen-Image-2.1-Turbo → cắt theo chu kỳ hoa văn, cân sáng, trộn nửa bước cho liền mép (numpy + Pillow) | 6 × 6 m |
| `tex_roof` | Mặt đất / mái | Qwen-Image-2.1-Turbo → cắt theo chu kỳ hoa văn, cân sáng, trộn nửa bước cho liền mép (numpy + Pillow) | 8 × 8 m |
| `tex_shopfront_1` | Mặt tiền cửa hàng | Qwen-Image-2.1-Turbo → cắt nền quanh cửa hàng, cắt mép còn ám màu nền và dải lòng đường; chữ trên biển (model sinh ra chữ vô nghĩa) được sơn lại và viết bằng Pillow nếu có | 7.93 × 4 m |
| `tex_shopfront_2` | Mặt tiền cửa hàng | Qwen-Image-2.1-Turbo → cắt nền quanh cửa hàng, cắt mép còn ám màu nền và dải lòng đường; chữ trên biển (model sinh ra chữ vô nghĩa) được sơn lại và viết bằng Pillow nếu có | 8.14 × 4 m |
| `tex_shopfront_3` | Mặt tiền cửa hàng | Qwen-Image-2.1-Turbo → cắt nền quanh cửa hàng, cắt mép còn ám màu nền và dải lòng đường; chữ trên biển (model sinh ra chữ vô nghĩa) được sơn lại và viết bằng Pillow nếu có | 8.78 × 4 m |
| `tex_shopfront_4` | Mặt tiền cửa hàng | Qwen-Image-2.1-Turbo → cắt nền quanh cửa hàng, cắt mép còn ám màu nền và dải lòng đường; chữ trên biển (model sinh ra chữ vô nghĩa) được sơn lại và viết bằng Pillow nếu có | 7.54 × 4 m |
| `tex_sidewalk` | Mặt đất / mái | Qwen-Image-2.1-Turbo → cắt theo chu kỳ hoa văn, cân sáng, trộn nửa bước cho liền mép (numpy + Pillow) | 4 × 4 m |
| `ui_keyart` | Ảnh nền màn hình tiêu đề | Qwen-Image-2.1-Turbo → lật ngang cho hợp bố cục menu, viết lại chữ trên ba biển hiệu và biển số xe theo đúng phối cảnh (Pillow), đổi cỡ | — |

**32 / 32** texture/ảnh do Qwen-Image-2.1-Turbo sinh. Kính, nước, bầu trời, vạch kẻ đường, biển hiệu neon… là shader thủ tục viết trong mã game (TSL), không phải file ảnh.

## Nhạc

| Bản | Tên | Thể loại | Cách làm |
|---|---|---|---|
| `music_chase` | Độ Lệch | pursuit | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `music_menu` | Khung Cửi | theme | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `radio_1` | Đêm Hải Đăng | synthwave | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `radio_2` | Cà Phê Sữa Đá | lo-fi | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `radio_3` | Bay Phố | vina-house | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `radio_4` | Chỉ Rối | drum & bass | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |
| `radio_5` | Mặt Hồ | ambient | ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng |

**7 / 7** bản nhạc do ACE-Step 1.5 sinh.

## Hiệu ứng âm thanh

35 hiệu ứng (`assets/audio/sfx/`), tất cả tổng hợp bằng DSP trong `pipeline/sfx/` (numpy): không dùng mẫu thu âm và không dùng model AI.

## Hiệu ứng hình ảnh (VFX)

Toàn bộ là mã trong `game/src/fx/` (hạt, tia đạn, vết lốp, hologram, mưa, hậu kỳ): không có file asset.
