// One step per free play scenario (E3C; tools/gameSmokeFull.mjs, the lean runtime): picked in the free play screen as a
// player picks it (the title's button, then the HUD's Scenarios) with her tank full and the Iron nose. A session reaches
// its bar and takes a press (the fart reaches the session); a moment reaches its prompt; a game reaches its screen. The
// position played is the scenario's own, no GPU program is created on the way and no page error comes. The list is the
// game's (core/freeplay.ts): a scenario with no expectation here fails, so a new one gets its step.
/* global window, document */

/** What each scenario has to reach: `position` (its session's; `screen`: the game's screen after it), `screen`, or `until` a moment shows. */
export const EXPECT = {
  facesit_floor: { position: 'floor_facesit' },
  facesit_kitchen: { position: 'floor_facesit' },
  couch_sit: { position: 'couch_sit' },
  bed_facesit: { position: 'bed_facesit' },
  dutch_oven: { position: 'dutch_oven' },
  // Bedtime's scenes first, her questions answered on the way (the first choice of each).
  bed_charger: { position: 'dutch_flat', answers: true },
  bed_pillow: { position: 'bed_pillow', answers: true },
  real_sit: { position: 'real_sit' },
  fart_box: { position: 'fart_box' },
  seat_box: { position: 'seat_box' },
  dinner_chair: { position: 'behind_chair' },
  hide_seek: { position: 'all_fours' },
  hip_sniff: { position: 'hip_sniff' },
  two_girls: { position: 'floor_facesit', girls: 2 },
  both_at_once: { position: 'floor_facesit', girls: 2 },
  three_at_once: { position: 'bed_facesit', girls: 3 },
  board_game: { position: 'floor_facesit', girls: 2 },
  duel: { position: 'floor_facesit', girls: 2 },
  gas_mask: { position: 'gas_mask' },
  contest: { position: 'floor_facesit', screen: 'rate' },
  guess_food: { position: 'floor_facesit', screen: 'guess' },
  sniff_rounds: { screen: 'sniff' },
  clinic: { screen: 'clinic' },
  roulette: { screen: 'roulette' },
  truth_dare: { screen: 'tod' },
  talk_storm: { until: 'talk' },
  sniff_couch: { until: 'sniff' },
  sniff_stove: { until: 'sniff' },
  friends_over: { until: 'friends' },
  roam_loaded: { until: 'roam' },
};

