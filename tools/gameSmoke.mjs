// The game's smoke check (GAME_BATCHES.md S1 step 9, lane LB item 10): `npm run game:smoke`. Plays the game in headless
// Chrome on the GPU (tools/gameDriver.mjs): the title, the creator, free roam (walking, POV), the fridge and feeding
// her, a forced fart and the Sniff cut scene, "want more?", a floor face-sit session with the bar pressed until he
// faints, the faint and the result card, back to the house; then (LB) a friend coming over, a dinner session behind
// the stools with two girls taking turns, the seat box, a bedtime face-sit at night, and a night's sleep to the next
// morning; and Continue from the save. On the lean runtime (W1) he also goes upstairs and back: "E Go upstairs" at
// the foot of the stairs, the landing, "E Go downstairs" at the top, the entrance hall again. W3 (lean): movie night from her offer (the couch real sit) and dinner behind her
// chair. Screenshots go to
// game-runner/shots/LC/smoke/ (look at them); a page error or a
// step that never happens fails the check (exit code 1). The first run on a fresh profile compiles every shader
// (several minutes); later runs reuse Chrome's shader cache.
// W6 (the lean runtime): "Yes, lie me down" after the stove Sniff plays the lie-down cut scene and the session on the
// kitchen floor (shots s13b-s13e of the intro); then a session on the rug where she asks about going bare once his meter
// passes 40, "Take them off", V puts his eyes on air (POV works with Bare since 2026-11-29) (w01-w05).
// W5 (the lean runtime, tools/gameSmokeW5.mjs): the fart box, hide and seek's closet, "Want me on all fours?" on the rug,
// her box idea after a Sniff and hide and seek offered in free roam (x01-x12).
/* global window, document */
import { join } from 'node:path';
import { measureFps, ROOT, shot, sleep, startGame, waitLoaded } from './gameDriver.mjs';
import { w5Steps } from './gameSmokeW5.mjs';

// The lean runtime by default (the game's; E3C), '--engine studio' for the old one (the dev server's only); the output folder is the first argument that is not a flag.
const ARGS = process.argv.slice(2);
const ENGINE = ARGS.includes('--engine') ? ARGS[ARGS.indexOf('--engine') + 1] : (process.env.GAME_ENGINE ?? 'lean');
const LEAN = ENGINE === 'lean';
const OUT = ARGS.find((a, i) => !a.startsWith('--') && ARGS[i - 1] !== '--engine') ?? join(ROOT, 'game-runner', 'shots', LEAN ? 'E1' : 'LC', LEAN ? 'smoke-lean' : 'smoke');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const steps = [];
let failed = null;

const g = await startGame({ log: false, engine: ENGINE });
const { page } = g;
// Clicks and evaluations never wait forever (the driver's default is no timeout, for the first slow load).
page.setDefaultTimeout(180_000);
page.on('pageerror', (e) => log('PAGE ERROR', String(e).slice(0, 400)));
const state = () => page.evaluate(() => window.passOut.state());
const waitFor = async (what, fn, arg, timeout = 120_000) => {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 250 });
  } catch (e) {
    throw new Error(`never happened: ${what} (${String(e).split('\n')[0]})`, { cause: e });
  }
};
const step = async (name, run) => {
  log('step:', name);
  await run();
  steps.push(name);
};
const snap = async (name) => log('shot', await shot(page, OUT, name));
/** Sophie at the stove (else, on the studio runtime, the sink). */
const sophieCooks = () => page.evaluate((lean) => (lean ? window.passOut.sophieAt('cook') : window.passOut.girlPlace('sophie', 'cook') ?? window.passOut.girlPlace('sophie', 'wash_up')), LEAN);
/** A question inside a session (the escalation): the 'keep going' answer where there is one, else the first. */
const answerQuestion = () => page.evaluate(() => {
  const d = window.passOut.game.get().dialog;
  // W6: after his answer her reply shows in the box (no choices) while the session is still between beats.
  if (!d || !d.choices?.length) return null;
  const keep = d.choices.find((c) => ['no', 'keep', 'stay', 'bed'].includes(c.id)) ?? d.choices[0];
  window.passOut.game.set({ dialog: null });
  d.onPick(keep.id);
  return `${d.text} -> ${keep.label}`;
});

