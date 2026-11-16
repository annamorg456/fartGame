// The party film's builder (follow-up #45, SPEC §49.7): the house builder (walks, camera paths, holds, sitting on a
// stack anchor, blanket releases) plus what "Game night" needs, every piece an ordinary document item so the film stays
// editable: free transform keys that never duplicate a time (the house builder's walks and these mix on one character),
// a teleport hidden by a cut, attach keys with any attachment (all fours, lying on the floor, a seat on his back, the
// face-sit frame, a bed anchor moved along the edge), the box film's strolls, seat keys and box farts (shared through
// tools/boxFilmBuilder.ts, which has no side effects), shaped farts, library voices and foley, timed hand props, hands
// on another body (lipstick dabs), makeup ramps, the leash, the gas mask with its put-on time and carry keys, and prop
// visibility over time. The acts (tools/partyFilm/act*.ts) build with it; tools/partyFilmTemplate.ts registers the film.
import type { AudioClip, ClipBlock, Easing, KeyTransform, SceneEvent } from '../../src/animation/timeline/model.ts';
import type { PoseFamily } from '../../src/animation/fartPerformance/styles.ts';
import type { SmellBodyKind } from '../../src/animation/reactions/sniff.ts';
import { Euler, Vector3 } from 'three';
import { sampleTransform } from '../../src/animation/timeline/sample.ts';
import { DEFAULT_LIMBS } from '../../src/animation/limbs.ts';
import type { HandRestKey, HandRestPart } from '../../src/animation/hands/targets.ts';
import { handPropIndex } from '../../src/animation/timeline/rows/propRows.ts';
import { libraryPresetId, type VoiceKind, voiceCategory } from '../../src/audio/library/catalog.ts';
import { createSynthClip } from '../../src/audio/clips.ts';
import { followShape } from '../../src/audio/eventSound.ts';
import { soundForParticlePreset, synthSource } from '../../src/audio/presets.ts';
import { MAKEUP_PARAM_IDS, type MakeupRegion } from '../../src/character/materials/makeup.ts';
import { addEvents } from '../../src/document/commands/timeline/events.ts';
import { addVoiceLines } from '../../src/document/commands/timeline/voice.ts';
import type { CharacterEntity, HandPropChoice, PaletteId, PropEntity, Vec3 } from '../../src/document/types.ts';
import type { AnchorDef } from '../../src/interaction/anchors.ts';
import type { Attachment } from '../../src/interaction/attachment/model.ts';
import { FIT_MODES } from '../../src/interaction/fit/layer.ts';
import { defaultGasMask, type HoseEndKey, type HoseTarget } from '../../src/interaction/pranks/gasMask/model.ts';
import { defaultLeash } from '../../src/interaction/pranks/leash/model.ts';
import { defaultPrank } from '../../src/interaction/pranks/model.ts';
import { snapAttachment } from '../../src/interaction/snap.ts';
import { createFartEvent } from '../../src/particles/events.ts';
import { eventShape, type FartShape } from '../../src/particles/shape.ts';
import { boxFartOn, type Fart, pose, seatKeyOn, strollWith } from '../boxFilmBuilder.ts';
import { HouseBuilder, type WalkOptions } from '../houseBuilder.ts';
import { lookup, round, yawToward } from '../templateBuilder.ts';
import { fartFeel, realFartClip } from '../realFart.ts';

type Doc = Parameters<typeof addEvents.apply>[0];
/** One frame at 30 fps: a teleport's two keys are this far apart (under a cut). */
export const FRAME = 1 / 30;
/**
 * Clip blocks across a cut at `t`: one that starts at the cut begins just after the frame before it (cutStart) and one
 * that ends there stops just before the cut's frame (cutEnd), so the two overlap by less than a frame and their
 * crossfade falls between two frames; blocks that only touch (a gap of 2 frames or less) get a 0.4 s crossfade centred
 * on the boundary (crossfade.ts), which mixed the two acts' poses across the cut.
 */
export const cutStart = (t: number): number => round(t - FRAME + 0.0002, 4);
export const cutEnd = (t: number): number => round(t - 0.0001, 4);

export interface ShapedFart {
  presetId: string;
  palette: PaletteId;
  sound?: string;
  shape?: FartShape;
  linger?: boolean;
  /** No aftermath gesture (`performance.aftermath` 'none'): when the acts place her laugh or her next move by hand. */
  noAftermath?: boolean;
  /** No fart performance at all (`performance.enabled` false): her pose already is the performance (hips back). */
  noPerformance?: boolean;
}

