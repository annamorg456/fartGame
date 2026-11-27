// Lane LA in the running game: per game save, the story's progress (its own slot) and the director on a SceneHost
// (S1's stub until LB's host is merged); what the player does counted for the story (from the save's stats and the
// camera mode); story beats played; the phone's deliveries; the hints. Installed once by GameApp.
import type { FartGirlId, SceneHost, SessionHooks, SessionOutcome, SessionRequest, WorldView } from '../../core/contracts.ts';
import { available } from '../../core/director/director.ts';
import { escalationHooks } from '../../core/escalation.ts';
import type { Progress } from '../../core/progress.ts';
import { beatPlayed, chapterTitle, dueBeat, noteStory, type StoryEvent } from '../../core/story/story.ts';
import type { SaveState } from '../../core/types.ts';
import { chapterById } from '../../data/story/chapters.ts';
import { beatById } from '../../data/story/index.ts';
import { RAID_FOODS, WorldDirector } from '../../world/director.ts';
import { loadProgress, writeProgress } from '../../world/progressSlot.ts';
import { SceneHostStub } from '../../world/sceneHostStub.ts';
import { game, useGame } from '../../world/store.ts';
import { runDuel, runRated, runRequest } from '../requests/run.ts';
import { installAdapters } from './adapters.ts';
import { installHints } from './hints.ts';
import { logic, useLogic } from './store.ts';

let director: WorldDirector | null = null;
let host: SceneHost | null = null;
let loadedSeed: number | null = null;

export const logicDirector = (): WorldDirector | null => director;
export const logicHost = (): SceneHost | null => host;

/** Counts a game event for the story. */
export function noteForStory(ev: StoryEvent): void {
  logic.patchProgress((p) => noteStory(p, ev));
}

const unlockedPos = (p: Progress | null) => (pos: string): boolean => !!p && (p.chapter === 'free' || p.flags.includes(`pos:${pos}`));

/** The hooks a session gets: the escalation questions (and a request's own listener, merged by the caller). */
export function hooksFor(req: SessionRequest, view: WorldView, extra?: SessionHooks): SessionHooks {
  const p = logic.get().progress;
  const seed = Math.floor(view.time * 31 + (game.get().save?.seed ?? 1)) >>> 0;
  const esc = req.mode && req.mode !== 'faint' ? {} : escalationHooks({ available: available(view, req.girls), unlocked: unlockedPos(p) }, seed);
  return { ...esc, ...extra };
}

/** A session its own way: a rated one (the contest, a talent show) with the rating screen, a duel with its meters. */
async function runSession(h: SceneHost, req: SessionRequest, view: WorldView): Promise<SessionOutcome | null> {
  if (req.mode === 'rate') {
    await runRated(h, view, req, req.situation === 'contest' && req.guys?.length ? 'The contest' : 'Rate every act', req.guys?.[0]);
    return null;
  }
  if (req.mode === 'duel') {
    await runDuel(h, view, req, req.guys?.[0] ?? 'luca');
    return null;
  }
  return h.startSession(req, hooksFor(req, view));
}

async function playStory(id: string): Promise<void> {
  const b = beatById(id);
  const h = host;
  if (!b || !h) return;
  const view = h.view();
  for (const g of b.then?.visit ?? []) {
    if (!view.girls.find((x) => x.id === g)?.home) {
      await h.visit(g, true);
      director?.addGuest(g, view.time + 240);
    }
  }
  const cast = [...new Set(b.lines.map((l) => l.who))];
  const pick = await h.playTalk({ room: b.room, cast, lines: b.lines.map((l) => ({ ...l })), choices: b.choices ? [...b.choices] : undefined });
  const accepted = !b.then?.ask || pick === 'yes';
  logic.patchProgress((p) => beatPlayed(p, b, accepted, view.time));
  if (!accepted) return;
  const now = h.view();
  if (b.then?.session) {
    await runSession(h, b.then.session, now);
  } else if (b.then?.request) {
    const lead = (b.then.visit?.[0] ?? b.lines.find((l) => l.who !== 'chiara' && l.who !== 'him')?.who ?? 'sophie') as FartGirlId;
    await runRequest(b.then.request, lead, now, h);
  }
}

