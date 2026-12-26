#!/usr/bin/env bash
# Packs the project for download (the cloud container it was built in does not last):
#   dist/lattice-source.zip   the game, docs, tools and the asset pipeline with its finished outputs
#   dist/lattice-ai-raw-images.zip, dist/lattice-ai-raw-meshes.zip
#                             what the AI models returned before Blender / post-processing (concept images, raw meshes)
# Left out: node_modules, Python environments, caches, test screenshots, the rendered copies of the Kaggle stages and the
# file with the Kaggle account name. The script stops if that name still appears anywhere in what it packed.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=$ROOT/dist
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$OUT" "$STAGE/lattice" "$STAGE/raw/lattice-ai-raw"
S=$STAGE/lattice

cp README.md package.json "$S/"
cp -a docs tools game "$S/"
mkdir -p "$S/pipeline/work/kaggle"
for f in README.md build_manifest.py postprocess_images.py provenance.py ai_models.json; do cp "pipeline/$f" "$S/pipeline/"; done
for d in blender kaggle music sfx preview; do cp -a "pipeline/$d" "$S/pipeline/"; done
for d in people vehicles props ai ads tex music_ai; do [ -d "pipeline/work/$d" ] && cp -a "pipeline/work/$d" "$S/pipeline/work/"; done
[ -f pipeline/work/manifest_extra.json ] && cp pipeline/work/manifest_extra.json "$S/pipeline/work/"
find "$S" -name __pycache__ -prune -exec rm -rf {} + ; find "$S" -name '*.pyc' -delete
rm -f "$S/pipeline/kaggle/.kg_user"; rm -rf "$S/pipeline/work/kaggle"

# raw AI outputs: only the fetched result folders (named with an underscore), never the rendered stage copies
for d in pipeline/work/kaggle/*_*; do
  [ -d "$d" ] || continue
  case "$(basename "$d")" in relay*|*-*) continue;; esac
  cp -a "$d" "$STAGE/raw/lattice-ai-raw/"
done
find "$STAGE/raw" \( -name 'kernel-metadata.json' -o -name 'dataset-metadata.json' -o -name '*.py' \) -delete

if [ -f pipeline/kaggle/.kg_user ]; then
  U=$(cat pipeline/kaggle/.kg_user)
  if [ -n "$U" ] && grep -rIl -- "$U" "$STAGE" >/dev/null 2>&1; then
    echo "the Kaggle account name appears in:"; grep -rIl -- "$U" "$STAGE" | sed "s#$STAGE/##" | head -n 20; exit 1
  fi
fi

rm -f "$OUT/lattice-source.zip" "$OUT"/lattice-ai-raw*.zip
(cd "$STAGE" && python3 -c "
import os, sys, zipfile
def pack(src, dst, only=None):
    n = 0
    with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for d, _, fs in os.walk(src):
            if only and not os.path.relpath(d, src).startswith(only): continue
            for f in sorted(fs):
                p = os.path.join(d, f)
                z.write(p, os.path.relpath(p, os.path.dirname(src)), compress_type=zipfile.ZIP_STORED if f.lower().endswith(('.jpg', '.png', '.mp3', '.glb', '.flac', '.webp')) else zipfile.ZIP_DEFLATED)
                n += 1
    print(os.path.basename(dst), n, 'files', round(os.path.getsize(dst) / 2**20, 1), 'MiB')
pack('lattice', sys.argv[1] + '/lattice-source.zip')
for part, prefix in (('images', 'images'), ('meshes', 'shapes')):          # two archives: one would be about 200 MiB
    if any(e.name.startswith(prefix) for e in os.scandir('raw/lattice-ai-raw')): pack('raw/lattice-ai-raw', sys.argv[1] + f'/lattice-ai-raw-{part}.zip', prefix)
" "$OUT")
