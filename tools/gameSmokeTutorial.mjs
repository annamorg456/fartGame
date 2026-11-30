// The tutorial's smoke check (docs/work/W2-tutorial.md): `npm run game:smoke:tutorial`. Plays the guided tutorial on the
// lean runtime in headless Chrome (tools/gameDriver.mjs, which holds the heavy-job lock): New game with no saved game
// asks "Play the tutorial first?", Yes, the creator (Start the tutorial), then every step through the game's own inputs
// (mouse look, W and Shift, V, E at the fridge and at Sophie, the dialog's number keys, F, Space on the bar, Enter on the
// card, T, Esc), the end card, Start your game, and checks the fresh world (day 1 at 08:00, the creator's look, tolerance
// and dress, nothing counted, the save written). Then the title's Tutorial button with that save: Skip, the card warns
// that a new game replaces it, Back to the tutorial, Skip, Back to the title, and the save is untouched. Screenshots of
// every step go to game-runner/shots/W2/tutorial/ (look at them). A page error or a step that never comes fails it.
/* global window, document */
import { join } from 'node:path';
import { ROOT, shot, sleep, startGame } from './gameDriver.mjs';

// `--size 1920x1080` plays it at another window size (the coach's layout); the output folder is the first argument that
// is not a flag.
const ARGS = process.argv.slice(2);
const SIZE = ARGS.includes('--size') ? ARGS[ARGS.indexOf('--size') + 1] : '1280x720';
const [WIDTH, HEIGHT] = SIZE.split('x').map(Number);
const OUT = ARGS.find((a, i) => !a.startsWith('--') && ARGS[i - 1] !== '--size') ?? join(ROOT, 'game-runner', 'shots', 'W2', 'tutorial');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const steps = [];
let failed = null;

const g = await startGame({ log: false, engine: 'lean', query: 'tutorialAsk', width: WIDTH || 1280, height: HEIGHT || 720 });
const { page } = g;
page.setDefaultTimeout(180_000);
page.on('pageerror', (e) => log('PAGE ERROR', String(e).slice(0, 400)));
const state = () => page.evaluate(() => window.passOut.state());
const beat = () => page.evaluate(async () => {
  const { useTutorialUi } = await import('/src/game/world/tutorialUi.ts');
  return useTutorialUi.getState().coach?.beat ?? null;
});
const waitFor = async (what, fn, arg, timeout = 120_000) => {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 200 });
  } catch (e) {
    throw new Error(`never happened: ${what} (${String(e).split('\n')[0]})`, { cause: e });
  }
};
/** Waits until the coach is on beat `id`. */
const waitBeat = async (id, timeout = 60_000) => {
  const until = Date.now() + timeout;
  let now = null;
  while (Date.now() < until) {
    now = await beat();
    if (now === id) return;
    await sleep(150);
  }
  throw new Error(`never happened: the tutorial beat ${id} (still on ${now})`);
};
const step = async (name, run) => {
  log('step:', name);
  await run();
  steps.push(name);
};
const snap = async (name) => log('shot', await shot(page, OUT, name));
const press = (code) => page.evaluate((c) => window.passOut.input.press(c), code);
const hold = (code, on) => page.evaluate(([c, o]) => window.passOut.input.hold(c, o), [code, on]);
/** Turns him (and the camera) toward x, z and holds W until `done` (re-aiming every half second). */
const walkTo = async (x, z, done, timeout = 25_000) => {
  const until = Date.now() + timeout;
  try {
    while (Date.now() < until) {
      if (await done()) return;
      await page.evaluate(([tx, tz]) => {
        const s = window.passOut.state();
        const yaw = (Math.atan2(tx - s.player.x, tz - s.player.z) * 180) / Math.PI;
        window.passOut.teleport(s.player.x, s.player.z, yaw);
        window.passOut.input.hold('KeyW', true);
      }, [x, z]);
      await sleep(450);
    }
    throw new Error(`could not walk to ${x.toFixed(2)}, ${z.toFixed(2)}`);
  } finally {
    await hold('KeyW', false);
  }
};
const programs = () => page.evaluate(() => window.passOut.programs().length);
/** Finishes the dialog's typewriter (Space) and picks choice `n` with its number key. */
const answer = async (n = 1) => {
  await page.keyboard.press('Space');
  await sleep(250);
  await page.keyboard.press(String(n));
};