function makeDirector(save: SaveState, p: Progress): void {
  director?.stop();
  const stub = new SceneHostStub({ chapter: () => logic.get().progress?.chapter ?? 1, flags: () => logic.get().progress?.flags ?? [] });
  host = stub;
  director = new WorldDirector({
    host: stub,
    seed: () => game.get().save?.seed ?? save.seed,
    him: () => game.get().save?.him.name || 'you',
    storyBeat: (view) => {
      const pr = logic.get().progress;
      return pr ? (dueBeat(pr, view)?.id ?? null) : null;
    },
    playStory,
    hooksFor: (req, view) => hooksFor(req, view),
    runSession: (req, view) => runSession(stub, req, view),
    runRequest: (request, girl, view) => runRequest(request, girl, view, stub),
    applyEffect: (effect) => {
      if (effect !== 'fridge_raid') return;
      game.patchSave((s) => ({
        ...s,
        sophie: { ...s.sophie, digesting: [...s.sophie.digesting, { food: RAID_FOODS[Math.floor(Math.random() * RAID_FOODS.length)]!, readyAt: s.time + 60, gas: 20 }] },
      }));
      game.toast('Fridge raid! Everyone ate something heavy. +20 gas in an hour.', 4);
    },
    onEvent: (event) => logic.set({ events: [...logic.get().events.slice(-29), { time: game.get().save?.time ?? 0, event }] }),
    state: p.director ?? undefined,
    onState: (s) => logic.patchProgress((x) => ({ ...x, director: s })),
  });
  director.enabled = logic.get().settings.events;
  director.start();
}

/** Loads the progress of a newly played save and starts the director for it. */
async function onSave(save: SaveState): Promise<void> {
  loadedSeed = save.seed;
  const p = await loadProgress(save.seed);
  if (game.get().save?.seed !== save.seed) return;
  // The save's dress level is the game's; the settings screen shows and changes it.
  logic.set({ progress: p, deliveries: [], settings: { ...logic.get().settings, dress: save.dress } });
  makeDirector(save, p);
}

/** The save's stats moved: the story counts it (S1's sniff, meal, session; LB's host reports through the same stats). */
function diffStats(prev: SaveState, next: SaveState): void {
  const a = prev.stats;
  const b = next.stats;
  if (b.sniffs > a.sniffs) noteForStory({ kind: 'sniff' });
  if (b.fed > a.fed) noteForStory({ kind: 'fed', girl: 'sophie' });
  if (Math.floor(next.time / 1440) > Math.floor(prev.time / 1440)) noteForStory({ kind: 'day' });
  if (b.sessions > a.sessions) {
    noteForStory({ kind: 'session', outcome: b.faints > a.faints ? 'fainted' : 'survived', situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] });
  }
}

/** Installs LA's runtime (once per page); returns the uninstall. */
export function installLogic(): () => void {
  const offs: Array<() => void> = [];
  offs.push(useGame.subscribe((s, prev) => {
    const save = s.save;
    if (save && save.seed !== loadedSeed && (s.phase === 'roam' || s.phase === 'loading')) void onSave(save);
    if (save && prev.save && save.seed === prev.save.seed && save !== prev.save) diffStats(prev.save, save);
    if (s.camMode === 'pov' && prev.camMode !== 'pov') noteForStory({ kind: 'pov' });
    if (save && prev.save && save.time !== prev.save.time) deliver(save.time);
    if (s.phase === 'title' && prev.phase !== 'title') {
      director?.stop();
      director = null;
      loadedSeed = null;
    }
  }));
  let writeTimer: ReturnType<typeof setTimeout> | null = null;
  offs.push(useLogic.subscribe((s, prev) => {
    if (!s.progress || s.progress === prev.progress) return;
    if (prev.progress && s.progress.chapter !== prev.progress.chapter) {
      const c = s.progress.chapter;
      const ch = c === 'free' ? null : chapterById(c);
      logic.set({ banner: { title: chapterTitle(c), blurb: ch?.blurb ?? 'Every girl, every room, every position. Random days, forever.', until: performance.now() + 6000 } });
    }
    if (writeTimer) clearTimeout(writeTimer);
    const p = s.progress;
    writeTimer = setTimeout(() => void writeProgress(p), 600);
  }));
  offs.push(useLogic.subscribe((s, prev) => {
    if (director && s.settings.events !== prev.settings.events) director.enabled = s.settings.events;
  }));
  offs.push(installAdapters());
  offs.push(installHints());
  return () => {
    for (const off of offs) off();
    director?.stop();
  };
}

/** Phone orders whose time has come land in the fridge. */
function deliver(time: number): void {
  const due = logic.get().deliveries.filter((d) => d.at <= time);
  if (!due.length) return;
  logic.set({ deliveries: logic.get().deliveries.filter((d) => d.at > time) });
  game.patchSave((s) => ({ ...s, fridge: [...s.fridge, ...due.map((d) => d.food as SaveState['fridge'][number])] }));
  game.toast(`Delivery! ${due.length > 1 ? 'Your orders are' : 'Your order is'} in the fridge.`, 4);
}
