# Game plan: "Pass Out" (working title)

A browser game built on Scene Studio's engine. You play the guy. The girls want to fart on him, and your job is to
make it bigger: feed them, talk them into calling friends, walk into the right situations, until he passes out.
Every session ends when he faints; then the story moves on. Surreal, memetic, dumb on purpose.

Status: plan (2026-11-27), being built unattended in three batches (`GAME_BATCHES.md`). The user is away and asked
for no questions: every open decision is decided in section 15.

**The user's additions (2026-11-27), binding:** a separate fork (this folder), mainly for PC; random enough that it
can't be finished in one day for lack of scenarios; POV while walking; meaningful animations and camera movements;
the girlfriend cooking and farting at random, a **Sniff** button, and a cut scene where he goes there and sniffs, then
the cut scene ends and he gets up.

---

## 1. Pillars

1. **They want to.** The girls are always up for it. You never trick anyone; you supercharge it.
2. **You set it up, she delivers.** As him you prepare (food, dialog, situations). In a session you switch to her
   and time each fart on the bar.
3. **Every session ends in a faint.** Then the result card, a smirk, and the story goes on.
4. **It looks like the films.** Sessions use the films' camera sets, cuts and reactions, plus a POV camera.
5. **Meme tone.** Freeze-frame crash zooms, dramatic faints, deadpan dialog. Never mean, never gross-out gore.

## 2. Fixed rules

Carried over from the films (SPEC, `film-rules`), plus the game's own:

- Everyone is 20 to 26. Light skin, brown eyes. The women have long, women-fitted hair; the men short hair.
- Only women fart. The guys only take them (or judge them).
- **The sister never farts on him and is never in a session** (no face-sit, hips, all fours, box, nothing). She is
  the story connector: she invites her friends, sets up the sleepover and the contest, comments, and leaves the room
  when things start ("ugh, I'm out").
- Smirks and soft smiles, no laughs. He sniffs first, then reacts. Deep, natural fart sounds only (the recordings in
  `public/assets/sounds/farts`), never slowed or pitch-shifted, some in runs of 2 to 3.
- **Dress level**, picked at the start (changeable in settings):
  - *Dressed* (shorts, sweatpants, jeans) and *Underwear*: everywhere; the POV camera is on.
  - *Bare*: only inside sessions, under the film cameras; **POV off**. Free roam always uses Dressed or Underwear,
    because the free camera can't promise a safe angle.
  - In every mode the film camera rule holds: no camera shows a bare woman from the front below the shoulders.
- Assets: CC0, CC-BY (credited) or self-made only (`ASSETS_LICENSES.md`). The bar is inspired by Undertale's attack
  meter; no art, fonts, music or sounds from it or from any other game or meme.

## 3. Start of the game

1. **Him:** name, face, hair (short styles), body, underwear colour.
2. **Tolerance:** how much stink he takes before he faints.

   | Level | Meter | Feel |
   |---|---|---|
   | Glass nose | 60 | Faints fast; short sessions, easy |
   | Light | 80 | |
   | Average | 100 | The default |
   | Tough | 130 | |
   | Iron nose | 170 | Long sessions; the girls need a lot of food |

   High tolerance means more farts per session, which means a bigger score, but they need more gas to finish him
   (food planning matters more). Records keep the most farts before a faint per tolerance level.
3. **Dress level:** Dressed / Underwear / Bare (section 2).
4. Optional later: re-roll the friends' looks (from the cast presets).

## 4. The two modes

### 4.1 Free roam (as him)

- Walk the house (`public/assets/rooms/house`; later the empty rooms dressed as other places). WASD to walk,
  E to interact, mouse to look. Clips: the walks (happy, sneak, proud, glum), idles; a run clip still has to be made.
- **Camera:** third person behind him by default; **V switches to POV** (his eyes, a gentle head bob while
  walking). POV works in free roam always (free roam is never Bare).
- **The girls live their day.** Each girl has a schedule of activities with real animations and props: the girlfriend
  cooks at the stove, eats, washes up, watches TV on the couch, scrolls her phone in bed, games at the desk, stretches,
  gets something from the fridge, reads, folds laundry, calls a friend. Activities change by time of day and by day.
- **Random farts in free roam.** During an activity a girl with gas can fart at random (a calm body move, the cloud,
  a deep sound). A **Sniff** prompt appears for a few seconds (F key or a big on-screen button). Press it and a cut
  scene plays: the camera moves cinematically, he walks over, kneels or leans in behind her, sniffs (sniff first),
  reacts, she looks back with a smirk; the cut scene ends, he gets up and you have control again. Each activity has
  its own cut scene staging (at the stove, bent into the fridge, on the couch, at the desk, in bed). Ignoring the
  prompt is fine; sniffing raises her mood and his meter a little, and can lead to a session ("want more?").
