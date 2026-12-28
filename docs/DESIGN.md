# LATTICE — game design & shared conventions

This file is the contract between everyone working on the game (code agents and the asset
pipeline). Code lives in `game/` (published as-is, no build step). If you need to change a
convention here, change this file in the same edit and say so in your final report.

## 1. What the game is

**LATTICE** (subtitle: *Thành phố giả lập Hải Đăng*) is an original single-player open-world
action-driving game in the browser: third-person on-foot + vehicles in a living city, crimes
raise a pursuit level, missions and side activities earn cash. Genre mechanics only — no names,
characters, maps, HUD designs, logos or music from any existing game or film.

Fiction (original): the tropical megacity **Hải Đăng** is a simulation woven by an AI called
**Khung Cửi** (the Loom). The player, **Linh**, is a delivery rider (shipper) who starts seeing
the seams of the world after a crash. The underground collective **Chỉ Rối** (Tangled Thread)
gives missions. Anomalies are hunted first by city guards (**Cảnh vệ**) and at high pursuit
levels by the Loom's repair units, the **Thợ Dệt** (Weavers): tall figures in ivory coats with
smooth featureless masks and gold thread lines. Eliminated NPCs do not bleed — they *unravel*
into glowing pixel shards/threads (non-gory "derez").

Visual identity: warm tropical dusk + neon signage, Southeast-Asian street life (scooters
everywhere, narrow tube houses, alleys, street-food stalls, tangled power lines, rooftop water
tanks). Glitch motif = teal/magenta/gold prismatic shards, brief wireframe reveals, scanline
tears. Beyond the outer ring road the world dissolves into a glowing grid void (the simulation
edge). Avoid: green code rain, black trench coats/sunglasses, star-shaped wanted icons.

UI language: Vietnamese by default (with full diacritics, system font stack), English toggle.
Code, comments and identifiers: English.

## 2. Core loop & systems (target feature set)

- **On foot**: WASD move (camera-relative), Shift sprint, Space jump/vault (small hop), mouse
  look, RMB aim, LMB attack/shoot, R reload, 1-4 / wheel weapon select, F enter/exit vehicle,
  E interact, Q ability *Glitch Dash* (short blink), C ability *Overclock* (time dilation),
  M big map, Esc/P pause, H horn (vehicle), Space handbrake (vehicle), V camera mode, B look back,
  T radio next station (vehicle), L headlights.
- **Vehicles**: scooter, hatchback, taxi (sedan), sports coupe, van, guard patrol SUV. Arcade
  handling, drifting with handbrake and held on the throttle, damage -> smoke -> fire -> explosion, horn, headlights,
  radio. Scooters fit through alleys (hẻm) that cars cannot.
- **Ambient life**: traffic following lanes + traffic lights (right-hand traffic), parked
  vehicles, pedestrians on sidewalks; they react (brake, swerve, honk, flee, cower).
- **Pursuit ("TRACE", Vietnamese label "ĐỘ LỆCH")**: level 0-5 shown as a segmented signal
  meter (not stars). Crimes witnessed raise it; guards chase on foot and in patrol SUVs;
  level 4-5 spawns Weavers and roadblocks. Breaking line of sight starts a cooldown; a
  *Trạm Xóa Vết* (scrub booth) clears it for cash.
- **Combat**: fists, pulse pistol, SMG, shotgun (hitscan + tracers), health + armor, NPC
  derez on death, vehicle explosions. Player "wasted" -> respawn at nearest clinic stall
  minus some cash; "caught" (busted at low health near guards) -> respawn at guard post.
- **Missions**: contact markers start scripted missions (deliver on time, chase & ram,
  collect data shards in a guarded area, survive/escape TRACE 3, final run to the Core
  Tower "Tháp Thoi"). Side jobs: courier deliveries, taxi fares. 20 hidden glitch shards.
- **Economy**: cash from missions/jobs/pickups; spend at phở stalls (heal), ammo vendor,
  scrub booth, garage (repair).
