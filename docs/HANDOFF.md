# Handoff — the Arctic drive pivot

Living document. Update it whenever a decision is made or a phase lands, so
a fresh session can pick the work up without the chat history.

Last updated: 2026-11-10.

## Where the game is going

PERVYJ SNEG stops being a walk through a generic microrayon and becomes a
**driving game in a Soviet Arctic port town** (think Pevek, Tiksi, Dikson,
Norilsk): you get in a car at blue hour, turn the radio on, and drive out
through the town into endless tundra and along a frozen sea, stopping at
spots to get out, smoke or drink, and look.

Decisions taken with the owner (Dylan), in order:

1. **The car is the core.** Driving stays and gets better; everything else
   is judged by whether it serves the drive.
2. **Spots.** Places to stop for a smoke / a drink. Some must be
   **viewpoints over the town from above** (a hill road, a rooftop, the
   cape). Smoking already exists (`src/smoke.js`, key `F`); drinking is new.
3. **No world edge.** Leaving town never hits a wall: the tundra goes on
   forever, procedurally, with the odd plant, rock, pole. The old
   `WORLD.bounds*` limits must go.
4. **A sea.** Arctic Ocean / frozen bay on one side (the owner said "North
   Sea"; the real one for Siberia is the Kara / Laptev / East Siberian Sea).
5. **The town does not read as Soviet today** — the owner's words. The look
   must be rebuilt from real reference (see below), not tweaked.
6. **Graphics up across the board**: building exteriors, interiors, roads.
7. Cut hard. The owner agreed the codebase is bloated (see "What to cut").

8. 2026-11-10: "dai continua tu anche ad immaginazione" — the owner
   handed over the creative decisions. Invent freely; report what was
   decided instead of asking.

Decisions taken on that mandate (the owner can still overrule them):

- **Interiors**: the teleport stairwells and flats are switched off (not
  built, doors do not open). `interiors.js`, `flats.js`, `windowview.js`
  and their wiring in `main.js` are dead code waiting for the Phase 0
  cut. A real in-place stairwell with a roof exit is a later spot.
- **Geography**: town on a flat pad; frozen bay to the east (x > ~520);
  the sopka with the lookout to the west; the coast road north to a
  lighthouse; plant, garages, fuel depot and port between town and bay.

Still open:

- **Pedestrians**: still in; cut or keep?
- **Seasons / times**: proposal is winter only, blue hour + night
  (+ polar-night aurora later). Not confirmed.

## Reference: what these towns actually look like

Photos reviewed on 2026-11-10 (Wikimedia Commons: Pevek, Tiksi, Norilsk).

Town
- **Painted facades.** Whole blocks or panel bays in saturated yellow,
  pink, turquoise, orange, mint — on purpose, against the polar night.
  Often colour blocks / giant supergraphics on end walls. Paint is peeling.
  This is the single biggest "Soviet Arctic" signal and the game has none.
- **Buildings on piles.** Permafrost: the ground floor is raised ~1–1.5 m
  over a ventilated gap (open or slatted). Entrances are reached by a
  flight of steps / metal ramp with railings and a small canopy.
- **Windbreak walls.** In Norilsk long 9-storey blocks join into closed
  courtyards; streets are canyons. Red brick as well as panels.
- **Above-ground utilities.** Heating pipes cannot be buried: insulated
  pipes in wooden/tin boxes (короба) run along every street at knee-to-
  waist height, with П-shaped arches over roads and little wooden
  stair-bridges for pedestrians. Wooden boardwalks on top of them.
- **Low rise near the coast** (Tiksi: 2–5 floors), rooftops bristling with
  antennas; rusty shipping containers and tin garages as sheds everywhere.
- **No trees at all.** Bare gravel, mud, snow, wooden boardwalks.
- Courtyards = parked Ladas/UAZ in snow, a kiosk, a playground.
- Port: gantry cranes on the waterline, visible from everywhere.
- CHP plant chimneys with steam plumes.

Landscape
- Treeless tundra: yellow-brown grass tussocks poking through thin snow,
  dark rock scree, wind-scoured patches, low bald hills (sopki) behind
  the town, snow in gullies.
- Roads: gravel/ice, black-and-white striped marker posts on both sides,
  the occasional guardrail, power-line poles marching along.
- Sea: flat white bay ice to the horizon, pressure ridges, dark leads,
  low white far shore; pack-ice floes where water is open.

Sources: Commons categories `Pevek`, `Tiksi`, Norilsk street photos;
zupagrafika "Norilsk: Landscapes From Outer Space"; gw2ru "The Empire style
beyond the Arctic Circle"; RFE/RL "Abandoned Mining Towns Of The Russian
Arctic"; CNN "Inside Russia's deep-frozen ghost towns" (Vorkuta);
National Geographic / Evgenia Arbugaeva (Tiksi, Dikson).

## Where the code stands (2026-11-10, after the town rewrite)

The old diagnosis (four hand-placed clusters on one shared RNG stream,
propped up by `legacyColliders` / `collidesHistoric` / `north` flags) no
longer applies: all of it is deleted.

- **`src/world/town.js` is the town.** Pure data, no three.js: streets,
  33 panel blocks, public buildings, square, playgrounds, kiosk, bus stop,
  heating mains, garage rows, benches, parked cars, zone captions, walks.
  `npm run check:town` validates it in node (nothing on a street or its
  sidewalk, no footprints touching, pipes axis-aligned and clear of walls).
  **Edit the plan there, run the check, then look at it.**
- Builders, in build order (`src/world/index.js`): `blocks.js` (blocks +
  public buildings, per-block seeds, `rot: 0|1`, trim merged town-wide) →
  `entrances.js` / `piles.js` (built in block-local space, set down with
  `blockMatrix`) → `streets.js` (land, asphalt, sidewalks cut at junctions,
  square, ploughed snow) → `roads.js` → `arctic.js` (plant, port, pipes,
  aerials, lamps; calls `furniture.js` with its merge `kit`) →
  `vehicles.js` → `crows.js`.
- A block is modelled around its own origin; `toWorld` / `rectToWorld` /
  `blockMatrix` put it in the world. Anything new on a block must do the
  same or it breaks on `rot: 1` blocks.
- Street lamps are fake light only (glow mesh + additive pools + halos on
  `world.litLevel`); the only real lights are the porch light, the car
  beams and the sun/hemisphere. ~230–310 draw calls in town (was ~1800).
- `src/main.js` is still one big `boot()` closure wiring every interaction.

## Target architecture

- **Terrain**: one analytic height function `h(x, z)` (seeded noise), flat
  under the town and under roads, the sea where it drops below 0. Ground
  meshes are chunks streamed around the camera — this is what makes the
  world endless. Car and player sample `h`.
- **World as data**: done for the town (`town.js`). Every object derives
  its RNG from its own id — no shared stream, no legacy shadows.
- **Collisions**: spatial hash grid instead of a linear list.
- **Scatter** (tussocks, rocks, poles, marker posts): per chunk,
  deterministic from chunk coordinates, instanced.
- **Spots as data**: position, seat pose, what you can do (smoke / drink),
  what you look at.
- **Explicit game state machine** (title, driving, on foot, sitting,
  paused) instead of scattered flags.

## Phases

0. **Cuts** — flats, portal windows, floor hopping, autumn, extra times,
   west/south clusters, legacy scatter machinery, debug tools.
1. **Endless terrain** — height function, streamed chunks, no bounds,
   car follows slopes, tundra scatter.  ← start here
2. **Town rebuild from reference** — layout as data; painted panel blocks
   on piles, raised entrances, pipe boxes, containers, antennas, port
   cranes, CHP chimney; no trees.
3. **Roads** — splines, marker posts, guardrails, power lines; the hill
   road up to the viewpoint.
4. **Sea** — bay ice, ridges, leads, far shore, port.
5. **Spots** — viewpoints first; drinking; radio in the car.
6. **Graphics pass** — facade materials, road surface, lighting, post.

## Working rules

- `CONTRIBUTING.md`: English in code/docs/commits, Conventional Commits,
  feature branches + PRs, **no Co-authored-by trailers**.
- The owner writes in Italian; answer in Italian.
- Verify with `npm run check:town`, `npm run build` and `npm run smoke`
  (needs the dev server on port 5173; uses system Chrome through
  `puppeteer-core`). `node tools/town-test.mjs <url> <out> [time]` takes
  street views plus `plan.png`, the town from above. Run one browser test
  at a time and do not edit sources while one runs (Vite reloads the page).

## Log

- 2026-11-10 — pivot agreed, reference gathered, this file created.
- 2026-11-10 — **Phase 1 started** on branch `feat/endless-tundra`
  (uncommitted): `src/world/land.js` (height function `landExact` /
  `landHeight`, two camera-following ground rings, tussock + stone scatter
  hashed per 7 m cell); `World.heightAt` adds the land; world bounds and
  the outer perimeter fences removed; fake skyline boxes hidden; sky, stars
  and moon follow the camera; car tilts with the slope (`slopePitch`,
  `slopeRoll`) and feels gravity on hills. Check with
  `node tools/tundra-test.mjs` (screenshots in `shots/tundra/`).
  Known leftovers:
  - a large dark ground plane east of town (~x 300) left over from the old
    layout, and three fake "distant" factories + water tower without
    colliders — all go with the Phase 2 town rebuild;
  - looking back at the whole town from outside costs ~1900 draw calls
    (fog hides it; needs distance culling or the Phase 2 merge);
  - fog is still the town's dense fog: the tundra needs a longer view;
  - phase 0 cuts not done yet (waiting on the interiors answer);
  - the town pad is a hard-coded rect `TOWN_PAD` in `land.js`; roads do
    not continue past the old fence line yet (Phase 3).
- 2026-11-10 — owner sent eight reference photos (Anadyr-style blocks in
  pink/lilac/yellow/blue bays with a dark-red ground floor; a peeling red
  street at sunset with UAZ vans; Norilsk Stalinist yellow + coral; a
  pebble-dash block on yellow-capped piles with a green ground floor and
  a drive-through passage; the Dikson airport tower and its red-and-white
  striped sign; ruined blocks on a hillside with a suspension bridge).
  Did not answer the interiors question — still open.
- 2026-11-10 — **Phase 2, first slice** (same branch, uncommitted):
  - `src/textures.js`: `PAINT_SCHEMES` (8 schemes), `facadePaint(street,
    number)` picks one per block by hashing its address, `paintFacade`
    paints bays, accent stripes, window-row bars, a darker ground floor,
    peeling and pebble-dash. The plinth band is now a dark pile gap.
    `spec.base` / `spec.plinth` are no longer used.
  - `src/world/piles.js`: outer pile row + painted beam for every block,
    one merged vertex-coloured mesh.
  - `World.buildTreeless()` in `src/world/index.js`: runs the old
    vegetation pass (crows, RNG draws) and removes every tree, spruce,
    bush and trunk collider it adds. Temporary until the rebuild.
  - `node tools/town-test.mjs` → `shots/town/` (day + blue hour).
  Next in Phase 2: enclosed porch boxes with outside stairs, above-ground
  pipe boxes with road arches, containers/tin garages in courtyards, roof
  antenna clutter and satellite dishes, drive-through passages, end-wall
  supergraphics, UAZ van as a second vehicle, softer (non-rectangular)
  peeling, higher facade texel density; then port cranes + CHP chimney,
  then the hill road and the first viewpoint spot. The New Year tree and
  the kiosk stay. Old props that no longer fit (honour board, playground
  swings among trees, "woodland" snow mounds) need a pass.

- 2026-11-10 — **Land, roads, sea, industry, spots** (same branch,
  uncommitted). Map of the new pieces:
  - `src/world/noise.js` — `hash2`, `noise2`, `seeded`.
  - `src/world/routes.js` — roads as data: `ROUTES` (`sopka` spiral up
    the hill, `coast` north to the lighthouse ~2.5 km, `port` out onto
    the mole), each resampled every 5 m with a smoothed height profile
    (`initRoutes`), `routeAt(x, z)` spatial-hash lookup, `coastX(z)`,
    `SEA_Y`, `SOPKA`.
  - `src/world/land.js` — `landBase` (hills + sopka + shore), `landExact`
    (roads cut/filled in), `landHeight` (drawn surface or the ice),
    `isIce`; sea-ice sheet following the camera; rafted ice along
    pressure ridges; no grass on roads. `TOWN_PAD` now reaches x = 250
    (industrial strip).
  - `src/world/roads.js` — packed-snow ribbons, plazas, striped marker
    posts, the leaning power line along the coast road.
  - `src/world/arctic.js` — heat-and-power plant with striped chimneys,
    beacons and steam; fuel tanks; garage cooperative; containers hashed
    into courtyards + a yard by the port road; boxed heating mains with
    arches over every road and wooden step-overs; roof aerials and
    dishes; port cranes, harbour office, the ship frozen in the bay;
    lighthouse with sweeping beams; lookout rail, benches. Baked into
    four merged meshes (flat / tin / brick / glow). Fake lamp light:
    additive ground pools + halo points driven by `world.litLevel`.
    Exposes `world.spots` (benches) and `world.points.{plant, ship,
    lighthouse, lookout}`.
  - Spots: every bench in `world.spots` offers **F — smoke** and
    **G — tea from the thermos** (`Smoke.start(spot, 'tea')`,
    `updateTea`). Lookout (sopka), lighthouse, port mole.
  - Fog: `Environment.fogScale` (default 0.13) multiplies every preset —
    the town is now visible from the hill.
  - Removed: fake distant factories and water tower.
  - Check with `node tools/land-test.mjs [time] [view-prefix]` →
    `shots/land/`.
  Known rough edges: dusk is very dark outside the lamps (materials go
  to silhouette); pipe run along the avenue passes close to old props
  (billboard, bus stop); the mug sits on a hand modelled for a cigarette;
  draw calls in town still ~1800; old town roads are still flat planes
  with a different surface from the new ribbons.
  Verified 2026-11-10: `npm run build` passes; `tools/land-test.mjs`,
  `tools/spot-test.mjs` (tea at the lookout and the mole, smoke at the
  lighthouse) and `tools/tundra-test.mjs` (car along the coast road) run
  with no console errors. Driving up the sopka spiral was not tested by
  car, only on foot.
  **Next**: second vehicle (UAZ van); raised entrance porches with
  outside stairs; softer paint peeling and sharper facades; the town's
  own streets redone as ribbons; a brighter blue hour outside the lamps
  (plant and garages are near-silhouettes); a town-name stele on the
  coast road; aurora; then the Phase 0 cuts and the draw-call diet.
- 2026-11-10 — **Van, porches, facades, blue hour** (same branch,
  uncommitted):
  - `vehicles.js`: `vanParts()` — the UAZ-452 "loaf" on the sedan's
    running gear; `Car.eye` (per-model driver eye, used by `driving.js`).
    Three vans in `PARKED` (`van: true`): avenue curb, garage lane, port
    mole.
  - `entrances.js`: porches lifted by `RISE` onto a closed landing with
    five steps, pipe rails and height rects (walkable); `addFacadeLift`
    now also multiplies a fine tiling grain into every facade.
  - `textures.js`: peeling is ragged polygons with a hairline shadow
    instead of rectangles.
  - `config.js`: blue-hour hemisphere colours raised (snow and unlit
    walls read; intensity unchanged so the facade lift still works).
  - `tools/climb-test.mjs`: autopilot drives a van up the sopka spiral —
    reached the lookout (y 48) within ~2.4 m of the centre line, no
    console errors. `tools/town-test.mjs` takes a 4th arg (one time).
  Rough edges: facades are still soft at arm's length (64 px per panel;
  the grain helps little); the van body is a plain box from behind;
  `env.setTime` did not visibly switch from dusk within the test's wait
  in the last runs (not investigated).
  **Next**: Phase 0 cuts (interiors/flats/windowview, autumn, legacy
  scatter machinery), town streets as ribbons, town-name stele, aurora,
  draw-call diet, radio toggle from the driver's seat.
