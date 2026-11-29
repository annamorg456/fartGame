// W5's steps of the lean smoke check (tools/gameSmoke.mjs calls them after W6's): the fart box (its glass box in the
// scene, the session as fart_box, a few farts on the bar, the box gone after), hide and seek's closet (the closet's
// pieces, all fours), the floor session's "Want me on all fours?" answered yes (the session goes on as all fours), and
// the story's ways in: her box idea after a Sniff, hide and seek offered in free roam (their chances raised to 1 through
// the module, engine/offers.ts OFFER_CHANCE, so they come at once). Screenshots x01-x12.
/* global window */

/** The W5 steps; `h` is the smoke script's page and helpers. */
export async function w5Steps(h) {
  const { page, step, snap, waitFor, log, sleep } = h;
  const ui = () => page.evaluate(() => window.passOut.session());
  /** The props group in the scene: how many pieces and how many shown. */
  const props = () => page.evaluate(() => {
    const g = window.passOut.world()?.scene.getObjectByName('session-props');
    return g ? { pieces: g.children.length, shown: g.children.filter((c) => c.visible).length } : null;
  });
  /** Presses the bar near its middle `n` times (answering a question the 'keep' way), shooting the first beat. */
  const beats = async (name, n, answer = 'keep') => {
    let presses = 0;
    const deadline = Date.now() + 150_000;
    while (presses < n && Date.now() < deadline) {
      const s = await ui();
      if (s.phase === 'faint' || s.phase === 'done') break;
      const d = await page.evaluate(() => window.passOut.game.get().dialog);
      if (s.phase === 'ask' && d?.choices?.length) {
        const picked = await page.evaluate((want) => {
          const dlg = window.passOut.game.get().dialog;
          const c = dlg.choices.find((x) => x.id === want) ?? dlg.choices.find((x) => ['keep', 'stay', 'no'].includes(x.id)) ?? dlg.choices[0];
          window.passOut.game.set({ dialog: null });
          dlg.onPick(c.id);
          return `${dlg.text} -> ${c.label}`;
        }, answer);
        log('question:', picked);
      } else if ((s.phase === 'aim' || s.phase === 'run') && Math.abs(s.cursor - 0.5) < 0.05) {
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
  const toRoam = async (what) => {
    await page.evaluate(() => window.passOut.endSessionNow());
    await waitFor(`free roam after ${what}`, () => window.passOut.state().phase === 'roam', undefined, 120_000);
    await sleep(1200);
  };
  /** The offers' chances (each 0 to 1; null: back to the game's): one offer at a time, at once. */
  const chances = (set) => page.evaluate(async (want) => {
    const m = await import('/src/game/engine/offers.ts');
    window.__w5Chance ??= { ...m.OFFER_CHANCE };
    Object.assign(m.OFFER_CHANCE, want ?? window.__w5Chance);
  }, set);
  const fresh = (gas = 90) => page.evaluate((g) => window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: g, mood: 80 } } })), gas);

  await step('the fart box', async () => {
    await fresh();
    // No GPU program is created during play (docs/EFFICIENCY_PLAN.md §4.2): the props use the room's and the blob
    // shadow's programs.
    const programs = () => page.evaluate(() => window.passOut.programs());
    const before = await programs();
    await page.evaluate(() => window.passOut.sessionNow({ situation: 'want_more', position: 'fart_box', girls: ['sophie'], room: 'bedroom' }));
    await waitFor('the box session', () => window.passOut.state().phase === 'session', undefined, 120_000);
    await sleep(1500);
    await snap('x01-box-start');
    const p = await props();
    if (p?.pieces !== 1 || p.shown !== 1) throw new Error(`the glass box is not in the scene (${JSON.stringify(p)})`);
    if ((await ui()).position !== 'fart_box') throw new Error('the session is not the fart box');
    await beats('x02-box', 3);
    const after = await programs();
    if (after.length > before.length) throw new Error(`the box session compiled ${after.length - before.length} programs: ${after.filter((x) => !before.includes(x)).join(' / ').slice(0, 300)}`);
    log('box: GPU programs', after.length);
    const m = (await ui()).meter;
    log('box: meter after 3 farts', m.toFixed(1));
    if (!(m > 0)) throw new Error('the box farts did not reach him');
    await toRoam('the box');
    if (await props()) throw new Error('the glass box stayed in the scene after the session');
    await snap('x03-box-after');
  });

  await step('hide and seek: the closet', async () => {
    await fresh();
    await page.evaluate(() => window.passOut.sessionNow({ situation: 'hide_seek', position: 'all_fours', girls: ['sophie'], room: 'bedroom' }));
    await waitFor('the closet session', () => window.passOut.state().phase === 'session', undefined, 120_000);
    await sleep(1500);
    await snap('x04-closet-start');
    const p = await props();
    // The big closet and its front wall from inside, the small one from the room: never all three at once.
    if (p?.pieces !== 3 || p.shown < 1 || p.shown > 2) throw new Error(`the closet's pieces are wrong (${JSON.stringify(p)})`);
    if ((await ui()).position !== 'all_fours') throw new Error('the closet session is not on all fours');
    await beats('x05-closet', 2);
    await toRoam('the closet');
  });

  await step('all fours on the rug', async () => {
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, meter: 0, tolerance: 'iron', girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 100, mood: 80 } } })));
    await page.evaluate(() => window.passOut.sessionNow({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], room: 'living' }));
    await waitFor('the rug session', () => window.passOut.state().phase === 'session', undefined, 120_000);
    await snap('x06-rug-start');
    // Her question comes from the third fart on: yes.
    await beats('x07-rug', 5, 'fours');
    await waitFor('the session on all fours', () => window.passOut.session().position === 'all_fours', undefined, 60_000);
    await sleep(2500);
    await snap('x08-rug-all-fours');
    await toRoam('the rug');
    await page.evaluate(() => window.passOut.game.patchSave((s) => ({ ...s, tolerance: 'average' })));
  });

  await step('her box idea after a Sniff', async () => {
    await fresh();
    // Her box idea at once; no hide and seek meanwhile (its dialog would hold free roam).
    await chances({ boxIdea: 1, hidePerMinute: 0 });
    await page.evaluate(() => window.passOut.girlPlace('sophie', 'cook'));
    try {
      await sleep(1200);
      const her = (await page.evaluate(() => window.passOut.state())).sophie;
      await page.evaluate((s) => window.passOut.teleport(s.x + 0.9, s.z + 0.45, -115), her);
      await sleep(600);
      await page.evaluate(() => window.passOut.forceFart('sophie'));
      await waitFor('the Sniff prompt', () => window.passOut.state().prompt?.kind === 'sniff', undefined, 30_000);
      await page.evaluate(() => window.passOut.input.press('KeyF'));
      await waitFor('her box idea', () => /box/i.test(window.passOut.game.get().dialog?.text ?? '') && (window.passOut.game.get().dialog?.choices?.length ?? 0) > 0, undefined, 120_000);
      await snap('x09-box-idea');
      await page.evaluate(() => {
        const d = window.passOut.game.get().dialog;
        window.passOut.game.set({ dialog: null });
        d.onPick('box');
      });
      await waitFor('the box session from her idea', () => window.passOut.state().phase === 'session' && window.passOut.session().position === 'fart_box', undefined, 120_000);
      await sleep(2000);
      await snap('x10-box-from-idea');
    } finally {
      await chances(null);
    }
    await toRoam('the box from her idea');
  });

  await step('hide and seek offered in free roam', async () => {
    await page.evaluate(() => {
      window.passOut.clockTo(12 * 60);
      window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 80, mood: 80 } } }));
      window.passOut.girlPlace('sophie', 'tv');
    });
    // Once a game day: an earlier step of this run may have had it by its own chance (1 in 40 a game minute from 11:00).
    log('hide and seek offered earlier in this run (game day):', await page.evaluate(async () => {
      const m = await import('/src/game/engine/offers.ts');
      const was = m.hideOfferDay();
      m.forgetHideOffer();
      return was;
    }));
    await chances({ boxIdea: 0, hidePerMinute: 1 });
    try {
      await waitFor('her hide and seek offer', () => /hide/i.test(window.passOut.game.get().dialog?.text ?? '') && (window.passOut.game.get().dialog?.choices?.length ?? 0) > 0, undefined, 60_000);
      await snap('x11-hide-offer');
      await page.evaluate(() => {
        const d = window.passOut.game.get().dialog;
        window.passOut.game.set({ dialog: null });
        d.onPick('hide');
      });
      await waitFor('found in the closet', () => window.passOut.state().phase === 'session' && window.passOut.session().position === 'all_fours', undefined, 120_000);
      await sleep(2500);
      await snap('x12-found-in-closet');
    } finally {
      await chances(null);
    }
    await toRoam('hide and seek');
  });
}
