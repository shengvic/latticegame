#!/bin/bash
# Review sheets for imported AI models: one turnaround strip per model, stacked a few per sheet.
# Usage: preview/review.sh <root with people|vehicles|props> <out dir> [id ...]      (run from pipeline/)
# Writes <out>/sheet_NN.png (turnarounds, 4 models per sheet) and <out>/<id>_clips.png for characters named with "+clips".
set -u
root=$1; out=$2; shift 2
mkdir -p "$out/one"
ids=("$@")
if [ ${#ids[@]} -eq 0 ]; then
  for f in "$root"/people/*.glb "$root"/vehicles/*.glb "$root"/props/*.glb; do
    [ -e "$f" ] || continue
    case "$f" in *_lod1.glb) continue;; esac
    ids+=("$(basename "${f%.glb}")")
  done
fi
for id in "${ids[@]}"; do
  clips=0; case "$id" in *+clips) clips=1; id=${id%+clips};; esac
  f=$(ls "$root"/*/"$id".glb 2>/dev/null | head -n 1)
  [ -n "$f" ] || { echo "$id: no model"; continue; }
  timeout 300 node preview/preview.mjs model "$f" "$out/one/$id.png" | cut -c1-160 | sed "s/^/$id /"
  [ $clips = 1 ] && timeout 300 node preview/preview.mjs clips "$f" "$out/${id}_clips.png" > /dev/null
done
.venv-audio/bin/python - "$out" <<'EOF'
import glob, os, sys
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
files = sorted(glob.glob(f"{out}/one/*.png"))
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 26)
for k in range(0, len(files), 4):
    part = [Image.open(f).convert("RGB") for f in files[k:k + 4]]
    w = max(i.width for i in part)
    sheet = Image.new("RGB", (w, sum(i.height for i in part)), (40, 44, 52))
    y = 0
    for f, im in zip(files[k:k + 4], part):
        sheet.paste(im, (0, y))
        ImageDraw.Draw(sheet).text((14, y + 10), os.path.basename(f)[:-4], font=font, fill=(255, 255, 255), stroke_width=3, stroke_fill=(0, 0, 0))
        y += im.height
    name = f"{out}/sheet_{k // 4 + 1:02d}.jpg"
    sheet.save(name, quality=88)
    print(name, [os.path.basename(f)[:-4] for f in files[k:k + 4]])
EOF
