# Efficiency update: a lean game runtime for "Pass Out"

Status: plan (2026-11-29). Nothing here is built yet.

## 1. Goal

The game must load fast and run smoothly on an ordinary laptop, not a gaming PC. The reference machine is the user's
laptop: Ryzen 7 5700U with its built-in Radeon (Vega 8), 512 MB of video memory, 16 GB of RAM. If it runs well there,
it runs well almost anywhere.

| Target on the reference laptop (production build, Chrome or Edge) | Today | Goal |
|---|---|---|
| First load ever (empty browser cache) to the title screen | n/a | under 5 s |
| First load ever, New game to playing | 11 to 17 min (measured headless) | **under 30 s** |
| Later loads (browser cache warm) | about the same: the cache did not help | **under 8 s** |
| Free roam frame rate at 1080p, Medium | 15 to 33 fps at 720p | **60 fps** (never under 45) |
| Sessions and cut scenes | 15 to 20 fps | **60 fps** (never under 45) |
| Hitches while playing (a frame over 50 ms) | yes (first cloud, light changes) | none |
| Download on first start | about 90 to 100 files, tens of MB | under 60 MB, under 40 files |
| Video memory | not measured | under 300 MB |

## 2. Why it is slow today (measured)

The game runs on top of the films' studio engine. That engine is built to render films offline (eight samples a
frame, film lights, detailed skin), not to draw 60 frames a second on a laptop.

1. **Shader compiling (the "infinite load").** Every distinct material × light set × shadow × skinning or morph mix is
   a separate GPU program, and Chrome on Windows turns each into a Direct3D shader. The studio's programs are huge: up
   to 22 lights (10 window area lights, 11 lamps, the sun), the skin material with 17 to 19 texture samplers, area-light
   lookup tables, the post stack. On this laptop that took **11 to 13 minutes for the creator, then about 4.5 more for
   the house** (lanes S1, LC, measured headless), and it all runs on the page's main thread, so the page looks frozen.
   Chrome's shader cache was full (12 MB) and the next run still recompiled for 11 minutes.
2. **Characters are built in the browser.** Each character starts from a 6.2 MB parametric body with morph targets;
   garments are fitted to it, then it is subdivided, with soft-tissue and spring simulation on top. And **every scene
   holds all six cast members** (the hidden ones parked outside the front door, LB D4), so all of them are built,
   animated and compiled even when one girl is on screen.
3. **Real-time film lighting.** Before LB's light plan the GPU took 59 to 62 ms a frame at 720p, 44 to 47 ms of it in
   the main pass, because every light is computed for every pixel (each window area light about 3 ms). With LB's plan
   (the sun, 2 window fills, 4 lamps in the evening) it reached about 33 fps at 720p. That is still not 60 fps at 1080p,
   and each change of the light set means a recompile.
4. **The studio's document runtime.** Every beat in a session is an edit of a film document, so the studio's views,
   timeline sampler and camera rig re-derive their state. The game imports the studio's viewport (44 imports), its
   document layer (44) and its app (22). That is a lot of code and work per frame that a game does not need.
5. **Heavy assets.** 617 GLB files, 116 MB of garments, 36 MB of WAV sounds (487 files), 14 MB of clips (320 files),
   textures up to 1.8 MB each as WebP (the GPU still gets them uncompressed).
6. **Playing through the dev server.** `npm run game` serves thousands of unbundled modules, transformed on request.
   Players should always get the production build.

None of these can be fixed by settings alone. The Low setting only lowers resolution and a few effects; the shader
count, the lights and the characters stay the same.

## 3. The decision: keep the game, replace the 3D engine under it

The logic and the 3D are already separated by a small contract, `SceneHost` in `src/game/core/contracts.ts`:
`view()`, `busy()`, `roamFart()`, `startSession()`, `playTalk()`, `visit()`. Everything above it is plain TypeScript
and React with tests; everything below it is the studio engine.

**Stays as it is:**
- `src/game/core/` (the rules: bar, stink, gas, sessions, day, director, escalation, story, requests, duel, balance
  simulator, save) and its 165 tests.
- `src/game/ui/` (the HUD, the bar, dialogs, menus, phone, request screens, result card), `src/game/audio/` (the
  music and UI sounds), the save and its slots.
- The design: `docs/GAME_PLAN.md`, the story, the content rules.
- The films and the studio itself. The studio stays in the fork as the **baking tool** (below), not as the game's
  runtime.

**Replaced:** the 3D layer (`src/game/world/`, `scene/`, `session/` and their use of `src/viewport`, `src/document`,
`src/app`, `src/character`) by a new lean runtime in `src/game/engine/` that implements `SceneHost` again.

**Moved from the browser to build time:** characters, lighting, textures, sounds and choreography are prepared once on
the developer's PC (a new pipeline stage) and shipped ready to draw.

Rejected alternative: trimming the current engine further. LB already removed most of the light cost and got 33 fps
at 720p; the load time stayed at 11+ minutes because the cost is structural (film materials, parametric characters,
the document runtime). Each film feature kept means more shader variants.

