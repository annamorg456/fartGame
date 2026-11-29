// A session (docs/GAME_PLAN.md §4.2, §7, §12.3): one position's stage (scene/stages: the films' set-ups) in a document
// built with the film kit. While it plays, every bar hit becomes a beat written a moment ahead of the playhead (the
// spike's answer: the timeline player plays a timeline that grows while it plays): her face, the fart (calm, deep sound,
// the run's follow-ups), his answer sniffing first (tools/longFilms/reactions.ts), the cuts (coverage.ts). Turns swap the
// girl on him under a cut; a break, a new girl or another position rebuild the session (world/sessionRun.ts).
import type { SceneEvent } from '../../animation/timeline/model.ts';
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { filmLook } from '../../../tools/filmLook.ts';
import { Business } from '../../../tools/longFilms/business.ts';
import { Coverage } from '../../../tools/longFilms/coverage.ts';
import { type Beat, type Kind, LongFilm } from '../../../tools/longFilms/kit.ts';
import { type Answer, Reactions } from '../../../tools/longFilms/reactions.ts';
import type { ShotSet } from '../../../tools/longFilms/shots.ts';
import type { FartGirlId, GuyId, PositionId } from '../core/contracts.ts';
import { rand, type Rand } from '../core/random.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { bareSafe } from '../session/bareSafe.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from '../world/docEdit.ts';
import { parkOthers } from './cast.ts';
import { placeJudges } from './judge.ts';
import { gameFilm, type LightingPreset } from './house.ts';
import { stageFor } from './stages/index.ts';
import { LENSES, type Stage } from './stages/types.ts';

/**
 * The session timeline's length (s): longer than most sessions (1 to 3 minutes), short enough for the studio's
 * per-character derivations; a long session extends it (world/sessionRun.ts).
 */
export const SESSION_DURATION = 420;
/** A bar hit's fart comes this long after the press: room for her strain and the cut to the setup shot. */
export const LEAD = 2.8;
export { FACE } from './stages/floor.ts';

export interface SessionInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  seed: number;
  /** The position (S1: the floor face-sit). */
  position?: PositionId;
  /** The girls in turn order (Sophie by default). */
  girls?: readonly FartGirlId[];
  /** S1: one girl. */
  girl?: FartGirlId;
  guys?: readonly GuyId[];
  /** Guys who only watch and rate (the contest's judge): standing by the stage, never on the floor. */
  judges?: readonly GuyId[];
  /** Where the position happens when it has several places (the floor face-sit: 'rug', 'kitchen'). */
  place?: string;
}

export class LiveSession {
  readonly t: LongFilm;
  readonly stage: Stage;
  readonly man: CharacterEntity;
  readonly shots: ShotSet;
  readonly pov: CameraEntity | null;
  readonly opening: CameraEntity;
  readonly position: PositionId;
  /** A bar hit's fart comes this long after the press. */
  readonly lead = LEAD;
  private readonly coverage: Coverage;
  private readonly reactions: Reactions;
  private readonly business: Business;
  private readonly r: Rand;
  private lastFart = 0;
  /** The girl whose turn it is (set by a swap), else the stage's rider or first girl. */
  private current: CharacterEntity | null = null;
  /** Since when his eyes are held (the POV), else null: for a set that follows the camera on air (the closet). */
  private povFrom: number | null = null;

  constructor(o: SessionInput) {
    const t = gameFilm('Pass Out · session', o.preset, SESSION_DURATION);
    this.t = t;
    this.r = rand(o.seed);
    this.position = o.position ?? 'floor_facesit';
    const girls = o.girls?.length ? o.girls : [o.girl ?? 'sophie'];
    this.stage = stageFor(this.position, o.guys ?? [], o.place)({
      t, him: o.him, dress: o.dress, position: this.position, girls, guys: o.guys ?? [], duration: SESSION_DURATION, ...(o.place ? { place: o.place } : {}),
    });
    placeJudges(t, this.stage, this.position, o.judges ?? []);
    parkOthers(t, girls, o.dress);
    this.man = this.stage.man;
    this.shots = o.dress === 'bare' ? bareShots(this.stage) : this.stage.shots;
    this.opening = this.stage.opening;
    this.pov = this.stage.pov;
    t.cut(this.opening, 0, { force: true });
    this.coverage = new Coverage(t, `session-${o.seed}`);
    this.reactions = new Reactions(t, `session-${o.seed}`);
    this.business = new Business(t, `session-${o.seed}`);
    this.writeCuts();
    filmLook(t.doc);
    // No automatic foley in sessions: the studio derives it for every character (the hidden ones too) over the whole
    // timeline again on every document change, and a session changes its document at every beat (measured: the page
    // hung on the first session with six characters). The farts, voices and ambience stay.
    t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
    t.riderY = this.stage.riderY;
  }