- **World**: day/night cycle, weather (clear / tropical rain), districts: Downtown core with
  the Core Tower plaza, Old Quarter (tube houses, alleys, market), Harbor/Industrial,
  Lakeside park, Residential blocks. About 1.2 km x 1.2 km, seeded procedural layout.
- **Presentation**: HUD (minimap, health/armor, weapon/ammo, cash, TRACE meter, objective,
  speedometer, radio station toast), title menu with key art, pause/settings, big map.
- **Persistence**: localStorage save (cash, mission progress, shards, position, settings),
  always inside try/catch; game must run fine without storage.

## 3. Technical ground rules

- three.js **r188**, `WebGPURenderer` + TSL node materials; must also run on the automatic
  WebGL2 fallback backend. APIs change between releases: **verify every three.js API you use
  against the vendored source in `node_modules/three`** (build + `examples/jsm`), not memory.
- No bundler, no TypeScript, no frameworks. Plain ES modules loaded through an import map in
  `game/index.html` pointing at `game/vendor/three/...` (copies of the needed build files and
  addons). No network requests except relative fetches of the game's own files.
- Runs inside a sandboxed iframe: no alert/confirm/prompt, no downloads, no window.open.
  Pointer lock, fullscreen and audio start must be requested from a click handler and a
  refusal must be caught (fallback: hold mouse button and drag to look). localStorage may
  throw. Only `#hash` survives in the URL (no query strings in production; `?debug` is fine
  for local dev only).
- Units: meters, seconds, radians. **Y up**, ground at y = 0, city in the XZ plane.
  Heading `h` is yaw about +Y with `h = 0` facing **+Z**; forward = `(sin h, 0, cos h)`.
  All models face +Z, origin at ground-center (glTF convention).
  Map north is **-Z**, east is **+X**. A model facing +Z has its left side at +X.
- Fixed-timestep simulation (60 Hz, accumulator, max 4 substeps) separate from rendering;
  a global `timeScale` supports slow motion. No per-frame allocations in hot loops.
- Everything must work with an **empty asset manifest** using procedural fallbacks (blocky
  characters, box cars, generated canvas textures, WebAudio-synth sounds). Real assets only
  replace visuals/sounds; gameplay never depends on them.
- Quality presets (low / medium / high / ultra) scale pixel ratio, shadows, draw distance,
  NPC/traffic counts and post-processing. Target 60 fps on a mid-range laptop GPU at high.
- Test hooks on `window.__game` (see ARCHITECTURE.md) so headless tests can start a game,
  step the simulation deterministically, teleport, spawn and query state.

## 4. Asset manifest (`game/assets/manifest.json`)

Written by the asset pipeline. Every entry is optional; a missing/failed entry falls back to
the procedural version without throwing.

```json
{
  "version": 1,
  "models":   { "<id>": { "url": "assets/models/x.glb", "scale": 1, "yaw": 0 } },
  "textures": { "<id>": { "url": "assets/textures/x.webp", "meters": [8, 6.4], "srgb": true } },
  "images":   { "<id>": { "url": "assets/ui/x.webp" } },
  "audio": {
    "music": { "<id>": { "url": "assets/audio/music/x.mp3", "title": "", "station": "", "kind": "radio|menu|ambient" } },
    "sfx":   { "<id>": { "url": "assets/audio/sfx/x.mp3", "volume": 1, "loop": false } }
  }
}
```

### 4.1 Characters (skinned GLB, ~1.75 m tall, origin at feet, facing +Z)

IDs: `char_player`, `char_ped_office`, `char_ped_vendor`, `char_ped_student`,
`char_ped_elder`, `char_guard`, `char_weaver`.

Bone names (no dots — the loader strips them): `root, hips, spine, chest, neck, head,
upper_arm_L, forearm_L, hand_L, upper_arm_R, forearm_R, hand_R, thigh_L, shin_L, foot_L,
thigh_R, shin_R, foot_R`. Weapons attach to `hand_R`.