- **Talk:** dialog boxes with a portrait, typewriter text and 2 to 4 choices.
- **Give food** from the fridge or the shop (section 6).
- **Requests:** a girl asks for something (section 8).
- **Time of day:** morning, day, evening, night. Actions take time; sleeping ends the day (and can start a session).
- **HUD:** his stink meter (it slowly drains between sessions), each girl's gas tank and mood, the clock.

### 4.2 Sessions (as her, with him on the receiving end)

A situation starts a session (section 5). The film camera takes over, and every fart is played through the bar
(section 7). The session ends when he faints, or fails when the girls run out of gas.

## 5. How sessions start

Sessions start from situations, partly at random. Each situation has conditions (the girls' gas, mood, time of day,
the room) and a weight; when it fires, the game asks or just goes.

| Situation | How it happens | Session starts as | Can turn into |
|---|---|---|---|
| A passing fart | A girl with gas farts near him in free roam. Prompt: "Go sniff?" | Hip sniff (standing) | Floor face-sit, all fours |
| Lying on the floor | He lies down to rest (living room rug) and she walks over | Floor face-sit (squat) | Real sit, fart box |
| Dinner | At dinner he kneels behind her chair, as in *Dinner judges* | Behind the chair | Floor face-sit |
| Movie night | On the couch, as in *Movie night* | Real sit on him on the couch | Seat war (two girls), dutch oven |
| Gaming | She games; he is in the box under her gaming chair (*Gamer girl*, *Seat box*) | Seat box | Fart box |
| Bedtime | He falls asleep; a girl climbs on the bed | Bed face-sit / dutch oven | Trio on the bed (*Three on his face*) |
| Hide and seek | He hides in the closet; she finds him | On all fours (the approved "kneel on all 4 farting" pose) | Floor face-sit |
| Board game | The floor game on faces (*Board game on faces*), with a second guy | Face-sit, two guys | Fart box |
| A dare | Truth or dare at the sleepover | Any unlocked position | |

**Escalation inside a session.** Sessions evolve. At set moments a girl asks, and you answer as him:

- "Should we use the fart box or keep face-sitting?"
- "Can my friend try?" (a second girl joins with her own gas)
- "Bed or floor?"
- "Want a break?" (yes: his meter drains a bit; no: a mood bonus)

The choices make every session play out differently. Positions unlock with mood and the story.

## 6. Food and gas

Each girl has a **gas tank** (0 to 100). Food fills it after a delay (digestion, in game hours) and gives the gas a
**flavour**, which changes how stinky it is and which kinds of fart come out. Gas also comes back slowly by itself.

| Food | Gas | Ready after | Stink | Leans to |
|---|---|---|---|---|
| Beans | +35 | 3 h | x1.2 | Long ones |
| Eggs | +25 | 2 h | x1.4 | Silent and deadly |
| Broccoli | +20 | 2 h | x1.1 | Many small ones |
| Fizzy drink | +15 | 30 min | x1.0 | Squeaks, runs of 2 to 3 |
| Cheese | +20 | 3 h | x1.3 | Deep rumbles |
| Garlic and onion | +15 | 1 h | x1.25 | |
| Protein shake | +30 | 2 h | x1.3 | |
| Curry | +30 | 2 h | x1.2 | Sputters |

The kind changes the cloud, the length and the strength. The sound stays a deep recording (the films' `deepFarts`
rule). Each girl has favourite foods (a mood bonus) and one she refuses. Food given to the sister only raises her
mood: a happy sister invites more friends.

## 7. The fart bar

When she is about to fart, the game switches to her: a bar across the bottom of the screen with a cursor sweeping
left and right. Press to stop it.

```
| dud | weak  | normal  | STRONG |DEADLY| STRONG | normal  | weak  | dud |
```

| Hit | Fart | Stink | Gas used |
|---|---|---|---|
| Dud | A tiny silent one | 2 | 2 |
| Weak | Squeak or puff | 5 | 4 |
| Normal | Puff or sputter | 10 | 8 |
| Strong | Long | 16 | 12 |
| Deadly | Deadly rumble | 24 | 18 |

- **Her gas widens the middle.** A full tank makes STRONG and DEADLY wider; near empty, it is mostly dud.
- **The cursor speeds up** a little with every fart in the session.
- **Runs:** after a STRONG or DEADLY hit, a quick second bar (half-width zones, 1 s to react) adds a short follow-up,
  and a third one can follow (the runs of 2 to 3).