try {
  let freshSeed = null;

  await step('title', async () => {
    await waitFor('the title', () => window.passOut?.state().phase === 'title', undefined, 600_000);
    // No saved game: New game asks about the tutorial.
    await page.evaluate(async () => {
      const { clearSlot } = await import('/src/game/world/saveSlot.ts');
      await clearSlot();
    });
    await sleep(600);
    await snap('t01-title');
  });

  await step('the question', async () => {
    await page.click('[data-testid="new-game"]');
    await waitFor('Play the tutorial first?', () => !!document.querySelector('[data-testid="tutorial-ask"]'));
    await sleep(300);
    await snap('t02-ask');
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    if (focused !== 'tutorial-yes') throw new Error(`Yes is not the default (focus on ${focused})`);
    await page.click('[data-testid="tutorial-yes"]');
  });

  await step('the creator', async () => {
    await waitFor('the creator', () => window.passOut.state().phase === 'creator');
    const label = await page.textContent('[data-testid="creator-start"]');
    if (!/tutorial/i.test(label ?? '')) throw new Error(`the creator's Start says "${label}"`);
    await page.fill('[data-testid="creator-name"]', 'Theo');
    await page.click('text=Face 2');
    await page.click('text=Side part');
    await page.click('[data-testid="tol-tough"]');
    await page.click('[data-testid="dress-underwear"]');
    await sleep(1500);
    await snap('t03-creator');
    await page.click('[data-testid="creator-start"]');
  });

  let programsAtStart = 0;
  await step('1 look around', async () => {
    await waitFor('the tutorial world', () => window.passOut.state().phase === 'roam' && window.passOut.game.get().tutorial, undefined, 900_000);
    await waitBeat('look');
    await sleep(1500);
    programsAtStart = await programs();
    const save = (await state()).save;
    log('tutorial save:', JSON.stringify({ tolerance: save.tolerance, dress: save.dress, gas: save.girls.sophie.gas, fridge: save.fridge }));
    if (save.tolerance !== 'glass') throw new Error(`the tutorial is not on Glass nose (${save.tolerance})`);
    await snap('t04-look');
    for (let i = 0; i < 14; i++) {
      await page.evaluate((dy) => window.passOut.input.look(55, dy), i % 2 ? 6 : -6);
      await sleep(120);
    }
    await waitBeat('walk');
  });

  await step('2 walk and sneak', async () => {
    await sleep(900);
    await snap('t05-walk-marker');
    const m = await page.evaluate(() => {
      const o = window.passOut.world().scene.getObjectByName('tutorial-marker');
      return o && o.visible ? { x: o.position.x, z: o.position.z } : null;
    });
    if (!m) throw new Error('no floor marker');
    log('marker at', m.x.toFixed(2), m.z.toFixed(2));
    await walkTo(m.x, m.z, async () => (await beat()) !== 'walk');
    await waitBeat('sneak');
    await hold('ShiftLeft', true);
    await hold('KeyW', true);
    await sleep(900);
    await snap('t06-sneak');
    await waitBeat('pov', 15_000).finally(async () => {
      await hold('KeyW', false);
      await hold('ShiftLeft', false);
    });
    log('programs: at the start', programsAtStart, 'after the marker', await programs());
    if ((await programs()) > programsAtStart) throw new Error('the floor marker added a GPU program after loading');
  });

  await step('3 his eyes', async () => {
    await press('KeyV');
    await waitBeat('third');
    await sleep(700);
    await snap('t07-pov');
    await press('KeyV');
    await waitBeat('to_fridge');
    await sleep(900);
    await snap('t08-to-fridge');
  });

  await step('4 the fridge', async () => {
    await page.evaluate(() => window.passOut.teleport(-6.2, -2.6, -150));
    await walkTo(-7.0, -3.55, async () => (await beat()) !== 'to_fridge');
    await waitBeat('open_fridge');
    await sleep(500);
    await snap('t09-open-fridge');
    await press('KeyE');
    await waitBeat('pick_food');
    await sleep(500);
    await snap('t10-pick-food');
    await page.click('[data-testid="food-curry"]');
    await waitBeat('to_sophie');
    await sleep(700);
    await snap('t11-to-sophie');
  });

  await step('5 feed her', async () => {
    await page.evaluate(() => window.passOut.teleport(-4.6, 3.9, -150));
    const her = (await state()).sophie;
    await walkTo(her.x, her.z, async () => (await beat()) !== 'to_sophie');
    await waitBeat('give');
    await sleep(500);
    await snap('t12-give');
    await press('KeyE');
    await waitBeat('gas_bar');
    await sleep(2400);
    const gas = (await state()).save.girls.sophie.gas;
    log('her gas after the food:', gas.toFixed(1));
    if (gas < 60) throw new Error(`the food did not digest at once (gas ${gas})`);
    await snap('t13-gas-bar');
    await page.click('[data-testid="tutorial-next"]');
    await waitBeat('talk');
    await sleep(500);
    await snap('t14-talk');
  });

  await step('6 talk', async () => {
    await press('KeyE');
    await waitBeat('answer');
    await sleep(1600);
    await snap('t15-answer');
    const until = Date.now() + 90_000;
    let picks = 0;
    while ((await beat()) === 'answer' && Date.now() < until) {
      if ((await state()).dialog) {
        await answer(1);
        picks++;
        await sleep(900);
      } else await sleep(250);
    }
    log('talk answers:', picks);
    await waitBeat('sniff');
  });

  await step('7 sniff', async () => {
    await sleep(1800);
    await snap('t16-sniff');
    await press('KeyF');
    await waitBeat('watch');
    await sleep(2600);
    await snap('t17-cutscene');
    await waitBeat('want_more', 60_000);
    await sleep(1600);
    await snap('t18-want-more');
    await answer(1);
  });

  await step('8 the session', async () => {
    await waitBeat('bar', 60_000);
    await sleep(2800);
    await snap('t19-bar');
    const deadline = Date.now() + 300_000;
    let shotRun = false;
    let shotMeter = false;
    let presses = 0;
    while (Date.now() < deadline) {
      const s = await state();
      if (s.phase === 'result') break;
      const ui = await page.evaluate(() => window.passOut.session());
      // Her questions between beats (going bare, all fours): answered as a player does, the first choice, with the coach on
      // (the session waits for it).
      if (await page.evaluate(() => (window.passOut.game.get().dialog?.choices?.length ?? 0) > 0)) {
        log('her question:', await page.evaluate(() => window.passOut.game.get().dialog.text));
        await sleep(600);
        await answer(1);
        await sleep(600);
        continue;
      }
      const b = await beat();
      if (b === 'run' && ui.phase === 'run' && !shotRun) {
        await snap('t20-run');
        shotRun = true;
      }
      if (b === 'meter' && !shotMeter && ui.phase !== 'faint') {
        await snap('t21-meter');
        shotMeter = true;
      }
      if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.04) {
        await press('Space');
        presses++;
        log('bar press', presses, 'meter', ui.meter.toFixed(1), 'gas', ui.gas.toFixed(1));
        await sleep(300);
      } else await sleep(20);
    }
    await waitFor('the result card', () => window.passOut.state().phase === 'result', undefined, 60_000);
    await waitBeat('result');
    await sleep(1000);
    await snap('t22-result');
    const result = await page.evaluate(() => window.passOut.session().result);
    log('result:', JSON.stringify({ outcome: result.outcome, farts: result.record.farts, deadly: result.record.deadly, run: result.record.longestRun }));
    if (result.outcome !== 'fainted') throw new Error(`he did not pass out (${result.outcome})`);
    await page.keyboard.press('Enter');
  });

  await step('9 the last tips', async () => {
    await waitBeat('fast', 90_000);
    await sleep(800);
    await snap('t23-fast');
    await hold('KeyT', true);
    await sleep(700);
    await snap('t23b-fast-held');
    await waitBeat('wait', 10_000).finally(() => hold('KeyT', false));
    await sleep(500);
    await snap('t24-wait');
    await page.click('[data-testid="tutorial-next"]');
    await waitBeat('menu');
    await sleep(400);
    await snap('t25-menu-tip');
    await page.keyboard.press('Escape');
    await waitFor('the Esc menu', () => !!document.querySelector('[data-testid="pause"]'));
    await sleep(400);
    await snap('t26-pause');
    await page.keyboard.press('Escape');
    await waitBeat('freeplay');
    await sleep(400);
    await snap('t27-freeplay');
    await page.keyboard.press('Enter');
    await waitFor('the end card', () => document.querySelector('[data-testid="tutorial-card"]')?.getAttribute('data-kind') === 'done');
    await sleep(500);
    await snap('t28-done');
    if (await page.$('[data-testid="tutorial-title"]')) throw new Error('Back to the title offered with no saved game');
  });

  await step('the fresh world', async () => {
    await page.click('[data-testid="tutorial-start"]');
    await waitFor('the fresh world', () => {
      const s = window.passOut.state();
      return s.phase === 'roam' && !window.passOut.game.get().tutorial;
    }, undefined, 120_000);
    await sleep(1500);
    const s = await state();
    const save = s.save;
    const stored = await page.evaluate(async () => {
      const { loadSlot } = await import('/src/game/world/saveSlot.ts');
      return loadSlot();
    });
    const coach = await page.$('[data-testid="tutorial-coach"], [data-testid="tutorial-skip"]');
    log('fresh save:', JSON.stringify({ time: save.time, tolerance: save.tolerance, dress: save.dress, name: save.him.name, stats: save.stats, records: save.records, meter: save.meter, gas: save.girls.sophie.gas, fridge: save.fridge }));
    const problems = [];
    if (save.time < 480 || save.time > 540) problems.push(`time ${save.time}`);
    if (save.tolerance !== 'tough') problems.push(`tolerance ${save.tolerance}`);
    if (save.dress !== 'underwear') problems.push(`dress ${save.dress}`);
    if (save.him.name !== 'Theo' || save.him.face !== 1 || save.him.hair !== 'side_part') problems.push(`look ${JSON.stringify(save.him)}`);
    if (Object.values(save.stats).some((v) => v !== 0)) problems.push(`stats ${JSON.stringify(save.stats)}`);
    if (Object.keys(save.records).length) problems.push(`records ${JSON.stringify(save.records)}`);
    if (save.meter > 0.5) problems.push(`meter ${save.meter}`);
    if (save.girls.sophie.digesting.length || save.girls.sophie.flavour) problems.push('Sophie still digesting the tutorial\'s food');
    if (!stored || stored.seed !== save.seed || stored.stats.sessions !== 0 || stored.tolerance !== 'tough') problems.push(`stored save ${JSON.stringify(stored && { seed: stored.seed, stats: stored.stats })}`);
    if (coach) problems.push('the coach is still on screen');
    if (problems.length) throw new Error(`the fresh world is wrong: ${problems.join('; ')}`);
    freshSeed = save.seed;
    await snap('t29-fresh-world');
  });

  await step('the Tutorial button with a saved game, Skip, Back to the title', async () => {
    await page.keyboard.press('Escape');
    await waitFor('the Esc menu', () => !!document.querySelector('[data-testid="pause"]'));
    await page.click('[data-testid="quit"]');
    await waitFor('the title', () => window.passOut.state().phase === 'title');
    await waitFor('Continue', () => /Theo/.test(document.querySelector('[data-testid="continue"]')?.textContent ?? ''), undefined, 15_000);
    await sleep(400);
    await snap('t30-title-continue');
    await page.click('[data-testid="tutorial"]');
    await waitFor('the creator', () => window.passOut.state().phase === 'creator');
    await page.click('[data-testid="creator-start"]');
    await waitFor('the tutorial world again', () => window.passOut.state().phase === 'roam' && window.passOut.game.get().tutorial, undefined, 300_000);
    await waitBeat('look');
    await page.click('[data-testid="tutorial-skip"]');
    await waitFor('the Skip card', () => document.querySelector('[data-testid="tutorial-card"]')?.getAttribute('data-kind') === 'skipped');
    const warn = await page.textContent('[data-testid="tutorial-replaces"]');
    if (!/Theo, day 1/.test(warn ?? '')) throw new Error(`the card does not name the saved game (${warn})`);
    await sleep(400);
    await snap('t31-skip-card');
    await page.click('[data-testid="tutorial-resume"]');
    await waitFor('back in the tutorial', () => !document.querySelector('[data-testid="tutorial-card"]') && !!document.querySelector('[data-testid="tutorial-coach"]'));
    await page.click('[data-testid="tutorial-skip"]');
    await waitFor('the Skip card again', () => !!document.querySelector('[data-testid="tutorial-card"]'));
    await page.click('[data-testid="tutorial-title"]');
    await waitFor('the title after the tutorial', () => window.passOut.state().phase === 'title' && !window.passOut.game.get().tutorial);
    await sleep(600);
    const stored = await page.evaluate(async () => {
      const { loadSlot } = await import('/src/game/world/saveSlot.ts');
      return loadSlot();
    });
    if (!stored || stored.seed !== freshSeed || stored.tolerance !== 'tough') throw new Error('the saved game changed');
    await snap('t32-title-after');
  });

  if (g.errors.length) throw new Error(`page errors: ${g.errors.length} (${g.errors[0].slice(0, 200)})`);
} catch (error) {
  failed = error;
  log('FAILED:', String(error).slice(0, 600));
  try {
    await snap('t99-failure');
  } catch {
    // The page is gone.
  }
} finally {
  await g.close();
}

log(failed ? 'TUTORIAL SMOKE FAILED' : 'TUTORIAL SMOKE PASSED', `(${steps.length} steps: ${steps.join(', ')})`);
process.exit(failed ? 1 : 0);
