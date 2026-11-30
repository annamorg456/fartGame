// The director in the running game (docs/GAME_PLAN.md §9.1; GAME_LANES LA 3): once per game hour, while free roam is
// idle, it asks core/director for the hour's events and plays them in order against the game's SceneHost
// (world/sceneHost.ts, wired by ui/logic/runtime.ts): a fart (the Sniff prompt follows), a situation (she asks first: yes starts the session with the
// escalation hooks), a request (its own screens), a visit (the front door and a line), a talk scene, a story beat, a
// rare event (its opening scene, then what follows). It never interrupts: it waits while the host is busy and until he
// is settled (world/attention.ts: no errand, a moment to himself since the last thing), claims his attention while an
// event is under way, and drops one whose moment has passed by then (its girls gone or asleep, its beat no longer due).
import type { FartGirlId, GameEvent, GirlId, RequestId, SceneHost, SessionHooks, SessionOutcome, SessionRequest, TalkScene, WorldView } from '../core/contracts.ts';
import { directorHour, type DirectorState, hourIndex, newDirector } from '../core/director/director.ts';
import { pickLine } from '../core/director/lines.ts';
import { rareById, rareCast } from '../core/director/rares.ts';
import { rand, type Rand, seedOf } from '../core/random.ts';
import type { FoodId } from '../core/types.ts';
import { GIRLS } from '../data/girls.ts';
import { claimAttention, mayStart, startErrand } from './attention.ts';
import { noteOffer, offeredToday, offerKind } from './offerLedger.ts';

export interface DirectorLinks {
  host: SceneHost;
  seed: () => number;
  him: () => string;
  /** The story beat due now, if any (core/story). */
  storyBeat?: (view: WorldView) => string | null;
  /** Waits until he is settled, at most `seconds` (false: not in time, or the game was left); none: at once. */
  settled?: (seconds: number) => Promise<boolean>;
  /** Plays a story beat (its talk scenes and what it starts). */
  playStory?: (beat: string) => Promise<void>;
  /** Hooks for a session (the escalation questions, the requests' fart listeners). */
  hooksFor?: (req: SessionRequest, view: WorldView) => SessionHooks | undefined;
  /** Runs a request with its screens. */
  runRequest?: (request: RequestId, girl: FartGirlId, view: WorldView) => Promise<void>;
  /** Runs a session its own way (a rated contest, a duel); default: SceneHost.startSession with hooksFor. */
  runSession?: (req: SessionRequest, view: WorldView) => Promise<SessionOutcome | null>;
  /** A session ended (progress, moods). */
  onOutcome?: (req: SessionRequest, outcome: SessionOutcome) => void;
  /** A rare's world effect (the fridge raid feeds everyone home). */
  applyEffect?: (effect: 'fridge_raid', view: WorldView) => void;
  /** Every event as it starts (the HUD's log, the smoke check). */
  onEvent?: (ev: GameEvent) => void;
  state?: DirectorState;
  onState?: (s: DirectorState) => void;
}

const YES_NO = [{ id: 'yes', label: 'Yes.' }, { id: 'no', label: 'Not now.' }];

/** Game minutes after which a drawn event is too old to play, and how long a newcomer's hello waits for him (s). */
const STALE = 120;
const HELLO_WAIT = 45;

const homeNow = (view: WorldView, id: string): boolean => !!view.girls.find((g) => g.id === id)?.home;
const awakeHere = (view: WorldView, id: string): boolean => {
  const g = view.girls.find((x) => x.id === id);
  return !!g && g.home && g.activity !== 'sleep' && g.activity !== 'away';
};

/** Whether an event drawn earlier still fits the house as it is now. */
export function stillFits(ev: GameEvent, view: WorldView, beat: string | null): boolean {
  switch (ev.kind) {
    case 'roam_fart':
      return homeNow(view, ev.girl);
    case 'situation':
      return ev.request.girls.every((g) => awakeHere(view, g));
    case 'request':
      return awakeHere(view, ev.girl);
    case 'visit':
      return ev.arrive !== homeNow(view, ev.girl);
    case 'talk':
      return ev.scene.cast.every((id) => !view.girls.some((g) => g.id === id) || awakeHere(view, id));
    case 'story':
      return ev.beat === beat;
    case 'rare':
      return true;
  }
}

