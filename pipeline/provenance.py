"""Write docs/ASSETS.md: every asset the game ships and how it was made, read from what is actually in game/assets.

Usage: python3 pipeline/provenance.py            (run after build_manifest.py)

Nothing here is typed in by hand per asset: a model counts as image-to-3D only if the manifest marks it so (it then
came from pipeline/work/ai, i.e. a Hunyuan3D mesh finished by blender/import_ai.py), a texture counts as generated only
if postprocess_images.py listed it in work/manifest_extra.json, and music counts as ACE-Step only if the file in the
game is byte-identical to the one in work/music_ai.
"""
import hashlib
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, "pipeline", "work")
GAME = os.path.join(ROOT, "game")

QWEN = "Qwen-Image-2.1-Turbo"
HY = "Hunyuan3D-2.1 (hình khối) + Hunyuan3D-Paint 2.0 turbo (texture)"
BLENDER_AI = "Blender: hàn đỉnh, bỏ mảnh vụn, xoay về trục game, căn tỉ lệ, giảm lưới, chỉnh màu texture, {extra}LOD"
BLENDER_OWN = "Blender (dựng tay bằng script): điêu khắc SDF, trải UV, sơn texture, {extra}LOD"
# (label, steps of the hand-built model, steps Blender adds to a generated mesh)
KIND = {"char_": ("Nhân vật", "gắn 18 xương, 10 chuyển động, ", "dựng 18 xương từ mốc cơ thể tự dò (khớp chân đo trên bề mặt lưới), tính trọng số da, 10 chuyển động, "),
        "veh_": ("Xe", "tách bánh xe, mặt nạ sơn, ", "ép bề ngang và phần thân trên bánh về gần hộp va chạm, thay bánh quay được, mặt nạ sơn, đo vị trí đèn, "),
        "prop_": ("Đạo cụ", "", "căn theo chiều cao bản chuẩn, đặt gốc tại chân trụ (đèn, cột, cây), đo vị trí bóng đèn; hai cây được làm thon thân, nới tán, bỏ ụ cỏ dưới gốc; trạm xe buýt được cắt bỏ khối trắng thừa sau tấm quảng cáo, "),
        "wpn_": ("Vũ khí", "", "tìm báng cầm và đầu nòng, ")}
TEXTURE_HOW = (("billboard", "tranh minh hoạ không chữ → tên thương hiệu và khẩu hiệu tiếng Việt viết bằng Pillow, hạ sáng để không cháy khi phát sáng ban đêm"),
               ("shopfront", "cắt nền quanh cửa hàng, cắt mép còn ám màu nền và dải lòng đường; chữ trên biển (model sinh ra chữ vô nghĩa) được sơn lại và viết bằng Pillow nếu có"),
               ("facade", "cắt lề, giữ số tầng nguyên, dò nhịp gian, khử chênh sáng, làm liền mép để lặp (numpy + Pillow)"),
               ("ui_", "lật ngang cho hợp bố cục menu, viết lại chữ trên ba biển hiệu và biển số xe theo đúng phối cảnh (Pillow), đổi cỡ"),
               ("", "cắt theo chu kỳ hoa văn, cân sáng, trộn nửa bước cho liền mép (numpy + Pillow)"))

def digest(path):
    return hashlib.sha1(open(path, "rb").read()).hexdigest() if os.path.exists(path) else None


def size(url):
    p = os.path.join(GAME, url)
    return os.path.getsize(p) if os.path.exists(p) else 0


def kb(n):
    return f"{n / 1024:.0f} KB" if n < 1024 * 1024 else f"{n / 1048576:.1f} MB"


def meta_of(folder):
    """name -> row of a Kaggle run's meta.json (images) under work/kaggle/<folder>."""
    p = os.path.join(WORK, "kaggle", folder, "meta.json")
    if not os.path.exists(p):
        return {}
    rows = json.load(open(p)).get("images", [])
    return {r["name"]: r for r in rows}


