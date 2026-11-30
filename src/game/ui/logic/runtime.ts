// Lane LA in the running game: per game save, the story's progress (its own slot) and the director on the game's
// SceneHost (lane LB's world/sceneHost.ts, wired at the merge); what the player does counted for the story (the world's
// events: feeds and sessions with their real girls and positions; the save's stats for sniffs and days; the camera
// mode); story beats played; the phone's deliveries; the hints. Installed once by GameApp.
import { type FartGirlId, isFartGirl, type SceneHost, type SessionHooks, type SessionOutcome, type SessionRequest, type WorldView } from '../../core/contracts.ts';
import { available } from '../../core/director/director.ts';
import { escalationHooks } from '../../core/escalation.ts';
import type { Progress } from '../../core/progress.ts';
import { beatPlayed, beatReady, chapterTitle, dueBeat, noteStory, type StoryEvent } from '../../core/story/story.ts';
import type { SaveState } from '../../core/types.ts';
import { chapterById } from '../../data/story/chapters.ts';
import { beatById } from '../../data/story/index.ts';
import { RAID_FOODS, WorldDirector } from '../../world/director.ts';
import { loadProgress, writeProgress } from '../../world/progressSlot.ts';
import { withGirl } from '../../core/gas.ts';
import { onWorldEvent } from '../../world/events.ts';
import { playSettings, setPlaySettings } from '../../world/playSettings.ts';
import { bridge, type GameSceneHost } from '../../world/bridge.ts';
import { noteOffer, offerKind } from '../../world/offerLedger.ts';
import { game, useGame } from '../../world/store.ts';
import { runDuel, runRated, runRequest } from '../requests/run.ts';
import { installAdapters } from './adapters.ts';
import { installHints } from './hints.ts';
import { logic, useLogic } from './store.ts';

let director: WorldDirector | null = null;
let host: SceneHost | null = null;
let gameHost: GameSceneHost | null = null;
let loadedSeed: number | null = null;

export const logicDirector = (): WorldDirector | null => director;
export const logicHost = (): SceneHost | null => host;

/** Free play and the tutorial count for nothing and run no director (the user: free play "gives no progress"). */
const quiet = (): boolean => !!game.get().freePlay || !!game.get().tutorial;