- **Hold for a long one** (later): on a DEADLY hit, hold the key and keep a second cursor in a narrow zone to stretch
  it.
- **Rhythm:** the farts should come every 6 to 8 s, as in the films. A ring around the bar shows the timing: wait
  more than 8 s and his meter starts to recover.

### 7.1 Stink and his meter

```
stink    = hit stink x position strength x food stink x (1 + 0.1 per fart in the current run)
meter   += stink x 100 / tolerance
build-up: some positions keep a concentration C that adds C x k to the meter every second and fades slowly
recovery: no fart for 8 s or more and C near 0 -> the meter drains a little every second
faint    = meter reaches 100
```

| Position | Strength per fart | Build-up | Notes |
|---|---|---|---|
| Face-sit, real sit (full weight) | 1.7 | none | The stinkiest |
| Face-sit, squat | 1.5 | none | |
| On all fours | 1.2 | none | |
| Behind the chair (dinner) | 1.0 | low | |
| Hip sniff | 0.8 | none | He chose to sniff: a mood bonus |
| Seat box | 0.8 | medium | Gas stays under the seat |
| Dutch oven | 0.7 | medium | Under the blanket |
| Fart box | 0.6 | high | Weak per fart, the gas builds up in the box |
| Gas mask with the hose | 0.9 | high | A finisher, later in the story |
| Passing fart (free roam) | 0.4 | none | Small, anywhere |

These numbers are starting values to tune in play.

### 7.2 What happens on screen

Each bar hit becomes a film beat: the setup shot, the fart (cloud and sound), the cut to his face, **his sniff
first**, then his reaction. The reaction follows his meter: low means he enjoys it or just sniffs; high means a gag,
a cough, drumming the floor, a fist shake, tapping out. The girls smirk or soft-smile.

### 7.3 The faint and the result

At 100: he faints (`react_faint`, `fallen_knocked_out`, or eyes rolling on his face), a freeze-frame with a crash
zoom, a big "PASSED OUT" title, and the girls' smirks. Then the result card:

- number of farts, how many deadly, the longest run, time to faint
- the best hit (a replay of the deadliest one from the best camera)
- mood changes, unlocks

**Session failed:** every girl in the session is out of gas before he faints. "He survived... for now." There is no
penalty: feed them more and try again (or call a friend).

## 8. Requests and mini-games

A girl asks at random, or a story beat sets one up. Requests have a different goal from fainting.

| Request | The ask | Goal | Reward |
|---|---|---|---|
| Contest training | "So there is this game where who does the stinkiest fart wins, and we need training before doing it on the judge, can you help?" | **Rate, don't faint.** Each girl farts; his meter and his reaction measure the smell, then you rate the sound (1 to 5 plus a word: deep, long, sneaky...) and give a verdict per girl. A rating close to the hidden truth earns more. | Mood, a contest unlock |
| Guess what I ate | She farts, he sniffs, you pick the food from 3 to 4 options | Guess right | Mood, a new food in the shop |
| Sniff challenge | Blindfolded: which girl was it? | Guess right | Mood |
| The smell clinic | The nurses test him (*The smell clinic*) | Survive the tests | **Tolerance training** (a way to raise his meter if you want longer sessions) |
| Box roulette / laundry roulette | Luck games from the films | Win or lose, both funny | Food, items |
| Hide and seek | He hides; the seeker sniffs him out | Don't get found (you will) | A closet session |
| Truth or dare | At the sleepover | Pick dares | Unlocks positions |

The contest itself (chapter 5) uses the training: the girls compete, a guy is the judge, and you coach them on the
bar.

## 9. The story

Five chapters, each several in-game days (a chapter moves on when its goals are met, not on a fixed day). Names are
placeholders taken from the films' cast.

1. **Home.** You live with your girlfriend Sophie. Your sister Chiara has just moved in for a while (the story
   driver). The tutorial: walking, POV, talking, the fridge, Sophie cooking and farting, the **Sniff** cut scene,
   "want more?", the first floor face-sit session, the first faint. Chiara walks in, sees it, walks back out.
2. **Chiara's friends.** Chiara invites Kiki, Elena and Maya over; then the sleepover. Night sessions: bedtime, dutch
   oven, truth or dare, the trio on the bed. How many friends come depends on Chiara's mood.
3. **Game night.** The gaming chair and the seat box, the board game on faces with a second guy (Luca, another
   victim), the fart box. The "fart box or keep face-sitting?" choices grow here.
