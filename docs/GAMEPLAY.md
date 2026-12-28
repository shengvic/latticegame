# LATTICE — gameplay spec and cross-module contracts

Read after `DESIGN.md` (fiction, conventions) and `ARCHITECTURE.md` (engine API, file ownership).
This file fixes the numbers and the hand-offs **between** the gameplay modules, which are written
in parallel by different programmers. If your module is on the *implements* side of a contract,
implement it exactly; if it is on the *uses* side, call it defensively
(`game.systems.effects.setMarker?.(...)`) so the game still runs while the other side is unfinished.
Numbers are starting points: tune them if play-testing says so, and say what you changed.

## 0. Working in parallel in one tree

Seven programmers edit `/home/user/lattice` at the same time:

| Role | Owns |
|---|---|
| Ambient AI | `systems/traffic.js`, `systems/pedestrians.js` |
| Combat | `systems/combat.js`, `systems/trace.js`, `systems/enforcers.js`, `systems/abilities.js` |
| Missions | `systems/missions.js`, `systems/pickups.js`, `systems/economy.js`, `systems/interactions.js`, `core/save.js` |
| FX | `fx/particles.js`, `fx/effects.js`, `fx/postfx.js`, `fx/weather.js` |
| Audio | `audio/audio.js` |
| UI | `ui/hud.js`, `ui/minimap.js`, `ui/bigmap.js`, `ui/menus.js`, `ui/i18n.js`, `game/index.html` (markup/CSS only) |
| Assets & performance | `core/assets.js`, `core/render.js`, `entities/vehicle-renderer.js`, `entities/character-visual.js`, `world/prop-renderer.js`, `QUALITY` in `core/config.js` |

Rules (they keep seven people from breaking each other):

- New files go next to your own (`systems/combat-weapons.js`, `ui/hud.css`, ...). Outside your own
  files make only **small additive edits** (a new event in `EVENTS`, a field, a tuning constant, a
  bug fix of a few lines) with the Edit tool on freshly read text; never rewrite, rename, reformat
  or re-save a whole file you do not own. List every such edit in your report.
- The tree must stay loadable at every moment: write a file completely in one step, and run
  `node --check <file>` on every file you touched before you move on. An exception thrown from
  `init()` / `update()` / `fixedUpdate()` stops the game loop for everybody.
- Strings: add yours from your own module with `game.i18n.extend('vi', {...})` and
  `game.i18n.extend('en', {...})` at module load or in `init()`; do not edit `ui/i18n.js` unless you
  are UI. Vietnamese with full diacritics is the default language.
- Tests: put your scenarios in `tools/scenarios/` with your prefix (Ambient `10-`, Combat `20-`,
  Missions `30-`, FX `40-`, Audio `50-`, UI `60-`, Assets `70-`) and run only what you need:
  `node tools/smoke.mjs 20-combat --backend webgpu`. Browsers are queued (4 at a time), so a run
  can wait a while before it starts; software rendering is slow, `fps` numbers mean nothing here.
  Before you finish, run the whole suite once on both backends.
- A failure whose stack trace lies entirely in somebody else's files is probably their work in
  progress: wait two or three minutes and run again (up to three times). Do not fix or work around
  it in their file; if it persists, describe it in your report.
- Debug helpers for tests go on `game.debug` from your own `init()` (`game.debug.setTrace = ...`).
- Shots you want to look at: `helpers.shot('<prefix>-name')` -> `shots/<prefix>-name.png`.
  Look at your screenshots; a module that runs without errors but looks wrong is not done.
- Everything stays original: no names, characters, logos, UI designs, music or visual signatures
  of existing games or films (see DESIGN.md §1 — in particular no green code rain, no star-shaped
  wanted icons, no trench coats). No network requests, no alert/confirm/prompt, no downloads.

Entity ownership tags (`opts.owner`): `traffic`, `parked`, `ped`, `enforcer`, `mission`,
`player`. A system removes only what it spawned. Respect the population caps in `game.quality`.

## 1. Who emits what