/** Counts a game event for the story. */
export function noteForStory(ev: StoryEvent): void {
  if (quiet()) return;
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

/** Friends who come for a story scene come in this far apart (ms): each one's note is read. */
const ARRIVE_EVERY = 2200;

async function playStory(id: string): Promise<void> {
  const b = beatById(id);
  const h = gameHost;
  if (!b || !h) return;
  const view = h.view();
  // Everyone it needs comes in together (one after the other took minutes, and the scene came over whatever he did next).
  const coming = (b.then?.visit ?? []).filter((g) => !view.girls.find((x) => x.id === g)?.home);
  for (const g of coming) director?.addGuest(g, view.time + 240);
  await Promise.all(coming.map((g, i) => new Promise<void>((r) => setTimeout(r, i * ARRIVE_EVERY)).then(() => h.visit(g, true))));
  // Its moment: he is at nothing else. If it has passed by then (the hour, someone gone home), it comes back another time.
  if (h.settled && !(await h.settled())) return;
  const there = h.view();
  const pr = logic.get().progress;
  if (!pr || !beatReady(pr, b, there) || !(b.then?.visit ?? []).every((g) => there.girls.some((x) => x.id === g && x.home))) return;
  if (b.then?.session) noteOffer(offerKind(b.then.session.situation), there.time);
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
  // The running runtime's host (the studio's world/sceneHost.ts or the lean engine's: world/bridge.ts).
  const create = bridge.get().createHost;
  if (!create) return;
  const h = create({ chapter: () => logic.get().progress?.chapter ?? 1, flags: () => logic.get().progress?.flags ?? [] });
  host = h;
  gameHost = h;
  director = new WorldDirector({
    host: h,
    seed: () => game.get().save?.seed ?? save.seed,
    him: () => game.get().save?.him.name || 'you',
    storyBeat: (view) => {
      const pr = logic.get().progress;
      return pr ? (dueBeat(pr, view)?.id ?? null) : null;
    },
    playStory,
    settled: (seconds) => h.settled?.(seconds) ?? Promise.resolve(true),
    hooksFor: (req, view) => hooksFor(req, view),
    runSession: (req, view) => runSession(h, req, view),
    runRequest: (request, girl, view) => runRequest(request, girl, view, h),
    applyEffect: (effect, view) => {
      if (effect !== 'fridge_raid') return;
      // Every fart girl at home eats something heavy (never the sister: she never farts).
      const home = view.girls.filter((g) => g.home && isFartGirl(g.id) && g.activity !== 'sleep').map((g) => g.id);
      game.patchSave((s) => {
        let next = s;
        for (const id of home) {
          const food = RAID_FOODS[Math.floor(Math.random() * RAID_FOODS.length)]!;
          next = withGirl(next, id, (g) => ({ ...g, digesting: [...g.digesting, { food, readyAt: s.time + 60, gas: 20 }] }));
        }
        return next;
      });
      game.toast('Fridge raid! Everyone ate something heavy. +20 gas in an hour.', 4);
    },
    onEvent: (event) => logic.set({ events: [...logic.get().events.slice(-29), { time: game.get().save?.time ?? 0, event }] }),
    state: p.director ?? undefined,
    onState: (s) => logic.patchProgress((x) => ({ ...x, director: s })),
  });
  director.enabled = logic.get().settings.events;
  h.driveVisits(director.enabled);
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

/** The save's stats moved: the story counts sniffs and new days (feeds and sessions come as world events). */
function diffStats(prev: SaveState, next: SaveState): void {
  if (next.stats.sniffs > prev.stats.sniffs) noteForStory({ kind: 'sniff' });
  if (Math.floor(next.time / 1440) > Math.floor(prev.time / 1440)) noteForStory({ kind: 'day' });
}

/**
 * Installs LA's runtime (once per page); returns the uninstall. `keys`: the runtime's own Esc and settings handling (the
 * studio's); the lean page has its own (engine/boot.tsx, ui/menus/LeanPause.tsx) and takes only the phone key.
 */
export function installLogic(o: { keys?: boolean } = {}): () => void {
  const offs: Array<() => void> = [];
  offs.push(useGame.subscribe((s, prev) => {
    const save = s.save;
    // E2A: free play and the tutorial (the lean page) get no director and no story.
    if (quiet()) {
      if (director) {
        director.stop();
        director = null;
        loadedSeed = null;
      }
      return;
    }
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
    if (director && s.settings.events !== prev.settings.events) {
      director.enabled = s.settings.events;
      gameHost?.driveVisits(s.settings.events);
    }
    // The smell clinic's training softens every fart in a session (world/playSettings.ts).
    const training = s.progress?.training ?? 0;
    if (training !== playSettings().training) setPlaySettings({ training });
  }));
  // What happened in the world, with its real girls, situation and positions.
  offs.push(onWorldEvent((e) => {
    if (e.kind === 'fed') noteForStory({ kind: 'fed', girl: e.girl });
    else if (e.kind === 'visit') noteForStory({ kind: 'visit', girl: e.girl });
    else noteForStory({ kind: 'session', outcome: e.outcome, situation: e.situation, position: e.position, girls: e.girls, also: e.positions });
  }));
  // Every session gets the escalation questions (the ones the world starts too: "want more?" after a sniff).
  bridge.get().setDefaultSessionHooks((req) => (host ? hooksFor(req, host.view()) : {}));
  offs.push(() => bridge.get().setDefaultSessionHooks(null));
  offs.push(installAdapters({ keys: o.keys ?? true }));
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
