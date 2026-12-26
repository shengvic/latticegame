# LATTICE — architecture

Written from the code. If the code and this file disagree, the code wins; fix this file in the same edit.
Conventions (axes, ids, bone names, manifest) are in `DESIGN.md`.

## 1. Module map (`game/src/`)

| Path | What |
|---|---|
| `main.js` | Boots `Game`, installs debug hooks, shows fatal errors. Quality override: `#low`, `#medium`, `#high`, `#ultra` (`#quality=low` works locally only). `#webgl2` forces the WebGL2 backend, `#low,webgl2` does both; see `core/backend.js`. Host page: hot reload, section 12 |
| `core/backend.js` | WebGL2 instead of WebGPU: by link, by the setting `renderer`, or for the session after WebGPU failed to start. A device lost in play saves and shows a message |
| `core/game.js` | `Game` context, state machine, fixed-timestep loop, new game / pause / quality |
| `core/auto-quality.js` | Starting preset from the hardware, steps from measured frame times (setting `quality: 'auto'`, the default) |
| `core/culling.js` | `game.render.culler`: shared view and shadow tests, detail level choice with hysteresis |
| `core/config.js` | All tuning tables: `QUALITY`, `WORLD`, `TIME`, `PLAYER`, `CAMERA`, `FACADES` |
| `core/events.js` | `EventBus` and the `EVENTS` catalog (section 4) |
| `core/input.js` | Keyboard, mouse, pointer lock with drag-look fallback, gamepad, `ACTION_MAP` |
| `core/assets.js` | Manifest loader; `getModel / getTexture / getImage / audioEntry` return `null` when missing, never throw. A model whose texture fails counts as failed. Must keep working under a strict CSP (scenario 81-csp): no WebAssembly, no `fetch( blob: )`. Models may be wrapped as `<name>.glb.json` = `{"glb": "<base64>"}`, because the published page refuses `.glb` |
| `core/render.js` | `RenderCore`: renderer, scene, camera, headlight, `fxLights` pool, `setPipeline()` |
| `core/save.js`, `rng.js`, `math.js`, `debug.js` | Storage wrapper, seeded RNG, math helpers + `Pool`, test hooks |
| `world/city.js` | `City`: all world data and queries. Built from `roads.js`, `blocks.js`, `placements.js`, `prop-field.js`, `prop-defs.js` (no three.js) |
| `world/world.js` | `World`: owns `city`, `env`, `mesh`, `props` |
| `world/city-mesh.js`, `building-mesh.js`, `landmarks.js`, `signs.js`, `city-light.js` | City geometry in 200 m chunks, Core Tower, harbour, shop signs, baked lamp light map |
| `world/prop-models.js`, `prop-renderer.js` | Procedural props, instanced props and traffic light lenses |
| `world/environment.js` | Time of day, sun/moon + following shadow map, sky, fog, weather state |
| `world/tsl/*` | TSL materials. `common.js` holds the shared uniforms `U`, `applyShade`, `upgradeMaterial` |
| `physics/physics.js` | Dynamics, queries, raycast. `static-world.js` colliders, `loose-props.js` knocked-over props, `collide.js` SAT |
| `entities/registry.js` | `game.entities` |
| `entities/character.js`, `character-visual.js`, `blocky.js`, `animator.js`, `char-clips.js` | Characters, pooled visuals, procedural skeleton + clips, two-layer animation |
| `entities/vehicle.js`, `vehicle-defs.js`, `vehicle-models.js`, `vehicle-renderer.js` | Vehicles; drawn instanced per definition |
| `entities/player.js`, `camera.js` | Player controller, enter/exit flow, third-person camera |
| `systems/index.js` | Creates every system and defines the update order |
| `audio/audio.js` | Event -> sound mapping, ambience, `unlock / play / nextStation / station`. `mixer.js` graph + limiter, `bank.js` files, `voices.js` one-shots + loops, `vehicle-sounds.js` engines / sirens / skids / horns, `music.js` menu, radio, chase. Tests: `debug.audioState()`, `debug.audioPeak()` |
| `systems/*`, `fx/*`, `audio/*`, `ui/*` | Follow-up programmers' modules (section 11) |