## 4. The new runtime

### 4.1 Baked assets: `npm run pipeline -- game-pack` (add-only, into `public/game/`)

- **Characters.** The studio's own `CharacterBuilder` builds each cast member exactly as in the films (headless), then
  the result is exported as one skinned GLB per character per dress level (Dressed, Underwear, and Bare for the girls):
  - meshes merged by material: skin, clothes, hair, eyes, so **at most 4 draw calls** a character;
  - about 25k to 40k triangles, no runtime subdivision (the subdivided shape is baked when it matters, in faces);
  - only the morph targets the game uses (smirk, sniff, gag, wince, eyes closed, mouth open, about 8 to 12);
  - one shared skeleton, so the existing clips play on everyone;
  - textures as one 1K or 2K atlas per character, KTX2 (Basis), so the GPU keeps them compressed.
  - **Him** is modular: body (3 shapes × dress level) + head (4 faces) + hair (the short styles) as separate GLBs on
    the same skeleton; the underwear colour is a material tint. No rebake in the creator.
- **The house.** Lighting is baked in Blender (Cycles, headless, as the pipeline already runs it): one lightmap set
  per period (day, evening, night). Static meshes are merged per room by material, textures atlased and KTX2. At run
  time a room is drawn with a single cheap lightmapped material: no per-pixel lights. Characters get the room's light
  from baked light probes (spherical harmonics per room and period) plus **one** sun or key light. Changing the period
  swaps lightmaps and probes: no recompile.
- **Clips.** The clips the game uses, packed into a few animation files grouped by use (roam, sessions per position,
  cut scenes), loaded on demand.
- **Sounds.** The fart recordings and foley converted from WAV to Opus or AAC (about 10 times smaller), packed per
  category, loaded on demand. The rule stays: never slowed or pitch-shifted.
- **Choreography.** The film kit (`tools/longFilms`) stays the source of the cameras, positions and reactions. Built
  offline, it exports per position a **beat library** as JSON: the stage (who stands where, relative to the
  furniture), the camera shots (the film sets and the POV), and for each beat the clip sequence, the reaction
  variants, the fart and sniff timing. The game ships this data, not the kit and the document runtime.

### 4.2 The renderer

- Plain three.js (WebGL2), drawn by the engine directly. React stays for the UI overlay only.
- **A fixed material set of about 8 programs:** lightmapped room, character skin (a standard material with a cheap
  wrap term for softness, no subsurface samplers), cloth, hair (alpha-tested cards), eyes, fart cloud (instanced soft
  sprites), sky or window backdrop, a blob shadow. No program is created during play.
- **Shader warm-up off the main thread:** all programs compile behind the loading screen with `compileAsync` and the
  `KHR_parallel_shader_compile` extension, so the bar moves and the page never freezes. A test fails if a new program
  appears after the loading screen.
- **Shadows:** baked in the rooms; characters get a soft blob or contact shadow. High adds one real shadow map from
  the key light for the characters only.
- **Post:** Low and Medium FXAA only; High adds SMAA and a light bloom. Ambient occlusion is baked into the lightmaps
  instead of the screen-space N8AO.
- **No simulation:** no soft tissue or spring solve per vertex. High may add a cheap jiggle on 2 to 4 bones.

### 4.3 Scenes, cut scenes and sessions

- A small **scene player** plays a beat library: it places the stage, cuts the cameras, plays the clips through
  three.js's `AnimationMixer`, fires the clouds and sounds on the beat. Live sessions append beats as the bar is hit
  (what LB does now through document edits), but on plain objects, with no document runtime.
- Free roam, walking, collision (the nav grid and the room meshes), the third-person and POV cameras and the girls'
  schedules move over from `src/game/world/` where they do not depend on the studio (the nav grid, the household
  rules, the input, the camera maths); the rest is rewritten on the new runtime.
- Only the characters in the scene are loaded; the next likely ones preload in the background; the others are
  unloaded. The fixed cast-in-every-document rule (LB D4) goes away.

### 4.4 Loading

- The title screen needs only the UI: it shows in under 5 seconds while the rest loads behind it.
- First load: the house (lightmapped, KTX2), him, Sophie, the roam clips, the core sounds, then the warm-up. Everything
  else loads in the background or when its scene comes up, behind a short fade.
- The production build only: `npm run game` builds a **game-only bundle** (without the studio editor) and serves it
  with `vite preview`. The dev server stays for developers (`npm run game:dev`).

### 4.5 Quality tiers

Picked on the first start from a 2-second GPU test, changeable in Settings:

| Tier | For | Render scale | Shadows | Post | Frame cap |
|---|---|---|---|---|---|
| Low | old or weak laptops | 0.67 | blob | none | 30 |
| Medium (default on built-in graphics) | the reference laptop | 1.0 up to 1080p | blob | FXAA | 60 |
| High | dedicated graphics | 1.0 | one shadow map for the characters | SMAA, light bloom | 60+ |

