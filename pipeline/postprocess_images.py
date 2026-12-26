"""Turn the AI images (Qwen-Image, fetched from Kaggle) into game textures.

Usage: python pipeline/postprocess_images.py <images_dir> [id ...]
Reads  pipeline/kaggle/prompts.json (tile size in metres, billboard copy) and <images_dir>/<id>[_a].png.
Writes pipeline/work/tex/<id>.jpg and pipeline/work/manifest_extra.json; build_manifest.py copies them into the game.

What is done to each kind:
  tex_facade_*, tex_shopfront_*  wall tiles: opposite edges are cross-faded so the tile repeats along a wall
  tex_road_asphalt, ...          ground tiles: resampled to a whole, even number of pattern periods if there is one,
                                 then blended with a half-offset copy of themselves so they repeat seamlessly
  tex_billboard_*                the art has no lettering; the Vietnamese brand name and slogan are set here in PIL
  ui_keyart                      resized for the loading screen
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.environ.get("LATTICE_TEX_WORK") or os.path.join(ROOT, "pipeline", "work")      # the variable is for trial runs
OUT = os.path.join(WORK, "tex")
FONT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
GROUND = {"tex_road_asphalt", "tex_sidewalk", "tex_park_ground", "tex_roof"}


def load(src, item):
    for name in (item["id"], item["id"] + "_a"):
        p = os.path.join(src, name + ".png")
        if os.path.exists(p):
            im = Image.open(p)
            if im.mode == "RGBA":
                bg = Image.new("RGBA", im.size, "#808080")
                im = Image.alpha_composite(bg, im)
            return im.convert("RGB")
    return None


def edge_fade(a, band_x, band_y):
    """Mirror cross-fade of opposite edges: the first and last column (row) end up identical."""
    a = a.astype(np.float32)
    for axis, band in ((1, band_x), (0, band_y)):
        if band < 1:
            continue
        b = a.copy()
        n = a.shape[axis]
        for i in range(band):
            w = 0.5 * (1 - i / band) ** 1.5
            lo, hi = np.take(a, i, axis), np.take(a, n - 1 - i, axis)
            sl_lo, sl_hi = [slice(None)] * 3, [slice(None)] * 3
            sl_lo[axis], sl_hi[axis] = i, n - 1 - i
            b[tuple(sl_lo)] = (1 - w) * lo + w * hi
            b[tuple(sl_hi)] = (1 - w) * hi + w * lo
        a = b
    return a


def trim_background(a, level=236, frac=0.55, backdrop=False):
    """Cut away the empty paper around a drawing: border rows / columns that are mostly near-white (or mostly one flat
    colour equal to the corner colour). Returns the cropped array and the box.
    backdrop: the picture is an object in front of a backdrop (a shopfront), so a backdrop of any colour is cut away,
    also when the object stands on a ground strip that fills the two lower corners."""
    h, w = a.shape[:2]
    e = 3                                                            # the outermost pixel rows of a generated image are often off
    a, full = a[e:h - e, e:w - e], a
    h, w = a.shape[:2]
    four = [np.median(c.reshape(-1, 3), 0) for c in (a[:6, :6], a[:6, -6:], a[-6:, :6], a[-6:, -6:])]
    corner = np.median(np.concatenate([a[:6, :6].reshape(-1, 3), a[:6, -6:].reshape(-1, 3), a[-6:, :6].reshape(-1, 3), a[-6:, -6:].reshape(-1, 3)]), 0)
    tol = 14
    if backdrop and np.abs(four[0] - four[1]).max() < 30:
        if max(np.abs(c - four[0]).max() for c in four) >= 30:       # the lower corners are ground: the upper ones are the backdrop
            corner = (four[0] + four[1]) / 2
        if corner.min() < 200:
            tol = 48                                                 # a coloured backdrop is never as even as white paper
    pale = corner.min() >= 200 and corner.max() - corner.min() < 42  # a pale tinted backdrop counts as paper too
    if corner.min() < level and not pale and tol == 14:              # the corners are not paper: nothing to trim
        return full, (0, 0, w + 2 * e, h + 2 * e)
    paper = (np.abs(a - corner).max(2) < tol) | ((a.min(2) >= 228) if corner.min() >= level else False)   # white paper may shade a little
    cols, rows = paper.mean(0), paper.mean(1)
    x0 = 0
    while x0 < w * 0.45 and cols[x0] > frac:
        x0 += 1
    x1 = w
    while x1 > w * 0.55 and cols[x1 - 1] > frac:
        x1 -= 1
    y0 = 0
    while y0 < h * 0.45 and rows[y0] > frac:
        y0 += 1
    y1 = h
    while y1 > h * 0.55 and rows[y1 - 1] > frac:
        y1 -= 1
    if tol > 14:                                                     # a coloured backdrop bleeds a few pixels into the picture
        x0, x1, y0 = x0 + (6 if x0 else 0), x1 - (6 if x1 < w else 0), y0 + (6 if y0 else 0)
    return a[y0:y1, x0:x1], (x0 + e, y0 + e, x1 + e, y1 + e)


def floor_crop(a, floors):
    """A wall tile has to repeat upwards floor by floor. Find the floor height from the picture's own vertical
    self-similarity and keep a whole number of floors, starting where the top and bottom edge match best (this drops a
    roof line or a pavement the model drew anyway). Returns the array, the number of floors kept and a note."""
    h = a.shape[0]
    g = a.mean(2)
    small = np.asarray(Image.fromarray(g.astype(np.uint8)).resize((48, h), Image.BILINEAR), np.float32)
    small -= ndimage.gaussian_filter(small, (60, 0))
    curve = []
    for lag in range(int(h * 0.28), int(h * 0.62)):                  # one floor is between 28 % and 62 % of the height
        u, v = small[:-lag], small[lag:]
        curve.append((float((u * v).sum() / (np.linalg.norm(u) * np.linalg.norm(v) + 1e-6)), lag))
    c, lag = max(curve)
    rest = float(np.median([x[0] for x in curve]))
    if c < 0.2 or c - rest < 0.12:                                   # shadows and plants differ per floor: a clear peak is enough
        return a, floors, f"no floor rhythm found ({c:.2f}, rest {rest:.2f})"
    n = min(floors, h // lag)
    span = n * lag
    if span >= h:
        return a, n, f"floor {lag}px ({c:.2f}), picture is {h}px: kept whole"
    band = max(4, lag // 40)
    cost = []
    for y0 in range(0, h - span + 1):
        cost.append(float(np.abs(small[y0:y0 + band] - small[y0 + span - band:y0 + span]).mean()
                          + np.abs(small[max(y0 - band, 0):y0 + 1].mean(0) - small[y0 + span - 1:y0 + span + band].mean(0)).mean()))
    y0 = int(np.argmin(cost))
    return a[y0:y0 + span], n, f"floor {lag}px ({c:.2f}) x {n}, rows {y0}..{y0 + span} of {h}"


def detrend(a, band=0.05):
    """Remove the linear brightness / colour drift across the image, so that opposite edges have the same mean."""
    a = a.astype(np.float32).copy()
    for axis in (0, 1):
        n = a.shape[axis]
        k = max(2, int(n * band))
        first = np.take(a, range(0, k), axis).mean((0, 1))
        last = np.take(a, range(n - k, n), axis).mean((0, 1))
        t = (np.arange(n, dtype=np.float32) / (n - 1) - 0.5).reshape((-1, 1, 1) if axis == 0 else (1, -1, 1))
        a -= (last - first) * t
    return a


def period(a, axis):
    """Repeat distance (pixels, sub-pixel) of a pattern along an axis and its autocorrelation, or None."""
    g = a.mean(2)
    g = g - ndimage.gaussian_filter(g, 12)
    prof = np.abs(np.diff(g, axis=axis)).mean(1 - axis)
    prof = prof - prof.mean()
    f = np.fft.rfft(prof, 2 * len(prof))
    ac = np.fft.irfft(f * np.conj(f))[: len(prof) // 2]
    ac /= ac[0] + 1e-9
    lo = 16
    k = lo + int(np.argmax(ac[lo:]))
    if ac[k] <= 0.25:
        return None
    # refine on the highest multiple of the period that still lies in the measured range
    m = max(1, (len(ac) - 4) // k)
    j0 = m * k
    j = max(lo, j0 - m - 2) + int(np.argmax(ac[max(lo, j0 - m - 2): min(len(ac) - 1, j0 + m + 3)]))
    frac = 0.0
    if 0 < j < len(ac) - 1:
        den = ac[j - 1] - 2 * ac[j] + ac[j + 1]
        frac = 0.5 * (ac[j - 1] - ac[j + 1]) / den if abs(den) > 1e-9 else 0.0
    return (j + frac) / m, float(ac[k])


def seamless(a):
    """Blend with a half-offset copy of itself, one axis at a time: along each axis the borders then come from the
    image's own continuous middle, and the copy's own seam lies where the original is shown at full weight."""
    for axis in (1, 0):
        n = a.shape[axis]
        w = 0.5 - 0.5 * np.cos(2 * np.pi * (np.arange(n) + 0.5) / n)
        m = np.clip((w - 0.12) / 0.5, 0, 1)
        m = m * m * (3 - 2 * m)
        m = m.reshape((1, -1, 1) if axis == 1 else (-1, 1, 1)).astype(np.float32)
        out = a * m + np.roll(a, n // 2, axis) * (1 - m)
        # cross-fading two uncorrelated textures lowers contrast: restore the local contrast of the original
        mean = ndimage.gaussian_filter(out, (6, 6, 0), mode="wrap")
        a = mean + (out - mean) * (1 + (1 - np.abs(2 * m - 1)) * 0.35)
    return np.clip(a, 0, 255)


def tidy_shopfront(a, bg):
    """What trimming the backdrop leaves behind on a shop picture: with a coloured backdrop (bg), a few columns at either
    side that are still a blend of wall and backdrop; and the strip of road in front of the pavement at the bottom (it
    would be painted onto the wall)."""
    note = []
    h, w = a.shape[:2]
    if bg.max() - bg.min() > 40:                                    # a white backdrop leaves nothing that shows
        limit, inward = int(w * 0.03), int(w * 0.04)
        cut = [0, 0]
        for side in (0, 1):
            col = lambda k: a[: int(h * 0.8), (k if side == 0 else w - 1 - k)].mean(0)   # the pavement and road are not the wall
            ref = np.median([col(inward + j) for j in range(8)], 0)
            axis = bg - ref
            share = lambda c: float(np.dot(c - ref, axis) / max(1.0, np.dot(axis, axis)))   # 0 = wall, 1 = backdrop
            k = 0
            while k < limit and share(col(k)) > 0.12:
                k += 1
            cut[side] = k + (2 if k else 0)
        if cut[0] or cut[1]:
            a = a[:, cut[0]: w - cut[1]]
            note.append(f"backdrop-tinted edge columns cut: {cut[0]} left, {cut[1]} right")
    lum = a.mean((1, 2))
    k = 0
    while k < int(h * 0.12) and lum[h - 1 - k] < 150:
        k += 1
    if 0 < k < int(h * 0.12):                                       # a dark band and then the pale pavement: the road
        a = a[: h - k]
        note.append(f"road strip cut: {k}px")
    return a, note


def repaint_signs(im, signs):
    """Shop signs come out of the image model as scribbles that only look like writing: each board listed under the
    item's "signs" ([{"box": [x0, y0, x1, y1] in source pixels, "text": "..."}]) is repainted in its own paper colour
    and lettered again. A "/" in the text starts a new line."""
    a = np.asarray(im, np.float32)
    img = Image.fromarray(a.astype(np.uint8))
    d = ImageDraw.Draw(img)
    for sign in signs:
        x0, y0, x1, y1 = sign["box"]
        reg = a[y0:y1, x0:x1].reshape(-1, 3)
        lum = reg.mean(1)
        paper = np.median(reg[lum >= np.percentile(lum, 55)], 0)
        ink = np.median(reg[lum <= np.percentile(lum, 6)], 0)
        m = max(2, int(min(x1 - x0, y1 - y0) * 0.07))
        d.rectangle((x0 + m, y0 + m, x1 - m, y1 - m), fill=tuple(int(v) for v in paper))
        lines = sign["text"].split("/")
        w, h = x1 - x0 - 4 * m, y1 - y0 - 3 * m
        fs = int(h / len(lines))
        while fs > 8 and (max(d.textlength(t, font=ImageFont.truetype(FONT_B, fs)) for t in lines) > w or fs * 1.18 * len(lines) > h):
            fs -= 1
        f = ImageFont.truetype(FONT_B, fs)
        y = (y0 + y1) / 2 - fs * 1.18 * len(lines) / 2
        for t in lines:
            d.text(((x0 + x1) / 2, y + fs * 0.59), t, font=f, fill=tuple(int(v) for v in ink), anchor="mm")
            y += fs * 1.18
    return img


def repaint_quads(im, quads):
    """The same repair for boards seen at an angle (key art): each entry of the item's "quads" is
    {"quad": [[x, y] x 4, clockwise from the top left, in pixels of the image as it will be shown], "text": "A/B",
     "paper": "#rrggbb", "ink": "#rrggbb"}. The board is refilled with its paper colour, shaded by the light that was
    on it before, and the text is drawn flat and then warped onto the board."""
    a = np.asarray(im, np.float32)
    H, W = a.shape[:2]
    for q in quads:
        pts = np.array(q["quad"], np.float32)
        x0, y0 = np.floor(pts.min(0)).astype(int) - 3
        x1, y1 = np.ceil(pts.max(0)).astype(int) + 3
        x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
        w, h = x1 - x0, y1 - y0
        ss = 4                                                       # supersampling for clean edges
        mask = Image.new("L", (w * ss, h * ss), 0)
        ImageDraw.Draw(mask).polygon([((x - x0) * ss, (y - y0) * ss) for x, y in pts], fill=255)
        m = np.asarray(mask.resize((w, h), Image.LANCZOS), np.float32)[..., None] / 255
        reg = a[y0:y1, x0:x1]
        paper = np.array([int(q["paper"][i:i + 2], 16) for i in (1, 3, 5)], np.float32)
        ink = np.array([int(q["ink"][i:i + 2], 16) for i in (1, 3, 5)], np.float32)
        # the light on the board: its own brightness, smoothed until the old scribbles are gone
        lum = reg.mean(2)
        wgt = m[..., 0] + 1e-3
        smooth = ndimage.gaussian_filter(lum * wgt, max(w, h) / 5) / ndimage.gaussian_filter(wgt, max(w, h) / 5)
        shade = (smooth / max(1.0, float((smooth * wgt).sum() / wgt.sum())))[..., None]
        # text, drawn flat at 4x and warped onto the board
        top, right = np.linalg.norm(pts[1] - pts[0]), np.linalg.norm(pts[2] - pts[1])
        cw, ch = max(8, int(top * ss)), max(8, int(right * ss))
        flat = Image.new("L", (cw, ch), 0)
        d = ImageDraw.Draw(flat)
        lines = q["text"].split("/")
        pad = q.get("pad", 0.1)
        tw, th = cw * (1 - 2 * pad), ch * (1 - 2 * pad)
        fs = int(th / len(lines))
        gap = q.get("gap", 1.12)
        while fs > 6 and (max(d.textlength(t, font=ImageFont.truetype(FONT_B, fs)) for t in lines) > tw or fs * gap * len(lines) > th):
            fs -= 1
        f = ImageFont.truetype(FONT_B, fs)
        y = ch / 2 - fs * gap * len(lines) / 2
        for t in lines:
            d.text((cw / 2, y + fs * gap / 2), t, font=f, fill=255, anchor="mm")
            y += fs * gap
        # PIL wants, for every output pixel, where to read in the flat drawing: solve that mapping from the four corners
        src = [(0, 0), (cw, 0), (cw, ch), (0, ch)]
        dst = [((x - x0) * ss, (y - y0) * ss) for x, y in pts]
        A, B = [], []
        for (X, Y), (u, v) in zip(dst, src):
            A += [[X, Y, 1, 0, 0, 0, -u * X, -u * Y], [0, 0, 0, X, Y, 1, -v * X, -v * Y]]
            B += [u, v]
        coef = np.linalg.solve(np.array(A, np.float64), np.array(B, np.float64))
        warped = flat.transform((w * ss, h * ss), Image.PERSPECTIVE, tuple(coef), Image.BICUBIC)
        t = np.asarray(warped.resize((w, h), Image.LANCZOS), np.float32)[..., None] / 255 * m
        t = ndimage.gaussian_filter(t, (q.get("blur", 0.6), q.get("blur", 0.6), 0))
        board = (paper * (1 - t) + ink * t) * np.clip(shade, 0.35, 1.9)
        a[y0:y1, x0:x1] = reg * (1 - m) + np.clip(board, 0, 255) * m
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def ground(im, size=1024, mean=None, contrast=1.0):
    """mean ("#rrggbb"): move the tile's average colour there, keeping its detail; contrast: scale of that detail."""
    a = np.asarray(im, np.float32)
    note = []
    for axis in (1, 0):
        p = period(a, axis)
        if p:
            n = a.shape[axis] / p[0]
            even = max(2, int(n // 2) * 2)                           # the half-offset blend needs an even number of repeats
            target = int(round(even * p[0]))
            sl = [slice(None)] * 3
            sl[axis] = slice(0, target)
            a = a[tuple(sl)]
            note.append(f"{'x' if axis == 1 else 'y'} period {p[0]:.2f}px ({p[1]:.2f}) -> {even} repeats in {target}px")
    a = np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).resize((size, size), Image.LANCZOS), np.float32)
    # even out large-scale brightness so the repeat does not show as a checkerboard from far away
    a = detrend(a)
    low = ndimage.gaussian_filter(a, (size / 6, size / 6, 0), mode="wrap")
    a = np.clip(a - low + low.mean((0, 1), keepdims=True), 0, 255)
    if mean or contrast != 1.0:
        now = a.mean((0, 1), keepdims=True)
        to = np.array([int(mean[i:i + 2], 16) for i in (1, 3, 5)], np.float32) if mean else now
        # the detail is carried by brightness alone: a model's lawn is one flat hue, and scaling each channel on its own would tint the blades
        detail = ((a - now) * np.array([0.299, 0.587, 0.114], np.float32)).sum(2, keepdims=True)
        a = np.clip(to + detail * contrast * (to / max(1.0, float((to * [0.299, 0.587, 0.114]).sum()))), 0, 255)
        note.append(f"mean {tuple(int(v) for v in now.ravel())} -> {tuple(int(v) for v in np.ravel(to))}, detail x{contrast}")
    return seamless(a), ", ".join(note) or "no pattern period"


