// What the follow-up #51 films share (asked for in chat): "Board game on faces" (tools/longFilms/boardGame.ts) and
// "Gamer girl" (tools/longFilms/gamerGirl.ts), both in the house at night and built on the party film's builder. The
// rules the user set for them: every fart is the one realistic recording (tools/realFart.ts); the laughs are held in
// (a held laugh, at most a soft giggle, and not after every fart: no laughing clips or laughing voices); and not every
// fart gets the same answer: sometimes he does not react, sometimes he sniffs (now and then he likes it), sometimes he
// gags or protests. The women wear their underlayer top with a Bare bottom; the men their underwear (follow-up #60:
// with a short cut, no longer bald). Only women fart (SPEC §22.4e); everyone is 20 to 26 (§5.2, §6.6).
import type { SceneEvent } from '../../src/animation/timeline/model.ts';
import { DEFAULT_LIFE } from '../../src/animation/life/settings.ts';
import type { CameraEntity, CharacterEntity, ExpressionId, PaletteId, PropEntity, UnderTopId, Vec3 } from '../../src/document/types.ts';
import { DEFAULT_FIT } from '../../src/interaction/fit/layer.ts';
import type { FartShape } from '../../src/particles/shape.ts';
import { PartyFilm } from '../partyFilm/builder.ts';
import { round } from '../templateBuilder.ts';
import { closeFarts, type FartRecord, fartTimes, type FillChoice, planFills } from './pacing.ts';
import { holdShot } from '../shotHolds.ts';

export type Kind = 'puff' | 'squeak' | 'sputter' | 'wet' | 'silent' | 'long' | 'deadly';
interface Spec { presetId: 'fart-puff' | 'big-cloud' | 'silent-deadly'; palette: PaletteId; sound: string; shape: FartShape; deadly?: boolean }

/** The fart shapes ("Game night"'s; the sound is the realistic recording, shaped by the kind's length). */
export const FART: Record<Kind, Spec> = {
  puff: { presetId: 'fart-puff', palette: 'green', sound: 'fart2.short', shape: { size: 0.85, duration: 0.5, linger: 2.8 } },
  squeak: { presetId: 'fart-puff', palette: 'mix', sound: 'fart2.squeaky', shape: { size: 0.8, duration: 0.4, linger: 2.6 } },
  sputter: { presetId: 'fart-puff', palette: 'mix', sound: 'fart2.multi', shape: { size: 1, duration: 1.6, curve: 'sputter', sputterRate: 4, linger: 3 } },
  wet: { presetId: 'fart-puff', palette: 'green', sound: 'fart2.wet', shape: { size: 1, duration: 0.9, linger: 3 } },
  silent: { presetId: 'silent-deadly', palette: 'brown', sound: 'fart2.silent', shape: { size: 0.8, linger: 5 } },
  long: { presetId: 'big-cloud', palette: 'brown', sound: 'fart2.long', deadly: true, shape: { size: 1.35, strength: 1.2, duration: 3.2, curve: 'fadeOut', linger: 3.8, density: 2.6 } },
  deadly: { presetId: 'big-cloud', palette: 'brown', sound: 'fart2.rumble', deadly: true, shape: { size: 1.4, strength: 1.2, duration: 3, linger: 3.6, density: 2.6 } },
};
export const heavy = (k: Kind): boolean => k === 'long' || k === 'deadly';

/** How he takes a fart: not at all, a sniff, a sniff he likes, a gag (a cough at a heavy one), a protest. */
export type Take = 'none' | 'sniff' | 'enjoy' | 'gag' | 'protest';
/** How she laughs: not at all (a smirk), a held-in laugh, a held laugh with a soft giggle. */
export type Laugh = 'none' | 'held' | 'giggle';

/** One fart: when, whose (an index into the film's women), what kind, how he takes it, how she laughs, slow motion. */
export interface Beat { t: number; who: number; kind: Kind; take: Take; laugh: Laugh; slow?: boolean }
export type Row = readonly [number, number, Kind, Take, Laugh, 'slow'?];
export const beats = (rows: readonly Row[], shift = 0): Beat[] =>
  rows.map(([t, who, kind, take, laugh, slow]) => ({ t: round(t + shift, 3), who, kind, take, laugh, ...(slow ? { slow: true } : {}) }));

interface Cut { camera: CameraEntity; at: number; whip: boolean; force: boolean }