The engine's adaptive ladder keeps working: below 45 fps it lowers the render scale before anything else.

## 5. Budgets and the perf gate

`npm run game:perf` (headless on the reference laptop, with real frame sync like LB's `?perf&benchSync`, and a fresh
browser profile for the cold numbers) measures and fails the batch when over budget:

| Measure | Budget |
|---|---|
| Cold load, New game to playing | 30 s |
| Warm load | 8 s |
| GPU programs | 10 (none added after loading) |
| Draw calls in any scene | 150 |
| Triangles on screen | 400k |
| Texture memory | 200 MB |
| Frame time p50 / p95 in free roam, a session, a cut scene (1080p, Medium) | 16 / 22 ms |
| JS bundle (gzip) | 3 MB |
| First download | 60 MB |

Every batch of the update runs it; a regression is fixed, not the budget raised.

## 6. What changes for the player

- **Better:** it loads in seconds and plays smoothly on a normal laptop; no freezes at the first fart or when the
  evening comes.
- **Different:** the rooms' light comes from a bake, which looks soft and clean (often better than real time in
  static rooms) but does not react to people walking by; characters have no jiggle physics and a simpler skin; the
  creator offers the same choices but builds him from parts.
- **The same:** the story, the girls, the requests, the bar, the positions with the films' cameras and his POV, the
  rules on dress and POV, the sounds.
- **Fixed on the way:** the face-down floor face-sit (he lies on his back, as S1's plan says), the rough face close-ups
  (proper baked face textures and eyes), the patchy hair edges, the sniff close-up without her in frame.

## 7. Batches (three, built by the chain like S1–S3)

**E1. Foundation: the new runtime with the core loop, on budget.**
1. `npm run game:perf` with today's numbers as the baseline (cold and warm load, programs, frame times).
2. The `game-pack` stage for the house (day period first) and two characters (him with the creator parts, Sophie
   Dressed); KTX2, meshopt, the clip and sound packs for the core loop.
3. `src/game/engine/`: the renderer, the material set, the async warm-up, the quality tiers, the loading flow, the
   game-only production build.
4. Free roam on the new runtime: walking, collision, third person and POV, Sophie's day, the fridge.
5. The scene player and the beat library export; the Sniff cut scene and the floor face-sit session with the bar
   and the faint, played through `SceneHost`.
6. Exit: the S1 smoke check passes on the new runtime and the perf gate passes for roam, the Sniff cut scene and the
   floor session.

**E2. Port everything.**
1. All cast members and dress levels baked; the guys; the three periods' lightmaps and probes.
2. Every activity, the 10 Sniff stagings, all 12 positions with their beat libraries and POV, the Bare camera guard,
   talk scenes, visits, the requests' scenes, the duel.
3. `SceneHost` complete: the director, the story and the requests run unchanged on the new runtime.
4. Exit: the full smoke check (chapter 1 to its end, a whole day, a request, the night, Continue) passes, and the perf
   gate passes in every scene.

**E3. Polish and release.**
1. Lazy loading and preloading tuned; sounds packed; first download under budget.
2. Visual pass against the films' stills: faces, hair, the positions' contacts, cameras clear of people.
3. The old studio runtime removed from the game bundle (the studio stays in the fork as the baking tool and editor).
4. `docs/PLAYING.md` updated, the release zip (static `dist/`, itch.io-ready), the perf numbers in the notes.
5. Exit: all gates, both smoke checks, the perf gate, and screenshots of every position.

## 8. Risks and fallbacks

- **Contacts after baking** (the face-sit nose distance, hands on knees): the baked bodies keep the presets'
  proportions, so the kit's placements still fit. Him has 3 body shapes, so his contacts are baked per shape.
  Checked with the existing face-sit probe on the new runtime.
- **Lightmap bake time** (6 rooms × 3 periods with Cycles on the laptop's CPU could take hours): bake at modest
  resolution first; if too slow, bake on a Kaggle T4 (Cycles on CUDA). It is a one-time job per house change.
- **Faces without the studio's skin shader** may look flat: bake the skin's detail into the albedo and normal maps and
  use the wrap term; compare close-ups with the films' stills before E2 moves on.
- **The kit cannot be separated from the document runtime** for the beat export: then the export runs the kit in node
  and samples its timelines into beat clips (camera and root keys baked per beat).
- **Hair cards** need sorting care with alpha: alpha-to-coverage on Medium and High, alpha test on Low.

## 9. Rules that do not change

Everything in `CLAUDE.md` and `docs/GAME_PLAN.md`: everyone is 20 to 26, light skin, brown eyes, long women-fitted
hair for the women and short hair for the men; only the women fart; the sister never farts, is never in a session or
a fart cut scene; smirks, sniff first, deep natural sounds; Dressed and Underwear everywhere with POV, Bare only in
sessions with POV off, never a bare woman from the front below the shoulders; only self-made, CC0 or CC-BY assets.