| Event | Emitted by | Listeners (typical) |
|---|---|---|
| `weapon:fire`, `weapon:reload`, `explosion`, `player:weapon` | Combat | FX (tracer, flash, impacts), Audio, Ambient (panic), Trace |
| `crime`, `trace:change`, `trace:cooldown`, `player:caught` | Combat (trace) | UI, Audio, Missions, Ambient |
| `ability:start`, `ability:end` (`{ id: 'dash' | 'overclock', x, y, z }`) | Combat (abilities) | FX, Audio, UI |
| `mission:*`, `pickup:collect`, `cash:change`, `save:written` | Missions | UI, Audio |
| `toast`, `subtitle` | anyone | UI |
| `radio:change` | Audio | UI |
| `sfx` | anyone, **only** for sounds that have no gameplay event (see §8) | Audio |

Crimes are detected by the **trace** module itself from the events above plus
`vehicle:hitCharacter`, `character:damage`, `character:die`, `vehicle:jacked`, `vehicle:collide`
and `prop:broken`; other modules do not need to call `trace.report()` (scripted cases may).
Pedestrians and traffic react to danger by listening to the same events; `pedestrians.alarm()` is
only for scripted use. Screen effects (hurt flash, overclock look, glitch at high TRACE) are
driven by the **postfx** module itself from events; `postfx.set()` is for scripted use.

## 2. Weapons (Combat)

| id | Tên | Slot | Damage | Shots/s | Clip | Max reserve | Range m | Spread rad | Reload s |
|---|---|---|---|---|---|---|---|---|---|
| `fists` | Tay không | 1 | 22 | 2.2 | – | – | 1.7 | – | – |
| `pistol` | Súng xung | 2 | 26 | 4 (semi) | 12 | 96 | 70 | 0.012 | 1.2 |
| `smg` | Tiểu liên xung | 3 | 13 | 11 (auto) | 30 | 240 | 55 | 0.035 | 1.6 |
| `shotgun` | Súng hoa cải | 4 | 11 x 8 pellets | 1.2 | 6 | 36 | 26 | 0.085 | 2.4 |

Characters have 100 health; armor absorbs 70 % of bullet damage until it is gone. Shots are
hitscan through `game.physics.raycast`; the camera aims (RMB), the shot leaves the muzzle and goes
to the point under the crosshair. Models: `wpn_pistol|smg|shotgun` attached with
`character.attach(object, 'hand_R')` (grip at origin, barrel +Z); manifest
`models[id].anchors.muzzle` gives the muzzle in model space. Without a model use a small box.
The player starts with fists; weapons arrive through missions, the vendor and `combat.give()`.
Shooting from a scooter or car seat (pistol / SMG only) is welcome if it comes cheap.
Bullets damage vehicles; `vehicle:destroyed` -> Combat calls `explode()` after a short burn.

Contract (Combat implements; names from the stub stay):
`combat.weapon`, `combat.ammo` (`{ clip, clipSize, reserve }` or null), `combat.owned` (array of
ids in slot order), `combat.give(id, ammo)`, `combat.addAmmo(id, n)`, `combat.equip(id)`,
`combat.fire(shooter, weaponId, origin, dir)`, `combat.explode(x, y, z, radius, damage, source)`,
`combat.serialize()` / `combat.restore(data)` (owned weapons + ammo, for the save game).
`weapon:fire` payload: `{ shooter, weapon, from:{x,y,z}, to:{x,y,z}, hit: null | { kind: 'character'|'vehicle'|'world', entity?, x, y, z, nx, ny, nz } }`
— one event per pellet for the shotgun, with `pellet: i` (FX may draw all, Audio plays on pellet 0); `head: true` when it hit a head.

## 3. TRACE / ĐỘ LỆCH (Combat: trace + enforcers)

Heat points -> level: 1 at 10, 2 at 30, 3 at 70, 4 at 130, 5 at 210. `trace.heat` is the
progress to the next level (0..1). A crime counts when someone can report it: a civilian or guard
within 35 m with line of sight, any enforcer within 60 m, and gunfire or explosions are heard
within 45 m regardless of sight.

| Crime `kind` | Heat | | Crime `kind` | Heat |
|---|---|---|---|---|
| `gunfire` (per second of shooting) | 3 | | `assault` (hurt a civilian) | 6 |
| `hitrun` (vehicle hits a person) | 8 | | `kill` (civilian) | 18 |
| `carjack` | 10 | | `explosion` / vehicle destroyed | 25 |
| `vandal` (props; never above level 1) | 1 | | `assaultGuard` / hit a patrol car | 20 / 12 |
| `killGuard` | 40 | | `killWeaver` | 60 |

