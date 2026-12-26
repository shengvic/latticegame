"""Billboard art for the eight fictional brands of Hải Đăng: small Cycles renders of the game's own models and of simple
product still-lifes, composed with the slogans in PIL. Usage: python build_ads.py <out_dir> [n ...]  ->  tex_billboard_<n>.jpg (1024x512)"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import lattice_bl as L

WORK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "work")
FONT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
W, H = 1024, 512


def mat(name, color, rough=0.5, metal=0.0, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    c = L.srgb_to_linear(np.array(L.hex_rgb(color)))
    b.inputs["Base Color"].default_value = (*c, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*c, 1)
        b.inputs["Emission Strength"].default_value = emit
    return m


def prim(kind, m, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), **kw):
    getattr(bpy.ops.mesh, f"primitive_{kind}_add")(location=loc, rotation=rot, **kw)
    o = bpy.context.object
    o.scale = scale
    o.data.materials.append(m)
    if kind != "cube":
        bpy.ops.object.shade_smooth()
    return o


def load(glb, clip=None, frame=1):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=glb)
    new = [o for o in bpy.data.objects if o not in before]
    if clip:
        for o in new:
            if o.type == "ARMATURE":
                act = next((a for a in bpy.data.actions if a.name.split(".")[0] == clip), None)
                if act:
                    o.animation_data_create(); o.animation_data.action = act
                    bpy.context.scene.frame_set(frame)
    return new


def render(path, cam, target, lens=50, sun=(2.5, (0.9, 0.2, 0.7)), fill=350, samples=48):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"; sc.cycles.samples = samples; sc.cycles.use_denoising = True
    sc.render.threads_mode = "FIXED"; sc.render.threads = 2          # the machine is shared with the test browsers
    sc.render.resolution_x, sc.render.resolution_y = W // 2 + 64, H
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = "PNG"; sc.render.image_settings.color_mode = "RGBA"
    sc.view_settings.view_transform = "Standard"
    c = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(c)
    c.data.lens = lens
    c.location = cam
    c.rotation_euler = (Vector(target) - Vector(cam)).to_track_quat("-Z", "Y").to_euler()
    sc.camera = c
    s = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sc.collection.objects.link(s)
    s.data.energy = sun[0]; s.data.angle = 0.25; s.rotation_euler = sun[1]
    a = bpy.data.objects.new("fill", bpy.data.lights.new("fill", "AREA")); sc.collection.objects.link(a)
    a.data.energy = fill; a.data.size = 4; a.location = (-3, -3.5, 3.5)
    a.rotation_euler = (Vector(target) - Vector(a.location)).to_track_quat("-Z", "Y").to_euler()
    w = bpy.data.worlds.new("w"); w.use_nodes = True; sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.6, 0.75, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.6
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return Image.open(path).convert("RGBA")


# ----------------------------------------------------------------------------------------- still-lifes
def scene_thread():
    gold = mat("gold", "#f2c14e", 0.25, 1.0); wood = mat("wood", "#7a4a2a", 0.6)
    prim("cylinder", wood, (0, 0, 0.5), (0.34, 0.34, 0.55), vertices=48)
    for z in (0.0, 1.0):
        prim("cylinder", wood, (0, 0, z), (0.62, 0.62, 0.05), vertices=48)
    for i in range(26):
        prim("torus", gold, (0, 0, 0.1 + i * 0.031), (1, 1, 1), major_radius=0.37 + 0.03 * math.sin(i * 1.3), minor_radius=0.022, major_segments=64, minor_segments=8)
    cu = bpy.data.curves.new("t", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = 0.02
    sp = cu.splines.new("NURBS"); pts = [(0.39, 0, 0.9), (0.9, -0.2, 1.1), (1.2, 0.3, 0.6), (1.7, -0.1, 0.9), (2.3, 0.2, 1.3)]
    sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts): p.co = (*q, 1)
    sp.use_endpoint_u = True
    o = bpy.data.objects.new("t", cu); bpy.context.scene.collection.objects.link(o); o.data.materials.append(gold)
    return dict(cam=(2.3, -3.3, 1.5), target=(0.1, 0, 0.5), lens=58)


def scene_lighthouse():
    white = mat("w", "#f4efe6", 0.6); red = mat("r", "#d9483b", 0.5); dark = mat("d", "#2a2c30", 0.4); lamp = mat("l", "#ffe9a0", 0.3, 0, 14); rock = mat("k", "#4b5563", 0.9)
    for i in range(6):
        r0 = 0.62 - i * 0.065
        prim("cone", white if i % 2 == 0 else red, (0, 0, 0.3 + i * 0.5), (1, 1, 1), radius1=r0, radius2=r0 - 0.065, depth=0.5, vertices=40)
    prim("cylinder", dark, (0, 0, 3.07), (0.42, 0.42, 0.04), vertices=40)
    prim("cylinder", lamp, (0, 0, 3.3), (0.2, 0.2, 0.2), vertices=24)
    prim("cone", red, (0, 0, 3.72), (1, 1, 1), radius1=0.34, radius2=0.0, depth=0.42, vertices=40)
    for a in range(7):
        t = a * 0.9
        prim("ico_sphere", rock, (math.cos(t) * 0.9, math.sin(t) * 0.7, 0.05), (0.55, 0.5, 0.3), subdivisions=2, radius=1)
    return dict(cam=(3.2, -6.2, 1.6), target=(0, 0, 2.0), lens=44)


def scene_lotus():
    pink = mat("p", "#ff9bd2", 0.45); deep = mat("p2", "#e0569b", 0.45); teal = mat("t", "#0d5c63", 0.3, 0.2); cream = mat("c", "#ffe9b8", 0.5); leaf = mat("g", "#2f9a6b", 0.6)
    prim("cylinder", teal, (0, 0, 0.42), (0.5, 0.5, 0.42), vertices=48)
    prim("cylinder", cream, (0, 0, 0.845), (0.46, 0.46, 0.005), vertices=48)
    prim("torus", teal, (0.6, 0, 0.45), rot=(math.pi / 2, 0, 0), major_radius=0.22, minor_radius=0.05)
    for ring, (n, r, tilt, m, s) in enumerate([(8, 0.34, 1.0, deep, 0.36), (8, 0.24, 0.62, pink, 0.34), (5, 0.1, 0.25, pink, 0.3)]):
        for i in range(n):
            a = i / n * math.tau + ring * 0.4
            prim("uv_sphere", m, (math.cos(a) * r - 1.25, math.sin(a) * r, 0.24 + ring * 0.07), (0.1, 0.19, s), rot=(0, tilt * math.cos(0), 0), segments=20, ring_count=12)
            o = bpy.context.object; o.rotation_euler = (0, tilt, a)
    prim("cylinder", leaf, (-1.25, 0, 0.03), (0.75, 0.75, 0.015), vertices=40)
    return dict(cam=(0.6, -3.9, 2.0), target=(-0.95, 0, 0.4), lens=52)


def scene_cloud():
    white = mat("w", "#e9f1ff", 0.9); bar = mat("b", "#8df0ff", 0.3, 0, 5.0)
    for x, z, r in [(-0.9, 1.5, 0.5), (-0.35, 1.72, 0.66), (0.35, 1.62, 0.6), (0.9, 1.45, 0.46), (0, 1.35, 0.62), (-0.5, 1.3, 0.5), (0.55, 1.3, 0.5)]:
        prim("uv_sphere", white, (x, 0, z), (r, r * 0.8, r), segments=32, ring_count=16)
    for i in range(5):
        h = 0.18 + i * 0.13
        prim("cube", bar, (-0.56 + i * 0.28, -0.1, 0.2 + h / 2), (0.09, 0.06, h / 2))
    return dict(cam=(0.6, -5.6, 1.3), target=(-0.25, 0, 1.05), lens=48, fill=150, sun=(1.0, (0.9, 0.2, 0.7)))


def scene_bank():
    gold = mat("g", "#f2c14e", 0.25, 1.0); wood = mat("w", "#a3162b", 0.35, 0.3); thread = mat("t", "#efe6d2", 0.6)
    import random
    rnd = random.Random(4)
    for sx, sy, n in [(-0.75, 0.25, 9), (-0.15, 0.55, 14), (0.5, 0.3, 6), (-0.45, -0.35, 4)]:
        for i in range(n):
            prim("cylinder", gold, (sx + rnd.uniform(-.012, .012), sy + rnd.uniform(-.012, .012), 0.03 + i * 0.062), (0.3, 0.3, 0.028), vertices=40)
    prim("uv_sphere", wood, (0.55, -0.55, 0.14), (0.75, 0.17, 0.13), rot=(0, 0, 0.5), segments=32, ring_count=16)
    prim("cylinder", thread, (0.55, -0.55, 0.17), (0.09, 0.09, 0.3), rot=(math.pi / 2, 0, 0.5 + math.pi / 2), vertices=24)
    return dict(cam=(2.2, -3.4, 1.9), target=(-0.05, 0, 0.42), lens=50)


def scene_glb(path, cam, target, lens, clip=None, **kw):
    def f():
        load(path, clip)
        return dict(cam=cam, target=target, lens=lens, **kw)
    return f


def scene_noodles():
    bowl = mat("b", "#b3202c", 0.3); rim = mat("r", "#ffe9b8", 0.4); nood = mat("n", "#f2d38a", 0.5); green = mat("g", "#3d9b4b", 0.6); egg = mat("e", "#fff6e0", 0.4); yolk = mat("y", "#ffb347", 0.4); stick = mat("s", "#3a2416", 0.5)
    prim("uv_sphere", bowl, (0, 0, 0.62), (0.9, 0.9, 0.62), segments=48, ring_count=24)
    o = bpy.context.object
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.bisect(plane_co=(0, 0, 0.66), plane_no=(0, 0, 1), clear_outer=True, use_fill=False); bpy.ops.object.mode_set(mode="OBJECT")
    m = o.modifiers.new("s", "SOLIDIFY"); m.thickness = 0.05
    prim("torus", rim, (0, 0, 0.66), major_radius=0.9, minor_radius=0.035, major_segments=64)
    prim("cylinder", mat("soup", "#c9772e", 0.2), (0, 0, 0.56), (0.84, 0.84, 0.01), vertices=48)
    import random
    rnd = random.Random(9)
    for i in range(26):
        a = rnd.uniform(0, math.tau); r = rnd.uniform(0.05, 0.5)
        prim("torus", nood, (math.cos(a) * r, math.sin(a) * r, 0.58 + rnd.uniform(0, 0.07)), rot=(rnd.uniform(-.5, .5), rnd.uniform(-.5, .5), a), major_radius=rnd.uniform(0.12, 0.3), minor_radius=0.022, major_segments=32, minor_segments=6)
    prim("uv_sphere", egg, (0.38, -0.2, 0.64), (0.2, 0.26, 0.09), segments=24, ring_count=12)
    prim("uv_sphere", yolk, (0.38, -0.2, 0.69), (0.1, 0.1, 0.05), segments=24, ring_count=12)
    for i in range(9):
        a = rnd.uniform(0, math.tau); r = rnd.uniform(0.1, 0.6)
        prim("cylinder", green, (math.cos(a) * r - 0.1, math.sin(a) * r + 0.1, 0.67), (0.03, 0.03, 0.012), vertices=12)
    for dy in (-0.05, 0.05):
        prim("cylinder", stick, (0.1, 0.55 + dy, 0.82), (0.016, 0.016, 0.95), rot=(0.25, math.pi / 2 - 0.12, 0.35), vertices=12)
    return dict(cam=(0.4, -3.4, 2.6), target=(-0.3, 0.05, 0.5), lens=50)


ADS = [
    ("SỢI VÀNG", "Dệt nên ngày mới", "#0d5c63", "#06323a", "#ffe08a", scene_thread),
    ("HẢI ĐĂNG AIR", "Bay qua mọi rìa", "#8a3f6a", "#241238", "#ffe9c2", scene_lighthouse),
    ("TRÀ SEN SỐ 9", "Tươi như bản gốc", "#17402a", "#0c2417", "#ffd1e8", scene_lotus),
    ("MÂY VIỄN THÔNG", "Không một nhịp trễ", "#132a4f", "#0a1730", "#8df0ff", scene_cloud),
    ("THOI BANK", "Tiền luôn khớp", "#5a0f1e", "#250710", "#ffe08a", scene_bank),
    ("XE ĐIỆN ÉN", "Lướt êm trong hẻm", "#3b1148", "#170a26", "#ff9bd2", scene_glb(os.path.join(WORK, "vehicles", "veh_scooter.glb"), (2.6, -2.5, 1.25), (0, 0.0, 0.55), 46)),
    ("KHUNG CỬI", "Mọi thứ đều ổn", "#241a33", "#0d0a14", "#e9dcc0", scene_glb(os.path.join(WORK, "people", "char_weaver.glb"), (0.5, -1.55, 1.9), (-0.12, 0, 1.8), 78, sun=(1.0, (0.9, 0.2, 0.7)), fill=110)),
    ("MÌ GÓI BA CÔ", "Ba phút, một đời", "#a3202c", "#4a0d16", "#ffd98a", scene_noodles),
]


def compose(k, out_dir):
    title, line, c0, c1, ink, scene = ADS[k]
    L.reset_scene()
    kw = scene()
    tmp = os.path.join(out_dir, f"_r{k + 1}.png")
    art = render(tmp, **kw)
    img = Image.new("RGB", (W, H), c0)
    g = np.linspace(0, 1, W)[None, :, None] * 0.75 + np.linspace(0, 1, H)[:, None, None] * 0.25
    a, b = np.array(L.hex_rgb(c0)) * 255, np.array(L.hex_rgb(c1)) * 255
    img = Image.fromarray((a * (1 - g) + b * g).astype(np.uint8))
    d = ImageDraw.Draw(img, "RGBA")
    ic = tuple(int(v * 255) for v in L.hex_rgb(ink))
    for i in range(14):                                                     # woven rings behind the product
        r = 60 + i * 34
        d.ellipse((W * 0.76 - r, H * 0.5 - r, W * 0.76 + r, H * 0.5 + r), outline=(*ic, 34), width=3)
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh.paste((0, 0, 0, 110), (W - art.width, 0), art.split()[3])
    img.paste(sh.filter(ImageFilter.GaussianBlur(14)), (10, 16), sh.filter(ImageFilter.GaussianBlur(14)))
    img.paste(art, (W - art.width, 0), art)
    d = ImageDraw.Draw(img, "RGBA")
    size = 118
    while size > 40 and d.textlength(title, font=ImageFont.truetype(FONT_B, size)) > W * 0.40:
        size -= 2
    f = ImageFont.truetype(FONT_B, size)
    d.text((56, 150), title, font=f, fill=ic)
    d.rectangle((58, 150 + size + 26, 58 + 150, 150 + size + 34), fill=ic)
    d.text((56, 150 + size + 54), line, font=ImageFont.truetype(FONT_R, 44), fill=(*ic, 235))
    d.text((58, H - 58), "HẢI ĐĂNG  •  " + f"{k + 1:02d}", font=ImageFont.truetype(FONT_R, 22), fill=(*ic, 150))
    path = os.path.join(out_dir, f"tex_billboard_{k + 1}.jpg")
    # the game shows billboards as emitters at night (x1.5 + bloom): keep the highlights well below white
    px = np.asarray(img, np.float32) / 255
    px = px * 0.9 - 0.22 * np.clip(px - 0.55, 0, 1) ** 1.0
    img = Image.fromarray((np.clip(px, 0, 1) * 255).astype(np.uint8))
    img.save(path, quality=88)
    os.remove(tmp)
    print(f"[ad {k + 1}] {title} -> {os.path.getsize(path) // 1024} KB", flush=True)


if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    for k in ([int(a) - 1 for a in sys.argv[2:]] or range(len(ADS))):
        compose(k, out)