## 2. The game context

`game` is passed to every factory. It is also `window.__game`.

```
state        'boot' | 'loading' | 'menu' | 'playing' | 'paused'      setState() pause() resume() newGame(opts) quitToMenu()
time         simulated seconds (stops while paused)                  timeScale   slow motion factor (Overclock)
quality      active preset object    qualityName    setQuality(name)
settings     quality language musicVolume sfxVolume sensitivity invertY cameraShake showFps minimapRotate hints reduceFlashing      setSetting(key, value)
profile      { cash, shards, missions, stats } persistent progress   save        SaveStore get/set/remove (JSON, never throws)
events input assets render rng i18n                                  ui          root <div> for all DOM
world        .city .env .mesh .props        physics entities player camera visuals vehicleRenderer
view         { x, y, z } simulation focus (the player)               systems.<name>
```

City data exists after `World` is built; system factories run before that. **Read `game.world`, `game.physics`,
`game.entities`, `game.player` from `init()` onwards, not in the factory body.** Exception: `menus.init()` runs first of
all, before renderer and world, because it draws the loading screen.

## 3. Loop and update order

`Game._tick` (animation frame) -> up to 4 x `fixedStep()` -> `variableUpdate()` -> `render.render()`.

`fixedStep()`, always dt = 1/60:
1. `world.fixedUpdate` (signal clock, time of day, weather)
2. `player.fixedUpdate` (input -> movement or vehicle controls)
3. every system's `fixedUpdate(dt)` in `SYSTEM_ORDER`
4. every character's `fixedUpdate` (runs `controller.think`, velocity)
5. `physics.step` (runs each vehicle's `controller.drive` and dynamics, then collisions)
6. vehicles' `fixedUpdate`, characters' `lateFixedUpdate` (height, footsteps, animation choice)
7. removed entities are dropped from the lists; edge input is cleared

`variableUpdate(dt, rawDt)`, once per frame (dt is 0 while paused, rawDt is real time):
interpolation -> camera -> character visuals -> headlight -> `world.update` -> `vehicleRenderer.update` ->
every system's `update(dt, rawDt)` in `SYSTEM_ORDER`.

`SYSTEM_ORDER`: menus, abilities, interactions, traffic, pedestrians, enforcers, combat, trace, missions, pickups,
economy, effects, particles, weather, postfx, audio, hud, minimap, bigmap.

Gameplay belongs in `fixedUpdate`. `input.pressed()` / `released()` are only valid there; UI uses the `input:action` event.
For drawing use `entity.render` (interpolated), for logic `entity.x / z / heading`.

## 4. Events

`game.events.on(name, fn)` and `once` return an unsubscribe function; `off(name, fn)`, `emit(name, payload)`. Synchronous. Unknown names warn: add
new ones to `EVENTS`. Payloads belong to the emitter, copy what you keep.
Listeners registered in `init()` live for the whole session: do not register in `reset()`.

| Event | Payload |
|---|---|
| `state:change` | { from, to } game state machine moved (boot\|loading\|menu\|playing\|paused) |
| `game:new` | { opts } a new game started; every system has been reset |
| `loading:progress` | { value 0..1, label } |
| `quality:change` | { name, preset } |
| `assets:model` | { id } — a model arrived after the loading screen had given up waiting; its stand-in is replaced |
| `assets:image` | { id } — a picture of the manifest is decoded; the title does not wait for pictures |
| `settings:change` | { key, value } |
| `input:action` | { action, down } raw action edge, fires in menus and while paused too (UI only) |
| `input:locked` | { locked } pointer lock gained / lost |
| `save:written` * | { slot } |
| `time:hour` | { hour } the integer in-game hour changed |
| `weather:change` | { from, to } |
| `district:enter` | { district, name } the player entered another district |
| `prop:broken` | { prop, x, z, speed, by } a breakable prop was knocked over |
| `entity:add` | { entity } |
| `entity:remove` | { entity } |
| `character:damage` | { character, amount, source, kind } |
| `character:die` | { character, source, kind } |
| `character:derez` | { character, x, y, z } FX should unravel this body now |
| `character:footstep` | { character, x, z, running } |
| `vehicle:enter` | { vehicle, character, seat } |
| `vehicle:exit` | { vehicle, character, seat } |
| `vehicle:jacked` | { vehicle, by, driver } the player pulled an NPC driver out |
| `vehicle:collide` | { vehicle, other, x, z, impulse } impulse is the speed change in m/s; other: Vehicle \| static collider |
| `vehicle:hitCharacter` | { vehicle, character, speed, x, z } speed is the vehicle's own share of the closing speed: running into a parked car is no hit |
| `vehicle:damage` | { vehicle, amount, source, kind } |
| `vehicle:destroyed` | { vehicle, source, kind } health reached 0 (combat/effects do the explosion) |
| `vehicle:horn` | { vehicle, down } |
| `vehicle:skid` | { vehicle, intensity 0..1 } sent every step while tyres slip |
| `player:spawn` | { x, z, heading, reason: new\|teleport\|wasted\|caught\|load } |
| `player:wasted` | { source } |
| `player:caught` * | {} |
| `player:weapon` * | { id } |
| `prompt:set` | { id, key, text } show an interaction prompt |
| `prompt:clear` | { id } |
| `toast` * | { text, kind: info\|good\|bad, seconds } |
| `subtitle` * | { speaker, text, seconds } |
| `crime` * | { kind, x, z, severity, witnesses } |
| `trace:change` | { level, previous } |
| `trace:cooldown` * | { active, remaining, total } |
| `weapon:fire` * | { shooter, weapon, from, to, hit } |
| `weapon:reload` * | { shooter, weapon } |
| `explosion` | { x, y, z, radius, source } |
| `ability:start` * | { id } |
| `ability:end` * | { id } |
| `cash:change` | { cash, delta, reason } |
| `pickup:collect` * | { kind, amount, x, z } |
| `mission:start` * | { id } |
| `mission:objective` * | { id, text, target: {x,z}\|null } |
| `mission:end` * | { id, result: pass\|fail, reason } |
| `sfx` * | { id, x, y, z, volume, rate } request a one-shot; omit the position for a UI sound |
| `radio:change` * | { station } |

Rows marked * are declared for the follow-up systems; nothing emits them yet.

## 5. Entities

```js
game.entities.spawnVehicle( 'veh_taxi', { x, z }, heading, { owner, color } )
game.entities.spawnCharacter( 'char_guard', { x, z }, heading, { faction, health, armor } )
game.entities.remove( entity )      // safe inside loops; also removes NPC occupants
game.entities.get( id )             // or null
game.entities.vehicles, .characters // iterate, never edit; skip entries with .removed
```

**Character** — `x y z heading vx vz radius height health maxHealth armor dead deadTime invulnerable faction vehicle seat aiming moveSpeed grounded render`
- Intent: `setMove(dx, dz, speed)` (persists until changed), `stop()`, `face(heading | null)`, `setAim(on, pitch)`, `jump()`
- `controller = { think(character, dt) }` is called each fixed step while alive
- Animation: `playOneShot('punch' | 'shoot' | 'hit', { layer: 'full' | 'upper', speed, onDone })`; `animator.setUpper(name | null)`. Locomotion is automatic
- `attach(object3D, bone = 'hand_R')`, `detach(object3D)`, `bonePosition(bone, outVector3)`
- Health: `damage(amount, source, kind)` -> true if it killed; `die()`, `derez()`, `revive()`. Dead NPCs derez after 1.6 s and are removed
- Vehicles: `enterVehicle(vehicle, seat)`, `leaveVehicle(x?, z?)`; `pushX / pushZ` is a decaying shove (knockback)

**Vehicle** — `x z heading vx vz speed (signed) velocity slip skid yawRate health destroyed locked owner occupants driver engineOn lights lightsAuto sirenOn hidden def`
- `controls = { throttle -1..1, brake 0..1, steer -1..1 (+ = right), handbrake, horn }`. Negative throttle brakes first, then reverses
- `controller = { drive(vehicle, dt) }` sets the controls; works with or without a visible driver. Vehicles at rest sleep and wake on throttle or contact. After changing `vx/vz` by hand call `wake()`
- `localToWorld(lx, lz, out)`, `freeSeat(from)`, `teleport(x, z, heading)`, `damage(amount, source, kind)`, `repair()`, `setHorn(down)`, `resetControls()`
- `def` (vehicle-defs.js): `size [L, W, H], mass, accel, top, brake, grip, seats, doors, lamps, wheels, pose, name, sfx`

**Player** — `character vehicle x y z heading speed mode ('foot' | 'entering' | 'driving' | 'dead') district nearVehicle inputEnabled`
- `spawn(x, z, heading, reason)`, `respawn(poiKind, reason)`, `tryEnter(vehicle)`, `exit()`. Death currently respawns at the nearest clinic after 4 s

**Camera** — `yaw pitch shake(0..1) direction(out) snap(heading)`; set `override` to take over the camera (cutscenes), `null` to give it back.

## 6. World queries (`game.world.city`)

| Call | Result |
|---|---|
| `roadAt(x, z)` | `{ type: 'edge' \| 'inter' \| 'alley', ref }` (shared object) or null |
| `isOnRoad(x, z)`, `blockAt(x, z)`, `groundHeight(x, z)` | carriageway test, block record, 0 or kerb height |
| `districtAt(x, z)`, `districtInfo(id)` | `downtown oldquarter residential lakeside harbor void`; `{ id, vi, en }` |
| `nearestLane(x, z, { heading, max, alleys })` | `{ lane, s, x, z, heading }` or null (shared, do not mutate) |
| `randomLanePoint(rng, x, z, { min, max, alleys, filter })` | same shape, new object, or null |
| `lane(id)`, `sampleLane(lane, s, out)` | lane record; `out.x / z / heading` at arc length `s` |
| `signal(interId, axis)` | `green yellow red none` |
| `walkNode(id)`, `nearestWalkNode(x, z, max, filter)`, `randomWalkNode(rng, x, z, { min, max, filter })` | sidewalk graph node |
| `poisOf(kind)`, `nearestPoi(kind, x, z)` | `{ id, kind, x, z, heading, node?, prop? }`; kinds: `spawn clinic guardpost scrub contact courier vendor garage shard` |
| `parking` | `{ id, x, z, heading, size: 'car' \| 'scooter', edge, district }[]` |
| `buildings`, `blocks`, `water`, `landmarks`, `net`, `props` | raw data, e.g. for the maps (field lists at the top of `blocks.js`, `roads.js`, `prop-field.js`) |

- **Lane**: `{ id, kind: 'road' | 'connector' | 'alley', length, speed, next: laneIds, joinS, branches: [{ s, to }], inter, axis, turn, index, edge, scooterOnly }`.
  Road lanes end at the stop line. At the end of a road lane with `inter >= 0` check `signal(lane.inter, lane.axis)`, pick a
  connector from `next`, then that connector's single `next`, starting at `joinS`.
- **Walk node**: `{ id, x, z, kind, links: [{ to, kind: 'walk' | 'cross' | 'alley' | 'park', inter, axis, length }] }`. Use a `cross` link only
  while the signal of its `axis` at `inter` is `red`, or when the signal is `none` and the road is clear.
- North is **-Z**, east is **+X**. Facing +Z, right is **-X**; turning right decreases the heading.

`game.world.env`: `hour`, `clock()`, `setTimeOfDay(h)`, `running`, `night` 0..1, `isNight`, `setWeather('clear' | 'rain', seconds)`,
`weather { type, target, rain, wet, wind, clouds, fog }`, `exposure`.

## 7. Physics (`game.physics`)

- `raycast(origin, dir, maxDist, opts)` — `dir` normalised. `opts`: `statics props vehicles characters ground` (default true), `water` (false),
  `ignore` (entity or array), `out` (result to reuse). Returns `{ type, entity, collider, point, normal, distance }` or null;
  `type`: `building solid landmark prop vehicle character ground`. `collider.prop` is the prop record. The default result object is shared: copy or pass `out`
- `lineOfSight(a, b)` — points `{ x, y, z }`, tests buildings and solids only
- `queryEntities(x, z, r, fn(entity, distSq), 'vehicle' | 'character')` — return true to stop. Entities spawned in the current step appear after the next `physics.step`
- `isFree(x, z, r, ignoreVehicle)`, `resolveCircle({ x, z }, r)` (pushes a point out of walls)
- `loose.knock(propRecord, vx, vz, by)` breaks a prop (explosions)
- `statics.query(x, z, r, fn(collider))` — not re-entrant

Characters are circles, vehicles are oriented boxes with swept sub-steps (tested at 60 m/s). The world is flat apart from the kerb.

## 8. Writing a system

A system is `export function createThing( game )` returning `{ init(), update(dt, rawDt), fixedUpdate?(dt), reset(), dispose() }` plus its public methods.
`reset()` runs on every new game, after all entities were removed. The existing stubs already have the final method names other modules
call (`game.systems.trace.report(...)`, `game.systems.combat.explode(...)`, ...): keep those signatures. To add a system,
add its factory to `FACTORIES` in `systems/index.js`; the position is the update order.

- Interaction prompts: emit `prompt:set { id, key, text }` / `prompt:clear { id }`. World points: `game.systems.interactions.register(...)`.
- Text: `game.i18n.t(key, vars)`; add your strings with `game.i18n.extend('vi', {...})` and `'en'`.
- Models: clone what `assets.getModel(id)` returns (never add it directly) and pass materials through `upgradeMaterial()` from
  `world/tsl/common.js` so city light reaches them.
- Lights: never add or remove lights at runtime (every material recompiles). Use `game.render.fxLights[i]` (set position and intensity, 0 = off; the count depends on the preset).
- Post-processing: `game.render.setPipeline({ render(), setSize?(w, h), dispose?() })`, `null` for direct rendering.
- Hot loops: no allocations; reuse scratch objects.

## 9. Debug and tests

`__game.debug`: `ready() startNewGame({ x, z, heading, hour, manual }) step(seconds) teleport(x, z, heading) setTimeOfDay(h) setQuality(name)
setWeather(type, seconds) spawnVehicle(id, x, z, heading) spawnCharacter(kind, x, z, heading) enterNearestVehicle(maxDistance) setInput(state | null)
player() view(name | { eye, target, fov } | null) refresh() frames(n) stats()`.
`startNewGame` switches to manual stepping: only `step()` advances time. Spawn helpers return entity ids.

```
node tools/serve.mjs [port]                      static server for game/
node tools/smoke.mjs [scenario ...] [--backend webgpu|webgl2] [--quality low]
node tools/shot.mjs street@12 chase@21 aerial@9 [--weather rain] [--quality high] [--eye x,y,z --target x,y,z]
node tools/shot.mjs list                         viewpoint names
node tools/vendor.mjs                            re-copy three.js files into game/vendor
```

**Adding a scenario**: create `tools/scenarios/NN-name.mjs` with `export async function run( page, helpers )`. It runs on both backends in a
fresh page. Helpers: `backend log debug(name, ...args) step(s) player() stats() shot(name) assert(cond, msg)`. Optional
`export const options = { quality, width, height, route: async (page) => {} }` (route runs before loading; use it for request interception).
Any console warning or error, page error or failed request fails the run. `05-assets.mjs` shows how to test with a fake manifest.

Ambient life in tests: `__game.debug.setAmbient(0)` empties the streets and keeps them empty across new games, `setAmbient(1)` brings traffic and
pedestrians back. In game code use `traffic / pedestrians.setDensity(k)` (a new game resets it to 1) and `clearArea(x, z, radius, seconds = 25)`.
`pedestrians.adopt(character, { x, z, knocked })` hands a civilian over to the ambient AI (runs away from x, z); `traffic.stats` / `pedestrians.stats` report counts.

Headless WebGPU needs the Vulkan/ANGLE switches in `tools/browser.mjs`; without them the device is lost on the first presented frame.

## 10. Quality presets

Applied live by `setQuality`: pixel ratio, shadows on/off, draw / prop / character distance, post-processing, traffic and pedestrian budgets
(`game.quality.traffic`, `.pedestrians`). MSAA, light map size, wall texture size (`textureSize`) and the number of `fxLights` are read at boot and need a reload; everything else, shadow map size and
range included, changes live through `game.applyQuality(name)`. `game.setQuality(name | 'auto')` is the player's choice and is stored.

Automatic quality steps through `LADDER` (preset x resolution scale). It needs two bad windows of 1.5 s to go down and 10 to 25 good seconds to go up, blocks a level that
failed after a step up, and gives the old level back when going down does not help. `game.render.auto.log` lists every change with its reason. `#quality=...` switches it off.

Detail levels: `lods` in the manifest, distances times `lodScale` of the preset; no `lods`, no change. The coarsest level also casts the shadow, from meshes on
`SHADOW_LAYER` that only the shadow camera sees. Counts per scene and preset: `node tools/budget.mjs [presets] [--backend webgl2]`. Models that turn up late go through
`game.render.warmUp(meshes)`, one per frame, so their shaders do not all compile in the frame that first shows them.

## 11. File ownership

| Role | Owns |
|---|---|
| Ambient AI | `systems/traffic.js`, `systems/pedestrians.js` |
| Combat | `systems/combat.js`, `systems/trace.js`, `systems/enforcers.js`, `systems/abilities.js` |
| Missions | `systems/missions.js`, `systems/pickups.js`, `systems/economy.js`, `systems/interactions.js`, `core/save.js` |
| FX | `fx/particles.js`, `fx/effects.js`, `fx/postfx.js`, `fx/weather.js` |
| Audio/UI | `audio/audio.js`, `ui/hud.js`, `ui/minimap.js`, `ui/menus.js`, `ui/bigmap.js`, `ui/i18n.js` |

Each role may add new files next to its own (`systems/combat-weapons.js`, `ui/hud.css`, ...) and its own scenarios in `tools/scenarios/`.
**Outside your own files make only small additive edits** (a new event in `EVENTS`, a field, a tuning value, a bug fix of a few lines); never
rename, restructure or reformat, because the others are working in parallel. Mention every such edit in your report.

## 12. Host page

The game is published as is and runs in a sandboxed iframe: only its own files load, every browser permission may be refused.

- **Hot reload**: `main.js` registers `window.claude.hot.snapshot` and starts with the data handed back. `Game.snapshot()` = `{ v, playing, save: { at, data } }`; the slot comes from
  `economy.serialize()` while a game runs. `SaveStore.restore()` writes it back before anything reads the store. A new storage key that has to survive goes into `KEYS` of `save.js`.
- **Host controls** (`HOST_CONTROLS` in `input.js`) sit in `.host-row` on the title and pause pages. Keys typed in them are ignored by the game (`typedInHost`).
- **Flashing**: `fx/flash-guard.js`. Anything new that lights up a large part of the screen checks `calmFlashes( game )` and asks `game.systems.effects.flashes.allow()` first.
- No dialogs, downloads, new windows, `history` or `#a=b` addresses. Pointer lock is requested in click and key handlers only. Test: `80-platform`.