Response by level (also capped by `game.quality`): 1 — two guards on foot who try to arrest;
2 — four guards with pistols and one patrol SUV; 3 — six guards (pistol / SMG), two SUVs,
roadblocks on the road ahead; 4 — plus two Weavers and a third SUV, shotguns appear;
5 — four Weavers, four SUVs. Weavers (`char_weaver`, 260 health) close distance in short glitch
blinks and fire a gold thread beam; killing one drops armor or cash and keeps the next one away for 9 s.
Weavers come through **seams**: 1.25 s after `seam:open { x, y, z, heading, seconds, kind }` the Weaver steps out of it, 13-28 m in
front of the player, on free ground they can see; nobody steps out when the player stands in it or the pursuit is over.
Where there is no room for a seam for about 6 s, a Weaver walks in from out of sight as guards do.
The thread is announced: the Weaver stands still for 0.75 s while a thin line shows the aim, which stops following 0.24 s
before the shot (30 damage). A dash or a step aside avoids it; 45 damage while it gathers breaks it.
Guards: the first burst after 4 s of quiet goes wide as a warning; a hit costs a guard his burst (0.55 s, at most every 1.1 s).
Enforcers spawn out of sight (behind corners, 60–110 m away, on lanes for vehicles) and are
removed when the level drops and they are out of sight.

Hitting people or patrol cars with a vehicle never raises the level above 4. `trace.reason` is the kind of the last crime that
counted (or `mission`, `alarm`); the HUD names it under the bars. `trace:change` has `escaped: true` when a cooldown ran out.

Losing them: when no enforcer has seen the player for 6 s the level starts blinking
(`trace:cooldown { active: true, remaining, total }`, total = 18 s + 8 s x level); being seen
again cancels it; when it runs out the level becomes 0. A scrub booth (*Trạm Xóa Vết*) clears it
at once for ₫250 x level, but only out of sight. Busted (`player:caught`): on foot at level 1–2,
within 1.6 m of a guard for 2.5 s while unarmed or below 35 health -> lose 10 % cash, respawn at
the nearest `guardpost`. Wasted: lose 8 % cash (at most ₫500), respawn at the nearest `clinic`.
Both clear the trace. `game.player` owns the respawn itself (see ARCHITECTURE.md).

Enforcers' bullets do nothing to their own patrol cars and to unoccupied vehicles a mission owns, and 30 % of the
usual damage to other vehicles the player is not in: parked cars are cover. A killed pursuer is replaced after 7 s minus
the level, 15 s minus the level while a mission holds the trace. A burning vehicle can be left at any speed.

Contract (Combat implements): `trace.level`, `trace.heat`, `trace.cooldown` (`{ active, remaining, total }`),
`trace.report(crime)`, `trace.setLevel(n)`, `trace.clear()`, `trace.settle(n, seconds)` (missions: down to n, and for that long no crime leads higher), `trace.setMinimum(n)` (missions: the
level cannot fall below n and cannot be scrubbed until `setMinimum(0)`, and crimes do not raise it above n), `trace.seen` (boolean:
an enforcer sees the player right now), `enforcers.count`, `enforcers.list` (array of live pursuer
entities, for minimap blips), `enforcers.clear()`,
`enforcers.spawnGuards(x, z, n, opts)` (scripted hostile guards for missions; `opts.hostile`
makes them attack without a trace level; returns the characters).
Debug: `game.debug.setTrace(level)`, `game.debug.giveAll()`.

## 4. Abilities (Combat: abilities)

- **Glitch Dash** (Q, on foot): blink 7 m along the move direction (facing when idle), stopping
  short of walls (`physics` queries), 0.15 s untouchable, cooldown 4 s.
- **Overclock** (C, on foot and driving): toggles `game.timeScale` = 0.35 while the player keeps
  roughly normal speed; drains `energy` 1 -> 0 in 5 real seconds, regenerates in 16 s after a
  1.5 s pause, needs 0.25 to start. Ends on death, pause-safe.
