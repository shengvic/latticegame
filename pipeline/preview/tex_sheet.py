"""Review sheets for the processed textures. Usage: python preview/tex_sheet.py [<work dir>] [<out dir>]
Every repeating tile is drawn 2 x 2 at its real proportions, so a seam or a wrong aspect shows; billboards and
pictures are drawn once. Writes <out>/sheet_NN.jpg (20 per sheet)."""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

work = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "work")
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(work, "tex_review")
os.makedirs(out, exist_ok=True)
ex = json.load(open(os.path.join(work, "manifest_extra.json")))
items = [(tid, e) for kind in ("textures", "images") for tid, e in sorted(ex.get(kind, {}).items())]
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 15)
CELL, COLS, ROWS = 384, 5, 4
for k in range(0, len(items), COLS * ROWS):
    part = items[k:k + COLS * ROWS]
    sheet = Image.new("RGB", (COLS * CELL, -(-len(part) // COLS) * (CELL + 22)), (30, 32, 38))
    for n, (tid, e) in enumerate(part):
        p = os.path.join(work, "tex", os.path.basename(e["url"]))
        x0, y0 = (n % COLS) * CELL, (n // COLS) * (CELL + 22)
        label = tid
        if os.path.exists(p):
            im = Image.open(p).convert("RGB")
            m = e.get("meters")
            if m and not tid.startswith(("tex_billboard", "ui_")):
                a = m[0] / m[1]                                  # one tile's width / height in the world
                tw, th = (CELL // 2, int(CELL / 2 / a)) if a >= 1 else (int(CELL / 2 * a), CELL // 2)
                t = im.resize((max(tw, 8), max(th, 8)), Image.LANCZOS)
                for i in range(2):
                    for j in range(2):
                        sheet.paste(t, (x0 + i * t.width, y0 + j * t.height))
                label += f"  {m[0]}x{m[1]} m"
            else:
                im.thumbnail((CELL - 4, CELL - 4), Image.LANCZOS)
                sheet.paste(im, (x0 + 2, y0 + 2))
            label += f"  {im.width}x{im.height}" if not m else ""
        else:
            label += "  MISSING"
        ImageDraw.Draw(sheet).text((x0 + 4, y0 + CELL + 2), label[:46], font=font, fill=(235, 235, 235))
    name = os.path.join(out, f"sheet_{k // (COLS * ROWS) + 1:02d}.jpg")
    sheet.save(name, quality=86)
    print(name, len(part))
