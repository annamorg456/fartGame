// Running a request (docs/GAME_PLAN.md §8; GAME_LANES LA 6): she asks (a talk scene with yes / not now), the world holds
// while its screen is up, the game plays (on a session through SceneHost.startSession with `mode` and `onFart` where
// it needs farts; when the host's session reports none, as S1's stub does, the same kind of farts are drawn
// off-screen from the girls' gas and food), the result goes to the story (counts, bests, training), her mood and his
// meter, and the fridge.
import type { FartGirlId, GirlView, GuyId, RequestId, SceneHost, SessionRequest, WorldView } from '../../core/contracts.ts';
import { available } from '../../core/director/director.ts';
import { pickLine } from '../../core/director/lines.ts';
import { asKind, drawFart, drawRound, type RequestFart } from '../../core/requests/farts.ts';
import { guessSetup, rouletteSetup, sniffRounds } from '../../core/requests/games.ts';
import { noteBest, train } from '../../core/progress.ts';
import { noteStory } from '../../core/story/story.ts';
import { rand, seedOf } from '../../core/random.ts';
import { withGirl } from '../../core/gas.ts';
import type { SaveState } from '../../core/types.ts';
import { game } from '../../world/store.ts';
import { holdWorld } from '../logic/pause.ts';
import { logic } from '../logic/store.ts';
import { type RequestResult, type ScreenSetup, showRequestScreen } from './requestStore.ts';

const memory: Record<string, string> = {};

const sourceOf = (g: GirlView | undefined, id: FartGirlId) => ({ girl: id, gas: Math.max(30, g?.gas ?? 50), flavour: g?.flavour ?? null });

/** Runs a session for a request and collects its farts (none from S1's stub: the caller draws them). */
async function sessionFarts(host: SceneHost, req: SessionRequest): Promise<RequestFart[]> {
  const farts: RequestFart[] = [];
  holdWorld(false);
  await host.startSession(req, { onFart: (f) => farts.push({ ...f, kind: asKind(f.kind) }) });
  return farts;
}

/** Shows a screen with the world held. */
async function screen(setup: ScreenSetup, girl: FartGirlId): Promise<RequestResult> {
  holdWorld(true);
  try {
    return await showRequestScreen(setup, girl);
  } finally {
    holdWorld(false);
  }
}

/** Applies a result: the story, her mood, his meter, the fridge, the clinic's training. */
function apply(request: RequestId | 'contest' | 'duel', girls: readonly FartGirlId[], r: RequestResult): void {
  logic.patchProgress((p) => {
    let next = request === 'contest' || request === 'duel' ? p : noteStory(p, { kind: 'request', request, won: r.won });
    next = noteBest(next, request, r.score);
    if (r.training) next = train(next, r.training);
    if (r.flags?.length) next = { ...next, flags: [...next.flags, ...r.flags.filter((f) => !next.flags.includes(f))] };
    return next;
  });
  game.patchSave((s) => {
    let next: SaveState = { ...s, meter: Math.min(99, r.meter ?? s.meter + (r.meterAdd ?? 0)), fridge: r.food ? [...s.fridge, r.food] : s.fridge };
    for (const id of new Set(girls)) next = withGirl(next, id, (g) => ({ ...g, mood: Math.max(0, Math.min(100, g.mood + r.mood)) }));
    return next;
  });
  if (r.food) game.toast('You won a food: it is in the fridge.', 3);
}

/** The girls for a game that needs several: her and the others available now (at least `n`, else her alone). */
function groupFor(girl: FartGirlId, view: WorldView, n: number): FartGirlId[] {
  const others = available(view, [girl]).slice(0, n - 1);
  return [girl, ...others];
}