- **Style** feeds Overclock on top of that: near miss 9 %, drift 13 %, jump 13 % (`air`: nothing sends it, the world is flat; `player:style`, scaled by `amount`), thread
  dodged with a dash 20 %, takedown 10 %, headshot kill 15 %, Weaver 30 %, escape 30 % (by level). Deeds within 4.5 s of each
  other form a chain: 25 % more per link, up to five. A takedown also takes 1.5 s off the dash, a dodged thread gives it back.

`abilities.state` keeps the stub shape (HUD reads it) plus `style { n, kind, chain, gain, left }` (`n` counts deeds).

## 5. Economy and services (Missions)

Money is shown as `₫12.500` (dot as thousands separator). New game: ₫500.

| Where (`city.poisOf(kind)` or prop) | Service | Price |
|---|---|---|
| any `prop_stall` and the `clinic` stalls | Bát phở: full health | ₫60 |
| `vendor` | pistol ₫600, SMG ₫2.200, shotgun ₫1.800 (when unlocked); ammo per clip ₫80 / ₫150 / ₫120; armor vest ₫400 | |
| `scrub` | clear TRACE | ₫250 x level |
| `garage` (drive in) | repair ₫200, respray ₫150 (new colour, and halves a running cooldown) | |

Services are interaction points (`interactions.register`), each with a prompt; vendors with
several items open a small list (keys 1–4 or E to cycle — keep it simple and readable).
Save game (`economy.saveGame()` / `loadGame()`, slot `slot1`): cash, shards, mission progress,
stats, player position (on foot), `combat.serialize()`, time of day. Autosave after every
mission end, purchase and shard, and every 60 s while not in a mission and TRACE is 0.

## 6. Missions and jobs (Missions)

Six story missions, one at each `contact` point in order of distance from the spawn; each
unlocks the next. `missions.list()` returns
`[{ id, title, giver, x, z, state: 'locked'|'available'|'active'|'done', kind: 'story'|'courier'|'taxi' }]`
(minimap / big map draw the available ones). `missions.active` keeps the stub shape:
`{ id, title, objective, target: {x,z}|null, timeLeft: seconds|null }`. `missions.next` has the same fields and
leads to the next story contact while nothing runs (HUD line and route); null during missions and jobs and after the story.
A failed mission can be restarted at its contact; dying or being busted fails it. For 90 s after a failed story mission the
player can also hold E anywhere to try again at once, with full health, at least 50 armor (100 from the second try at the same checkpoint) and some ammunition. `m.checkpoint( state, at )`
in a mission script stores how far it got; the next try starts there and finds `state` in `m.resume` (m4 keeps the
vans that burnt, m6 the terminals that are open). Cancelling a mission or starting another one forgets it.
While a mission holds the trace and every gun is empty, the Tangled Thread sends a minimum of rounds (after 2.5 s, then at most every 20 s).
Contacts are characters spawned with owner `mission`; dialogue goes through `subtitle`.

1. `m1_last_order` **Đơn hàng cuối ngày** — giver *Dì Sáu* (phở stall, Old Quarter). Tutorial:
   take the scooter, deliver three parcels to marked doors in 3:30. The last parcel flickers and
   *Mộc* of Chỉ Rối calls. Reward ₫1.200 and the pulse pistol (36 rounds).
2. `m2_tail` **Bám đuôi** — chase a courier van carrying a Loom spool; ram it until it stalls
   (below 35 % health) without destroying it, then pick up the case. ₫2.500.
3. `m3_seams` **Đường may** — collect five data shards inside a guarded harbour yard
   (`enforcers.spawnGuards(..., { hostile: true })`), then lose the trace. ₫4.000 and the SMG.
4. `m4_static` **Nhiễu sóng** — destroy four Loom relay vans parked around Downtown in 5:00 (the getaway starts at TRACE 1 and stays there for 4 s);
   the trace is held at 2 until the last one burns, falls to 1, and has to be lost. ₫6.000 and the shotgun.
5. `m5_weavers` **Thợ Dệt** — pick up the informant *Bà Tư* at the lake and drive her to the
   safehouse while the trace is held at 4 (the car she gets into takes three times the damage). ₫8.000.
