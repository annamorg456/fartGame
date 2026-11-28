// Lane LA's UI smoke check (docs/GAME_LANES.md LA 10): `npm run game:smoke:ui` (add `--roam` for the in-game part).
// One headless Chrome through tools/gameDriver.mjs (it holds the heavy-job lock): the game page's title and its
// settings; then the dev-only UI lab (src/game/ui/lab) with every LA screen set up by name and played a little (the
// rating game to its result, the clinic, the duel, truth or dare, the settings saved); with --roam, free roam in the
// real game (the story's first beat with portraits, a hint, the pause menu, the phone, a request from its ask to its
// screen, the director's events). Screenshots go to game-runner/shots/LA/ (look at them). A page error or a missing
// screen fails the check (exit code 1).
/* global window */
import { join } from 'node:path';
import { ROOT, shot, sleep, startGame, waitLoaded } from './gameDriver.mjs';

const OUT = join(ROOT, 'game-runner', 'shots', 'LA');
const ROAM = process.argv.includes('--roam');
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const steps = [];
let failed = null;

const g = await startGame({ log: false });
const { page } = g;
page.setDefaultTimeout(120_000);
const pageErrors = [];
page.on('pageerror', (e) => {
  pageErrors.push(String(e));
  log('PAGE ERROR', String(e).slice(0, 400));
});
const snap = async (name) => log('shot', await shot(page, OUT, name));
const step = async (name, run) => {
  log('step:', name);
  await run();
  steps.push(name);
};
const need = async (sel, what = sel) => {
  try {
    await page.waitForSelector(sel, { timeout: 30_000 });
  } catch (e) {
    throw new Error(`never showed: ${what}`, { cause: e });
  }
};
const click = (sel) => page.click(sel);
/** Steps through the open dialogs (Space finishes the text, then the first choice is clicked), slow frames or not. */
const throughDialogs = async (max = 40) => {
  for (let i = 0; i < max; i++) {
    if (!(await page.evaluate(() => !!window.passOut.state().dialog))) return;
    await page.keyboard.press('Space');
    await sleep(300);
    const btn = await page.$('[data-testid^="choice-"]:not([disabled])');
    if (btn) await btn.click().catch(() => undefined);
    await sleep(500);
  }
  throw new Error('a dialog never closed');
};