export async function freePlaySteps(h, only = null) {
  const { page, step, snap, waitFor, log, sleep, errors } = h;
  const scenarios = await page.evaluate(async () => (await import('/src/game/core/freeplay.ts')).SCENARIOS.filter((s) => s.ready).map((s) => s.id));
  const programs = () => page.evaluate(() => window.passOut.programs());

  /** Presses the bar in the middle once and waits for the fart to count. */
  const pressOnce = async (id) => {
    const end = Date.now() + 90_000;
    while (Date.now() < end) {
      const s = await page.evaluate(() => window.passOut.session());
      if (s.farts > 0) return;
      if ((s.phase === 'aim' || s.phase === 'run') && Math.abs(s.cursor - 0.5) < 0.06) {
        await page.evaluate(() => window.passOut.input.press('Space'));
        await sleep(300);
      } else await sleep(20);
    }
    throw new Error(`${id}: no fart on the bar`);
  };
  const toPicker = async () => {
    // From the title, or from the scenario before (its HUD's Scenarios button).
    if (await page.$('[data-testid="title"]')) await page.click('[data-testid="free-play"]');
    else await page.click('[data-testid="fp-open"]');
    await page.waitForSelector('[data-testid="freeplay"]');
  };

  /** The game's screen over the house, then closed (its result is nothing in free play). */
  const closeScreen = async (id, screen) => {
    await waitFor(`${id}: the ${screen} screen`, (s) => !!document.querySelector(`[data-testid="request-screen"] [data-testid="${s}"]`), screen, 60_000);
    await sleep(500);
    await snap(`p-${id}-screen`);
    await page.evaluate(() => window.passOutLogic.closeScreen());
    await waitFor(`${id}: the screen closed`, () => !document.querySelector('[data-testid="request-screen"]'), undefined, 20_000);
  };
  /** Nobody is drawn who should not be: no leftover of the scenario before (a name twice), never the sister in a session. */
  const checkShown = async (id, session) => {
    const shown = await page.evaluate(() => window.passOut.shown());
    if (new Set(shown).size !== shown.length) throw new Error(`${id}: somebody is in the scene twice: ${shown.join(', ')}`);
    if (session && shown.includes('chiara')) throw new Error(`${id}: the sister is in a session (${shown.join(', ')})`);
    if (!session) {
      const here = (await page.evaluate(() => window.passOut.state())).girls.map((g) => g.id);
      const extra = shown.filter((n) => n !== 'him' && !here.includes(n));
      if (extra.length) throw new Error(`${id}: in the scene but not in the house: ${extra.join(', ')}`);
    }
  };
  const inRoam = (id) => waitFor(`${id}: free roam`, () => window.passOut.state().phase === 'roam' && !window.passOut.game.get().paused, undefined, 60_000);

  const moment = async (id, until) => {
    if (until === 'talk') {
      await waitFor('the talk prompt', () => window.passOut.state().prompt?.label === 'Talk to Sophie', undefined, 30_000);
    } else if (until === 'sniff') {
      await waitFor('the Sniff prompt', () => window.passOut.state().prompt?.kind === 'sniff', undefined, 60_000);
      await page.evaluate(() => window.passOut.input.press('KeyF'));
      await waitFor('the Sniff cut scene', () => window.passOut.state().phase === 'cutscene' && window.passOut.playback.get().time > 2, undefined, 60_000);
    } else if (until === 'friends') {
      await waitFor('the friends', () => ['kiki', 'elena', 'maya'].every((x) => window.passOut.state().girls.some((g) => g.id === x)), undefined, 90_000);
    } else if (!((await page.evaluate(() => window.passOut.state())).save.girls.sophie.gas > 90)) throw new Error(`${id}: she did not start loaded`);
    await sleep(800);
    await snap(`p-${id}`);
    if (until === 'sniff') {
      // To its end and her question ("want more?" or her box idea), answered not now.
      await waitFor('her question', () => (window.passOut.game.get().dialog?.choices?.length ?? 0) > 0 || window.passOut.state().phase === 'roam', undefined, 60_000);
      await page.evaluate(() => {
        const d = window.passOut.game.get().dialog;
        if (!d) return;
        window.passOut.game.set({ dialog: null });
        d.onPick('no');
      });
      await inRoam(id);
    }
  };

  for (const id of scenarios) {
    if (only && !only.includes(id)) continue;
    await step(`free play: ${id}`, async () => {
      const want = EXPECT[id];
      if (!want) throw new Error(`no expectation for the scenario ${id} (tools/gameSmokeFreePlay.mjs EXPECT)`);
      const before = errors.length;
      await toPicker();
      await page.evaluate(async () => {
        const { useFreePlayUi } = await import('/src/game/world/freePlayUi.ts');
        useFreePlayUi.setState((s) => ({ choice: { ...s.choice, tolerance: 'iron', gas: 100 } }));
      });
      await page.click(`[data-testid="fp-${id}"]`);
      await page.click('[data-testid="fp-start"]');
      await waitFor(`${id}: it starts`, () => !document.querySelector('[data-testid="freeplay"]') && window.passOut.state().phase !== 'title', undefined, 60_000);
      const compiled = (await programs()).length;
      if (want.answers) {
        for (const end = Date.now() + 120_000; Date.now() < end && (await page.evaluate(() => window.passOut.state().phase)) !== 'session'; await sleep(700)) {
          await page.evaluate(() => {
            const d = window.passOut.game.get().dialog;
            if (!d?.choices?.length) return;
            window.passOut.game.set({ dialog: null });
            d.onPick(d.choices[0].id);
          });
        }
      }
      if (want.position) {
        await waitFor(`${id}: its bar`, () => window.passOut.state().phase === 'session' && window.passOut.session().phase === 'aim', undefined, 120_000);
        const s = await page.evaluate(() => window.passOut.session());
        if (s.position !== want.position) throw new Error(`${id}: played ${s.position}, not ${want.position}`);
        if (want.girls && s.girls.length !== want.girls) throw new Error(`${id}: ${s.girls.length} girls, not ${want.girls}`);
        await checkShown(id, true);
        await snap(`p-${id}-start`);
        await pressOnce(id);
        await sleep(2400);
        await snap(`p-${id}-fart`);
        const now = (await programs()).length;
        if (now > compiled && compiled > 0) throw new Error(`${id}: ${now - compiled} GPU programs compiled during play`);
        await page.evaluate(() => window.passOut.endSessionNow());
      }
      if (want.screen) await closeScreen(id, want.screen);
      else if (want.until) await moment(id, want.until);
      await inRoam(id);
      await checkShown(id, false);
      if (errors.length > before) throw new Error(`${id}: ${errors.slice(before).join(' | ').slice(0, 300)}`);
    });
  }
  log('scenarios:', scenarios.length);
  await page.click('[data-testid="fp-title"]');
  await waitFor('the title after free play', () => window.passOut.state().phase === 'title', undefined, 20_000);
}