  /** The document to load. */
  get doc(): SceneDoc {
    return this.t.doc;
  }

  /** S1: the first girl. */
  get her(): CharacterEntity {
    return this.stage.girls[0]!;
  }

  /** The girl whose turn it is: the last swap's, else the girl on him (face-sits), else the first girl. */
  get active(): CharacterEntity {
    return this.current ?? this.stage.rider ?? this.stage.girls[0]!;
  }

  /** His share of a girl's fart: all of it when she is on him, some when she sits on the other guy beside him. */
  stinkShare(girl: CharacterEntity): number {
    const v = this.stage.victimOf?.(girl);
    return !v || v.man === this.man ? 1 : 0.35;
  }

  /** The stage can change who is on him (turns). */
  get canSwap(): boolean {
    return !!this.stage.swap;
  }

  /** Runs kit writes against the live document (the builder points at the edit's draft while `fn` runs). */
  write(fn: () => void): void {
    editDoc((d) => {
      const self = this.t as unknown as { doc: SceneDoc };
      const keep = self.doc;
      self.doc = d as unknown as SceneDoc;
      try {
        fn();
        this.writeCuts();
      } finally {
        self.doc = keep;
      }
    });
  }

  /** The camera track from every queued cut (the kit's finish rules: in time order, none within 0.75 s of a kept one). */
  private writeCuts(): void {
    const kept: Array<{ camera: CameraEntity; at: number }> = [];
    for (const c of this.t.queuedCuts()) {
      const last = kept[kept.length - 1];
      if (last && c.at - last.at < 0.75) continue;
      kept.push(c);
    }
    this.t.cuts(kept);
    // While his eyes are held, they are the camera on air from then on (the set follows them, not the track).
    const from = this.povFrom;
    const onAir = from !== null && this.pov ? [...kept.filter((c) => c.at < from), { camera: this.pov, at: from }] : kept;
    this.stage?.afterCuts?.(onAir);
  }

  /** His eyes held from scene time `at` (the session's POV), or let go (null). */
  holdPov(at: number | null): void {
    this.povFrom = at;
    if (this.stage.afterCuts) this.write(() => undefined);
  }