try {
  await step('game title', async () => {
    await page.waitForFunction(() => window.passOut?.state().phase === 'title', undefined, { timeout: 600_000 });
    await need('[data-testid="title-settings"]', 'the title\'s Settings button');
    await sleep(600);
    await snap('u01-title');
    await click('[data-testid="title-settings"]');
    await need('[data-testid="settings"]', 'the settings on the title');
    await snap('u02-title-settings');
    await click('[data-testid="title-keys"]');
    await need('[data-testid="keys"]', 'the key list');
    await snap('u03-title-keys');
    await click('[data-testid="title-panel-close"]');
  });

  if (ROAM) {
    await step('free roam: the story, hints, pause, phone, a request', async () => {
      // A scripted browser starts with LA's events and hints off (ui/logic/adapters.ts): on for this check.
      await page.evaluate(() => {
        const l = window.passOutLogic.logic;
        l.set({ settings: { ...l.get().settings, events: true, hints: true } });
        return window.passOut.quickStart({ tolerance: 'average', dress: 'dressed' });
      });
      await page.waitForFunction(() => window.passOut.state().phase === 'roam', undefined, { timeout: 900_000 });
      await waitLoaded(page);
      // The first story beat comes at once (Chiara has just moved in): a dialog with a portrait.
      await page.waitForFunction(() => !!window.passOut.state().dialog, undefined, { timeout: 60_000 });
      await sleep(2500);
      await snap('r01-intro-beat');
      await throughDialogs();
      try {
        await page.waitForFunction(() => !!window.passOutLogic?.logic.get().hint, undefined, { timeout: 30_000 });
      } catch (e) {
        const why = await page.evaluate(() => {
          const l = window.passOutLogic.logic.get();
          const s = window.passOut.state();
          return { phase: s.phase, dialog: s.dialog, hint: l.hint, hints: l.settings.hints, paused: l.paused, overlay: l.overlay, progress: !!l.progress,
            seen: l.progress?.hints.seen, chapter: l.progress?.chapter, beats: l.progress?.beats };
        });
        throw new Error(`no hint after the intro: ${JSON.stringify(why)}`, { cause: e });
      }
      await snap('r02-hint');
      await page.keyboard.press('Escape');
      await need('[data-testid="pause"]', 'the pause menu');
      await snap('r03-pause');
      await click('[data-testid="tab-settings"]');
      await snap('r04-pause-settings');
      await click('[data-testid="resume"]');
      await page.evaluate(() => {
        window.passOutLogic.setChapter(2);
        window.passOutLogic.logic.set({ banner: null });
      });
      await page.keyboard.press('KeyP');
      await need('[data-testid="phone"]', 'the phone');
      await snap('r05-phone');
      await click('[data-testid^="order-"]');
      await page.keyboard.press('KeyP');
      void page.evaluate(() => window.passOutLogic.runRequest('guess_food', 'sophie'));
      await page.waitForFunction(() => !!window.passOut.state().dialog, undefined, { timeout: 30_000 });
      await sleep(2000);
      await snap('r06-request-ask');
      await page.keyboard.press('Space');
      await page.waitForSelector('[data-testid="choice-yes"]:not([disabled])', { timeout: 30_000 });
      await click('[data-testid="choice-yes"]');
      await need('[data-testid="guess"]', 'the guess screen');
      await snap('r07-request-guess');
      await click('[data-testid^="guess-"]');
      await click('[data-testid="request-done"]');
      const log2 = await page.evaluate(() => window.passOutLogic.log());
      log('director events so far:', JSON.stringify(log2).slice(0, 400));
      await snap('r08-after-request');
    });
  }

  await step('UI lab', async () => {
    const port = Number(process.env.GAME_PORT) || 5190;
    await page.goto(`http://localhost:${port}/src/game/ui/lab/index.html`, { timeout: 300_000 });
    await page.waitForFunction(() => !!window.passOutLab, undefined, { timeout: 300_000 });
    const show = async (name, wait = 500) => {
      await page.evaluate((n) => window.passOutLab.show(n), name);
      await sleep(wait);
    };
    const dialogs = ['dialog-sophie', 'dialog-sister', 'dialog-friends', 'dialog-kiki', 'dialog-elena', 'dialog-luca'];
    let n = 10;
    for (const name of ['title', 'title-settings', 'roam-hint', ...dialogs, 'pause-goals', 'pause-settings', 'pause-keys', 'phone', 'escalation', 'banner',
      'guess', 'sniff', 'roulette', 'laundry', 'hide', 'tod', 'clinic', 'rate', 'director-day']) {
      await show(name, dialogs.includes(name) ? 3200 : 700);
      await snap(`u${n++}-${name}`);
    }
    // The rating game to its end: four farts rated, the verdict, the result.
    await show('rate');
    for (let i = 0; i < 4; i++) {
      await click('[data-testid="star-4"]');
      await click('[data-testid="word-long"]');
    }
    await need('[data-testid="verdict"]', 'the verdict');
    await snap(`u${n++}-rate-verdict`);
    await click('[data-testid^="verdict-"]');
    await need('[data-testid="rate-result"]', 'the rating result');
    await snap(`u${n++}-rate-result`);
    // The clinic's three tests.
    await show('clinic');
    for (let i = 0; i < 3; i++) if (await page.$('[data-testid="breathe-deep"]')) await click('[data-testid="breathe-deep"]');
    await snap(`u${n++}-clinic-done`);
    // The duel runs by itself.
    await show('duel');
    await page.waitForSelector('[data-testid="duel"] [data-testid="request-done"]', { timeout: 60_000 });
    await snap(`u${n++}-duel-done`);
    // Truth or dare: three dares.
    await show('tod');
    for (let i = 0; i < 3; i++) {
      await click('[data-testid="tod-dare"]');
      await click('[data-testid="dare-yes"]');
      await click('[data-testid="tod-next"]');
    }
    await snap(`u${n}-tod-done`);
    // Settings are saved.
    await show('pause-settings');
    await click('[data-testid="set-hints"]');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pass-out.settings.1') ?? 'null'));
    if (!stored || stored.hints !== false) throw new Error('the settings were not saved');
    await click('[data-testid="set-hints"]');
  });

  if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join(' | ').slice(0, 600)}`);
} catch (error) {
  failed = error;
} finally {
  await g.close();
}

log(`steps: ${steps.join(', ')}`);
if (failed) {
  console.error('UI SMOKE FAILED:', failed instanceof Error ? failed.message : failed);
  process.exit(1);
}
log('UI SMOKE PASSED');
