// A session (docs/GAME_PLAN.md §4.2, §7, §12.3): the floor face-sit on the living room rug. The document is built with
// the film kit like "Board game on faces" (F39): he lies on his back with his head tipped back (clip.lie_head_back),
// she sits on his face facing his crown, the bury pass puts his face between her hips (tools/filmLook.ts), and the
// 16:9 cameras see her only from the side, from behind, from above his legs or head-and-shoulders (no bare woman from
// the front below the shoulders). While it plays, every bar hit becomes a beat written a moment ahead of the playhead
// (the spike's answer: the timeline player plays a timeline that grows while it plays): her face, the fart (calm, deep
// sound, the run's follow-ups), his answer sniffing first (tools/longFilms/reactions.ts), the cuts (coverage.ts).
import type { SceneEvent } from '../../animation/timeline/model.ts';
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER, filmLook } from '../../../tools/filmLook.ts';
import { faceSit, floorLayBack } from '../../../tools/partyFilm/attach.ts';
import { Business } from '../../../tools/longFilms/business.ts';
import { Coverage } from '../../../tools/longFilms/coverage.ts';
import { type Beat, type Kind, LongFilm } from '../../../tools/longFilms/kit.ts';
import { type Answer, Reactions } from '../../../tools/longFilms/reactions.ts';
import type { ShotSet } from '../../../tools/longFilms/shots.ts';
import { rand, type Rand } from '../core/random.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { HIM_ID, SOPHIE_ID } from '../data/cast.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from '../world/docEdit.ts';
import { makeHim, makeSophie } from './cast.ts';
import { gameFilm, type LightingPreset } from './house.ts';

/**
 * The session timeline's length (s): longer than most sessions (1 to 3 minutes), short enough for the studio's
 * per-character derivations; a long session extends it (world/sessionRun.ts).
 */
export const SESSION_DURATION = 420;
/** A bar hit's fart comes this long after the press: room for her strain and the cut to the setup shot. */
export const LEAD = 2.8;
/** His face on the rug (the coffee table is pushed aside for the session), his feet toward +X. */
export const FACE: Vec3 = [-5.9, 0.26, 2.75];
export const FEET: Vec3 = [1, 0, 0];
const PELVIS: Vec3 = [FACE[0] + 0.53, 0, FACE[2]];
/** Her seat on his face before the bury pass, and how far she leans back (F39's values for a slim rider). */
const SEAT_Y = -0.03;
const SEAT_PITCH = -6;
/** F39's settle: on his face a sniff lifts her this much at most, and his lying smell bodies play at this share. */
const SNIFF_LIFT = 0.008;
const SNIFF_BODY = 0.3;

export interface SessionInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  seed: number;
}

/** Moves a fresh entity to a fixed id (nothing refers to it yet). */
function fixId(doc: SceneDoc, e: CharacterEntity, id: string): void {
  delete doc.entities[e.id];
  doc.order = doc.order.map((x) => (x === e.id ? id : x));
  e.id = id;
  doc.entities[id] = e;
}

export class LiveSession {
  readonly t: LongFilm;
  readonly man: CharacterEntity;
  readonly her: CharacterEntity;
  readonly shots: ShotSet;
  readonly pov: CameraEntity;
  readonly opening: CameraEntity;
  /** Her seat height while she sits on him, after the bury pass. */
  readonly riderY = SEAT_Y - FACE_DEEPER;
  /** A bar hit's fart comes this long after the press. */
  readonly lead = LEAD;
  private readonly coverage: Coverage;
  private readonly reactions: Reactions;
  private readonly business: Business;
  private readonly r: Rand;
  private lastFart = 0;

