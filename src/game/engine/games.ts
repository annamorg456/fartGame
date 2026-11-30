// The games on the lean runtime (E2B; docs/GAME_PLAN.md §8, the old runtime's ui/requests/run.ts): contest training
// (a rated round on her face-sit, then he rates her acts), guess what I ate (one act, then the guess), the sniff rounds
// (who farted, blindfolded), the smell clinic (breathing tests), box roulette and truth or dare. Their rules are pure in
// core/requests/games.ts and their screens are the shared ones (ui/requests/RequestScreen, mounted in LeanApp); this is
// the lean side: the session with its mode (engine/session.ts), the world held while a screen is up, the result applied
// (the story's counts and bests, her mood, his meter, the fridge, the clinic's training; free play keeps the story's
// progress untouched). run.ts itself is not used here: its world hold (ui/logic/pause.ts) brings the studio's
// timeline into the bundle. No React.
import type { FartGirlId, RequestId } from '../core/contracts.ts';
import { FART_GIRL_IDS } from '../core/contracts.ts';
import { withGirl } from '../core/gas.ts';
import { noteBest, train } from '../core/progress.ts';
import { rand, seedOf } from '../core/random.ts';
import { asKind, drawRound, type RequestFart } from '../core/requests/farts.ts';
import { guessSetup, rouletteSetup, sniffRounds } from '../core/requests/games.ts';
import { pickLine } from '../core/director/lines.ts';
import { noteStory } from '../core/story/story.ts';
import type { SaveState } from '../core/types.ts';
import { logic } from '../ui/logic/store.ts';
import { type RequestResult, type ScreenSetup, showRequestScreen } from '../ui/requests/requestStore.ts';
import { game } from '../world/store.ts';
import { startSession } from './flow.ts';
import { leanHost } from './host.ts';

/** The games the lean runtime plays (free play's ids; each also a request id but the contest's). */
export type LeanGame = 'contest' | 'guess_food' | 'sniff_rounds' | 'clinic' | 'roulette' | 'truth_dare';

/** Contest training: up to this many girls. */
const CONTEST_GIRLS = 3;

/** The request each game counts as for the story (core/story: `req:<id>`). */
const REQUEST_OF: Record<LeanGame, RequestId | 'contest_training'> = {
  contest: 'contest_training', guess_food: 'guess_food', sniff_rounds: 'sniff_challenge', clinic: 'smell_clinic', roulette: 'box_roulette', truth_dare: 'truth_dare',
};

/** The world held while a screen is up (frame logic stops, the mouse is free). */
function hold(on: boolean): void {
  game.set({ paused: on });
  if (on && document.pointerLockElement) document.exitPointerLock();
}

async function screen(setup: ScreenSetup, girl: FartGirlId): Promise<RequestResult> {
  hold(true);
  try {
    return await showRequestScreen(setup, girl);
  } finally {
    hold(false);
  }
}

/** The fart girls at home (her first), padded to `n` with the others for the games that need several (UI only). */
export function groupFor(girl: FartGirlId, home: readonly FartGirlId[], n: number): FartGirlId[] {
  const out: FartGirlId[] = [girl];
  for (const id of [...home, ...FART_GIRL_IDS]) if (out.length < n && !out.includes(id)) out.push(id);
  return out;
}

function homeGirls(): FartGirlId[] {
  return leanHost.view().girls.filter((g) => g.home && g.id !== 'chiara').map((g) => g.id as FartGirlId);
}

/** A result into the story (never in free play), her mood, his meter, the fridge, the clinic's training. */
export function applyResult(request: RequestId | 'contest_training', girls: readonly FartGirlId[], r: RequestResult): void {
  if (!game.get().freePlay) {
    logic.patchProgress((p) => {
      let next = noteStory(p, { kind: 'request', request: request as RequestId, won: r.won });
      next = noteBest(next, request, r.score);
      if (r.training) next = train(next, r.training);
      if (r.flags?.length) next = { ...next, flags: [...next.flags, ...r.flags.filter((f) => !next.flags.includes(f))] };
      return next;
    });
  }
  game.patchSave((s) => {
    let next: SaveState = { ...s, meter: Math.min(99, r.meter ?? s.meter + (r.meterAdd ?? 0)), fridge: r.food ? [...s.fridge, r.food] : s.fridge };
    for (const id of new Set(girls)) next = withGirl(next, id, (g) => ({ ...g, mood: Math.max(0, Math.min(100, g.mood + r.mood)) }));
    return next;
  });
  if (r.food) game.toast('You won a food: it is in the fridge.', 3);
}