/** A hand rest key on another character (`part` null: the hand lets go). */
export const rest = (t: number, hand: 'l' | 'r', target: CharacterEntity | null, part: HandRestPart | null = null): HandRestKey => ({
  t: round(t, 4), hand, target: target && part ? { id: target.id, side: 'l', part } : null,
});

/** A part-less rest: the hand presses on the target's shoulder (`side`) from above (pinning a man lying on his back). */
export const shoulderRest = (t: number, hand: 'l' | 'r', target: CharacterEntity, side: 'l' | 'r'): HandRestKey => ({ t: round(t, 4), hand, target: { id: target.id, side } });

/**
 * Dabs: the hand moves from part to part every `step` s from `t0` (successive keys blend over 0.4 s; step ≥ 0.45); a
 * null part lets go (the hand eases back toward the clip's pose: an in-and-out dab).
 */
export const dabs = (t0: number, step: number, hand: 'l' | 'r', target: CharacterEntity, parts: ReadonlyArray<HandRestPart | null>): HandRestKey[] =>
  parts.map((p, i) => rest(t0 + i * step, hand, target, p));

export class PartyFilm extends HouseBuilder {
  private get film(): Doc {
    return this.doc as Doc;
  }

  // --- Where characters are ------------------------------------------------------------------------------------

  /** A free transform key (floor position, yaw); a key already at that time is replaced (as the house walks do). */
  place(c: CharacterEntity, t: number, position: Vec3, yaw: number, easing: Easing = 'linear'): void {
    const keys = ((this.doc.timeline.tracks[c.id] ??= {}).transformKeys ??= []);
    const at = round(t, 4);
    const same = keys.findIndex((k) => k.t === at);
    if (same >= 0) keys.splice(same, 1);
    keys.push({ t: at, value: pose(position, yaw), easing });
    keys.sort((a, b) => a.t - b.t);
  }

  /**
   * A teleport under a cut at `t`: a key one frame before it holds the old place, the key at `t` is the new one (the
   * transform keys interpolate linearly, so the old place must be where the last key left the character).
   */
  teleport(c: CharacterEntity, t: number, from: { at: Vec3; yaw: number }, to: { at: Vec3; yaw: number }): void {
    this.place(c, t - FRAME, from.at, from.yaw);
    this.place(c, t, to.at, to.yaw);
  }

  /** The box film's stroll (tools/boxFilmBuilder.ts strollWith) on this builder's keys. */
  stroll(c: CharacterEntity, from: Vec3, to: Vec3, start: number, end: number, yawBefore: number, yawAfter: number): void {
    strollWith(this, (ch, t, p, y, e) => this.place(ch, t, p, y, e), c, from, to, start, end, yawBefore, yawAfter);
  }

  /** The box film's seat key: from `t` on an object's anchor (default the head box's hole), or free at `free`. */
  seatKey(c: CharacterEntity, t: number, seat: { id: string; anchor?: string } | null, free: KeyTransform, clips: { sit?: string; free?: string } = {}): void {
    seatKeyOn(this.doc, c, t, seat ? { id: seat.id, anchor: seat.anchor ?? 'sit_hole' } : null, free, clips);
  }

  /** The box film's fart into a box (`event.into`), shaped, its sound following the shape. */
  boxFart(c: CharacterEntity, f: Omit<Fart, 'who'>, boxId: string): SceneEvent {
    return boxFartOn(this, c, f, boxId);
  }

  /**
   * An attach step key with any attachment (null: stands free at `free`, else `free` is the fallback). The derived
   * transitions follow (sit down after a key from free, stand up before a key to free, a 0.6 s settle between two
   * attachments: put that key a moment before a cut, with the camera elsewhere).
   */
  attachAt(c: CharacterEntity, t: number, attachment: (Attachment & { clipId?: string }) | null, free: KeyTransform, clipId?: string): void {
    const keys = ((this.doc.timeline.tracks[c.id] ??= {}).attachKeys ??= []);
    const clip = clipId ?? attachment?.clipId ?? 'clip.stand_neutral';
    const at = round(t, 4);
    const same = keys.findIndex((k) => k.t === at);
    if (same >= 0) keys.splice(same, 1);
    keys.push({ t: at, value: { attachment: attachment ? structuredClone(attachment) : null, clipId: clip, transform: structuredClone(free) }, easing: 'linear' });
    keys.sort((a, b) => a.t - b.t);
  }