- 2026-11-10 — committed `f386168` (everything up to here), then
  **Phase 0 cuts, first pass**:
  - deleted `src/world/interiors.js`, `src/world/flats.js`,
    `src/windowview.js` and all their wiring in `main.js` (doors, floors,
    portal renders, interior layer); `World.interiorAt` and the landing
    smoke spot are gone. `Environment.setIndoors` / `Sound.setIndoors`
    stay for the future real stairwell.
  - deleted `src/world/vegetation.js` (and the tree scatter helpers in
    `west.js` / `south.js`); crows live in `src/world/crows.js` with
    their own seed.
  - `tools/smoke.mjs` rewritten for the new game (boot, three views, a
    short drive, tea at a bench; exits 1 on console errors);
    `tools/playtest.mjs` removed (it walked the old stairwells).
    `tools/tour.mjs` and `tools/drive-test.mjs` were not re-run.
  Still to cut: autumn season and the extra time presets, the legacy
  scatter machinery (`legacyColliders`, `collidesHistoric`,
  `heightAtHistoric`, `addLegacyGhostRect`, `north` flags), unused
  texture makers, `WORLD.bounds*`, the far-detail groups.
- 2026-11-10 — committed `39556e5` (interiors + vegetation cut). Then
  **Phase 0 cuts, second pass**: the autumn season is gone (config, the
  settings chip, autumn ground/roof textures, `World.setSeason`
  simplified; saved settings are coerced to winter). The untracked
  `tools/_*.mjs` probes were deleted with the owner's OK.
  Decided to keep all four time presets: daylight is where the painted
  facades read best.
  **Deliberately not cut**: the legacy scatter machinery
  (`legacyColliders`, `collidesHistoric`, `heightAtHistoric`,
  `addLegacyGhostRect`, `north` flags, `WORLD.bounds*`) and the
  autumn-only puddle/litter passes in `terrain.js` (still built,
  never shown). They all hang off the one shared RNG stream: pulling
  them out moves every old prop. They go when the town layout is
  rewritten as data (per-object seeds) — that is the next real step,
  not a cut.