def billboard(im, item, k, size=(1024, 512)):
    W, H = size
    im = im.resize(size, Image.LANCZOS)
    a = np.asarray(im, np.float32) / 255
    bg = np.array([int(item["bg"][i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
    # where does the subject begin? (first column that clearly differs from the plain left edge)
    edge = np.median(a[:, : W // 16].reshape(-1, 3), 0)
    dev = ndimage.uniform_filter1d(np.abs(a - edge).max(2).mean(0), 9)
    busy = np.nonzero(dev > 0.07)[0]
    xs = float(np.clip((busy[0] if len(busy) else W) / W, 0.34, 0.6))
    # copy space: fade the part left of the subject towards the brand's background colour
    x = np.linspace(0, 1, W)[None, :, None]
    fade = np.clip((xs - 0.02 - x) / 0.22, 0, 1) ** 1.2 * 0.93
    a = a * (1 - fade) + bg * fade
    room = max(0.28, xs - 0.055 - 0.03)                               # text width available, as a fraction of W
    img = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(img, "RGBA")
    ink = (255, 240, 214)
    title, line = item["title"], item["line"]
    fs = 112
    while fs > 40 and d.textlength(title, font=ImageFont.truetype(FONT_B, fs)) > W * room:
        fs -= 2
    f = ImageFont.truetype(FONT_B, fs)
    y = 150
    d.text((58, y + 3), title, font=f, fill=(0, 0, 0, 120))
    d.text((56, y), title, font=f, fill=ink)
    d.rectangle((58, y + fs + 26, 58 + 150, y + fs + 34), fill=ink)
    ls = 44
    while ls > 24 and d.textlength(line, font=ImageFont.truetype(FONT_R, ls)) > W * room:
        ls -= 2
    d.text((56, y + fs + 54), line, font=ImageFont.truetype(FONT_R, ls), fill=(*ink, 235))
    d.text((58, H - 58), "HẢI ĐĂNG  •  " + f"{k:02d}", font=ImageFont.truetype(FONT_R, 22), fill=(*ink, 150))
    # billboards glow at night (emissive x1.5 + bloom): keep the highlights well below white
    px = np.asarray(img, np.float32) / 255
    px = px * 0.9 - 0.22 * np.clip(px - 0.55, 0, 1)
    return Image.fromarray((np.clip(px, 0, 1) * 255).astype(np.uint8))


def main():
    src = sys.argv[1]
    only = set(sys.argv[2:])
    spec = json.load(open(os.path.join(ROOT, "pipeline", "kaggle", "prompts.json"), encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    extra_path = os.path.join(WORK, "manifest_extra.json")
    extra = json.load(open(extra_path)) if os.path.exists(extra_path) else {}
    extra.setdefault("textures", {})
    extra.setdefault("images", {})
    for item in spec["items"]:
        i = item["id"]
        if not i.startswith(("tex_", "ui_")) or (only and i not in only):
            continue
        im = load(src, item)
        if im is None:
            continue
        note = ""
        if item.get("signs"):
            im = repaint_signs(im, item["signs"])
        if item.get("mirror"):                                      # the title screen keeps its menu on the left
            im = im.transpose(Image.FLIP_LEFT_RIGHT)
        if item.get("quads"):                                       # after the flip: lettering must read the right way round
            im = repaint_quads(im, item["quads"])
        if i == "ui_keyart":
            out = im.resize((1600, 892), Image.LANCZOS)
            out.save(os.path.join(OUT, i + ".jpg"), quality=84)
            extra["images"][i] = {"url": f"assets/tex/{i}.jpg"}
        else:
            meters = item.get("meters", [4, 4])
            if i in GROUND:
                a, note = ground(im, mean=item.get("mean"), contrast=item.get("contrast", 1.0))
                out = Image.fromarray(a.astype(np.uint8))
            elif i.startswith("tex_billboard_"):
                out = billboard(im, item, int(i.rsplit("_", 1)[1]))
            else:
                shop = "shopfront" in i
                a = np.asarray(im, np.float32)
                corner = np.median(np.concatenate([a[:12, :12].reshape(-1, 3), a[:12, -12:].reshape(-1, 3)]), 0)   # what the picture stands on
                a, box = trim_background(a, backdrop=shop)
                mw, mh = item.get("meters", [4, 4])
                notes = [f"trimmed to {box}"] if box != (0, 0, im.size[0], im.size[1]) else []
                if shop:
                    a, more = tidy_shopfront(a, corner)
                    notes += more
                if not shop:
                    a, floors, why = floor_crop(a, item.get("floors", 2))   # "floors": what the picture shows when it has no rhythm to measure
                    notes.append(why)
                    mh = mh * floors / 2
                    p = period(a, 1)
                    if p and p[0] > a.shape[1] * 0.06:               # a grid of bays: keep a whole number of them
                        k = int(a.shape[1] // p[0])
                        a = a[:, : int(round(k * p[0]))]
                        notes.append(f"{k} bays of {p[0]:.1f}px")
                    a = detrend(a)                                  # a wall lit unevenly would show a step at every repeat
                h, w = a.shape[:2]
                meters = [round(mh * w / h, 2), round(mh, 2)]        # the tile's real size follows from what was kept
                a = np.clip(edge_fade(a, int(w * 0.03), 0 if shop else int(h * 0.025)), 0, 255)
                side = 1024
                out = Image.fromarray(a.astype(np.uint8)).resize((side, side // 2 if shop else side), Image.LANCZOS)
                note = "; ".join(notes) + f" -> {meters[0]} x {meters[1]} m"
            out.save(os.path.join(OUT, i + ".jpg"), quality=86)
            extra["textures"][i] = {"url": f"assets/tex/{i}.jpg", "meters": meters}
        print(f"{i}: {im.size} -> {out.size} {os.path.getsize(os.path.join(OUT, i + '.jpg')) // 1024} KB {note}")
    json.dump(extra, open(extra_path, "w"), ensure_ascii=False, indent=1)
    print(f"{len(extra['textures'])} textures, {len(extra['images'])} images in manifest_extra.json")


if __name__ == "__main__":
    main()