/** Plays a request from her ask to its result. */
export async function runRequest(request: RequestId, girl: FartGirlId, view: WorldView, host: SceneHost): Promise<void> {
  const r = rand(seedOf('request', request, view.time, game.get().save?.seed ?? 1));
  const text = pickLine(`req_${request}`, girl, r, memory, { him: game.get().save?.him.name ?? 'you' }) ?? 'Want to play a game?';
  const pick = await host.playTalk({ room: view.girls.find((g) => g.id === girl)?.room ?? 'living', cast: [girl, 'him'], lines: [{ who: girl, text }], choices: [{ id: 'yes', label: 'Sure.' }, { id: 'no', label: 'Not now.' }] });
  if (pick !== 'yes') return;
  const save = game.get().save;
  const g = (id: FartGirlId) => view.girls.find((x) => x.id === id);
  switch (request) {
    case 'contest_training': {
      const girls = groupFor(girl, view, 3);
      await runRated(host, view, { situation: 'contest', position: 'floor_facesit', girls, mode: 'rate' }, 'Contest training');
      return;
    }
    case 'guess_food': {
      // She farts (one act on the hip sniff: he kneels behind her and sniffs), then he guesses what she ate.
      holdWorld(false);
      await host.startSession({ situation: 'passing_fart', position: 'hip_sniff', girls: [girl], mode: 'guess' });
      const res = await screen({ kind: 'guess', setup: guessSetup(girl, g(girl)?.flavour ?? null, r) }, girl);
      apply(request, [girl], res);
      return;
    }
    case 'sniff_challenge': {
      const girls = groupFor(girl, view, 3);
      const res = await screen({ kind: 'sniff', rounds: sniffRounds(girls.length >= 2 ? girls : [girl, 'sophie'], 3, r) }, girl);
      apply(request, girls, res);
      return;
    }
    case 'smell_clinic': {
      const res = await screen({ kind: 'clinic', tolerance: save?.tolerance ?? 'average', meter: save?.meter ?? 0, training: logic.get().progress?.training ?? 0 }, girl);
      apply(request, [girl], res);
      return;
    }
    case 'box_roulette':
    case 'laundry_roulette': {
      const res = await screen({ kind: 'roulette', roulette: rouletteSetup(request === 'box_roulette' ? 'box' : 'laundry', r) }, girl);
      apply(request, [girl], res);
      return;
    }
    case 'hide_seek': {
      const res = await screen({ kind: 'hide' }, girl);
      apply(request, [girl], res);
      // Found (always): the closet session on all fours.
      await host.startSession({ situation: 'hide_seek', position: 'all_fours', girls: [girl] });
      return;
    }
    case 'truth_dare': {
      const res = await screen({ kind: 'tod' }, girl);
      apply(request, groupFor(girl, view, 3), res);
      return;
    }
  }
}

/**
 * A rated session (contest training, the contest with a judge, a talent show): the girls fart (live, or drawn
 * off-screen), he rates each and names the stinkiest.
 */
export async function runRated(host: SceneHost, view: WorldView, req: SessionRequest, title: string, judge?: GuyId): Promise<RequestResult> {
  const r = rand(seedOf('rated', view.time, game.get().save?.seed ?? 1));
  let farts = await sessionFarts(host, req);
  if (!farts.length) farts = drawRound(req.girls.map((id) => sourceOf(view.girls.find((x) => x.id === id), id)), 2, r);
  const res = await screen({ kind: 'rate', title, farts, girls: req.girls, ...(judge ? { judge } : {}) }, req.girls[0]!);
  apply(judge ? 'contest' : 'contest_training', req.girls, res);
  return res;
}

/**
 * The tolerance duel (chapter 4): him and the rival side by side on the floor, a girl on each (the live session's duel
 * mode: the rival's meter climbs with the farts on him); whoever passes out first loses. When no scene can play it, the
 * duel screen plays it with drawn farts.
 */
export async function runDuel(host: SceneHost, view: WorldView, req: SessionRequest, rival: GuyId): Promise<RequestResult> {
  holdWorld(false);
  const live = await host.startSession({ ...req, guys: [rival], mode: 'duel' });
  if (live.duel) {
    // The session already moved the moods and his meter; the duel only counts its result.
    const won = live.duel === 'won';
    const res: RequestResult = { won, score: won ? 100 : live.duel === 'draw' ? 50 : 20, mood: 0, ...(won ? { flags: [`duel_won:${rival}`] } : {}) };
    apply('duel', req.girls, res);
    return res;
  }
  const r = rand(seedOf('duel', view.time, game.get().save?.seed ?? 1));
  const [a, b] = [req.girls[0] ?? 'sophie', req.girls[1] ?? 'kiki'];
  const src = (id: FartGirlId) => sourceOf(view.girls.find((x) => x.id === id), id);
  const farts = Array.from({ length: 30 }, () => ({ him: drawFart(src(a), r), rival: drawFart(src(b), r) }));
  const save = game.get().save;
  const res = await screen({ kind: 'duel', rival, farts, tolerance: save?.tolerance ?? 'average', training: logic.get().progress?.training ?? 0, meter: 0 }, a);
  apply('duel', req.girls, res);
  return res;
}