/** Follow-up #62: her face round a fart when the film picks it (business.ts fartLook); absent: the fixed strain / smirk / relief. */
export interface FartLook {
  /** [expression, amount, length]: it ends as the fart starts. */
  before: readonly [ExpressionId, number, number] | null;
  /** [expression, amount, length, delay after the fart]. */
  after: readonly [ExpressionId, number, number, number] | null;
}

/**
 * Follow-up #62: what a film registers for a time span so the pacing fills in it are shot and answered like its own
 * farts: `cover` lays the cuts (coverage.ts), `react` is his answer (the film's own helper or reactions.ts; without it
 * LongFilm.take runs as before), `choose` picks the fill's kind and answer (else the nearest scripted fart's), `look`
 * her face round it.
 */
export interface Station {
  from: number;
  to: number;
  cover?: (b: Beat, around: { prev: number; next: number }) => void;
  react?: (b: Beat, event: SceneEvent, record: FartRecord) => void;
  choose?: FillChoice;
  look?: (b: Beat, girl: CharacterEntity) => FartLook;
}

/** Box-local shots of the glass head box (origin at its bottom centre, front +Z, his body along −X), as the box films. */
export const BOX_SHOTS = {
  face: { eye: [0.02, 0.42, -0.58] as Vec3, target: [-0.1, 0.24, 0] as Vec3, mm: 30 },
  behind: { eye: [-0.22, 0.9, -0.6] as Vec3, target: [-0.08, 0.55, 0.12] as Vec3, mm: 22 },
  feet: { eye: [-1.75, 0.55, 0.45] as Vec3, target: [-0.3, 0.3, 0] as Vec3, mm: 24 },
  push: { eye: [-0.65, 0.48, -0.59] as Vec3, target: [0.05, 0.24, 0] as Vec3, mm: 26 },
  // Follow-up #62: the side profile of his face through the glass from behind her (at 90° to his body, at face height,
  // 0.7 m and 0.57 m from his face), from above, her face (she sits on the lid facing +Z), and floor level along him.
  profile: { eye: [-0.05, 0.3, -0.7] as Vec3, target: [-0.05, 0.25, 0] as Vec3, mm: 55 },
  profileTight: { eye: [-0.06, 0.28, -0.57] as Vec3, target: [-0.06, 0.24, 0] as Vec3, mm: 65 },
  top: { eye: [-0.62, 1.95, -0.04] as Vec3, target: [-0.5, 0.3, 0] as Vec3, mm: 24 },
  herFace: { eye: [0.05, 1.18, 1.0] as Vec3, target: [-0.03, 1.16, 0.05] as Vec3, mm: 50 },
  low: { eye: [-1.85, 0.14, -0.35] as Vec3, target: [-0.2, 0.3, 0] as Vec3, mm: 35 },
} as const;

/** His lie in the head box: 10 cm further in than the anchor, his head in the box's centre ("Game night" S4/S5). */
export const BOX_LIE: Vec3 = [0, 0, -0.1];