- 2026-11-10 — **Town rewritten as data** (owner: "ok vai con la
  riscrittura della città"). `buildings.js`, `terrain.js`, `props.js`,
  `west.js`, `south.js` deleted (~4000 lines) together with the legacy
  scatter machinery, `WORLD.bounds*`, the far-detail groups, the season
  visibility lists and the real street-lamp PointLights. New: `town.js`,
  `blocks.js`, `streets.js`, `furniture.js`, `tools/check-town.mjs`.
  Layout decisions (mine, under the "immaginazione" mandate): the town is
  called **Полярный**; seven streets on a grid (Космонавтов avenue,
  Мира, Заводская, Строителей, Школьная, new Портовая and Северная);
  blocks stand in closed courts against the wind, some turned a quarter;
  площадь Первопроходцев with the House of Culture «Полярник» (colonnade),
  a New Year tree with a garland and an obelisk; school, kindergarten,
  two shops, clinic; four playgrounds each with a rocket; kiosk with the
  radio on the avenue; bus shelter; six yard benches + the shelter bench
  are smoke/tea spots; a concrete stele with the town's name where the
  coast road leaves; heating mains re-routed along Школьная and up the
  avenue; a tin garage row in the south-west; courtyard containers cut
  from 34 to 14 and lightened. Spawn moved to (7.6, 8) on the avenue.
  Verified: check:town, build, smoke test, day and dusk street views.
  Known rough edges: the main along x = 13 fences the east courts off
  from the avenue except at stiles (cars enter from Портовая); no
  trampled paths or driveways in the yards yet; a block mesh is still 6
  draw groups; the mug-on-cigarette hand and soft close-up facades remain.
  (The lane, aurora and radio items below closed most of these.)
- 2026-11-10 — **"Finisci tutto" pass** (owner set that as the goal).
  - **Car radio**: `R` behind the wheel. `main.js` keeps two sets
    (`radioSets.kiosk`, `radioSets.car`) feeding the one broadcast in
    `audio.js`; with the car set on the music rides with the camera,
    otherwise it stays at the kiosk. It stops when you get out.
  - **Aurora**: two folded shader curtains in the northern sky
    (`environment.js`, next to the stars), level from the `stars` preset
    value — a hint at blue hour, full at night.
  - **Yard lanes**: `DRIVEWAYS` in `town.js`; `streets.js` lays plain
    asphalt and drops the kerb where a lane starts; the heating mains
    arch over them by themselves (surface is 'asphalt'). The avenue main
    no longer fences the square off.
  - **Tea grip**: the mug now stands in a cupped hand (`cupFingers` in
    `smoke.js`), the cigarette pinch is hidden in tea mode.
  - Block meshes draw in 3 groups, no underside: ~190–250 calls in town.
  - `tools/drive-test.mjs` rewritten (`npm run drive`): an autopilot
    drives avenue → ул. Мира → yard lane → courtyard, then checks the
    radio, shoots the aurora and sits down for tea. Passes with no
    impacts.
- 2026-11-10 — **Closing the open list** (same goal).
  - **`main.js` split**: `src/settings.js` (saved settings, quality),
    `src/interactions.js` (class `Interactions`: the registry of things to
    use, radio sets, cars, benches, the prompt, the keys while playing).
    `main.js` keeps boot, modes, settings application and the loop.
  - **Footpaths**: `streets.js` treads a strip along both long sides of
    every block (past the foot of the porch steps) plus `PATHS` in
    `town.js`; laid in 2 m pieces that skip anything in the way, edges
    faded in the shader.
  - **Facades up close**: `makeFacadeTextures` takes `scale`; the long
    faces are drawn at 1.5× on quality "high" (the emissive map stays 1×).
  - **Plant after dark**: lit panes on every side, floodlight posts, and
    a stronger dusk lift per mesh (`liftAtDusk(world, mat, strength)`;
    it needs `customProgramCacheKey`, or three.js shares one program
    between materials with the same hook).
  - **Docs**: `docs/graphics-plan.md` rewritten for the Arctic game (it
    is the contract CONTRIBUTING points at); `docs/improvement-plan.md`
    deleted (pre-pivot, all done or void); README updated.
- 2026-11-10 — **Cars rebuilt, passers-by removed** (branch
  `fix/cars-and-people`, owner: "still NPCs walking, buggy cars with
  unrealistic interiors").
  - **No pedestrians**: `people.js`, `WALKS`/`WALKERS` in `town.js`,
    `PEOPLE` in `config.js` and the walks check in `check-town` are gone.
    Crows are the only thing that moves besides the player.
  - **Parked cars are solid again**: `Car` sets its collider in the
    constructor (it used to stay at 1e6 until the car was first driven,
    so you could walk and drive through every parked car).
  - **Sedan is a shell, not a slab** (`sedanParts`): side skins with
    arches, hood, boot lid, cowl, pillars with tumblehome, roof; a floor
    pan, arch liners and bulkheads so no daylight shows. Glass is thin
    single-sided panes (`quad`), tinted from the street, clear from the
    seat. A separate matt `cabin` mesh (`cabinMaterial`, gives back 30 %
    of its own colour so it does not go black under the roof): seats
    with head restraints, rear bench, door cards, dash with binnacle,
    dials, radio, glovebox, wheel, gear lever, handbrake, pedals, mirror,
    visors, headlining. Outside: four round lamps on a black grille,
    chrome bumpers with overriders, plates, three-colour tail clusters,
    rubbing strips, handles, one door mirror, aerial, mud flaps; wheels
    with a round tyre, steel rim and chrome cap.
  - **Van**: the shell is bevelled 6 cm outward, which had buried the
    windshield, rear glass, grille and lamps; all moved proud of it. The
    cab is lined (floor, door cards, quarter panels, seat cushions) in
    its own `cabin` mesh.
  - Verified: `check:town`, build, `npm run smoke`, `npm run drive`.
- 2026-11-10 — **Doors that open, south district** (same branch, work
  paused mid-way at the owner's request; nothing committed).
  - **South district** (`town.js`): avenue, Stroiteley and Portovaya run
    on to z −556; three new cross streets (Polyarnaya, Yuzhnaya,
    Geologov); blocks `s01`–`s31`, cinema, bathhouse, canteen, a second
    grocery; lanes, pipes, garages, benches, cars. `TOWN_PAD.z0` is −600.
    `check:town` passes (64 blocks, 10 public buildings, 10 streets).
  - **Rooms** (`src/world/interiors.js`): a grocery and the home flat,
    built far away under the tundra with baked vertex light;
    `world.rooms`, `world.inside`, `heightAt` knows their floor.
    `entrances.js` fills `world.doors`; a door that opens stands ajar
    with a lit doorway and a lightbox (ОТКРЫТО / ДОМ · кв. 24), every
    other door prompts "Заперто · locked". `Interactions.enterRoom /
    leaveRoom / sleep` (the sofa at home moves the day on). `PUBLIC`
    entries take `inside: 'shop'`; `HOME` names the flat's door.
  - **Seen working** in a probe: entering and leaving the flat and the
    grocery, the locked prompt, the south district on screen.
  - **Budget**: roofs and end walls are merged across the town
    (`wallParts` in `blocks.js`), porches and piles are split by
    `zoneKey` so the far half of town is culled, wheels are lighter and
    cullable, and cars past 70 m lose cabin and glass (past 420 m they
    are not drawn). ~210–310 calls and < 600k triangles in town.
- 2026-11-12 — **The bay, boats, a saved game** (owner: a boat, other
  islands with other towns, save on closing the tab, realistic marker
  posts, the car must be a Lada, no walking people).
  - **Open water**: `iceEdge(z)` / `isWater(x, z)` in `land.js`. Fast ice
    hugs the mainland, the port keeps a channel open, everything beyond
    is water (a strip mesh over the ice sheet, re-cut as the camera moves
    in z). `World.collides` is true on water, so nobody walks or drives
    onto it.
  - **Islands**: `PADS` in `town.js` (the town plus Медвежий and Рудный).
    `padDistance` is the distance to the nearest pad; east of x 900 the
    land is `seaBed`: a stony rim round each pad, then a beach. The
    settlements are ordinary town data (blocks `i01`–`i05`, `r01`–`r04`,
    a street each, shops that open, a club, a mine office).
  - **Boats** (`src/world/boats.js`): `Boat` has the same interface as
    `Car`, so `Driving` takes it as is; `exitSpots` finds dry ground
    within 9 m. One moored off the mole, one on each island's west
    beach, stern to the shore.
  - **Saved game** (`src/save.js`, `snapshot` / `restore` in `main.js`):
    player, room, vehicle being driven, every car and boat, time of day,
    radio. Written every 8 s while playing, on `pagehide`,
    `beforeunload`, when the tab is hidden and on "Back to title". The
    title offers Continue / New game.
  - **Marker posts** (`roads.js`): `world.posts.hit(car)`; a post leans
    when nudged, goes flat with a bounce when hit at speed, costs the
    car 3 % of its speed. Not saved.
  - **Lada**: chrome `LADA 1500` on the boot lid, prompts name the car.
  - **Tests**: `npm run smoke` now also checks the doors, a post, the
    boat and a save/reload round trip; `npm run drive` passes.
  Nothing is left on the list. Ideas, not debts: a spatial hash for
  collisions if the rect count grows, more yards with lanes west of
  Строителей, a second town down the coast road.
- 2026-11-15 — **Things to do** (branch `feat/things-to-do`; #94 is
  merged):
  - `src/errands.js` — `Errands`: parcels (E at a shop counter →
    a random locked block door > 120 m away, pay 40 ₽ + 0.11 ₽/m, a
    column of light over the door, a HUD line with a turning arrow),
    roubles, a winter rod (120 ₽, F at the counter), ice fishing (F on
    the bay ice with nothing else in reach; E on a bite within 1.5 s),
    the catch sold at any counter (30 ₽/kg). `prompt()` / `onKey()` are
    asked first by `Interactions`; `snapshot` / `restore` go into the
    saved game. `state.fishing` keeps the player still.
  - `src/map.js` — `GameMap` (M): land / ice / water sampled once on a
    10 m grid, then streets, blocks, shops that open, boats, home, the
    parcel and you. The lighthouse is off the top edge.
  - Doors carry an `address`; the shop room has a `counter`.
  - `ui.js`: `setWallet`, `setTask(text, angle)`, `toast(title, sub)`.
  - `npm run smoke` also checks a parcel, the map, a rod and a fish.
  Ideas: parcels that need the boat on purpose, a fish soup at home,
  something to spend roubles on besides the rod.
- 2026-11-15 — **The Lada's shell, a clock that runs** (same branch):
  - `vehicles.js`: `shell()` lofts the sedan's lower body through
    cross-sections every 6 cm (`sheet()` builds a smooth-shaded sheet
    and turns it to face outward): flanks that tuck under at the sill
    and roll in at the shoulder, real wheel arches with lips, a crowned
    bonnet and boot lid, corners rounded in plan. Sill at 0.24, roof at
    1.41. Door cards and the rear bench stay out of the arches. The old
    `profile()` slabs are only used by the van now.
  - `environment.js`: `env.minutes` is the time of day and runs while
    `env.running` (playing): an hour in 90 s. `DAY` lists the minutes at
    which the day looks like each of the four presets; `lookAt(minutes)`
    blends the two neighbours (morning sun mirrored to the east).
    `setTime(id)` jumps the clock to a preset, `setClock(minutes)`
    anywhere. The sofa moves it on six hours. The save keeps `minutes`.

- 2026-12-27 — **Graphics pass, car interiors** (branch
  `feat/graphics-pass`):
  - `src/gfx/`: noise, soft shadows, planar mirror, surfaces, particles,
    lamps, post. What each does is in `graphics-plan.md` §5–8.
  - Materials are patched with `extend(material, key, hook)`: it chains,
    and the key must change with anything baked into the GLSL.
  - `shadows.js` replaces the last `getShadow` in a three.js ShaderChunk.
    After a three upgrade look for its warning in the console.
  - Before this pass sun shadows never rendered (`this.sunIntensity` was
    undefined in `environment.js`).
  - The AO reads depth at texel centres (`centre()`): at half resolution
    the pixel sits on a texel border and flat ground comes out striped.
  - `src/world/cockpit.js`: `Cockpits.update()` moves one cockpit per
    model into the driven car and hides its `cabinMesh`. Parked wipers
    belong to that plain cabin. Material ids are per vertex (`aMat`).
    Fuel, oil and temperature needles are for show: no such simulation.
  - Layers: 1 is what the ice mirrors, 2 is the ground, seen only by the
    car's mirror. The car's mirror shows no snow or particles.
  - `node tools/gfx-test.mjs` (fixed views, frame cost) and
    `node tools/cockpit-test.mjs [url] [out] [time] [Lada|UAZ] [quality]`.
  - `npm run smoke` and `npm run drive` draw on the GPU on a Mac, in
    software elsewhere (or with `SOFTWARE_GL=1`). In software the timed
    steps of the smoke test (car, post, boat, clock) run out of time.
  - **Pace**: a frame is limited by pixels, not by JavaScript (~6 ms).
    `gfx/pacer.js` watches the time between frames and shrinks only the
    scene's own target (1 → 0.6); the scale is remembered in
    `pervyj-sneg:pace`. Density is capped by `DENSITY` in `main.js`.
  - `warmUp()` in `main.js` draws everything once behind the loading
    screen. Anything new that is built on first use, or that changes the
    number of lights, brings back a freeze: build it there.
  - Ground (`GROUND`) and sky are drawn last, the cockpit first, so that
    what is hidden is never shaded.
  - `node tools/perf-test.mjs [url] [quality] [dpr] [time]`: fps and every
    hitch at a Retina density. Judge speed with this, not with gfx-test,
    which draws at density 1.
  Ideas: facades are still blurry at arm's length; boats keep their old
  cabins; headlights cast no shadows.