def main():
    m = json.load(open(os.path.join(GAME, "assets", "manifest.json"), encoding="utf-8"))
    extra_p = os.path.join(WORK, "manifest_extra.json")
    extra = json.load(open(extra_p)) if os.path.exists(extra_p) else {"textures": {}, "images": {}}
    images = {}
    for folder in sorted(os.listdir(os.path.join(WORK, "kaggle"))) if os.path.isdir(os.path.join(WORK, "kaggle")) else []:
        images.update(meta_of(folder))
    out = ["# LATTICE — nguồn gốc từng asset", "",
           "Bảng này do `pipeline/provenance.py` sinh ra từ đúng những gì đang nằm trong `game/assets` "
           "(không gõ tay từng dòng). Cột “Cách làm” ghi công cụ đã thực sự tạo ra file đó.", ""]

    # ---- models
    ai, own = [], []
    out += ["## Model 3D", "", "| Asset | Loại | Cách làm | Dung lượng |", "|---|---|---|---|"]
    for mid, e in sorted(m["models"].items()):
        kind, extra_steps, ai_steps = next((v for k, v in KIND.items() if mid.startswith(k)), ("Khác", "", ""))
        total = size(e["url"]) + sum(size(l["url"]) for l in e.get("lods", [])) + (size(e["tintMask"]) if e.get("tintMask") else 0)
        if e.get("origin") == "image-to-3d":
            ai.append(mid)
            how = f"ảnh concept {QWEN} → {HY} → " + BLENDER_AI.format(extra=ai_steps)
        else:
            own.append(mid)
            how = BLENDER_OWN.format(extra=extra_steps) + " — chưa qua model AI"
        out.append(f"| `{mid}` | {kind} | {how} | {kb(total)} |")
    out += ["", f"**{len(ai)} / {len(m['models'])} model** đi trọn chuỗi ảnh AI → 3D AI → Blender; "
                f"{len(own)} model còn lại là bản dựng bằng script Blender.", ""]
    use_p = os.path.join(ROOT, "pipeline", "ai_models.json")
    rejected = json.load(open(use_p, encoding="utf-8")).get("rejected", {}) if os.path.exists(use_p) else {}
    if rejected:
        out += ["Đã sinh bằng AI nhưng **không dùng** (bản trong game là bản dựng tay hoặc không có):", ""]
        out += [f"- `{k}`: {v}" for k, v in sorted(rejected.items())] + [""]

    # ---- textures and images
    gen = set(extra.get("textures", {})) | set(extra.get("images", {}))
    out += ["## Texture và ảnh", "", "| Asset | Dùng cho | Cách làm | Kích thước thật |", "|---|---|---|---|"]
    n_ai = 0
    for tid, e in sorted({**m.get("textures", {}), **m.get("images", {})}.items()):
        use = ("Bảng quảng cáo" if "billboard" in tid else "Mặt tiền cửa hàng" if "shopfront" in tid else "Mặt tiền nhà" if "facade" in tid
               else "Biển hiệu" if "sign" in tid else "Ảnh nền màn hình tiêu đề" if tid.startswith("ui_") else "Mặt đất / mái")
        if tid in gen:
            n_ai += 1
            how = f"{QWEN} → " + next(v for k, v in TEXTURE_HOW if k in tid)
        else:
            how = "Vẽ bằng script Pillow (`pipeline/blender/build_ads.py`) — không dùng model AI"
        meters = e.get("meters")
        out.append(f"| `{tid}` | {use} | {how} | {f'{meters[0]} × {meters[1]} m' if meters else '—'} |")
    out += ["", f"**{n_ai} / {len(m.get('textures', {})) + len(m.get('images', {}))}** texture/ảnh do {QWEN} sinh. "
                "Kính, nước, bầu trời, vạch kẻ đường, biển hiệu neon… là shader thủ tục viết trong mã game (TSL), không phải file ảnh.", ""]

    # ---- audio
    out += ["## Nhạc", "", "| Bản | Tên | Thể loại | Cách làm |", "|---|---|---|---|"]
    n_ace = 0
    for mid, e in sorted(m["audio"]["music"].items()):
        game_file = os.path.join(GAME, e["url"])
        same = digest(game_file) is not None and digest(game_file) == digest(os.path.join(WORK, "music_ai", os.path.basename(e["url"])))
        n_ace += same
        how = "ACE-Step 1.5 (sinh trên GPU) → chọn bản, cắt thành vòng lặp liền mạch, chuẩn hoá âm lượng" if same else "Tổng hợp DSP (sequencer tự viết)"
        out.append(f"| `{mid}` | {e.get('title', '')} | {e.get('genre', '')} | {how} |")
    out += ["", f"**{n_ace} / {len(m['audio']['music'])}** bản nhạc do ACE-Step 1.5 sinh.", "",
            "## Hiệu ứng âm thanh", "",
            f"{len(m['audio']['sfx'])} hiệu ứng (`assets/audio/sfx/`), tất cả tổng hợp bằng DSP trong `pipeline/sfx/` (numpy): "
            "không dùng mẫu thu âm và không dùng model AI.", "",
            "## Hiệu ứng hình ảnh (VFX)", "",
            "Toàn bộ là mã trong `game/src/fx/` (hạt, tia đạn, vết lốp, hologram, mưa, hậu kỳ): không có file asset.", ""]
    path = os.path.join(ROOT, "docs", "ASSETS.md")
    open(path, "w", encoding="utf-8").write("\n".join(out))
    print(f"{path}: {len(ai)} AI models of {len(m['models'])}, {n_ai} generated textures, {n_ace} ACE-Step tracks of {len(m['audio']['music'])}")
    return dict(ai_models=ai, own_models=own, ai_textures=n_ai, ace=n_ace)


if __name__ == "__main__":
    main()