  constructor(o: SessionInput) {
    const t = gameFilm('Pass Out · session', o.preset, SESSION_DURATION);
    this.t = t;
    this.r = rand(o.seed);
    for (const name of ['Coffee table', 'Books']) {
      const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === 'living');
      if (piece) t.removePiece(piece.name);
    }
    const man = makeHim(t, o.him, o.dress, 'session');
    const her = makeSophie(t, o.dress, 'session');
    fixId(t.doc, man, HIM_ID);
    fixId(t.doc, her, SOPHIE_ID);
    this.man = man;
    this.her = her;
    // He lies on his back, his head tipped back so his face (not his forehead) meets her seat.
    const lie = floorLayBack(PELVIS, FEET);
    // 1.5 cm up: lying flat his heels and shoulder blades went 3-4 cm under the floor (tools/gameProbe.ts).
    lie.offset = [0, 0.015, 0];
    man.attachment = structuredClone(lie);
    man.pose.clipId = 'clip.lie_back';
    man.transform.position = [...PELVIS];
    t.attachAt(man, 0, lie, pose(PELVIS, 0), 'clip.lie_back');
    t.block(man, 'head', 'clip.lie_head_back', 0, SESSION_DURATION - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
    t.lookAt(man, [FACE[0] - 0.2, 1.5, FACE[2]]);
    // She sits on his face, facing his crown.
    const seat = faceSit(man.id, 'crown', SEAT_Y);
    seat.rotationDeg = { yaw: 0, pitch: SEAT_PITCH, roll: 0 };
    her.attachment = structuredClone(seat);
    her.pose.clipId = 'clip.sit_couch';
    const stand: Vec3 = [FACE[0] - 0.7, 0, FACE[2] + 0.6];
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, -90, 0];
    t.attachAt(her, 0, seat, pose(stand, -90), 'clip.sit_couch');
    t.keys(her.id, 'attachment.offset.y', [[0, SEAT_Y]]);
    t.lookAt(her, [FACE[0] - 1.2, 0.4, FACE[2]]);
    t.expression(her, 'expr_smirk', 0.4, 3.0, 0.7);
    t.riderY = SEAT_Y;
    this.shots = this.cameras();
    this.opening = this.shots.wide;
    this.pov = this.povCamera();
    t.cut(this.opening, 0, { force: true });
    this.coverage = new Coverage(t, `session-${o.seed}`);
    this.reactions = new Reactions(t, `session-${o.seed}`);
    this.business = new Business(t, `session-${o.seed}`);
    this.writeCuts();
    filmLook(t.doc);
    t.riderY = this.riderY;
  }

  /** The document to load. */
  get doc(): SceneDoc {
    return this.t.doc;
  }

  /** The 16:9 station: every lens south of the line through his body (the couch is north) or behind her. */
  private cameras(): ShotSet {
    const t = this.t;
    const [sx, , z] = FACE;
    const cam = (name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => {
      const c = t.shotCamera(name, eye, target, mm);
      c.aspect = '16:9';
      return c;
    };
    return {
      wide: cam('The two of them · wide', [sx + 0.95, 2.0, z + 2.15], [sx + 0.45, 0.42, z], 20),
      twoShot: cam('Side on', [sx + 0.35, 1.05, z + 2.0], [sx + 0.3, 0.45, z], 24),
      profileL: cam('His side profile', [sx + 0.06, 0.36, z + 1.3], [sx - 0.03, 0.24, z], 40),
      profileTight: cam('His side profile, tight', [sx + 0.05, 0.33, z + 0.95], [sx - 0.03, 0.24, z], 50),
      face: cam('His face, from behind her', [sx + 0.5, 0.62, z + 0.62], [sx, 0.3, z], 28),
      front: cam('Her, from the side', [sx + 0.1, 1.0, z + 1.35], [sx - 0.15, 0.62, z], 28),
      // Head and shoulders only (she faces this way; Bare is below): a long lens on her face, from a metre.
      herFace: cam('Her face', [sx - 0.95, 0.98, z + 0.45], [sx - 0.08, 0.95, z], 45),
      feet: cam('His legs', [sx + 1.85, 0.6, z + 1.15], [sx + 0.85, 0.2, z], 40),
      overShoulder: cam('Over her shoulder', [sx + 0.5, 1.28, z + 0.28], [sx - 0.08, 0.3, z], 26),
    };
  }

  /**
   * His eyes (POV, off with Bare): her seat covers his face, so the lens rides just above his chin (a little toward his
   * feet and up, clear of his own head) and looks up along her back to her head.
   */
  private povCamera(): CameraEntity {
    const c = this.t.shotCamera('His eyes', [FACE[0] + 0.14, FACE[1] + 0.12, FACE[2]], [FACE[0] - 0.1, 1.05, FACE[2]], 20);
    c.aspect = '16:9';
    c.near = 0.03;
    c.follow = { targetId: this.man.id, offset: [FEET[0] * 0.14, 0.12, FEET[2] * 0.14], space: 'world', smoothing: 0 };
    c.lookAt = { targetId: this.her.id, bone: 'head' };
    return c;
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
  }

  /**
   * One fart at scene time `at` (a bar hit: `run` 2–3 adds the follow-up sounds), her face round it, his answer
   * (sniffing first), the cuts. Returns the event and when the smell reaches him.
   */
  beat(at: number, kind: Kind, answer: Answer, run = 1): { event: SceneEvent; reachAt: number } {
    let event: SceneEvent | null = null;
    const b: Beat = { t: Math.round(at * 1000) / 1000, who: 0, kind, take: answer === 'tapout' ? 'gag' : answer, laugh: 'none' };
    const next = at + 7;
    this.write(() => {
      const t = this.t;
      const doc = t.doc;
      event = writeFart(doc, this.her.id, kind, b.t, this.r, run).event;
      const look = this.business.look(this.her, b);
      if (look.before) t.expression(this.her, look.before[0], b.t - 0.1 - look.before[2], look.before[2], look.before[1]);
      if (look.after) t.expression(this.her, look.after[0], b.t + look.after[3], look.after[2], look.after[1]);
      const ctx = { posture: 'lying' as const, rider: this.her, riderY: this.riderY };
      t.noteAnswer(this.man, b, this.her);
      if (answer === 'gag' || answer === 'protest' || answer === 'tapout') {
        // The user's rule: he sniffs first, then the reaction.
        const sniff = b.t + LongFilm.reach(b) - 0.9;
        t.expression(this.man, 'expr_sniff', sniff, 1.0, 0.85);
        t.voice(this.man, 'sniff', sniff + 0.3, 0.6);
        this.reactions.react(this.man, { ...b, t: Math.round((b.t + 1.1) * 1000) / 1000 }, event, ctx, answer);
      } else this.reactions.react(this.man, b, event, ctx, answer);
      this.settle(b.t - 1);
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

  /**
   * F39's settle on what a beat wrote from `from` on: her seat never lifts more than SNIFF_LIFT over his face (the
   * kit's sniff left his face 4-6 cm under her), his lying smell bodies at SNIFF_BODY (each block scaled once).
   */
  private settle(from: number): void {
    const doc = this.t.doc;
    for (const k of doc.timeline.tracks[this.her.id]?.params?.['attachment.offset.y'] ?? []) {
      if (k.t >= from) k.value = Math.round(Math.min(k.value, this.riderY + SNIFF_LIFT) * 10000) / 10000;
    }
    for (const b of doc.timeline.tracks[this.man.id]?.layers?.additive ?? []) {
      if (!b.smell?.body || b.start < from || this.settled.has(b.id)) continue;
      this.settled.add(b.id);
      b.smell.body.scale = Math.round(b.smell.body.scale * SNIFF_BODY * 1000) / 1000;
    }
  }

  private readonly settled = new Set<string>();

  /** The end: her smirk held over him (the game freezes the frame on it). */
  smirk(at: number): void {
    this.write(() => {
      this.t.expression(this.her, 'expr_smirk', at, 4, 0.85);
      this.t.cut(this.shots.herFace ?? this.shots.front ?? this.shots.wide, at + 0.2, { force: true });
    });
  }

  /** A long session: the timeline grows by `seconds` (his tipped-back head and the last shot run on). */
  extend(seconds: number): void {
    this.write(() => {
      const tl = this.t.doc.timeline;
      tl.duration += seconds;
      for (const b of tl.tracks[this.man.id]?.layers?.head ?? []) if (b.clipId === 'clip.lie_head_back') b.length = tl.duration - 1 - b.start;
    });
  }

  /** A quick cut (the faint's freeze lands on his face). */
  cutTo(camera: CameraEntity, at: number): void {
    this.write(() => this.t.cut(camera, at, { force: true }));
  }
}