export class WorldDirector {
  state: DirectorState;
  private lastHour = -1;
  private queue: Array<{ event: GameEvent; at: number }> = [];
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private memory: Record<string, string> = {};
  /** The last events, newest last (dev hooks, the smoke check). */
  readonly log: Array<{ time: number; event: GameEvent }> = [];
  enabled = true;
  /** The first tick draws at once (a story beat due at the start of a game plays without waiting an hour). */
  drawOnStart = true;

  constructor(private readonly links: DirectorLinks) {
    this.state = links.state ?? newDirector();
    this.memory = this.state.deck.memory;
  }

  start(intervalMs = 400): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Checks the clock: a new hour draws; queued events play when the host is free. */
  async tick(): Promise<void> {
    if (!this.enabled || this.running) return;
    const host = this.links.host;
    // Nothing overlaps: not while he is at something, on an errand, or just out of something.
    if (host.busy() || !mayStart()) return;
    const view = host.view();
    const hour = hourIndex(view.time);
    if (this.lastHour < 0) this.lastHour = this.drawOnStart ? hour - 1 : hour;
    if (hour !== this.lastHour && !this.queue.length) {
      this.lastHour = hour;
      this.drawNow(view);
    }
    const next = this.queue.shift();
    if (!next) return;
    const now = host.view();
    if (now.time - next.at > STALE && next.event.kind !== 'visit') return;
    if (!stillFits(next.event, now, this.links.storyBeat?.(now) ?? null)) return;
    this.running = true;
    const done = claimAttention();
    try {
      await this.play(next.event, now);
    } catch (error) {
      console.error('director event', next.event, error);
    } finally {
      done();
      this.running = false;
    }
  }

  /** Draws this hour's events now (also the dev hooks' "next hour"). */
  drawNow(view: WorldView = this.links.host.view()): GameEvent[] {
    const step = directorHour(view, this.state, { seed: this.links.seed(), him: this.links.him(), storyBeat: this.links.storyBeat?.(view) ?? null });
    this.state = step.state;
    this.links.onState?.(this.state);
    this.queue.push(...step.events.map((event) => ({ event, at: view.time })));
    return step.events;
  }

  /** A friend the story brought in: the director sends her home after `leaveAt` (game time). */
  addGuest(girl: GirlId, leaveAt: number): void {
    this.state = { ...this.state, guests: { ...this.state.guests, [girl]: leaveAt } };
    this.links.onState?.(this.state);
  }

  /** Plays one event to its end. */
  async play(ev: GameEvent, view: WorldView): Promise<void> {
    const host = this.links.host;
    const r = rand(seedOf('play', view.time, ev.card, this.links.seed()));
    this.log.push({ time: view.time, event: ev });
    if (this.log.length > 60) this.log.shift();
    this.links.onEvent?.(ev);
    switch (ev.kind) {
      case 'roam_fart':
        host.roamFart(ev.girl);
        return;
      case 'situation':
        await this.situation(ev.request, ev.ask, view, r);
        return;
      case 'request':
        if (offeredToday(offerKind(ev.request), view.time)) return;
        noteOffer(offerKind(ev.request), view.time);
        if (this.links.runRequest) await this.links.runRequest(ev.request, ev.girl, view);
        return;
      case 'visit': {
        await host.visit(ev.girl, ev.arrive);
        const line = pickLine(ev.arrive ? (ev.card === 'visit_invite' ? 'invite_more' : 'visit_arrive') : 'visit_leave', ev.card === 'visit_invite' ? 'chiara' : ev.girl, r, this.memory, { him: this.links.him() });
        // He may be at something else by the time she is in: her hello waits a little, or is left out.
        if (line && (await (this.links.settled?.(HELLO_WAIT) ?? true))) await host.playTalk({ room: 'entrance', cast: [ev.card === 'visit_invite' ? 'chiara' : ev.girl, 'him'], lines: [{ who: ev.card === 'visit_invite' ? 'chiara' : ev.girl, text: line }] });
        return;
      }
      case 'talk': {
        await host.playTalk(ev.scene);
        // She said she is hungry: nothing else while he sees to it.
        const who = ev.scene.cast[0];
        if (ev.card === 'talk_hungry' && who && who in GIRLS) startErrand(who as GirlId);
        return;
      }
      case 'story':
        if (this.links.playStory) await this.links.playStory(ev.beat);
        return;
      case 'rare':
        await this.rare(ev.rare, view, r);
        return;
    }
  }