6. `m6_core` **Tháp Thoi** — reach the Core Tower plaza through roadblocks (checkpoint 105 m from the tower), hold E for 4 s at
   three terminals under fire (progress stays when E is let go; TRACE is held at 2, the guards of the road blocks and terminals
   come on top; every open terminal unravels the pursuers on foot and brings a 9 s lull, beating the crew of a terminal one of 16 s;
   a new try starts a short run from the next terminal with supplies and 14 s of quiet), then the Loom lets go: a city-wide glitch wave
   (`effects.glitchBurst`, `postfx.set('glitch', 1)`), credits as subtitles, free roam continues.
   ₫12.000; Overclock energy lasts twice as long afterwards (`game.profile.stats.finale = true`).

Side jobs: **courier** (start at a `courier` point: chain of up to five timed scooter drops, pay
rises along the chain) and **taxi** (sit in a `veh_taxi`, press E to go on duty: pick up a fare at
a marked kerb, deliver in time, tip shrinks with crashes). **Glitch shards**: 20 pickups at
`city.poisOf('shard')`, ₫250 each, toast with the count, ₫5.000 bonus for all.
Pickups: `cash`, `health` (+35), `armor` (+50), `ammo`, `shard`; dead guards drop ammo or cash.

Debug: `game.debug.mission(id)`, `game.debug.missionSkip()` (complete the current objective),
`game.debug.cash(n)`.

## 7. FX contracts (FX implements)

- `particles.emit(preset, x, y, z, opts)` — presets at least `smoke, fire, spark, dust, shard,
  splash, debris, thread, muzzle`.
- `effects.explosion(x, y, z, radius)`, `effects.tracer(from, to, color?)`,
  `effects.glitchBurst(x, y, z, strength)` (Weaver blinks, dash, shard pickup, finale).
- `effects.setMarker(key, spec | null)` — world markers for objectives and services:
  `spec = { x, z, y?, radius = 2.5, color = '#ffd24a', kind: 'ring' | 'beam' | 'arrow' }`; the same
  key moves the marker, `null` removes it. Pooled meshes, no lights added or removed.
- Reactions the FX module wires itself: `weapon:fire` (muzzle flash + light, tracer, impact by
  `hit.kind`), `explosion`, `character:derez` (body unravels into shards and threads),
  `ability:*` (dash trail, overclock), `vehicle:skid` (smoke, skid marks), `vehicle:collide`
  (sparks), `prop:broken`, vehicle damage smoke / fire by `vehicle.health`, rain and splashes.
- `postfx.set(name, value)` with `glitch | overclock | hurt | flash`; must be a no-op when the
  preset has `postfx: false`.
- `seam:open` `{ x, y, z, heading, seconds, kind }` draws a seam (`fx/seams.js`): stitched hair of light, wide open after `seconds`,
  held 1.15 s, shut 0.6 s later. `kind: 'weaver'` glows gold, any other kind teal. Pool of 5, the oldest gives way.
- `player:style` draws a short flourish on the player's vehicle; `effects.trails.trace(entity, seconds, tone = -1)` does the same by hand.
- `postfx.dwell(seconds, amount)` softens everything but the player for a moment (mission end does it by itself).
- `postfx.toggle(name, on)` with `shafts | sharpen | ao | msaa` and `effects.air.on` switch the dear parts off while the game runs.

## 8. Audio (Audio implements)

Manifest: `audio.music[id] = { url, title, station?, genre, loop, volume }`,
`audio.sfx[id] = { url, volume, loop }`. Stations are the music entries that have `station`
(`radio_1`..`radio_5`); `music_menu` plays in the menu, `music_chase` on foot at TRACE 3+.
The radio plays only in vehicles, T changes station (plus an "off" position), each station keeps
"broadcasting" (offset = clock % duration) and emits `radio:change { station, title }`.