4. **The trials.** The friends set up a fart contest (with the training request), then the Fart Olympics. More guys
   join as judges and rivals (who lasts longer: a tolerance duel, side by side on the floor). The smell clinic.
5. **The championship.** Everyone, every position, the gas mask and the hose as the finale.

After the story: **free play**, with every unlocked girl, room and position and random days.

### 9.1 Variety: a game that doesn't run out in a day

- **Events are a weighted deck, not a script.** Each in-game hour the director draws from the events that fit (who is
  home, what they are doing, gas, mood, time, chapter), with cooldowns so the same thing doesn't come back soon.
- **Every event has variants:** where it happens, who, which activity, which cut scene staging, which lines. Lines
  are picked from pools (several per situation and per girl's personality), never the same twice in a row.
- **Days differ:** weekdays and weekends, schedules shuffled per day, friends who drop by or don't, random requests,
  random fridge contents, rare events (a power cut movie night, a lost bet, a hide and seek challenge).
- **Sessions differ:** start position, escalation offers, who joins, the bar's speed, her signature fart kinds.
- **A headless simulation** (pure `src/game/core`) plays many days and checks the variety: no empty hours, many
  different events per week, no event repeated too often in a day.

## 10. Cameras

- **Sessions:** each position uses its film camera set, made by the same code the films use
  (`tools/longFilms/shots.ts`: `faceSeatShots`, `uprightShots`, `boxShots`, `makeShots`). The cuts follow the films'
  pattern (`fartCuts`): setup, fart, his face, the reaction, with his side profile as the main shot.
- **POV:** a camera at his eyes, following his head animation, one per position. Press V to switch between Film and
  POV. Off with Bare.
- **Free roam:** third person behind him (collides with walls, never inside a body), V for POV.
- **Cut scenes:** authored camera moves (dolly, slow orbit, push-in on her hips from behind or the side, a cut to his
  face for the sniff), framed with the same rules as the films. They play through the timeline player where possible.

## 11. Sound and music

- Farts: the deep recordings (121 files), with runs of 2 to 3, never pitch-shifted, not slowed in slow motion.
- Him: sniff, cough, gag, groans. The girls: short spoken lines (later, with the talk system).
- Music and stingers: none in the assets yet. Find CC0 tracks, or generate them. A meme sting for the faint, made
  in-house (no copyrighted meme sounds).

## 12. Technical plan

### 12.1 Where it lives

A **separate fork** of the whole project at `Desktop\3dGame` (the user: "fork everything, since the film and videos
are totally different from the game, and both need to be kept"). The films stay in `Desktop\3dScenes`, untouched.
In the fork the game is `game.html` plus `src/game/`; `npm run game` starts it on port 5190. The engine can be
changed freely for the game.

```
src/game/
  core/      rules, no React, unit-tested: save state, stink model, gas and digestion, triggers, requests, dialog engine
  world/     free roam: player controller, collision, NPCs, interactions
  session/   SessionDirector: places the cast, picks shots, turns bar hits into beats, the faint
  ui/        React: HUD, dialog box, the bar, menus, result card
  data/      dialog scripts, foods, situations, chapters (TS or JSON)
```

### 12.2 What we reuse and what is new

| Reuse | From |
|---|---|
| Characters, outfits (bare, underwear, shorts, sweatpants, jeans), hair | `src/character`, `public/assets` |
| Clips: walks, idles, face-sits, box, all fours, faint, cough, gag, sniff | `public/assets/clips`, the clip library |
| Placing her on his face, him in a box, seats | the fit system (`src/interaction/fit`), `tools/longFilms/scene.ts` |
| Fart clouds, linger, colours | `src/particles` |
| Fart sounds, deep runs | `public/assets/sounds/farts`, `tools/deepFarts.ts` |
| Camera sets, cuts, reactions | `tools/longFilms/shots.ts`, `scene.ts`, `reactions.ts` |
| Freeze-frame and crash zoom | the timeline's time remap |
| Rooms and props (fridge, plates, boxes, gas masks) | `public/assets/rooms`, `props` |
| Collision | `three-mesh-bvh` (already installed) |

| New | |
|---|---|
| Player controller (walk, turn, interact) with collision | |
| NPC wandering and daily schedules | |
| SessionDirector: live beats while playing | the main technical risk, see 12.3 |
| The bar, HUD, dialog box, result card, menus | |
| Save slots (IndexedDB) | |
| Clips: run, eating, climbing onto the bed, a sleeping idle | made by the pipeline |
| Dialog portraits (each girl's smirk, soft smile, surprise) | rendered with the stills tool |

### 12.3 How a session plays (the main risk)

The films are whole timelines built ahead of time. A session is live: the next fart depends on the bar. The plan:

1. When the session starts, the director builds a small scene document: the room, the cast placed with the kit's
   functions, the position's camera set.
2. Each bar hit becomes a `Beat` (kind, who, his take) and is written into that document's timeline a moment ahead
   of the playhead (the fart event, the sound, the clips, the camera cuts), the same way the kit writes a film.
3. The normal timeline player plays it. Clouds, sounds, reactions and cuts look exactly like the films.

The session document is not the editor's document: no undo, no saving.

**The spike in G1** answers whether the timeline player handles a timeline that keeps growing while it plays. If it
doesn't, the director drives the mixer, particles and audio directly, reusing the same clip and shot choices.

The kit lives in `tools/longFilms` and is pure TypeScript (it only imports from `src/`), so the game can import it
as it is. Later the shared parts move to `src/filmkit/`, with `npm run templates` producing byte-identical templates.

### 12.4 Performance

- Target: 60 fps, never under 30, on this laptop (16 GB, AMD integrated GPU), with up to 4 girls and 2 guys in a
  session.
- The game gets its own quality profile in `src/quality` (as the editor has); film renders stay pixel-identical
  (`npm run parity`).
- Free roam loads only the characters in the scene; sessions load behind a short loading screen
  (`withSceneLoading`).
- G1 measures the real numbers (hair and soft tissue are the expensive parts).

### 12.5 Release

- Browser first: `npm run game` locally, then a build on itch.io (marked 18+ because of the Bare option).
- Desktop later, if wanted: the same build wrapped with Tauri. A signed exe (code-signing certificate) or a store
  (Steam, the Microsoft Store) avoids the "Windows protected your PC" warning.

## 13. Milestones

The build runs as three batches (S1, S2, S3) that together cover G1 to G7; `GAME_BATCHES.md` has their exact scope.
Each one ends playable. Typecheck, lint, tests and build pass.

| # | What | Done when |
|---|---|---|
| G1 | **First playable.** Him with tolerance and dress level, the living room, one girl (Sophie), the fridge with 3 foods, a passing fart, "go sniff?", a floor face-sit session with the bar, film cameras and POV, his meter, the faint and freeze-frame, the result card, one dialog. Plus the 12.3 spike and an fps measurement. | You can feed her, get a session, faint him, and see the score; fps is known |
| G2 | **The day loop.** Time of day, digestion, gas regen, sleep, triggers with weights: dinner behind the chair, bedtime face-sit. Escalation questions ("fart box or keep face-sitting?"). Session fail. Saves. | A full in-game day with 2 to 3 sessions that play differently |
| G3 | **Cast and story, chapters 1 and 2.** The sister and 3 friends, mood, calling friends, multi-girl sessions, dialog scripts, portraits. | Chapters 1 and 2 playable from start to end |
| G4 | **Positions.** Fart box, seat box, all fours, hip sniff, dutch oven, real sit, trio on the bed; the build-up model; a POV for each. | Every position in section 7.1 plays, tuned |
| G5 | **Requests.** Contest training (rating mode), guess what I ate, sniff challenge, the smell clinic (tolerance training), roulettes. | Each request plays and gives its reward |
| G6 | **Chapters 3 to 5.** Game night, moving in, the trials; the guys as judges and rivals; the finale. Free play. | The story can be finished |
| G7 | **Polish and release.** Music and stingers, menus, settings, balance, an itch.io build. | A build someone else can play |

## 14. Rules for building the game

- `src/game/core` imports no React; its rules have Vitest tests (stink model, digestion, triggers, the bar's zones,
  dialog conditions, saves).
- Nothing in the game changes the films: a change in shared code keeps `npm run templates` free of diffs, renders
  pixel-identical (`npm run parity`), and the film checks passing.
- Assets come through `asset-pipeline/` only.
- Files under ~400 lines, strict TypeScript, as in the studio.

## 15. Decisions (made 2026-11-27; the user is away and asked for no questions)

1. **Free-roam camera:** third person behind him, V for POV.
2. **Title:** "Pass Out" (can be renamed later).
3. **Food:** the fridge restocks every morning with a random selection (4 to 6 items); a phone delivery app in
   chapter 2 adds a pick of the day. No money.
4. **Names and looks:** the placeholders above; the girls' looks from the films' cast presets (long hair).
5. **Auto bar:** a setting ("Auto timing") for players who only want to watch; off by default.
6. **The game's page:** `game.html` (the studio editor stays at `index.html` for inspecting scenes).