  /** She asks (or it just starts), the sister leaves the room if she is in it, the session runs. */
  private async situation(req: SessionRequest, ask: boolean, view: WorldView, r: Rand): Promise<void> {
    const host = this.links.host;
    const lead = req.girls[0]!;
    // The same thing is never offered twice on a day (free roam's own offers count too).
    const kind = offerKind(req.situation);
    if (offeredToday(kind, view.time)) return;
    noteOffer(kind, view.time);
    if (ask) {
      const key = req.position === 'fart_box' ? 'ask_fart_box' : req.position === 'gas_mask' ? 'ask_gas_mask' : req.girls.length >= 3 ? 'ask_trio'
        : req.situation === 'movie_night' && req.girls.length === 2 ? 'ask_seat_war' : `ask_${req.situation}`;
      const friend = req.girls[1];
      const text = pickLine(key, lead, r, this.memory, { him: this.links.him(), friend: friend ? GIRLS[friend].name : '' }) ?? pickLine('want_more', lead, r, this.memory) ?? 'Want to?';
      const pick = await host.playTalk({ room: view.girls.find((g) => g.id === lead)?.room ?? 'living', cast: [lead, 'him'], lines: [{ who: lead, text }], choices: YES_NO });
      if (pick !== 'yes') return;
    }
    await this.sisterLeaves(view, r);
    await this.session(req, view);
  }

  private async session(req: SessionRequest, view: WorldView): Promise<void> {
    const outcome = this.links.runSession ? await this.links.runSession(req, view) : await this.links.host.startSession(req, this.links.hooksFor?.(req, view));
    if (outcome) this.links.onOutcome?.(req, outcome);
  }

  /** "Ugh, I'm out": the sister in the same room says it and leaves before anything starts. */
  private async sisterLeaves(view: WorldView, r: Rand): Promise<void> {
    const sister = view.girls.find((g) => g.id === 'chiara');
    const lead = view.girls.find((g) => g.home && g.id !== 'chiara' && g.room === sister?.room);
    if (!sister?.home || sister.activity === 'sleep' || !lead) return;
    const text = pickLine('sister_out', 'chiara', r, this.memory);
    if (text) await this.links.host.playTalk({ room: sister.room ?? 'living', cast: ['chiara'], lines: [{ who: 'chiara', text }] });
  }

  private async rare(id: string, view: WorldView, r: Rand): Promise<void> {
    const rare = rareById(id);
    if (!rare) return;
    const fart = view.girls.filter((g): g is typeof g & { id: FartGirlId } => g.home && g.id !== 'chiara').sort((a, b) => b.gas - a.gas);
    const lead = fart[0]?.id;
    if (!lead) return;
    const who = rareCast(rare, lead, fart[1]?.id ?? null);
    const scene: TalkScene = { room: view.girls.find((g) => g.id === lead)?.room ?? 'living', cast: [lead, 'him'], lines: rare.intro.map((l) => ({ who: who(l.who), text: l.text })) };
    const then = rare.then;
    const kind = then.kind === 'session' ? offerKind(then.situation) : then.kind === 'request' ? offerKind(then.request) : null;
    if (offeredToday(kind, view.time)) return;
    noteOffer(kind, view.time);
    if (then.kind === 'effect') {
      await this.links.host.playTalk(scene);
      this.links.applyEffect?.(then.effect, view);
      return;
    }
    const pick = await this.links.host.playTalk({ ...scene, choices: YES_NO });
    if (pick !== 'yes') return;
    if (then.kind === 'request') {
      if (this.links.runRequest) await this.links.runRequest(then.request, lead, view);
      return;
    }
    const girls = fart.slice(0, then.girls).map((g) => g.id);
    const req: SessionRequest = { situation: then.situation, position: then.position, girls, ...(then.mode ? { mode: then.mode } : {}) };
    await this.sisterLeaves(view, r);
    await this.session(req, view);
  }
}

/** Foods a fridge raid hands out (the world applies them). */
export const RAID_FOODS: readonly FoodId[] = ['beans', 'cheese', 'garlic'];
