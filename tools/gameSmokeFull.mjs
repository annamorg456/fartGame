// The full smoke check (lane LC, GAME_BATCHES S3.7): `npm run game:smoke:full`. The real game with the story and the
// random events on (scripted browsers start with them off, LA D13), over a whole in-game day: chapter 1 from its
// first beat to its end (the intro with Sophie and Chiara, POV, feeding Sophie, a sniff, "want more?", the first
// session to the faint, Chiara walking in, dinner behind her chair, Chiara's announcement and chapter 2), one request
// (guess what I ate: her fart, his sniff, the guess), the night in their bed to the next morning, and Continue from
// the save with the story's progress. Whatever the director draws in between is answered "not now" (its talk lines
// are stepped through). Screenshots in game-runner/shots/LC/full/ (look at them); a page error or a step that never
// happens fails it (exit code 1).
// E3C: the lean runtime by default (the game's; `--engine studio` for the old one): the same day, a friend's visit, and one
// step per free play scenario after it (tools/gameSmokeFreePlay.mjs). `--only story` or `--only free` runs one half,
// `--scenarios a,b` only those.
/* global window, document */
import { join } from 'node:path';
import { measureFps, ROOT, shot, sleep, startGame, waitLoaded } from './gameDriver.mjs';
import { freePlaySteps } from './gameSmokeFreePlay.mjs';

const ARGS = process.argv.slice(2);
const option = (name, fallback) => (ARGS.includes(`--${name}`) ? ARGS[ARGS.indexOf(`--${name}`) + 1] : fallback);
const ENGINE = option('engine', process.env.GAME_ENGINE ?? 'lean');
const LEAN = ENGINE === 'lean';
const ONLY = option('only', 'all');
const OUT = ARGS.find((a, i) => !a.startsWith('--') && !(ARGS[i - 1] ?? '').startsWith('--')) ?? join(ROOT, 'game-runner', 'shots', 'LC', LEAN ? 'full-lean' : 'full');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const steps = [];
let failed = null;

const g = await startGame({ log: false, engine: ENGINE });
const { page } = g;
page.setDefaultTimeout(180_000);
page.on('pageerror', (e) => log('PAGE ERROR', String(e).slice(0, 400)));
const state = () => page.evaluate(() => window.passOut.state());
const progress = () => page.evaluate(() => {
  const p = window.passOutLogic.logic.get().progress;
  return p && { chapter: p.chapter, beats: p.beats, flags: p.flags.length, counts: p.counts };
});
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

/** The dialog on screen now (speaker, text, choice ids), or null. */
const dialog = () => page.evaluate(() => {
  const d = window.passOut.game.get().dialog;
  return d ? { speaker: d.speaker, text: d.text, choices: d.choices.map((c) => c.id) } : null;
});
const pick = (id) => page.evaluate((c) => {
  const d = window.passOut.game.get().dialog;
  if (!d) return;
  window.passOut.game.set({ dialog: null });
  d.onPick(c);
}, id);

/**
 * Steps through the dialogs now on screen until none has come for a while: `yes` takes "yes" where it is offered (a
 * story beat we want), else "no" ("not now": the director's other offers); the other lines are stepped through.
 * `first` gets a shot of the first line. Returns the lines seen.
 */
const talkThrough = async ({ yes = false, first = null, quietMs = 2500, max = 40 } = {}) => {
  const seen = [];
  let quiet = Date.now();
  for (let i = 0; i < max * 10 && seen.length < max; i++) {
    const d = await dialog();
    if (!d) {
      if (Date.now() - quiet > quietMs) break;
      await sleep(250);
      continue;
    }
    if (first && !seen.length) {
      await sleep(1600);
      await snap(first);
    }
    seen.push(`${d.speaker}: ${d.text.slice(0, 90)}`);
    const c = d.choices.includes('yes') ? (yes ? 'yes' : 'no') : d.choices.includes('no') ? 'no' : d.choices.includes('keep') ? 'keep' : d.choices[0];
    await sleep(600);
    await pick(c);
    quiet = Date.now();
    await sleep(400);
  }
  return seen;
};