  /**
   * One fart of `girl` (the girl on him by default) at scene time `at` (a bar hit: `run` 2–3 adds the follow-up
   * sounds), her face round it, his answer (sniffing first), the cuts. Returns the event and when the smell reaches him.
   */
  beat(at: number, kind: Kind, answer: Answer, run = 1, girl: CharacterEntity = this.active): { event: SceneEvent; reachAt: number } {
    let event: SceneEvent | null = null;
    const b: Beat = { t: Math.round(at * 1000) / 1000, who: 0, kind, take: answer === 'tapout' ? 'gag' : answer, laugh: 'none' };
    const next = at + 7;
    const st = this.stage;
    this.write(() => {
      const t = this.t;
      event = writeFart(t.doc, girl.id, kind, b.t, this.r, run).event;
      if (st.box) {
        event.into = st.box.id;
        // W5: writeFart's command copies the event into the document: the copy names the box too (its gas stays in it).
        const written = t.doc.timeline.tracks[girl.id]?.events?.find((e) => e.id === event!.id);
        if (written) written.into = st.box.id;
      }
      const look = this.business.look(girl, b);
      if (look.before) t.expression(girl, look.before[0], b.t - 0.1 - look.before[2], look.before[2], look.before[1]);
      if (look.after) t.expression(girl, look.after[0], b.t + look.after[3], look.after[2], look.after[1]);
      // The man under her (the board game has two), else him.
      const v = st.victimOf?.(girl) ?? { man: this.man, rider: st.rider, riderY: st.riderY };
      const ctx = { posture: st.posture, rider: v.rider, riderY: v.riderY };
      t.noteAnswer(v.man, b, v.rider);
      if (st.react) st.react(b, event, answer);
      else if (answer === 'gag' || answer === 'protest' || answer === 'tapout') {
        // The user's rule: he sniffs first, then the reaction.
        const sniff = b.t + LongFilm.reach(b) - 0.9;
        t.expression(v.man, 'expr_sniff', sniff, 1.0, 0.85);
        t.voice(v.man, 'sniff', sniff + 0.3, 0.6);
        this.reactions.react(v.man, { ...b, t: Math.round((b.t + 1.1) * 1000) / 1000 }, event, ctx, answer);
      } else this.reactions.react(v.man, b, event, ctx, answer);
      st.settle?.(b.t - 1);
      try {
        this.coverage.coverBeat(b, this.shots, { prev: this.lastFart, next });
      } catch (error) {
        // No variant fits (the shots round this beat are taken): his profile at the fart, the wide after.
        console.warn('session coverage', error);
        t.cut(this.shots.profileL ?? this.shots.face, b.t - 0.3);
        t.cut(this.shots.wide, b.t + 4.2);
      }
    });
    this.lastFart = b.t;
    return { event: event!, reachAt: b.t + LongFilm.reach(b) };
  }

  /** Turns: `girl` (one of the session's) takes the place on him at scene time `at`, behind a cut to the wide. */
  swap(girl: FartGirlId | CharacterEntity, at: number): void {
    const st = this.stage;
    const g = typeof girl === 'string' ? st.girls.find((c) => c.name.toLowerCase() === girl) : girl;
    if (!g || !st.swap) return;
    this.current = g;
    this.write(() => {
      st.swap!(g, at);
      this.t.cut(this.shots.wide, at - 0.3, { force: true });
    });
  }

  /** The end: her smirk held over him (the game freezes the frame on it). */
  smirk(at: number): void {
    const her = this.active;
    this.write(() => {
      this.t.expression(her, 'expr_smirk', at, 4, 0.85);
      this.t.cut(this.shots.herFace ?? this.shots.front ?? this.shots.wide, at + 0.2, { force: true });
    });
  }

  /** A long session: the timeline grows by `seconds` (blocks that run the whole session run on). */
  extend(seconds: number): void {
    this.write(() => {
      const tl = this.t.doc.timeline;
      const old = tl.duration;
      tl.duration += seconds;
      for (const tracks of Object.values(tl.tracks)) {
        for (const list of Object.values(tracks.layers ?? {})) {
          for (const b of list ?? []) if (b.loop && b.start + b.length >= old - 1.5) b.length = tl.duration - 1 - b.start;
        }
      }
    });
  }

  /** A quick cut (the faint's freeze lands on his face). */
  cutTo(camera: CameraEntity, at: number): void {
    this.write(() => this.t.cut(camera, at, { force: true }));
  }
}

/**
 * The film camera rule with Bare: the stage's lenses that would see a girl's front below the shoulders are dropped (the
 * wide and his face are always kept: every stage places them beside or behind her; a warning if one is not).
 */
export function bareShots(stage: Stage): ShotSet {
  const hers = stage.bare ?? [];
  if (!hers.length) return stage.shots;
  const out: ShotSet = { ...stage.shots };
  for (const [role, c] of Object.entries(stage.shots) as Array<[keyof ShotSet, CameraEntity | CameraEntity[] | undefined]>) {
    if (!c || Array.isArray(c)) continue;
    const lens = LENSES.get(c);
    if (!lens || hers.every((h) => bareSafe(lens, h))) continue;
    if (role === 'wide' || role === 'face') console.warn(`session camera ${c.name} sees her front (kept: a must-have role)`);
    else delete out[role];
  }
  return out;
}

export type { Vec3 };