try {
  await step('title', async () => {
    await waitFor('the title', () => window.passOut.state().phase === 'title', undefined, 600_000);
    await sleep(800);
    await snap('s01-title');
    // E3C: her chance offers (the box idea after a Sniff, hide and seek in free roam: engine/offers.ts) never come by
    // luck in the middle of another step; W5's own steps raise them to 1.
    if (LEAN) {
      await page.evaluate(async () => {
        const m = await import('/src/game/engine/offers.ts');
        Object.assign(m.OFFER_CHANCE, { boxIdea: 0, hidePerMinute: 0 });
      });
    }
  });

  await step('creator', async () => {
    await page.click('[data-testid="new-game"]');
    await waitFor('the creator', () => window.passOut.state().phase === 'creator');
    await page.fill('[data-testid="creator-name"]', 'Theo');
    await page.click('text=Face 2');
    await page.click('text=Side part');
    await page.click('text=Built');
    await page.click('[data-testid="tol-average"]');
    await page.click('[data-testid="dress-dressed"]');
    await waitLoaded(page, { quietMs: 3000 });
    await sleep(1500);
    await snap('s02-creator');
  });

  await step('free roam', async () => {
    await page.click('[data-testid="creator-start"]');
    await waitFor('free roam', () => window.passOut.state().phase === 'roam', undefined, 900_000);
    await waitLoaded(page);
    log('fps (free roam, idle):', await measureFps(page, 3000));
    await snap('s03-roam');
  });

  await step('walk and POV', async () => {
    await page.evaluate(() => window.passOut.input.hold('KeyW', true));
    await sleep(1800);
    await snap('s04-walk');
    await page.evaluate(() => window.passOut.input.hold('KeyW', false));
    log('fps (walking):', await measureFps(page, 1500));
    await page.evaluate(() => window.passOut.input.press('KeyV'));
    await sleep(900);
    await snap('s05-pov');
    await page.evaluate(() => window.passOut.input.press('KeyV'));
    await sleep(400);
    const s = await state();
    if (s.camMode !== 'third') throw new Error('V did not switch back to third person');
  });

  await step('fridge and feeding', async () => {
    await page.evaluate(() => { window.passOut.stock('beans'); window.passOut.teleport(-7.0, -3.6, 200); });
    await sleep(600);
    await waitFor('the fridge prompt', () => window.passOut.state().prompt?.label === 'Open the fridge');
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('the fridge menu', () => window.passOut.state().fridgeOpen);
    await sleep(300);
    await snap('s06-fridge');
    await page.click('[data-testid="food-beans"]');
    await waitFor('carrying the beans', () => window.passOut.state().carrying === 'beans');
    // Her mornings vary (lane LB's schedules): Sophie in the kitchen for this step (the stove, else the sink), the others
    // wherever they are.
    await sophieCooks();
    await waitFor('Sophie cooking', () => window.passOut.state().sophie.state === 'doing');
    const her = (await state()).sophie;
    // Beside her, north of the island (the strip between the island and the counter), facing her.
    await page.evaluate((h) => window.passOut.teleport(h.x + 0.5, h.z + 0.4, -125), her);
    await waitFor('the give prompt for Sophie', () => window.passOut.state().prompt?.label?.startsWith('Give the beans to Sophie'));
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('the beans eaten', () => window.passOut.state().carrying === null && window.passOut.state().save.girls.sophie.digesting.length > 0);
    await sleep(1800);
    await snap('s07-eating');
    // Three hours pass: the beans' gas arrives.
    await page.evaluate(() => window.passOut.skip(185));
    const gas = (await state()).save.girls.sophie.gas;
    log('her gas after digesting:', gas.toFixed(1));
    if (gas < 50) throw new Error(`the beans did not digest (gas ${gas})`);
  });

  await step('a fart and the Sniff cut scene', async () => {
    // At the stove (three hours later she may have walked off), then he stands a few metres from her.
    await sophieCooks();
    await waitFor('her activity', () => window.passOut.state().sophie.state === 'doing', undefined, 120_000);
    const her = (await state()).sophie;
    // A metre behind her, north of the island, looking at her.
    await page.evaluate((h) => window.passOut.teleport(h.x + 0.9, h.z + 0.45, -115), her);
    await sleep(500);
    await page.evaluate(() => window.passOut.forceFart());
    await waitFor('the Sniff prompt', () => window.passOut.state().prompt?.kind === 'sniff');
    await sleep(500);
    await snap('s08-sniff-prompt');
    // The prompt lasts about 4 s; a slow frame can outlast it: fart again, then press F (the key the button presses).
    if ((await state()).prompt?.kind !== 'sniff') {
      await page.evaluate(() => window.passOut.forceFart());
      await waitFor('the Sniff prompt again', () => window.passOut.state().prompt?.kind === 'sniff');
    }
    await page.evaluate(() => window.passOut.input.press('KeyF'));
    await waitFor('the cut scene', () => window.passOut.state().phase === 'cutscene', undefined, 60_000);
    await waitLoaded(page, { quietMs: 1500 });
    const marks = [[1.0, 's09-cut-walk'], [3.6, 's10-cut-kneel'], [5.3, 's11-cut-sniff'], [6.6, 's12-cut-smirk']];
    for (const [t, name] of marks) {
      await waitFor(`cut scene at ${t} s`, (x) => window.passOut.playback.get().time >= x || window.passOut.state().phase !== 'cutscene', t, 60_000);
      await snap(name);
    }
    await waitFor('want more?', () => !!window.passOut.state().dialog, undefined, 60_000);
    await sleep(1500);
    await snap('s13-want-more');
  });

  await step('the session', async () => {
    await page.click('[data-testid="choice-yes"]');
    if (LEAN) {
      // W6: the lie-down cut scene first, where they are (the Sniff was at the stove: the kitchen floor): her line, he
      // lies down, she steps over his head, his eyes as she sits, seated.
      await waitFor('the lie-down cut scene', () => ['cutscene', 'session'].includes(window.passOut.state().phase), undefined, 60_000);
      for (const [t, name] of [[1.0, 's13b-intro-line'], [3.9, 's13c-intro-lying'], [5.4, 's13d-intro-pov'], [7.6, 's13e-intro-seated']]) {
        await waitFor(`the intro at ${t} s`, (x) => window.passOut.playback.get().time >= x || window.passOut.state().phase !== 'cutscene', t, 60_000);
        if ((await state()).phase !== 'cutscene') break;
        await snap(name);
      }
    }
    await waitFor('the session', () => window.passOut.state().phase === 'session', undefined, 60_000);
    await waitLoaded(page, { quietMs: 1500 });
    await snap('s14-session-start');
    let presses = 0;
    let shotBeat = false;
    // A session lasts a minute or two in play since the balance (lane LC); slow headless frames stretch it further.
    const deadline = Date.now() + 600_000;
    while (Date.now() < deadline) {
      const ui = await page.evaluate(() => window.passOut.session());
      const phase = await page.evaluate(() => window.passOut.state().phase);
      if (phase !== 'session' || ui.phase === 'faint' || ui.phase === 'done') break;
      if (ui.phase === 'ask') {
        const answered = await answerQuestion();
        if (answered) log('question:', answered);
        else await sleep(200);
        continue;
      }
      if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.035) {
        await page.evaluate(() => window.passOut.input.press('Space'));
        presses++;
        log('bar press', presses, 'meter', ui.meter.toFixed(1), 'gas', ui.gas.toFixed(1));
        if (!shotBeat) {
          await sleep(200);
          await snap('s15-bar-hit');
          await sleep(2600);
          await snap('s16-beat-fart');
          await sleep(1700);
          await snap('s17-beat-sniff');
          // His eyes (POV: on with Dressed), then back to the film cameras.
          await page.evaluate(() => window.passOut.input.press('KeyV'));
          await sleep(700);
          await snap('s17b-session-pov');
          await page.evaluate(() => window.passOut.input.press('KeyV'));
          shotBeat = true;
        }
        await sleep(300);
      } else await sleep(20);
    }
    await waitFor('PASSED OUT', () => window.passOut.session().passedOut || window.passOut.state().phase === 'result', undefined, 60_000);
    if (await page.evaluate(() => window.passOut.session().passedOut)) {
      await sleep(500);
      await snap('s18-passed-out');
    }
    await waitFor('the result card', () => window.passOut.state().phase === 'result', undefined, 60_000);
    await sleep(800);
    await snap('s19-result');
    const result = await page.evaluate(() => window.passOut.session().result);
    log('result:', JSON.stringify({ outcome: result.outcome, farts: result.record.farts, deadly: result.record.deadly, run: result.record.longestRun }));
    if (result.outcome !== 'fainted') throw new Error(`he did not faint (${result.outcome})`);
  });

  await step('back to the house', async () => {
    await page.click('[data-testid="result-continue"]');
    await waitFor('free roam again', () => window.passOut.state().phase === 'roam', undefined, 120_000);
    await waitLoaded(page, { quietMs: 2000 });
    await snap('s20-roam-after');
  });

  // --- W1: the upstairs (the lean runtime's house has two storeys) ----------------------------------------------
  if (LEAN) {
    await step('upstairs and back', async () => {
      // At the foot of the stairs, facing them (yaw toward the first steps).
      await page.evaluate(() => window.passOut.teleport(6.1, 4.6, (Math.atan2(5.5 - 6.1, 4.8 - 4.6) * 180) / Math.PI, 0));
      await waitFor('the Go upstairs prompt', () => window.passOut.state().prompt?.label === 'Go upstairs', undefined, 30_000);
      await sleep(400);
      await snap('u01-go-upstairs');
      await page.evaluate(() => window.passOut.input.press('KeyE'));
      await waitFor('upstairs', () => window.passOut.state().player?.level === 1 && !window.passOut.roam()?.stairs.busy, undefined, 30_000);
      await sleep(500);
      const up = await state();
      log('upstairs:', JSON.stringify({ room: up.player.room, x: up.player.x.toFixed(2), z: up.player.z.toFixed(2) }));
      if (up.player.room !== 'landing') throw new Error(`upstairs he is in ${up.player.room}, not on the landing`);
      await snap('u02-landing');
      // A few steps into the landing and back round to the stairs: the way down.
      await page.evaluate(() => window.passOut.input.hold('KeyW', true));
      await sleep(900);
      await page.evaluate(() => window.passOut.input.hold('KeyW', false));
      await page.evaluate(() => window.passOut.teleport(5.4, 0.6, 0));
      await waitFor('the Go downstairs prompt', () => window.passOut.state().prompt?.label === 'Go downstairs', undefined, 30_000);
      await sleep(400);
      await snap('u03-go-downstairs');
      await page.evaluate(() => window.passOut.input.press('KeyE'));
      await waitFor('downstairs', () => window.passOut.state().player?.level === 0 && !window.passOut.roam()?.stairs.busy, undefined, 30_000);
      await sleep(500);
      const down = await state();
      if (down.player.room !== 'entrance') throw new Error(`back down he is in ${down.player.room}, not the entrance hall`);
      await snap('u04-back-down');
    });
  }

  // --- W6: going bare on the rug (the lean runtime): her question once his meter passes 40, "Take them off", POV refused
  if (LEAN) {
    await step('going bare on the rug', async () => {
      await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 39.8, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 90 } } })));
      await page.evaluate(() => window.passOut.sessionNow({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], room: 'living' }));
      await waitFor('the rug session', () => window.passOut.state().phase === 'session', undefined, 120_000);
      await waitFor('the bar', () => window.passOut.session().phase === 'aim', undefined, 60_000);
      await snap('w01-rug-session');
      await page.evaluate(() => window.passOut.input.press('Space'));
      await waitFor('her question', () => window.passOut.session().phase === 'ask' && !!window.passOut.state().dialog, undefined, 60_000);
      await sleep(1500);
      await snap('w02-bare-question');
      log('question:', await page.evaluate(() => {
        const d = window.passOut.game.get().dialog;
        window.passOut.game.set({ dialog: null });
        d.onPick('off');
        return `${d.text} -> ${d.choices.find((c) => c.id === 'off')?.label}`;
      }));
      await waitFor('the bar again', () => window.passOut.session().phase === 'aim', undefined, 60_000);
      await page.evaluate(() => window.passOut.input.press('KeyV'));
      await sleep(600);
      const ui = await page.evaluate(() => window.passOut.session());
      // POV works with Bare too (the user, 2026-11-29; core/dress.ts povAllowed): V puts his eyes on air, V again back.
      if (!ui.pov || ui.povOff) throw new Error(`POV did not come on while she is bare (pov ${ui.pov}, povOff ${ui.povOff})`);
      await snap('w03-bare-pov');
      await page.evaluate(() => window.passOut.input.press('KeyV'));
      await page.evaluate(() => window.passOut.input.press('Space'));
      await sleep(3000);
      await snap('w04-bare-beat');
      await page.evaluate(() => window.passOut.endSessionNow());
      await waitFor('free roam after the rug', () => window.passOut.state().phase === 'roam', undefined, 120_000);
      await sleep(1500);
      await snap('w05-roam-after');
    });
  }

  // --- W5: the fart box, the closet, all fours on the rug, the story's ways in (the lean runtime) ---------------------
  if (LEAN) await w5Steps({ page, step, snap, waitFor, log, sleep });

  // --- Lane LB: more girls, more positions, the night (the studio runtime; the lean one has them from E2) ------------
  if (!LEAN) {
  /** Presses the bar near its middle `n` times (each after the bar comes back), with a shot of the first beat. */
  const playBeats = async (name, n) => {
    let presses = 0;
    const deadline = Date.now() + 120_000;
    while (presses < n && Date.now() < deadline) {
      const ui = await page.evaluate(() => window.passOut.session());
      if (ui.phase === 'faint' || ui.phase === 'done') break;
      if (ui.phase === 'ask') {
        const answered = await answerQuestion();
        if (answered) log('question:', answered);
        else await sleep(200);
      } else if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.05) {
        await page.evaluate(() => window.passOut.input.press('Space'));
        presses++;
        if (presses === 1) {
          await sleep(3000);
          await snap(`${name}-beat`);
        }
        await sleep(400);
      } else await sleep(25);
    }
    if (presses < n) throw new Error(`${name}: only ${presses} of ${n} farts on the bar`);
  };
  /** A session from a request: it starts, plays `farts` farts, ends (the card), back to the house. */
  const session = async (name, req, farts, check) => {
    // These sessions run back to back with no time between them: his meter rests as it would in play (it drains between
    // sessions), or the carried-over meter makes him faint on the first fart of the next one.
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 0 })));
    await page.evaluate((r) => window.passOut.sessionNow(r), req);
    await waitFor(`the ${name} session`, () => window.passOut.state().phase === 'session', undefined, 120_000);
    await waitLoaded(page, { quietMs: 1500 });
    await sleep(1500);
    await snap(`${name}-start`);
    await playBeats(name, farts);
    if (check) await check();
    await page.evaluate(() => window.passOut.endSessionNow());
    await waitFor(`free roam after the ${name}`, () => window.passOut.state().phase === 'roam', undefined, 120_000);
    await waitLoaded(page, { quietMs: 1500 });
  };

  await step('a friend comes over', async () => {
    await page.evaluate(() => window.passOut.teleport(6.3, 1.6, 0));
    await page.evaluate(() => { void window.passOut.visit('kiki', true); });
    await sleep(2500);
    await snap('l01-kiki-arrives');
    await waitFor('Kiki at an activity', () => window.passOut.state().girls.some((g) => g.id === 'kiki' && g.state === 'doing'), undefined, 120_000);
    // Gas for the sessions to come.
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80 }, kiki: { ...s.girls.kiki, gas: 80 } } })));
  });

  await step('dinner behind the stools, two girls taking turns', async () => {
    await session('l02-dinner', { situation: 'dinner', position: 'behind_chair', girls: ['sophie', 'kiki'] }, 3, async () => {
      const ui = await page.evaluate(() => window.passOut.session());
      log('dinner: farts', ui.farts, 'turn', ui.girl, 'girls', JSON.stringify(ui.girls));
      if (ui.farts < 3) throw new Error('the dinner session played too few farts');
    });
  });

  await step('the seat box', async () => {
    await session('l03-seatbox', { situation: 'gaming', position: 'seat_box', girls: ['kiki'] }, 2);
  });

  await step('a bedtime face-sit at night', async () => {
    await page.evaluate(() => window.passOut.clockTo(22 * 60 + 40));
    await sleep(1500);
    await waitLoaded(page, { quietMs: 3000 });
    await snap('l04-night-roam');
    log('night roam:', JSON.stringify(await page.evaluate(() => {
      const w = window.passOut.roam();
      const s = window.passOut.state();
      const c = w?.camera;
      return { phase: s.phase, camMode: s.camMode, player: s.player, cam: c && { mode: c.mode, yaw: c.yaw, pitch: c.pitch, dist: c.dist, blocking: c.blocking } };
    })));
    await session('l05-bedtime', { situation: 'bedtime', position: 'bed_facesit', girls: ['sophie'] }, 2);
  });

  await step('a night', async () => {
    await page.evaluate(() => window.passOut.teleport(-0.25, 1.75, 180));
    await waitFor('the bed prompt', () => window.passOut.state().prompt?.label?.startsWith('Sleep'), undefined, 30_000);
    const day = (await state()).save.time;
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await sleep(900);
    await snap('l06-good-night');
    await waitFor('the next morning', (d) => {
      const s = window.passOut.state();
      return s.phase === 'roam' && s.save.time > d + 300 && s.save.time % 1440 >= 420 && s.save.time % 1440 < 500;
    }, day, 300_000);
    await waitLoaded(page, { quietMs: 2500 });
    await sleep(2000);
    await snap('l07-morning');
  });

  }

  // --- W3: the seated sessions on the lean runtime (docs/work/W3-seated.md): the couch real sit and dinner behind her
  // chair, each from its free roam way in (her offer) or straight from a request, two farts on the bar, back to the house.
  if (LEAN) {
    const pillowsShown = () => page.evaluate(() => {
      let shown = null;
      window.passOut.world().house.group.traverse((o) => {
        if (o.isMesh && o.userData.material === 'living:throw_pillows_01') shown = o.visible;
      });
      return shown;
    });
    /** A seated session: it starts, plays `farts` farts, the card is dropped, back to the house. */
    const seated = async (name, position, start, farts) => {
      await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80, mood: 60 } } })));
      await start();
      await waitFor(`the ${name} session`, (p) => window.passOut.state().phase === 'session' && window.passOut.session().position === p, position, 120_000);
      await sleep(1500);
      await snap(`w3-${name}-start`);
      if (position === 'couch_sit' && (await pillowsShown()) !== false) throw new Error('the couch session left the throw pillows in');
      let presses = 0;
      const deadline = Date.now() + 120_000;
      while (presses < farts && Date.now() < deadline) {
        const ui = await page.evaluate(() => window.passOut.session());
        if (ui.phase === 'faint' || ui.phase === 'done') break;
        if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.05) {
          await page.evaluate(() => window.passOut.input.press('Space'));
          presses++;
          if (presses === 1) {
            await sleep(3200);
            await snap(`w3-${name}-beat`);
          }
          await sleep(400);
        } else await sleep(25);
      }
      if (presses < farts) throw new Error(`${name}: only ${presses} of ${farts} farts on the bar`);
      log(`${name}: meter`, (await page.evaluate(() => window.passOut.session().meter)).toFixed(1));
      await page.evaluate(() => window.passOut.endSessionNow());
      await waitFor(`free roam after the ${name}`, () => window.passOut.state().phase === 'roam', undefined, 120_000);
      if (position === 'couch_sit' && (await pillowsShown()) !== true) throw new Error('the throw pillows did not come back after the couch session');
      await sleep(800);
      await snap(`w3-${name}-after`);
    };

    await step('movie night: her offer, the real sit on the couch', async () => {
      await seated('couch', 'couch_sit', async () => {
        // 21:00, she watches TV on the couch, he comes to her: she offers, he says yes.
        await page.evaluate(() => {
          window.passOut.clockTo(21 * 60);
          window.passOut.game.patchSave((s) => ({ ...s, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80, mood: 60 } } }));
          window.passOut.sophieAt('tv');
          window.passOut.teleport(-4.6, 2.9, 180);
        });
        await waitFor('her movie night offer', () => window.passOut.state().dialog?.speaker === 'Sophie', undefined, 30_000);
        log('offer:', (await state()).dialog.text);
        await snap('w3-couch-offer');
        await page.click('[data-testid="choice-yes"]');
      }, 2);
    });

    await step('dinner behind her chair, to the faint', async () => {
      // Glass nose and a high meter: the first farts finish him (the tap-out beat, PASSED OUT, her smirk, the card).
      const tolerance = (await state()).save.tolerance;
      await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, tolerance: 'glass', meter: 85, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80, mood: 60 } } })));
      await page.evaluate(() => window.passOut.sessionNow({ situation: 'dinner', position: 'behind_chair', girls: ['sophie'] }));
      await waitFor('the dinner session', () => window.passOut.state().phase === 'session' && window.passOut.session().position === 'behind_chair', undefined, 120_000);
      await sleep(1500);
      await snap('w3-dinner-start');
      let presses = 0;
      const deadline = Date.now() + 240_000;
      while (Date.now() < deadline) {
        const ui = await page.evaluate(() => window.passOut.session());
        if (ui.phase === 'faint' || ui.phase === 'done' || (await state()).phase !== 'session') break;
        if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.035) {
          await page.evaluate(() => window.passOut.input.press('Space'));
          presses++;
          if (presses === 1) {
            await sleep(3200);
            await snap('w3-dinner-beat');
          }
          await sleep(300);
        } else await sleep(20);
      }
      await waitFor('PASSED OUT at dinner', () => window.passOut.session().passedOut || window.passOut.state().phase === 'result', undefined, 60_000);
      if (await page.evaluate(() => window.passOut.session().passedOut)) {
        await sleep(400);
        await snap('w3-dinner-passed-out');
      }
      await waitFor('the dinner result card', () => window.passOut.state().phase === 'result', undefined, 60_000);
      const result = await page.evaluate(() => window.passOut.session().result);
      log('dinner result:', JSON.stringify({ outcome: result.outcome, farts: result.record.farts, presses }));
      if (result.outcome !== 'fainted') throw new Error(`he did not faint at dinner (${result.outcome})`);
      await snap('w3-dinner-result');
      await page.click('[data-testid="result-continue"]');
      await waitFor('free roam after dinner', () => window.passOut.state().phase === 'roam', undefined, 120_000);
      await page.evaluate((t) => window.passOut.game.patchSave((s) => ({ ...s, tolerance: t, meter: 0 })), tolerance);
      await sleep(800);
      await snap('w3-dinner-after');
    });
  }

  // --- W4: bedtime on the lean runtime (the bed face-sit from her offer at the bed, the dutch oven) -----------------
  if (LEAN) {
  /** Presses the bar near its middle until he faints (a shot of the first beat), PASSED OUT, the card, Continue. */
  const toFaint = async (name, position) => {
    let presses = 0;
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      const ui = await page.evaluate(() => window.passOut.session());
      if (ui.phase === 'faint' || ui.phase === 'done' || (await state()).phase !== 'session') break;
      if (ui.phase === 'ask') log('question:', await answerQuestion());
      else if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.05) {
        await page.evaluate(() => window.passOut.input.press('Space'));
        presses++;
        log(`${name}: bar press ${presses}, meter ${ui.meter.toFixed(1)}`);
        if (presses === 1) {
          await sleep(2600);
          await snap(`${name}-beat`);
        }
        await sleep(300);
      } else await sleep(20);
    }
    await waitFor(`${name}: PASSED OUT`, () => window.passOut.session().passedOut || window.passOut.state().phase === 'result', undefined, 60_000);
    if (await page.evaluate(() => window.passOut.session().passedOut)) await snap(`${name}-passed-out`);
    await waitFor(`${name}: the result card`, () => window.passOut.state().phase === 'result', undefined, 60_000);
    await sleep(800);
    await snap(`${name}-result`);
    const result = await page.evaluate(() => window.passOut.session().result);
    log(`${name}: ${JSON.stringify({ outcome: result.outcome, farts: result.record.farts, position })}`);
    if (result.outcome !== 'fainted') throw new Error(`${name}: he did not faint (${result.outcome})`);
    await page.click('[data-testid="result-continue"]');
    await waitFor(`${name}: free roam after`, () => window.passOut.state().phase === 'roam', undefined, 120_000);
  };
  /** Her gas full, his meter near the edge (a short session: a few farts to the faint). */
  const ready = () => page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 72, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 90, mood: 80 } } })));

  await step('W4: bedtime, her offer at the bed, the bed face-sit to the faint', async () => {
    await ready();
    await page.evaluate(() => window.passOut.clockTo(22 * 60 + 30));
    await page.evaluate(() => window.passOut.teleport(-0.25, 1.6, 0));
    await waitFor('the bed prompt', () => window.passOut.state().prompt?.label === 'Go to bed', undefined, 30_000);
    await snap('w4-01-go-to-bed');
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('her offer', () => !!window.passOut.state().dialog?.text, undefined, 30_000);
    await waitFor('her offer\'s choices', () => !document.querySelector('[data-testid="choice-bed_facesit"]')?.hasAttribute('disabled'), undefined, 30_000);
    await snap('w4-02-bed-offer');
    const own = await page.$('[data-testid="choice-bed_facesit"]');
    if (own) await own.click();
    else {
      // The bedtime scenes ask first (go to bed, stay up): up, and the session straight away.
      await page.evaluate(() => {
        const d = window.passOut.game.get().dialog;
        window.passOut.game.set({ dialog: null });
        d.onPick(d.choices.at(-1).id);
      });
      await waitFor('up again', () => window.passOut.state().phase === 'roam' && !window.passOut.state().dialog, undefined, 60_000);
      await page.evaluate(() => window.passOut.sessionNow({ situation: 'bedtime', position: 'bed_facesit', girls: ['sophie'] }));
    }
    await waitFor('the bed session', () => window.passOut.state().phase === 'session' && window.passOut.session().position === 'bed_facesit', undefined, 120_000);
    await sleep(1500);
    await snap('w4-03-bed-session');
    await toFaint('w4-04-bed', 'bed_facesit');
  });

  await step('W4: the dutch oven to the faint', async () => {
    await ready();
    await page.evaluate(() => window.passOut.sessionNow({ situation: 'bedtime', position: 'dutch_oven', girls: ['sophie'] }));
    await waitFor('the dutch oven', () => window.passOut.state().phase === 'session' && window.passOut.session().position === 'dutch_oven', undefined, 120_000);
    await sleep(1500);
    await snap('w4-05-dutch-oven');
    await toFaint('w4-06-dutch', 'dutch_oven');
    await sleep(1200);
    await snap('w4-07-roam-after');
  });
  }

  await step('continue from the save', async () => {
    const before = (await state()).save;
    await page.reload();
    await waitFor('the title again', () => !!window.passOut && window.passOut.state().phase === 'title', undefined, 600_000);
    await waitFor('Continue enabled', () => !document.querySelector('[data-testid="continue"]')?.hasAttribute('disabled'), undefined, 30_000);
    await snap('s21-title-continue');
    await page.click('[data-testid="continue"]');
    await waitFor('free roam from the save', () => window.passOut.state().phase === 'roam', undefined, 900_000);
    await waitLoaded(page, { quietMs: 2000 });
    const after = (await state()).save;
    log('save:', JSON.stringify({ name: after.him.name, faints: after.stats.faints, sessions: after.stats.sessions, time: after.time }));
    if (after.him.name !== before.him.name || after.stats.faints < 1) throw new Error('the save did not carry the game over');
    await snap('s22-continued');
  });

  if (g.errors.length) throw new Error(`page errors: ${g.errors.length} (${g.errors[0].slice(0, 200)})`);
} catch (error) {
  failed = error;
  log('FAILED:', String(error).slice(0, 500));
  try {
    await snap('s99-failure');
  } catch {
    // The page is gone.
  }
} finally {
  await g.close();
}

log(failed ? 'SMOKE FAILED' : 'SMOKE PASSED', `(${steps.length} steps: ${steps.join(', ')})`);
process.exit(failed ? 1 : 0);