  /**
   * A furniture anchor as an attachment (as a snap stores it), moved by `offset` (m in the seat's frame: x to the
   * sitter's left, y up, z forward) and turned by `yaw` (degrees): two people side by side on one bed edge.
   */
  seatOn(pieceName: string, anchorId: string, clipId: string, o: { offset?: Vec3; yaw?: number } = {}): Attachment & { clipId: string } {
    const piece = this.piece(pieceName);
    const anchor = (lookup(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === anchorId);
    if (!anchor) throw new Error(`${this.slug}: ${pieceName} has no anchor ${anchorId}`);
    if (!anchor.poses.includes(clipId)) throw new Error(`${this.slug}: ${clipId} is not allowed on ${pieceName}#${anchorId}`);
    const a = snapAttachment({ type: 'furniture', id: piece.id }, anchor, { id: clipId, family: lookup(clipId)?.clip?.family });
    if (o.offset) a.offset = [...o.offset];
    if (o.yaw) a.rotationDeg = { ...a.rotationDeg, yaw: o.yaw };
    return { ...a, clipId };
  }

  /** The leg mode of an attached character from `t` (`character.fit.mode`, a step key: 'feet-down' on his back). */
  legs(c: CharacterEntity, t: number, mode: (typeof FIT_MODES)[number]): void {
    // The first key holds before it: without a key at 0 a later mode would apply from the start.
    const keys = this.doc.timeline.tracks[c.id]?.params?.['character.fit.mode'] ?? [];
    if (t > 0 && !keys.some((k) => k.t <= t)) this.keys(c.id, 'character.fit.mode', [[0, 0]]);
    this.keys(c.id, 'character.fit.mode', [[t, FIT_MODES.indexOf(mode)]]);
  }

  /**
   * A walk (HouseBuilder.walkPath) whose walk loop also covers the turn to `faceAfter` (the feet step round with the
   * body instead of staying planted while it spins on them: knees twisted 30–45°, ankles rolled 50–65°).
   */
  walkTo(c: CharacterEntity, points: readonly Vec3[], start: number, o: WalkOptions = {}): number {
    const end = this.walkPath(c, points, start, o);
    if (o.faceAfter !== undefined) this.coverTurn(c, start, end + 0.45);
    return end;
  }

  /**
   * A walk from where the character stands facing `fromYaw`: it holds that facing until just before `start`, steps
   * round to the first leg's direction (when it differs by more than 20°) and walks (walkTo). Without the hold the
   * facing would drift from the previous key toward the walk (a slow spin on planted feet; a stand-up would blend its
   * root toward the drifted facing), and the motion polish would turn the body before the first step.
   */
  walkFrom(c: CharacterEntity, points: readonly Vec3[], start: number, fromYaw: number, o: WalkOptions = {}): number {
    const first = yawToward(points[0]!, points[1]!);
    const turn = Math.abs(((first - fromYaw + 540) % 360) - 180);
    if (turn > 20) {
      this.place(c, start - 0.6, points[0]!, fromYaw);
      this.turnOnSpot(c, start - 0.5, points[0]!, fromYaw, first, 0.45);
    } else this.place(c, start - 0.05, points[0]!, fromYaw);
    return this.walkTo(c, points, start, o);
  }

  /**
   * Turns on the spot from `yawFrom` to `yawTo` over [t0, t0 + length], stepping (a walk loop covers the turn, as the box
   * film's strolls do).
   */
  turnOnSpot(c: CharacterEntity, t0: number, at: Vec3, yawFrom: number, yawTo: number, length = 0.45): void {
    this.place(c, t0, at, yawFrom, 'smooth');
    this.place(c, t0 + length, at, yawTo);
    this.block(c, 'base', 'clip.walk_in_place', t0 - 0.1, length + 0.25, { loop: true, blendIn: 0.15, blendOut: 0.2 });
  }

  /** Stretches the walk block that starts at `start` to `end`. */
  private coverTurn(c: CharacterEntity, start: number, end: number): void {
    const block = (this.doc.timeline.tracks[c.id]?.layers?.base ?? []).find((b) => Math.abs(b.start - round(start, 4)) < 1e-4 && b.clipId.startsWith('clip.walk'));
    if (block) block.length = round(end - block.start, 4);
  }

  /** The bedroom's rug (the house has two pieces named 'Rug'; `piece('Rug')` is the living room's). */
  bedroomRug(): PropEntity {
    const rug = Object.values(this.doc.entities).find((e): e is PropEntity => e.kind === 'prop' && e.name === 'Rug' && e.cellId === 'bedroom');
    if (!rug) throw new Error(`${this.slug}: no bedroom rug`);
    return rug;
  }

  // --- Farts, voices, foley ------------------------------------------------------------------------------------

  /** A fart marker with a P6 shape and its linked sound following the shape (TestBuilder.shapedFart). */
  shapedFart(c: CharacterEntity, t: number, o: ShapedFart): SceneEvent {
    const seed = this.seed();
    const event = createFartEvent(this.id(), t, { presetId: o.presetId, palette: o.palette, sizeScale: o.shape?.size ?? 1, seed, linger: o.linger ?? true });
    if (o.shape) event.shape = { ...o.shape };
    if (o.noAftermath) event.performance = { aftermath: 'none' };
    if (o.noPerformance) event.performance = { enabled: false };
    const soundId = o.sound ?? soundForParticlePreset(event.presetId);
    let audio: AudioClip = this.realFarts
      ? realFartClip(this.id(), t, event.id, seed, fartFeel(event.presetId, soundId, o.shape?.duration), this.realFarts === 'varied')
      : { ...createSynthClip(this.id(), 'fart.short', t, 0, event.id), source: synthSource(soundId, seed), soundId };
    if (!this.realFarts) audio = followShape(audio, eventShape(event)) ?? audio;
    addEvents.apply(this.film, { entries: [{ id: c.id, event, audio }] });
    return event;
  }

  /**
   * A recorded library voice (giggle, laugh, chuckle, mmm, sniff, gasp, sigh, yawn, disgust, gag, cough …) of the
   * character's sex on its Voice row, as "Add voice sound" places it (app/voiceSoundActions.ts): it plays at the head
   * and moves the mouth. A kind that sex has no category for falls back as the app does.
   */
  voice(c: CharacterEntity, kind: VoiceKind, t: number, volume = 1): AudioClip {
    const category = voiceCategory(kind, c.source.sex);
    if (!category) throw new Error(`${this.slug}: no ${kind} voice for a ${c.source.sex} body`);
    const presetId = libraryPresetId(category);
    const clip: AudioClip = {
      id: this.id(), source: synthSource(presetId, this.seed()), start: round(Math.max(0, t), 4), trimIn: 0, trimOut: 0, volume, fadeIn: 0, fadeOut: 0.04,
      timeBase: 'scene', soundId: presetId,
    };
    addVoiceLines.apply(this.film, { entityId: c.id, clips: [clip] });
    return clip;
  }

  /** A library foley sound on the Audio row ('bed_creak', 'knock', 'door_open', 'step_carpet', 'blanket' …). */
  foley(category: string, t: number, volume = 1): void {
    this.sound(`lib.${category}`, t, volume);
  }

  // --- Hands, hand props, makeup -------------------------------------------------------------------------------

  /** Keyed hand props (`character.handProp`, step): [time, 'none' | 'phone' | 'lipstick' | 'brush' | …]. */
  handProps(c: CharacterEntity, keys: ReadonlyArray<readonly [number, HandPropChoice]>): void {
    // Follow-up #61: a keyed value holds before its first key, so a first key later in the film starts from 'auto' at
    // 0 (the TV phone keyed at 218 s was in her hand from the first frame, through breakfast).
    const has = (this.doc.timeline.tracks[c.id]?.params?.['character.handProp']?.length ?? 0) > 0;
    const first = keys[0];
    if (!has && first && first[0] > 0 && first[1] !== 'auto') this.keys(c.id, 'character.handProp', [[0, handPropIndex('auto')]]);
    this.keys(c.id, 'character.handProp', keys.map(([t, choice]) => [t, handPropIndex(choice)] as const));
  }

  /**
   * Adds keyed hand rests (§49.3: a part of another body, or a shoulder) to a character: kept sorted, a key of the same
   * hand at the same time replaced. The wrist goal must be within 0.95 × her arm reach (about 0.5 m from her shoulder).
   */
  rests(c: CharacterEntity, keys: readonly HandRestKey[]): void {
    const limbs = (c.limbs ??= { ...DEFAULT_LIMBS, handPose: { ...DEFAULT_LIMBS.handPose }, rests: [] });
    for (const k of keys) {
      const same = limbs.rests.findIndex((r) => r.hand === k.hand && Math.abs(r.t - k.t) < 1e-4);
      if (same >= 0) limbs.rests.splice(same, 1);
      limbs.rests.push(k);
    }
    limbs.rests.sort((a, b) => a.t - b.t || a.hand.localeCompare(b.hand));
  }

  /** Gives a character makeup colours (amounts 0; the field must exist for the amount keys to apply). */
  makeup(c: CharacterEntity, colors: Record<MakeupRegion, string>): void {
    c.makeup = { lips: { color: colors.lips, amount: 0 }, cheeks: { color: colors.cheeks, amount: 0 }, eyes: { color: colors.eyes, amount: 0 } };
  }

  /** Makeup amount keys of a region ([time, 0–1], linear; a key at the same time replaced). */
  makeupKeys(c: CharacterEntity, region: MakeupRegion, keys: ReadonlyArray<readonly [number, number]>): void {
    const params = ((this.doc.timeline.tracks[c.id] ??= {}).params ??= {});
    const list = (params[MAKEUP_PARAM_IDS[region]] ??= []);
    for (const [t, v] of keys) {
      const at = round(t, 4);
      const same = list.findIndex((k) => k.t === at);
      if (same >= 0) list.splice(same, 1);
      list.push({ t: at, value: Math.min(1, Math.max(0, v)), easing: 'linear' });
    }
    list.sort((a, b) => a.t - b.t);
  }

  /**
   * A smell body (QR7 `smell.<kind>` on the Additive row, stored: the cast's automatic smell reactions are off) answering
   * `event`, with no target (lying, a target twists the spine about its long axis). Lying families move only the neck
   * and head: on the back ('lie_back') the sniff lifts the face toward what is above it (neck +14°, head +8° × scale,
   * three sniffs at 0.85–1.25 s, a recoil at 1.4–1.65 s); prone ('lie_front') the head nods.
   */
  smellBody(c: CharacterEntity, kind: SmellBodyKind, t: number, event: SceneEvent, o: { family: PoseFamily; scale?: number; length: number }): ClipBlock {
    const b = this.block(c, 'additive', `smell.${kind}`, t, o.length, { blendIn: 0, blendOut: Math.min(0.3, o.length / 3) });
    b.smell = { eventId: event.id, body: { kind, family: o.family, scale: round(o.scale ?? 1, 3), length: round(o.length, 3), seed: this.seed() } };
    return b;
  }

  /** The lingering fumes after a fart (P5 `event.linger`): seconds they keep coming from her hips and their strength (0–2). */
  linger(c: CharacterEntity, event: SceneEvent, duration: number, strength = 1): void {
    const stored = this.doc.timeline.tracks[c.id]?.events?.find((e) => e.id === event.id);
    if (!stored) throw new Error(`${this.slug}: event ${event.id} missing`);
    stored.linger = { enabled: true, duration, strength };
  }

  /**
   * At an attach change under a cut: a stored one-shot Base block of `clipId` across the key keeps the derived
   * transition block away (between two attachments the old clip would blend out over 0.6 s; from free a sit-down would
   * play), so the new pose shows at once; with `until`, a loop of the clip carries on seamlessly from `t + 0.5` to
   * `until` and stops there at once (the next act's cut: blending out, the attachment's own pose would show).
   */
  cutTo(c: CharacterEntity, t: number, clipId: string, until?: number): void {
    // Both ends sit on the cuts' frame edges (cutStart / cutEnd): blocks of two acts that only touched at a cut got a
    // 0.25–0.4 s crossfade across it (crossfade.ts), the cut's own frame a 50/50 mix (his legs 37–45 cm under the floor
    // at S5's first frame).
    const start = cutStart(t);
    this.block(c, 'base', clipId, start, t + 0.5 - start, { blendIn: 0, blendOut: until === undefined ? 0.3 : 0 });
    if (until !== undefined) this.block(c, 'base', clipId, t + 0.5, cutEnd(until) - t - 0.5, { loop: true, offset: t + 0.5 - start, blendIn: 0, blendOut: 0 });
  }

  /** Where a character stands at `t` by its transform keys (floor position and yaw). */
  here(c: CharacterEntity, t: number): { at: Vec3; yaw: number } {
    const k = sampleTransform(this.doc.timeline.tracks[c.id]?.transformKeys, t);
    if (!k) return { at: [...c.transform.position], yaw: c.transform.rotationDeg[1] };
    // The yaw of the sampled rotation, from its forward vector: a slerped turn past ±90° comes back as the Euler
    // (180, 180 − yaw, 180), whose Y alone is the wrong facing (a hold key from it turned Rose 97° over 21 s).
    const [rx, ry, rz] = k.rotationDeg.map((v) => (v * Math.PI) / 180) as [number, number, number];
    const forward = new Vector3(0, 0, 1).applyEuler(new Euler(rx, ry, rz, 'XYZ'));
    return { at: [round(k.position[0]), 0, round(k.position[2])], yaw: round((Math.atan2(forward.x, forward.z) * 180) / Math.PI, 1) };
  }

  // --- Props over time ------------------------------------------------------------------------------------------

  /** `prop.visible` step keys ([time, 0 | 1]; the first key's value holds before it). */
  visible(prop: PropEntity, keys: ReadonlyArray<readonly [number, 0 | 1]>): void {
    this.keys(prop.id, 'prop.visible', keys);
  }

  /** The leash (§49.4) worn on `wearer`'s wrists, its handle resting at `at` (free) until its keys say otherwise. */
  leash(wearer: CharacterEntity, at: Vec3, keys: readonly HoseEndKey[], o: { length?: number; linkLength?: number } = {}): PropEntity {
    const leash = this.prop('prop.leash_handle', 'Leash', at);
    leash.prank = { ...defaultPrank('leash', this.seed()), holder: { characterId: wearer.id, socket: 'wrists' }, leash: { ...defaultLeash(keys), length: o.length ?? 1.2, linkLength: o.linkLength ?? 0.16 } };
    leash.parentId = wearer.id;
    return leash;
  }

  /** Adds (or replaces) a leash handle key: a hand (`handTarget`), a point on a prop or furniture, or free. */
  leashKey(leash: PropEntity, t: number, target: HoseTarget): void {
    const settings = leash.prank?.leash;
    if (!settings) throw new Error(`${this.slug}: ${leash.name} is not a leash`);
    settings.keys = upsert(settings.keys, t, target);
  }

  /**
   * The gas mask (§23.8 with §49.3's put-on time): a mask prop worn on `wearer`'s face from `onAt`, lying at `at`
   * (rotation `rotationDeg`) until its carry keys move it, and its hose end riding with the mask until hose keys move
   * it (hipsTarget for the turns). Returns both props; add keys with carryKey / hoseKey.
   */
  gasMask(wearer: CharacterEntity, at: Vec3, rotationDeg: Vec3, o: { assetId?: string; onAt: number; hoseLength?: number; speed?: number; endOffset?: Vec3 }): { mask: PropEntity; end: PropEntity } {
    const mask = this.prop(o.assetId ?? 'prop.gas_mask_bigeye', 'Gas mask', at);
    mask.transform.rotationDeg = [...rotationDeg];
    const end = this.prop('prop.gas_mask_hose_end', 'Hose end', [at[0] + 0.1, at[1] - 0.1, at[2]]);
    mask.prank = {
      ...defaultPrank('gasmask', this.seed()), holder: { characterId: wearer.id, socket: 'face' },
      mask: { ...defaultGasMask(end.id), hoseLength: o.hoseLength ?? 1.6, speed: o.speed ?? 1.1, translucent: true, onAt: o.onAt, carry: [{ t: 0, target: { type: 'free' } }] },
    };
    mask.parentId = wearer.id;
    end.prank = { ...defaultPrank('hoseend', this.seed()), hose: { maskId: mask.id, keys: [{ t: 0, target: { type: 'object', id: mask.id, offset: o.endOffset ?? [0, -0.2, 0.05] } }] } };
    end.parentId = mask.id;
    return { mask, end };
  }

  /** A carry key of the mask before it goes on (free, a hand bone, a point on an object). */
  carryKey(mask: PropEntity, t: number, target: HoseTarget): void {
    const m = mask.prank?.mask;
    if (!m) throw new Error(`${this.slug}: ${mask.name} is not a gas mask`);
    m.carry = upsert(m.carry ?? [], t, target);
  }

  /** A hose end key (hipsTarget(id) for a turn: each fart ≥ 0.5 s after its key, before the next, after onAt). */
  hoseKey(end: PropEntity, t: number, target: HoseTarget): void {
    const h = end.prank?.hose;
    if (!h) throw new Error(`${this.slug}: ${end.name} is not a hose end`);
    h.keys = upsert(h.keys, t, target);
  }
}

/** Step keys with one key at `t` replaced or added, sorted by time. */
function upsert(keys: readonly HoseEndKey[], t: number, target: HoseTarget): HoseEndKey[] {
  const at = round(t, 4);
  return [...keys.filter((k) => Math.abs(k.t - at) > 1e-4), { t: at, target }].sort((a, b) => a.t - b.t);
}