Animation clips (in-place, no root motion): `idle` (loop), `walk` (loop), `run` (loop),
`punch` (one-shot), `aim` (held pose, loop), `shoot` (one-shot recoil), `hit` (one-shot),
`die` (one-shot, clamp at end), `drive` (seated pose, loop), `ride` (scooter pose, loop).
The procedural fallback character must expose the same bone names and clip names.
In `drive` / `ride` the code moves the model so that the animated `hips` bone sits on the seat's hip
point, so the vertical offset inside those clips does not matter.

### 4.2 Vehicles (GLB, real-world scale, +Z forward, origin on the ground under the center)

IDs and nominal length x width x height (m): `veh_scooter` 1.85 x 0.70 x 1.15,
`veh_hatch` 3.90 x 1.75 x 1.50, `veh_taxi` 4.60 x 1.80 x 1.45, `veh_sport` 4.40 x 1.90 x 1.25,
`veh_van` 5.20 x 2.00 x 2.20, `veh_patrol` 4.70 x 1.90 x 1.70.

Node names: `body`, and wheels with origin at the wheel center, spinning about local X:
cars `wheel_fl, wheel_fr, wheel_rl, wheel_rr`; scooter `wheel_f, wheel_r` (+ optional `fork`
node that yaws with steering). Missing wheel nodes -> treat the model as a rigid body.
Collision/handling come from the code-side vehicle definitions, not from the mesh.
Materials whose name contains `paint` are tinted per vehicle; author them light or white.

### 4.3 Props (static GLB, origin at ground-center)

`prop_lamp` (6 m), `prop_trafficlight` (5 m), `prop_tree_a` (7 m), `prop_tree_palm` (9 m),
`prop_bench`, `prop_bin`, `prop_stall` (phở stall, 2.4 m wide), `prop_booth` (scrub booth,
2.4 m tall), `prop_pole` (power pole, 8 m), `prop_hydrant`, `prop_cone`, `prop_crate`,
`prop_vending`, `prop_busstop`, `prop_planter`, `prop_watertank` (rooftop), `prop_ac`
(rooftop unit), `prop_bollard` (alley mouth posts, 0.9 m). `prop_trafficlight`: the lamp head faces
+Z; the code draws the lit lenses at y 4.55 / 4.20 / 3.85 m (red / yellow / green). Weapons: `wpn_pistol`, `wpn_smg`, `wpn_shotgun` (grip at origin, barrel +Z).

### 4.4 Textures & images

Facade tiles are tileable modules mapped in world meters (`meters: [width, height]`):
`tex_facade_tube_1..6` (tube-house fronts), `tex_facade_glass_1..3` (towers),
`tex_facade_old_1..2`, `tex_facade_apart_1..3`, `tex_facade_warehouse_1..2`,
`tex_shopfront_1..6` (ground-floor strip, 8 m x 4 m), `tex_road_asphalt`, `tex_sidewalk`,
`tex_park_ground`, `tex_billboard_1..8`, `tex_sign_1..8` (shop signs), `tex_roof`.
UI images: `ui_keyart` (title background, 16:9), `ui_logo`.
Night window glow is computed in the shader (per-cell random on/off), not from a mask map.

### 4.5 Audio

Music: `music_menu`, radio stations `radio_1..radio_5` (each one track, looped in-vehicle),
`music_chase` (optional, high TRACE on foot). SFX ids (all have synth fallbacks):
`sfx_pistol, sfx_smg, sfx_shotgun, sfx_reload, sfx_empty, sfx_punch, sfx_hit, sfx_derez,
sfx_explosion, sfx_crash_light, sfx_crash_heavy, sfx_glass, sfx_horn_car, sfx_horn_scooter,
sfx_siren, sfx_skid, sfx_door, sfx_pickup, sfx_cash, sfx_ui_click, sfx_ui_open,
sfx_mission_start, sfx_mission_pass, sfx_mission_fail, sfx_glitch, sfx_dash,
sfx_overclock_in, sfx_overclock_out, sfx_footstep, sfx_rain_loop, sfx_city_loop,
sfx_engine_car_loop, sfx_engine_scooter_loop, sfx_trace_up, sfx_trace_clear`.
Engine sound is a runtime-pitched loop (or pure synth) driven by speed/throttle.