Audio maps gameplay events to sounds itself — other modules must **not** also send `sfx` for these:
`weapon:fire` (`sfx_pistol|smg|shotgun`, `sfx_punch` for fists), `weapon:reload`, `explosion`,
`character:derez`, `character:damage` on the player (`sfx_hit`), `character:footstep`,
`vehicle:collide` (light / heavy by impulse), `prop:broken` (`sfx_glass` / crash), `vehicle:enter|exit`
(`sfx_door`), `vehicle:horn`, `vehicle:skid`, `pickup:collect` (`sfx_pickup`, shards `sfx_glitch`),
`cash:change` (`sfx_cash`), `trace:change` (`sfx_trace_up` / `sfx_trace_clear`), `mission:start|end`,
`seam:open`, `player:style` (near miss), hits, headshots, kills, bullets that pass closely, a heartbeat below 30 % health,
`ability:start|end` (`sfx_dash`, `sfx_overclock_in|out`), sirens of pursuing patrol cars, engine
loops, rain and city ambience. Anyone may request the rest with
`game.events.emit('sfx', { id, x, y, z, volume, rate })`: `sfx_empty`, `sfx_ui_click`,
`sfx_ui_open`, `sfx_glitch`, or `game.systems.audio.play(id, opts)`.
Sounds without a file are rendered once at start by `audio/synth.js` (`syn_*`). Own gunfire, explosions, seams and level-ups duck the music.
Settings: `musicVolume`, `sfxVolume` (`settings:change`).

## 9. UI (UI implements)

Palette: ink `#120c1c`, paper `#f4efe6`, amber `#ffb347`, teal `#27d9c8`, magenta `#ff3d8b`,
gold `#ffd24a`, danger `#ff5a4d`. System font stack, tabular numbers, no external fonts or images.

- HUD: minimap + district (top-left); cash, clock, TRACE meter as five rising signal bars that
  blink during a cooldown (top-right); health, armor, dash cooldown, overclock energy
  (bottom-left); weapon + `clip / reserve`, speedometer and radio station while driving
  (bottom-right); objective + timer (top-centre); prompts and subtitles (bottom-centre); toasts;
  crosshair + hit marker while aiming; overlays for wasted (*MẤT TÍN HIỆU*), busted (*BỊ BẮT GIỮ*),
  mission passed / failed with reward; toasts that arrive under such a moment are shown after it.
- Pursuit: a line under the bars says why the level is what it is, next to it whether they see the player, search or give up;
  a strip under the objective announces every step up and the escape. Style is called out above the ability gems.
- First-time hints (`ui/hud-hints.js`), once per browser: walking first, vehicles only next to one, Q / C while
  the player is free on foot, TRACE when it first rises.
- Minimap (north = −Z): roads, water, parks from `game.world.city`; blips for the player, mission
  target, waypoint, available missions, services, `enforcers.list`; rotates or stays north-up by
  setting. Big map (M): pan / zoom, click sets `bigmap.waypoint`, legend.
- Menus: title (new game, continue when `economy.hasSave()`, settings, controls, credits), pause,
  settings (quality, language, music / sfx volume, sensitivity, invert Y, camera shake, FPS).
  The first click calls `game.systems.audio.unlock()`. Credits name the tools that made the game.
- Data sources: `game.player`, `combat.weapon/ammo`, `economy.cash`, `trace.level/heat/cooldown`,
  `missions.active/list()`, `abilities.state`, `audio.station`, events `toast`, `subtitle`,
  `prompt:*`, `district:enter`, `radio:change`, `mission:*`, `player:wasted`, `player:caught`.

## 10. Assets (Assets & performance implements the loader side)

`game/assets/manifest.json` is generated by `pipeline/build_manifest.py` — do not edit it by
hand; ask for changes in your report. Model entries may carry:

- `tintMask` (vehicles `veh_hatch|sport|van|scooter`): grayscale JPEG in the **same UV layout** as
  the body texture (load with `flipY = false`, no colour space). The body texture is baked with
  neutral paint; final colour = `base * mix(vec3(1), paint, mask)`. `tints` lists nice colours.
  `veh_taxi` and `veh_patrol` have baked liveries and no mask.
- `lods: [{ url, distance }]`: geometry-only GLBs with the same node names, UVs and (characters)
  the same joint names, order and bind pose as the main file; draw them with the main file's
  materials beyond `distance` metres.
- `anchors`: points in model space (metres, +Z forward), e.g. `prop_trafficlight.red|amber|green`
  + `lensRadius`, `prop_lamp.light`, `wpn_*.muzzle`.