/** Sophie at the stove (else, on the studio runtime, the sink), and him at (dx, dz) from her facing `yaw`. */
const nearSophie = async (dx, dz, yaw) => {
  await page.evaluate((lean) => (lean ? window.passOut.sophieAt('cook') : window.passOut.girlPlace('sophie', 'cook') ?? window.passOut.girlPlace('sophie', 'wash_up')), LEAN);
  const her = (await state()).sophie;
  await page.evaluate(([h, x, z, y]) => window.passOut.teleport(h.x + x, h.z + z, y), [her, dx, dz, yaw]);
};

/** Free roam with nothing on screen (the director's events handled: "not now", lines stepped through). */
const settle = async (what, timeout = 240_000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const s = await state();
    if (s.dialog) {
      log(`(${what}) the director:`, (await talkThrough({ quietMs: 1200 })).join(' | '));
      continue;
    }
    if (await page.evaluate(() => !!window.passOutLogic.request.getState().screen)) {
      await page.evaluate(() => window.passOutLogic.closeScreen());
      continue;
    }
    if (s.phase === 'session') {
      // A session the director started without asking (none in chapter 1; a dare later): end it.
      log(`(${what}) a session the director started: ended`);
      await page.evaluate(() => window.passOut.endSessionNow());
      await sleep(1500);
      continue;
    }
    if (s.phase === 'result') {
      // A card on screen: Continue (just after our own Continue it is only on its way out).
      if (await page.$('[data-testid="result-continue"]')) await page.click('[data-testid="result-continue"]').catch(() => undefined);
      await sleep(1000);
      continue;
    }
    if (s.phase === 'roam' && !(await page.evaluate(() => window.passOutLogic.director()?.['running'] ?? false))) return;
    await sleep(400);
  }
  throw new Error(`never settled: ${what}`);
};

/**
 * Waits for `fn` in free roam while answering whatever the director brings up meanwhile (its talk lines, "not now" to
 * its offers); `redo` puts the scene back the way the step wants it after a talk scene moved things.
 */
const until = async (what, fn, { timeout = 120_000, redo = null } = {}) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.evaluate(fn)) return;
    if (await dialog()) {
      log(`(${what}) the director:`, (await talkThrough({ quietMs: 900 })).join(' | '));
      await settle(what);
      if (redo) await redo();
      continue;
    }
    await sleep(250);
  }
  throw new Error(`never happened: ${what}`);
};

/** Presses the bar near its middle until `stop` (the questions answered "keep going"); shots of the first beats. */
const playSession = async (name, stop, maxMs = 600_000) => {
  let presses = 0;
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const ui = await page.evaluate(() => ({ ...window.passOut.session(), gamePhase: window.passOut.state().phase }));
    if (stop(ui)) break;
    if (ui.phase === 'ask') {
      log(`${name} question:`, (await talkThrough({ quietMs: 600, max: 1 })).join(' | '));
      continue;
    }
    if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.04) {
      await page.evaluate(() => window.passOut.input.press('Space'));
      presses++;
      log(`${name} press ${presses}: meter ${ui.meter.toFixed(1)}, gas ${ui.gas.toFixed(1)}`);
      if (presses === 1) {
        await sleep(3000);
        await snap(`${name}-beat`);
      }
      await sleep(300);
    } else await sleep(25);
  }
  return presses;
};
// (A cut scene inside the session, her getting on all fours, is not its end.)
const fainted = (ui) => (ui.gamePhase !== 'session' && ui.gamePhase !== 'cutscene') || ui.phase === 'faint' || ui.phase === 'done';

/**
 * Story beat `id`: whenever the director brings it up (by itself at the hour, or drawn now when it is due), its lines
 * are stepped through and its offer taken; anything else the director brings up meanwhile gets "not now".
 */
const awaitBeat = async (id, { first = null, timeout = 240_000, ready = async () => true } = {}) => {
  const until = Date.now() + timeout;
  let drewAt = 0;
  while (Date.now() < until) {
    if ((await progress()).beats.includes(id)) return;
    if (await dialog()) {
      const last = await page.evaluate(() => window.passOutLogic.log().at(-1)?.card ?? '');
      if (last === `story_${id}`) {
        log(`beat ${id}:`, (await talkThrough({ yes: true, first })).join(' | '));
        return;
      }
      log('(the director)', (await talkThrough({ quietMs: 900 })).join(' | '));
      continue;
    }
    const s = await state();
    if (s.phase === 'roam' && Date.now() - drewAt > 15_000 && (await ready())) {
      await page.evaluate(() => window.passOutLogic.drawNow());
      drewAt = Date.now();
    }
    await sleep(500);
  }
  throw new Error(`the beat ${id} never came`);
};