/** Box-local → house (turned by the box's yaw like three.js). */
export function boxPlacer(at: Vec3, yawDeg: number): (p: Vec3) => Vec3 {
  const a = (yawDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return (p) => [round(at[0] + p[0] * c + p[2] * s), round(p[1]), round(at[2] - p[0] * s + p[2] * c)];
}

export class LongFilm extends PartyFilm {
  private readonly list: Cut[] = [];
  /** Follow-up #59: every fart laid down (tools/longFilms/pacing.ts); off while the fills are added. */
  private readonly records: FartRecord[] = [];
  private recording = true;
  /** Follow-up #62: the registered stations, and what runs once the fills are in (the business schedulers). */
  private readonly stations: Station[] = [];
  private readonly afterFill: Array<() => void> = [];
  private readonly heldCuts: number[] = [];
  /**
   * Her seat's height on his face (`attachment.offset.y`, absolute when keyed): −0.02 on the floor (a light squash),
   * 0.08 on a bed (the pillow lifts his head about 0.1 m). A sniff lifts her 0.14 m above it.
   */
  riderY = -0.02;

  /** A camera cut; `force` keeps it over cuts that land within 0.75 s of it (the cuts that hide a teleport). */
  cut(camera: CameraEntity, at: number, o: { whip?: boolean; force?: boolean } = {}): void {
    this.list.push({ camera, at: round(at, 3), whip: o.whip ?? false, force: o.force ?? false });
  }

  /** Follow-up #62: takes the queued cuts in [from, to] back (not the forced ones): a fill's own coverage replaces them. */
  dropCuts(from: number, to: number): number {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const c = this.list[i]!;
      if (c.force || c.at < from || c.at > to) continue;
      this.list.splice(i, 1);
      n += 1;
    }
    return n;
  }

  /** Follow-up #62: the queued cut that runs at `t` (the latest at or before it), for coverage that must not repeat it. */
  cutBefore(t: number): { camera: CameraEntity; at: number } | null {
    let best: Cut | null = null;
    for (const c of this.list) if (c.at <= t && (!best || c.at >= best.at)) best = c;
    return best && { camera: best.camera, at: best.at };
  }

  /**
   * Follow-up #62: the shot on air at `at` is held on purpose (a fart played on one shot): marked once the camera
   * track is written (tools/shotHolds.ts holdShot), so the dead-time pass and the repetition report read it as one.
   */
  holdCut(at: number): void {
    this.heldCuts.push(at);
  }

  /** Follow-up #62: the queued cuts in time order (coverage.ts measures the side profiles' share on them). */
  queuedCuts(): Array<{ camera: CameraEntity; at: number }> {
    return this.list.map((c) => ({ camera: c.camera, at: c.at })).sort((a, b) => a.at - b.at);
  }

  /** Follow-up #62: the fills in [from, to) get this station's cuts, answer and choice (a later registration wins). */
  station(s: Station): void {
    this.stations.push(s);
  }

  /** Follow-up #62: runs at finish once the fills are laid down (every fart of the film is known then). */
  onFilled(run: () => void): void {
    this.afterFill.push(run);
  }

  /** A woman: her underlayer top and a Bare bottom, 20 to 26, smell reactions placed by hand, no idle fidgets. */
  woman(preset: string, name: string, offset: number, top: UnderTopId, armsOff: boolean): CharacterEntity {
    const c = this.character(preset, { name, offset });
    c.underlayer = { ...c.underlayer, top };
    c.outfit = { items: [], bare: ['under_lower'] };
    c.body.age = Math.min(c.body.age, 0.15);
    c.smell = { enabled: false };
    c.life = { ...DEFAULT_LIFE, fidgets: false, speakers: true };
    // Seated on a man, her arms keep the clip's pose (resting on him, they went into her own thighs).
    if (armsOff) c.fit = { ...DEFAULT_FIT, ...c.fit, arms: 'off' };
    return c;
  }

  /** A man in his underwear, 20, his smell reactions placed by hand (a short cut: tools/filmLook.ts). */
  man(preset: string, name: string, offset: number): CharacterEntity {
    const c = this.character(preset, { name, offset });
    c.outfit = { items: [] };
    c.body.age = 0;
    c.smell = { enabled: false };
    c.life = { ...DEFAULT_LIFE, fidgets: false, speakers: true };
    return c;
  }

  /** An Upper-row clip (a board game move, a gesture). */
  play(c: CharacterEntity, clipId: string, at: number, length: number, loop = false): void {
    this.block(c, 'upper', clipId, at, length, { loop, blendIn: 0.35, blendOut: 0.4 });
  }

  /**
   * Her fart (into `box` when given): a strain before a heavy one, a smirk before a light one; afterwards relief, a
   * smirk or a laugh she holds in (at most a soft giggle). No aftermath gesture: seated, it ran into her thighs.
   */
  fartBeat(c: CharacterEntity, b: Beat, box?: PropEntity, look?: FartLook): SceneEvent {
    const spec = FART[b.kind];
    const big = heavy(b.kind);
    if (this.recording) this.records.push({ t: b.t, girl: c, ...(box ? { box } : {}), kind: b.kind, man: null, rider: null, take: null, riderY: this.riderY });
    if (!look) this.expression(c, big ? 'expr_strain' : 'expr_smirk', b.t - 1.3, 1.2, 0.8);
    else if (look.before) this.expression(c, look.before[0], b.t - 0.1 - look.before[2], look.before[2], look.before[1]);
    const event = box ? this.boxFart(c, { ...spec, t: b.t, noAftermath: true }, box.id) : this.shapedFart(c, b.t, { ...spec, noAftermath: true });
    if (b.kind === 'silent') this.linger(c, event, 8, 1.2);
    else if (big && !box) this.linger(c, event, 6, 1.4);
    if (look) {
      if (look.after) this.expression(c, look.after[0], b.t + look.after[3], look.after[2], look.after[1]);
    } else if (b.laugh === 'none') this.expression(c, big ? 'expr_relief' : 'expr_smirk', b.t + 0.5, 2.2, 0.85);
    else {
      this.expression(c, 'expr_hold_laugh', b.t + 0.6, 2.0, 0.7);
      if (b.laugh === 'giggle') this.voice(c, 'giggle', b.t + 1.0, 0.4);
    }
    if (b.slow) this.slowmo(b.t, b.t + 1, 0.5);
    return event;
  }

  /**
   * Records who answered the fart `b` (and who rode him) for the pacing fills: `take` does it; a film that answers
   * through its own helper or reactions.ts calls it (follow-up #62), so a fill only comes while he too lies as he lay.
   */
  noteAnswer(man: CharacterEntity, b: Beat, rider: CharacterEntity | null): void {
    const record = this.recording ? this.records.findLast((r) => r.t === b.t && r.man === null) : undefined;
    if (record) Object.assign(record, { man, rider, take: b.take, riderY: this.riderY });
  }

  /** When a fart reaches him: a silent one late (s after the fart). */
  static reach(b: Beat): number {
    return b.kind === 'silent' ? 2.6 : 1.4;
  }

  /**
   * His answer to a fart, lying on his back: under her (`rider`: for a sniff she lifts a little so his face can come
   * up, the lying sniff lifting it 14° at the neck) or with his head in a box (the head-only gag and cough). No hands
   * near his face.
   */
  take(man: CharacterEntity, b: Beat, event: SceneEvent, rider: CharacterEntity | null): void {
    this.noteAnswer(man, b, rider);
    const at = b.t + LongFilm.reach(b) - 1.1;
    switch (b.take) {
      case 'none': {
        // Follow-up #60: sniffing is the centre of every film; when he does not answer, he still sniffs, quietly.
        const sniff = at + 0.3;
        this.expression(man, 'expr_sniff', sniff, 2.2, 0.7);
        this.voice(man, 'sniff', sniff + 0.7, 0.5);
        return;
      }
      case 'sniff':
      case 'enjoy': {
        const sniff = at + 0.3;
        if (rider) {
          // She lifts only a little (follow-up #60: his face stays buried; his head comes up into her).
          const y = this.riderY;
          this.keys(rider.id, 'attachment.offset.y', [[sniff - 0.6, y], [sniff - 0.1, y + 0.06], [sniff + 3.0, y + 0.06], [sniff + 3.5, y]], 'smooth');
          this.smellBody(man, 'sniff', sniff, event, { family: 'lie_back', scale: 1.3, length: 2.9 });
        }
        this.expression(man, 'expr_sniff', sniff, 2.6, 0.9);
        this.voice(man, 'sniff', sniff + 0.85, 0.8);
        if (b.take === 'enjoy') {
          this.expression(man, 'expr_relief', sniff + 2.8, 1.8, 0.8);
          this.voice(man, 'mmm', sniff + 3.0, 0.7);
        } else this.expression(man, 'expr_disgusted', sniff + 2.8, 1.8, 0.8);
        return;
      }
      case 'gag': {
        const big = heavy(b.kind);
        this.expression(man, 'expr_stink_shut', at, 3.2, 1);
        this.voice(man, big ? 'cough' : 'gag', at + 0.8, 0.6);
        if (!rider) this.reaction(man, big ? 'cough' : 'gag', at + 1.2);
        this.lyingMove(man, big ? 'bicycle' : 'squirm', at + 0.4, 2.4);
        return;
      }
      case 'protest': {
        this.expression(man, 'expr_disgusted', at, 2.6, 0.95);
        this.voice(man, 'disgust', at + 0.6, 0.6);
        if (Math.round(b.t) % 2) this.lyingMove(man, 'bicycle', at + 0.3, 2.2);
        else this.reaction(man, Math.round(b.t) % 4 ? 'lie_drum_floor' : 'lie_fist_shake', at + 0.4);
        return;
      }
    }
  }

  /** The other woman: holds her nose at a heavy one, notices a silent one late, otherwise a smirk or a held laugh. */
  watch(c: CharacterEntity, b: Beat, n: number): void {
    if (heavy(b.kind)) {
      this.play(c, n % 2 ? 'clip.react_wave_face' : 'clip.react_cover_nose', b.t + 1.8, 2.8);
      this.expression(c, 'expr_disgusted', b.t + 1.8, 1.6, 0.7);
      this.expression(c, 'expr_hold_laugh', b.t + 3.6, 1.6, 0.6);
    } else if (b.kind === 'silent') {
      this.expression(c, 'expr_surprised', b.t + 2.6, 1.2, 0.6);
      this.expression(c, 'expr_smirk', b.t + 3.8, 1.8, 0.7);
    } else this.expression(c, n % 3 === 1 ? 'expr_hold_laugh' : 'expr_smirk', b.t + 0.8, 2.0, 0.7);
  }

  /**
   * The camera track (in time order; the first at 0; a cut within 0.75 s of a kept one dropped, a forced one kept
   * over the others), the end freeze and the streaming cells.
   */
  finish(duration: number, freeze: { at: number; hold: number }): void {
    this.fill(freeze.at);
    for (const run of this.afterFill) run();
    const close = closeFarts(this.doc);
    if (close.length) throw new Error(`${this.slug}: farts at the same time (${close.map(([a, b]) => `${a}/${b}`).join(', ')} s)`);
    const forced = this.list.filter((c) => c.force);
    const kept: Cut[] = [];
    for (const c of [...this.list].sort((a, b) => a.at - b.at || Number(b.force) - Number(a.force))) {
      if (c.at < 0 || c.at >= duration) throw new Error(`${this.slug}: a cut at ${c.at} s is outside the film`);
      if (!c.force && forced.some((f) => Math.abs(f.at - c.at) < 0.75)) continue;
      const last = kept[kept.length - 1];
      if (last && c.at - last.at < 0.75) {
        if (!c.force) continue;
        if (last.force) throw new Error(`${this.slug}: forced cuts at ${last.at} and ${c.at} s`);
        kept.pop();
      }
      kept.push(c);
    }
    if (kept[0]?.at !== 0) throw new Error(`${this.slug}: the first cut is not at 0`);
    if (freeze.at > duration - 0.6) throw new Error(`${this.slug}: the freeze at ${freeze.at} s is too close to the end`);
    this.cuts(kept.map((c) => ({ camera: c.camera, at: c.at, ...(c.whip ? { transition: 'whip' as const } : {}) })));
    for (const at of this.heldCuts) holdShot(this.doc, at);
    this.freeze(freeze.at, freeze.hold, true);
    this.assignCells();
  }

  /**
   * Follow-up #59: a fart in every still gap longer than MAX_GAP s, from a pair that sits as it did (pacing.ts).
   * Follow-up #62: in a registered station the fill gets the station's cuts and answer (it had no cut of its own, and
   * no answer at all in a film with its own reaction helper).
   */
  private fill(end: number): void {
    let seed = 7;
    for (const ch of this.slug) seed = (seed * 31 + ch.charCodeAt(0)) % 1000003;
    const stationAt = (t: number): Station | undefined => this.stations.findLast((s) => t >= s.from && t < s.to);
    const choose = this.stations.length ? (t: number, record: FartRecord, room: number) => stationAt(t)?.choose?.(t, record, room) ?? null : undefined;
    const fills = planFills(this.doc, this.records, end, seed, choose);
    // Follow-up #62: every fart's time (the script's and the fills'), for the cuts round a fill.
    const times = [...fartTimes(this.doc).map((f) => f.t), ...fills.map((f) => f.t)].sort((a, b) => a - b);
    this.recording = false;
    for (const f of fills) {
      const b: Beat = { t: f.t, who: 0, kind: f.kind, take: f.take ?? 'none', laugh: 'none' };
      const station = stationAt(f.t);
      const event = this.fartBeat(f.record.girl, b, f.record.box, station?.look?.(b, f.record.girl));
      station?.cover?.(b, { prev: times.findLast((x) => x < f.t) ?? 0, next: times.find((x) => x > f.t) ?? end });
      if (station?.react) {
        station.react(b, event, f.record);
        continue;
      }
      if (!f.record.man || !f.take) continue;
      const y = this.riderY;
      this.riderY = f.record.riderY;
      this.take(f.record.man, b, event, f.record.rider);
      this.riderY = y;
    }
    this.recording = true;
  }
}