const sourceOf = (id: FartGirlId) => {
  const g = game.get().save?.girls[id];
  return { girl: id, gas: Math.max(30, g?.gas ?? 50), flavour: g?.flavour ?? null };
};

/** Plays one game with `girl` from its start to its result. */
export async function playGame(which: LeanGame, girl: FartGirlId = 'sophie'): Promise<RequestResult | null> {
  const save = game.get().save;
  if (!save) return null;
  const r = rand(seedOf('lean-game', which, save.time, save.seed));
  const request = REQUEST_OF[which];
  let res: RequestResult;
  let girls: FartGirlId[] = [girl];
  switch (which) {
    case 'contest': {
      // The girls' acts live on the floor face-sit (a rated round: single acts, no runs; E3A: each girl her own, taking
      // turns), then he rates each. Free play: three of them, at home or not.
      girls = game.get().freePlay ? groupFor(girl, homeGirls(), CONTEST_GIRLS) : groupFor(girl, homeGirls(), Math.min(CONTEST_GIRLS, Math.max(1, homeGirls().length)));
      const farts: RequestFart[] = [];
      const rated = await startSession({ situation: 'contest', position: 'floor_facesit', girls, mode: 'rate', room: 'living' }, { onFart: (f) => void farts.push({ ...f, kind: asKind(f.kind) }) });
      // He stopped it (C): no rating.
      if (rated.outcome === 'done') return null;
      const acts = farts.length ? farts : drawRound(girls.map(sourceOf), 2, r);
      res = await screen({ kind: 'rate', title: 'Contest training', farts: acts, girls }, girl);
      break;
    }
    case 'guess_food': {
      // One act on her face-sit, then he guesses what she ate.
      const sniffed = await startSession({ situation: 'passing_fart', position: 'floor_facesit', girls, mode: 'guess', room: 'living' });
      if (sniffed.outcome === 'done') return null;
      res = await screen({ kind: 'guess', setup: guessSetup(girl, game.get().save?.girls[girl].flavour ?? null, r) }, girl);
      break;
    }
    case 'sniff_rounds':
      girls = groupFor(girl, homeGirls(), 3);
      res = await screen({ kind: 'sniff', rounds: sniffRounds(girls, 3, r) }, girl);
      break;
    case 'clinic':
      res = await screen({ kind: 'clinic', tolerance: save.tolerance, meter: save.meter, training: logic.get().progress?.training ?? 0 }, girl);
      break;
    case 'roulette':
      res = await screen({ kind: 'roulette', roulette: rouletteSetup('box', r) }, girl);
      break;
    case 'truth_dare':
      res = await screen({ kind: 'tod' }, girl);
      break;
  }
  applyResult(request, girls, res);
  return res;
}

/** A request the director draws, as a lean game (null: not one of these; the closet's hide and seek is W5's). */
export function gameOfRequest(request: RequestId): LeanGame | null {
  const map: Partial<Record<RequestId, LeanGame>> = {
    contest_training: 'contest', guess_food: 'guess_food', sniff_challenge: 'sniff_rounds', smell_clinic: 'clinic', box_roulette: 'roulette',
    laundry_roulette: 'roulette', truth_dare: 'truth_dare',
  };
  return map[request] ?? null;
}

const askMemory: Record<string, string> = {};

/**
 * A request the director drew, played on the lean runtime: her ask in the dialog box (yes / not now), then its game.
 * False when it is not one of the lean games (the closet's hide and seek: W5). The lean replacement for
 * ui/requests/run.ts runRequest (whose world hold brings the studio's timeline into the bundle).
 */
export async function runLeanRequest(request: RequestId, girl: FartGirlId): Promise<boolean> {
  const which = gameOfRequest(request);
  const save = game.get().save;
  if (!which || !save) return false;
  const r = rand(seedOf('lean-request', request, save.time, save.seed));
  const text = pickLine(`req_${request}`, girl, r, askMemory, { him: save.him.name }) ?? 'Want to play a game?';
  const room = leanHost.view().girls.find((g) => g.id === girl)?.room ?? 'living';
  const pick = await leanHost.playTalk({ room, cast: [girl, 'him'], lines: [{ who: girl, text }], choices: [{ id: 'yes', label: 'Sure.' }, { id: 'no', label: 'Not now.' }] });
  if (pick === 'yes') await playGame(which, girl);
  return true;
}