try {
  if (ONLY !== 'free') {
  await step('title (story and random events on)', async () => {
    await waitFor('the title', () => window.passOut?.state().phase === 'title' && !!window.passOutLogic, undefined, 600_000);
    await page.evaluate(() => {
      const l = window.passOutLogic.logic;
      l.set({ settings: { ...l.get().settings, events: true, hints: true } });
    });
    await sleep(500);
    await snap('f01-title');
  });

  await step('creator', async () => {
    await page.click('[data-testid="new-game"]');
    await waitFor('the creator', () => window.passOut.state().phase === 'creator');
    await page.fill('[data-testid="creator-name"]', 'Theo');
    await page.click('[data-testid="tol-average"]');
    await page.click('[data-testid="dress-dressed"]');
    await waitLoaded(page, { quietMs: 3000 });
    await page.click('[data-testid="creator-start"]');
  });

  await step('chapter 1 begins: Sophie and Chiara in the kitchen', async () => {
    await waitFor('free roam', () => ['roam', 'cutscene'].includes(window.passOut.state().phase), undefined, 900_000);
    await waitLoaded(page);
    await waitFor('the intro beat', () => !!window.passOut.game.get().dialog, undefined, 180_000);
    log('intro:', (await talkThrough({ first: 'f02-intro' })).join(' | '));
    await settle('after the intro');
    const p = await progress();
    log('progress:', JSON.stringify(p));
    if (!p?.beats.includes('ch1_intro')) throw new Error('the intro beat did not count');
    await sleep(1500);
    log('fps (free roam):', await measureFps(page, 3000));
    await snap('f03-roam-hint');
  });

  await step('POV (goal 1)', async () => {
    await settle('before POV');
    await page.evaluate(() => window.passOut.input.press('KeyV'));
    await until('his eyes', () => window.passOut.state().camMode === 'pov', { redo: () => page.evaluate(() => window.passOut.input.press('KeyV')) });
    await sleep(900);
    await snap('f04-pov');
    await page.evaluate(() => window.passOut.input.press('KeyV'));
    await sleep(400);
  });

  await step('feed Sophie (goal 2)', async () => {
    await settle('before the fridge');
    const atFridge = () => page.evaluate(() => { window.passOut.stock('beans'); window.passOut.teleport(-7.0, -3.6, 200); });
    await atFridge();
    await until('the fridge prompt', () => window.passOut.state().prompt?.label === 'Open the fridge', { redo: atFridge });
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('the fridge menu', () => window.passOut.state().fridgeOpen);
    await sleep(400);
    await snap('f05-fridge');
    await page.click('[data-testid="food-beans"]');
    const bySophie = () => nearSophie(0.5, 0.4, -125);
    await bySophie();
    await until('the give prompt', () => window.passOut.state().prompt?.label?.startsWith('Give the beans to Sophie'), { redo: bySophie });
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('the beans eaten', () => window.passOut.state().save.girls.sophie.digesting.length > 0);
    await sleep(1200);
    await snap('f06-fed');
    // The beans digest (three game hours; the director's hours in between are answered).
    await page.evaluate(() => window.passOut.skip(185));
    await settle('the beans digesting');
    log('Sophie:', JSON.stringify((await state()).save.girls.sophie));
  });

  await step('a sniff (goal 3), "want more?" and the first faint (goal 4)', async () => {
    // Her chance to have the box idea instead of "want more?" (the lean runtime) is off: the chapter wants the floor.
    if (LEAN) {
      await page.evaluate(async () => {
        const m = await import('/src/game/engine/offers.ts');
        Object.assign(m.OFFER_CHANCE, { boxIdea: 0, hidePerMinute: 0 });
      });
    }
    await nearSophie(0.9, 0.45, -115);
    await sleep(500);
    await settle('before the sniff');
    await page.evaluate(() => window.passOut.forceFart());
    await waitFor('the Sniff prompt', () => window.passOut.state().prompt?.kind === 'sniff');
    await page.evaluate(() => window.passOut.input.press('KeyF'));
    await waitFor('the cut scene', () => window.passOut.state().phase === 'cutscene', undefined, 60_000);
    await waitLoaded(page, { quietMs: 1500 });
    await waitFor('the sniff', () => window.passOut.playback.get().time >= 5.3 || window.passOut.state().phase !== 'cutscene', undefined, 60_000);
    await snap('f07-sniff');
    // "Want more?" (her yes is "Yes. Lie me down."); anything else the director brings up first gets "not now".
    const wantMore = () => page.evaluate(() => window.passOut.game.get().dialog?.choices.some((c) => c.label.includes('Lie me down')) ?? false);
    for (let i = 0; i < 20 && !(await wantMore()); i++) {
      await waitFor('want more?', () => !!window.passOut.game.get().dialog, undefined, 90_000);
      if (!(await wantMore())) log('(before want more) the director:', (await talkThrough({ quietMs: 300, max: 1 })).join(' | '));
    }
    if (!(await wantMore())) throw new Error('no "want more?" after the sniff');
    await sleep(1200);
    await snap('f08-want-more');
    await pick('yes');
    await waitFor('the session', () => window.passOut.state().phase === 'session', undefined, 90_000);
    await waitLoaded(page, { quietMs: 1500 });
    const n = await playSession('f09-session', fainted);
    await waitFor('PASSED OUT', () => window.passOut.session().passedOut || window.passOut.state().phase === 'result', undefined, 90_000);
    if (await page.evaluate(() => window.passOut.session().passedOut)) await snap('f10-passed-out');
    await waitFor('the result card', () => window.passOut.state().phase === 'result', undefined, 90_000);
    await sleep(800);
    await snap('f11-result');
    const r = await page.evaluate(() => window.passOut.session().result);
    log('first session:', JSON.stringify({ presses: n, outcome: r.outcome, farts: r.record.farts, faintAt: r.record.faintAt }));
    if (r.outcome !== 'fainted') throw new Error(`he did not faint (${r.outcome})`);
    // The best hit's replay: the session's timeline sought back to it, then the card again.
    if (await page.$('[data-testid="result-replay-button"]')) {
      await page.click('[data-testid="result-replay-button"]');
      await waitFor('the replay', () => !!document.querySelector('[data-testid="result-replay"]'), undefined, 10_000);
      await sleep(2500);
      await snap('f11b-replay');
      await waitFor('the card after the replay', () => !!document.querySelector('[data-testid="result-card"]'), undefined, 60_000);
    }
    await page.click('[data-testid="result-continue"]');
    // Back in the house the director may bring something up at once (a talk line): answered on the way.
    await settle('back to the house');
    await waitLoaded(page, { quietMs: 2000 });
  });

  await step('Chiara walks in (goal 5)', async () => {
    await awaitBeat('ch1_walk_in', { first: 'f12-walk-in' });
    await settle('after the walk-in');
    if (!(await progress()).beats.includes('ch1_walk_in')) throw new Error('the walk-in beat did not play');
  });

  await step('a request: guess what I ate', async () => {
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: Math.max(40, s.girls.sophie.gas), flavour: 'beans' } } })));
    const run = page.evaluate(() => window.passOutLogic.runRequest('guess_food', 'sophie'));
    await waitFor('her ask', () => !!window.passOut.game.get().dialog, undefined, 120_000);
    log('ask:', (await talkThrough({ yes: true })).join(' | '));
    await waitFor('the guess act', () => window.passOut.state().phase === 'session', undefined, 120_000);
    await waitLoaded(page, { quietMs: 1500 });
    await playSession('f13-guess-act', (ui) => ui.gamePhase !== 'session', 120_000);
    await waitFor('the guess screen', () => !!document.querySelector('[data-testid="guess"]'), undefined, 120_000);
    await sleep(600);
    await snap('f14-guess');
    await page.click('[data-testid="guess-beans"]').catch(async () => page.click('[data-testid^="guess-"]'));
    await sleep(600);
    await snap('f15-guess-result');
    await page.click('[data-testid="request-done"]');
    await run;
    await settle('after the request');
    log('progress:', JSON.stringify((await progress()).counts));
  });

  await step('dinner behind her chair (the evening)', async () => {
    await page.evaluate(() => window.passOut.clockTo(18 * 60 + 30));
    // In play he feeds her again in the afternoon; the smoke gives her the gas.
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80, mood: Math.max(70, s.girls.sophie.mood) } } })));
    await awaitBeat('ch1_dinner', { first: 'f16-dinner-ask' });
    await waitFor('the dinner session', () => window.passOut.state().phase === 'session', undefined, 120_000);
    await waitLoaded(page, { quietMs: 1500 });
    await snap('f17-dinner');
    await playSession('f18-dinner', fainted);
    await waitFor('the result card', () => window.passOut.state().phase === 'result', undefined, 120_000);
    await sleep(800);
    await snap('f19-dinner-result');
    await page.click('[data-testid="result-continue"]');
    // Back in the house the director may bring something up at once (a talk line): answered on the way.
    await settle('back to the house');
    await waitLoaded(page, { quietMs: 2000 });
  });

  await step('chapter 1 ends: Chiara\'s announcement, chapter 2', async () => {
    await settle('after dinner');
    // She has to be home (her evenings out): half an hour at a time until she is.
    const chiaraHome = () => page.evaluate(() => window.passOut.state().girls.some((x) => x.id === 'chiara' && x.state !== 'leaving'));
    for (let tries = 0; tries < 8 && !(await chiaraHome()); tries++) {
      log('Chiara is out: half an hour later');
      await page.evaluate(() => window.passOut.skip(30));
      await settle('waiting for Chiara');
    }
    await awaitBeat('ch1_end', { first: 'f20-announcement', ready: chiaraHome });
    await settle('after the announcement');
    const p = await progress();
    log('progress:', JSON.stringify(p));
    if (p.chapter !== 2) throw new Error(`still in chapter ${p.chapter}`);
    await sleep(800);
    await snap('f21-chapter-2');
  });

  await step('a friend\'s visit', async () => {
    // Kiki comes in through the front door, goes to her first activity, and can be talked to; then she goes home.
    await settle('before the visit');
    if (!(await page.evaluate(() => window.passOut.state().girls.some((x) => x.id === 'kiki')))) {
      await page.evaluate(() => void window.passOut.visit('kiki', true));
      await until('Kiki in the house', () => window.passOut.state().girls.some((x) => x.id === 'kiki'));
    }
    await until('Kiki at an activity', () => window.passOut.state().girls.some((x) => x.id === 'kiki' && x.state === 'doing'));
    const toKiki = async () => {
      const k = (await state()).girls.find((x) => x.id === 'kiki');
      // Beside her on the walking grid, facing her (her stand spot: a seat is left a step in front).
      await page.evaluate(async (at) => {
        await window.passOut.teleport(at.x + 0.7, at.z + 0.5, 0);
        const p = window.passOut.roam().player;
        await window.passOut.teleport(p.x, p.z, (Math.atan2(at.x - p.x, at.z - p.z) * 180) / Math.PI);
      }, k);
    };
    await toKiki();
    await until('the talk prompt for Kiki', () => window.passOut.state().prompt?.label === 'Talk to Kiki', { redo: toKiki });
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    await waitFor('Kiki\'s line', () => window.passOut.game.get().dialog?.speaker === 'Kiki', undefined, 20_000);
    await sleep(1200);
    await snap('f21b-kiki');
    log('Kiki:', (await talkThrough({ quietMs: 1500 })).join(' | '));
    await settle('after the visit');
    await page.evaluate(() => void window.passOut.visit('kiki', false));
    await until('Kiki gone home', () => !window.passOut.state().girls.some((x) => x.id === 'kiki'), { timeout: 180_000 });
  });

  await step('the night in their bed, the next morning', async () => {
    const m = (await state()).save.time % 1440;
    // (Before 22:30: from then on Sophie asks about bed by herself.)
    if (m < 20 * 60) await page.evaluate(() => window.passOut.clockTo(21 * 60 + 30));
    await settle('the night');
    // The night's light set compiles behind the loading screen first.
    await waitLoaded(page, { quietMs: 2500 });
    await settle('the night');
    const atBed = () => page.evaluate(() => window.passOut.teleport(-0.25, 1.75, 180));
    await atBed();
    // The lean runtime's bed plays bedtime's scene first (engine/bedScene.ts: bed or stay up; she is empty tonight, so
    // they sleep; the nights with her: tools/bedFlow.mjs); the studio's sleeps at once.
    await until('the bed prompt', () => /^(Sleep|Go to bed)/.test(window.passOut.state().prompt?.label ?? ''), { redo: atBed });
    const before = (await state()).save.time;
    if (LEAN) await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 5, digesting: [] } } })));
    await page.evaluate(() => window.passOut.input.press('KeyE'));
    if (LEAN) {
      await waitFor('her question at the bed', () => window.passOut.game.get().dialog?.choices.some((c) => c.id === 'bed') ?? false, undefined, 30_000);
      await sleep(800);
      await snap('f21c-bed-offer');
      await pick('bed');
    }
    await sleep(900);
    await snap('f22-good-night');
    // The clock jumps to the morning; then whatever the director brings up at once is answered.
    await waitFor('the next morning', (d) => {
      const s = window.passOut.state();
      return s.save.time > d + 300 && s.save.time % 1440 >= 470 && s.save.time % 1440 < 600;
    }, before, 300_000);
    await settle('the morning');
    await waitLoaded(page, { quietMs: 2500 });
    await settle('the morning');
    await sleep(1500);
    await snap('f23-morning');
    const s = (await state()).save;
    log('morning:', JSON.stringify({ day: Math.floor(s.time / 1440) + 1, minute: s.time % 1440, meter: s.meter, fridge: s.fridge, chiaraGas: s.girls.chiara.gas }));
    if (s.meter !== 0) throw new Error('his meter did not empty overnight');
    if (s.girls.chiara.gas !== 0) throw new Error('the sister has gas');
  });

  await step('continue from the save (the story too)', async () => {
    await page.waitForFunction(() => true);
    await sleep(1500);
    await page.reload();
    await waitFor('the title again', () => !!window.passOut && window.passOut.state().phase === 'title', undefined, 600_000);
    await waitFor('Continue enabled', () => !document.querySelector('[data-testid="continue"]')?.hasAttribute('disabled'), undefined, 30_000);
    await page.evaluate(() => {
      const l = window.passOutLogic.logic;
      l.set({ settings: { ...l.get().settings, events: true, hints: true } });
    });
    await page.click('[data-testid="continue"]');
    await waitFor('free roam from the save', () => ['roam', 'cutscene'].includes(window.passOut.state().phase), undefined, 900_000);
    await settle('free roam from the save');
    await waitLoaded(page, { quietMs: 2000 });
    await waitFor('the story loaded', () => !!window.passOutLogic.logic.get().progress, undefined, 60_000);
    await settle('after Continue');
    const p = await progress();
    log('progress after Continue:', JSON.stringify({ chapter: p.chapter, beats: p.beats }));
    if (p.chapter !== 2) throw new Error('the story did not carry over');
    await snap('f24-continued');
  });

  log('director:', JSON.stringify(await page.evaluate(() => window.passOutLogic.log())));
  }

  if (LEAN && ONLY !== 'story') {
    await page.reload();
    await waitFor('the title before free play', () => !!window.passOut && window.passOut.state().phase === 'title' && !!window.passOutLogic, undefined, 120_000);
    await freePlaySteps({ page, step, snap, waitFor, log, sleep, errors: g.errors }, option('scenarios', null)?.split(',') ?? null);
  }
  if (g.errors.length) throw new Error(`page errors: ${g.errors.length} (${g.errors[0].slice(0, 200)})`);
} catch (error) {
  failed = error;
  log('FAILED:', String(error).slice(0, 500));
  try {
    await snap('f99-failure');
  } catch {
    // The page is gone.
  }
} finally {
  await g.close();
}

log(failed ? 'FULL SMOKE FAILED' : 'FULL SMOKE PASSED', `(${steps.length} steps: ${steps.join(', ')})`);
process.exit(failed ? 1 : 0);
