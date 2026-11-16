// Template builder for the stacking scenes (T2, SPEC §32; now the bench bed pile of tools/benchTemplates.ts and the
// test scenes): the T3 showcase builder plus the stacking pieces, each made by the app's own pure planners and command bodies, so a template is what the editor would have made by hand:
// stack presets (S2 `planStackPreset` over a StackCatalog read from the manifest), build-up joins and leaves (S3
// `buildUpEvents`, `ringSpot`), sway settings and keys, a collapse (S4 `planCollapse` over a box model of the room's
// furniture instead of the app's raycasts), chaos (L2 `planChaos`), empty voice slots (T2) and blanket releases (BL3).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClipBlock, KeyTransform, SceneEvent } from '../src/animation/timeline/model.ts';
import { type ChaosCharacter, planChaos } from '../src/animation/chaos.ts';
import { clipHasSex } from '../src/animation/clips/catalog.ts';
import type { AssetEntry, Posture } from '../src/assets/manifest.ts';
import type { ReleaseSide } from '../src/blanket/release.ts';
import { setStackSettings } from '../src/document/commands/stack.ts';
import { addEvents, addReactionBlocks } from '../src/document/commands/timeline/events.ts';
import { addStackEvents, setCollapse } from '../src/document/commands/timeline/stackEvents.ts';
import { addVoiceSlots } from '../src/document/commands/timeline/voice.ts';
import type { BlanketEntity, CharacterEntity, Id, PropEntity, SceneDoc, Vec3 } from '../src/document/types.ts';
import type { AnchorDef } from '../src/interaction/anchors.ts';
import { type AttachmentPose, createAttachment, defaultClipForFamily, isAttachmentPose } from '../src/interaction/attachment/model.ts';
import { cleanTalk, type TalkSettings } from '../src/audio/voice.ts';
import { roomCeilingHeight } from '../src/rooms/ceiling.ts';
import { estimateStackTop, type EstimateLevel, poseMetrics, supportFor } from '../src/stacking/ceiling.ts';
import { FALLEN_POSES, withFallBlocks } from '../src/stacking/collapse.ts';
import { planCollapse, type SurfaceQuery } from '../src/stacking/collapsePlan.ts';
import { buildUpEvents, DEFAULT_HOP, DEFAULT_HOP_HEIGHT, DEFAULT_OFF_CLIP, ringSpot, stackStateAt } from '../src/stacking/events.ts';
import { planStackPreset, type StackPresetId } from '../src/stacking/presets.ts';
import type { StackCatalog } from '../src/stacking/reorder.ts';
import { stackLevels } from '../src/stacking/solver.ts';
import type { StackSway } from '../src/stacking/sway.ts';
import { ShowcaseBuilder } from './showcaseBuilder.ts';
import { lookup, root, round, yawToward } from './templateBuilder.ts';

type Sex = 'female' | 'male';
type Doc = Parameters<typeof addEvents.apply>[0];
const DEG = Math.PI / 180;

const manifest = JSON.parse(readFileSync(join(root, 'public', 'assets', 'manifest.json'), 'utf8')) as { assets: AssetEntry[] };
const clips = manifest.assets.filter((a) => a.type === 'clip');

/** The first anchors declared per posture, by clip order (standing idles have none: they get the neutral stand's). */
const postureAnchors = new Map<string, NonNullable<NonNullable<AssetEntry['clip']>['anchors']>>();
for (const e of [...clips].filter((c) => (c.clip?.anchors?.length ?? 0) > 0).sort((x, y) => (x.clip?.order ?? 0) - (y.clip?.order ?? 0))) {
  if (e.clip?.posture && !postureAnchors.has(e.clip.posture)) postureAnchors.set(e.clip.posture, e.clip.anchors ?? []);
}

/** The app's StackCatalog (app/stackCatalog.ts) over the manifest file. */
export const STACK_CATALOG: StackCatalog = {
  anchors(clipId) {
    const clip = lookup(clipId)?.clip;
    if (clip?.anchors?.length) return clip.anchors;
    return postureAnchors.get(clip?.posture ?? '') ?? [];
  },
  clip(pose, sex) {
    const forSex = clips.filter((e) => clipHasSex(e, sex)).map((e) => ({ id: e.id, family: e.clip?.family, order: e.clip?.order }));
    const id = defaultClipForFamily(pose, forSex);
    return forSex.some((c) => c.id === id) ? id : null;
  },
  has(clipId, sex) {
    const e = lookup(clipId);
    return !!e && clipHasSex(e, sex);
  },
  family(clipId) {
    const family = lookup(clipId)?.clip?.family;
    return isAttachmentPose(family) ? family : null;
  },
};

const postureOf = (clipId: string): Posture | null => lookup(clipId)?.clip?.posture ?? null;

export interface Ring {
  center: Vec3;
  radius: number;
  /** Radians: the ring's middle points this way from the center (toward the camera). */
  angle: number;
}

export class StackBuilder extends ShowcaseBuilder {
  private get d(): Doc {
    return this.doc as Doc;
  }

  private sex(c: CharacterEntity): Sex {
    return c.source.sex;
  }

  private anchorOf(piece: PropEntity, anchorId: string): AnchorDef {
    const anchor = (lookup(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === anchorId);
    if (!anchor) throw new Error(`${this.slug}: ${piece.name} has no anchor ${anchorId}`);
    return anchor;
  }

  /** World point of a furniture anchor (yaw-only furniture). */
  anchorWorld(pieceName: string, anchorId: string): Vec3 {
    const piece = this.piece(pieceName);
    const a = this.anchorOf(piece, anchorId);
    const yaw = piece.transform.rotationDeg[1] * DEG;
    const [sx, sy, sz] = piece.transform.scale;
    const [lx, ly, lz] = [a.position[0] * sx, a.position[1] * sy, a.position[2] * sz];
    const p = piece.transform.position;
    return [round(p[0] + lx * Math.cos(yaw) + lz * Math.sin(yaw)), round(p[1] + ly), round(p[2] - lx * Math.sin(yaw) + lz * Math.cos(yaw))];
  }

  /** A stack base on a furniture anchor in a pose family (what a stack preset does with a free bed spot or seat). */
  baseOn(character: CharacterEntity, pieceName: string, anchorId: string, pose: AttachmentPose): void {
    const piece = this.piece(pieceName);
    this.anchorOf(piece, anchorId);
    const clipId = STACK_CATALOG.clip(pose, this.sex(character));
    if (!clipId) throw new Error(`${this.slug}: no ${pose} clip for ${character.name}`);
    character.attachment = { ...createAttachment({ type: 'object', id: piece.id }, pose, undefined, anchorId), clipId };
    character.pose.clipId = clipId;
    const at = this.anchorWorld(pieceName, anchorId);
    character.transform.position = [at[0], 0, round(at[2] + 0.7)];
  }

  /** A free base on the floor (standing, or lying face down for a dogpile) at a spot, facing `yawDeg`. */
  baseFree(character: CharacterEntity, position: Vec3, yawDeg: number, clipId: string): void {
    if (!lookup(clipId)) throw new Error(`Unknown clip ${clipId}`);
    character.attachment = null;
    character.transform.position = [...position];
    character.transform.rotationDeg = [0, yawDeg, 0];
    character.pose.clipId = clipId;
  }

  /** The base's root height (m above the floor) from its attachment (a furniture anchor) or its transform. */
  baseRoot(base: CharacterEntity): number {
    const att = base.attachment;
    if (!att || att.target.type !== 'object') return base.transform.position[1];
    const piece = this.doc.entities[att.target.id] as PropEntity;
    const a = this.anchorOf(piece, att.anchor);
    // As the app's spotRoot: the anchor height minus the pose's seat point.
    return round(piece.transform.position[1] + a.position[1] * piece.transform.scale[1] - poseMetrics(att.pose, this.sex(base), base.body.height).seat);
  }

  /**
   * Stacks `members` (bottom to top) on `base` with a preset plan (seeded, so a rerun gives the same files), as the
   * Stack panel's preset buttons do. Throws when the plan does not take everyone (the anchors ran out).
   */
  stack(preset: StackPresetId, base: CharacterEntity, members: readonly CharacterEntity[], seed = this.seed()): number {
    const people = [base, ...members];
    const plan = planStackPreset({
      preset, seed, catalog: STACK_CATALOG, baseClip: base.attachment?.clipId ?? base.pose.clipId, baseRoot: this.baseRoot(base),
      members: people.map((c) => ({ sex: this.sex(c), height: c.body.height })),
    });
    if (plan.levels.length < members.length) throw new Error(`${this.slug}: ${preset} stacked ${plan.levels.length} of ${members.length}`);
    plan.levels.forEach((level, i) => {
      const m = people[i + 1]!;
      const clipId = STACK_CATALOG.clip(level.pose, this.sex(m));
      if (!clipId) throw new Error(`${this.slug}: no ${level.pose} clip for ${m.name}`);
      const attachment = createAttachment({ type: 'character', id: people[i]!.id }, level.pose, undefined, level.anchor);
      attachment.offset = [...level.offset];
      attachment.rotationDeg = { yaw: level.yawDeg, pitch: 0, roll: 0 };
      m.attachment = { ...attachment, clipId };
      m.pose.clipId = clipId;
    });
    return round(plan.top, 2);
  }

  /** The members of the stack on `base` by level (base first). */
  members(base: CharacterEntity): Array<{ c: CharacterEntity; level: number }> {
    const levels = stackLevels(this.doc);
    return [...levels.entries()].filter(([, l]) => l.base === base.id).sort((a, b) => a[1].level - b[1].level)
      .map(([id, l]) => ({ c: this.doc.entities[id] as CharacterEntity, level: l.level }));
  }

  /** The estimated stack top (m): the main chain from the base, as the Stack panel estimates it. */
  stackTop(base: CharacterEntity): number {
    const chain = this.members(base);
    const levels: EstimateLevel[] = chain.map(({ c }, i) => {
      const below = i > 0 ? chain[i - 1]!.c : null;
      const anchor = below ? STACK_CATALOG.anchors(below.attachment?.clipId ?? below.pose.clipId).find((a) => a.id === c.attachment?.anchor) : undefined;
      return {
        pose: c.attachment?.pose ?? STACK_CATALOG.family(c.pose.clipId) ?? 'stand', sex: this.sex(c), height: c.body.height,
        support: anchor && below ? supportFor(anchor.supportHeight, this.sex(below)) : 0, offsetY: i > 0 ? c.attachment?.offset[1] ?? 0 : 0,
      };
    });
    return round(estimateStackTop(this.baseRoot(base), levels).top, 2);
  }

  /** The room's ceiling height (m). */
  ceiling(): number {
    return roomCeilingHeight(this.doc.room ? lookup(this.doc.room.assetId)?.room ?? {} : {}) ?? 2.7;
  }

  /** A ring around a stack (floor), its middle toward `eye`. */
  ring(center: Vec3, radius: number, eye: Vec3): Ring {
    return { center: [center[0], 0, center[2]], radius, angle: Math.atan2(eye[0] - center[0], eye[2] - center[2]) };
  }

  /**
   * "Build up over time": `who` (bottom to top) join one after another, `interval` s apart from `start`, each waiting
   * on a ring spot (the app's), or at the given floor points facing `face` (rooms where the ring would hit furniture).
   * Their free-standing transform is their waiting spot.
   */
  buildUp(who: readonly CharacterEntity[], start: number, interval: number, where: Ring | { points: readonly Vec3[]; face: Vec3 },
    o: { height?: number } = {}): void {
    const spots: KeyTransform[] = who.map((_, i) => {
      if ('points' in where) {
        const p = where.points[i];
        if (!p) throw new Error(`${this.slug}: no waiting spot for member ${i}`);
        return { position: [round(p[0]), 0, round(p[2])], rotationDeg: [0, yawToward(p, where.face), 0], scale: [1, 1, 1] };
      }
      return ringSpot(where.center, where.radius, where.angle, i, who.length);
    });
    const entries = buildUpEvents(who.map((c, i) => ({ id: c.id, level: i, spot: spots[i]! })), {
      start, interval, newId: () => this.id(), ...(o.height !== undefined ? { height: o.height } : {}),
    });
    who.forEach((c, i) => {
      c.transform.position = [...spots[i]!.position];
      c.transform.rotationDeg = [...spots[i]!.rotationDeg];
    });
    addStackEvents.apply(this.d, { entries });
  }

  /** A leave (hop off) at `t` to a floor spot, facing `face`. */
  leave(character: CharacterEntity, t: number, spot: Vec3, face: Vec3, clipId = DEFAULT_OFF_CLIP): void {
    const value: KeyTransform = { position: [round(spot[0]), 0, round(spot[2])], rotationDeg: [0, yawToward(spot, face), 0], scale: [1, 1, 1] };
    addStackEvents.apply(this.d, {
      entries: [{ id: character.id, event: { id: this.id(), t, kind: 'leave', duration: DEFAULT_HOP, height: DEFAULT_HOP_HEIGHT, spot: value, clipId } }],
    });
  }

  /** Stack sway settings on the base, and optional `character.stackSway` keys ([t, amount]). */
  sway(base: CharacterEntity, sway: Partial<StackSway>, keys?: ReadonlyArray<readonly [number, number]>): void {
    setStackSettings.apply(this.d, { id: base.id, sway: { seed: this.seed(), ...sway } });
    if (keys) this.keys(base.id, 'character.stackSway', keys, 'smooth');
  }

  /** A seeded collapse of the stack on `base` at `t`, falling toward world yaw `yawDeg` (falls and fallback landings). */
  collapse(base: CharacterEntity, t: number, yawDeg: number, o: { seed?: number; mode?: 'tip' | 'slide'; tip?: number; quiet?: boolean; pool?: readonly string[] } = {}): { falls: number; fallbacks: number } {
    const chain = this.members(base);
    const fallers = chain.filter((m) => m.level > 0 && stackStateAt(this.doc.timeline.tracks[m.c.id]?.stackEvents, t)?.on !== false);
    if (fallers.length === 0) throw new Error(`${this.slug}: nobody on top of ${base.name} at ${t}`);
    // Pelvis heights from the stack estimate; the stack stands over the base's anchor (or its root).
    const est = estimateStackTop(this.baseRoot(base), chain.map(({ c }, i) => {
      const below = i > 0 ? chain[i - 1]!.c : null;
      const anchor = below ? STACK_CATALOG.anchors(below.attachment?.clipId ?? below.pose.clipId).find((a) => a.id === c.attachment?.anchor) : undefined;
      return { pose: c.attachment?.pose ?? STACK_CATALOG.family(c.pose.clipId) ?? 'stand', sex: this.sex(c), height: c.body.height,
        support: anchor && below ? supportFor(anchor.supportHeight, this.sex(below)) : 0 };
    }));
    const at = this.whereIs(base);
    const pivotLevel = chain.findIndex((m) => m.c.id === fallers[0]!.c.id);
    const pivotY = est.roots[pivotLevel]! + 0.15;
    const members = fallers.map((m) => {
      const i = chain.findIndex((x) => x.c.id === m.c.id);
      return { id: m.c.id, level: m.level, position: [at[0], round(est.roots[i]! + 0.2), at[2]] as Vec3 };
    });
    const others = Object.values(this.doc.entities).filter((e): e is CharacterEntity => e.kind === 'character' && !fallers.some((f) => f.c.id === e.id));
    const occupied = others.flatMap((c) => {
      const p = c.id === base.id ? at : this.whereIs(c);
      return [[p[0], 0.3, p[2]], [p[0], 0.9, p[2]]] as Vec3[];
    });
    const plan = planCollapse({
      t, direction: yawDeg, pivot: [at[0], round(pivotY), at[2]], members, seed: o.seed ?? this.seed(), surface: this.surfaceQuery(),
      newId: () => this.id(), mode: o.mode ?? 'tip', ...(o.tip !== undefined ? { tip: o.tip } : {}), occupied,
      ...(o.pool ? { pool: FALLEN_POSES.filter((p) => o.pool!.includes(p.clipId)) } : {}),
    });
    // A shipped template never squeezes anyone into a fallback spot (pick another seed or direction).
    if (plan.fallbacks > 0 && !o.quiet) throw new Error(`${this.slug}: ${plan.fallbacks} collapse landing(s) used the fallback spot`);
    setCollapse.apply(this.d, { members: chain.filter((m) => m.level > 0).map((m) => m.c.id), entries: plan.entries });
    return { falls: plan.entries.length, fallbacks: plan.fallbacks };
  }

  /** Where a character is (world x, z) for planning: its furniture anchor, the base below it, or its transform. */
  whereIs(c: CharacterEntity): Vec3 {
    const att = c.attachment;
    if (att?.target.type === 'object') {
      const piece = this.doc.entities[att.target.id] as PropEntity;
      return this.anchorWorld(piece.name, att.anchor);
    }
    if (att?.target.type === 'character') return this.whereIs(this.doc.entities[att.target.id] as CharacterEntity);
    return [...c.transform.position];
  }

  /**
   * The room as landing surfaces (the app raycasts the meshes): the floor inside the walls, beds and couches as soft
   * tops at their lie/sit anchor height, any other floor-standing furniture as blocked boxes (manifest dimensions).
   */
  surfaceQuery(): SurfaceQuery {
    const size = this.doc.room ? lookup(this.doc.room.assetId)?.room?.size : undefined;
    const hw = (size?.width ?? 5) / 2 - 0.05;
    const hd = (size?.depth ?? 4) / 2 - 0.05;
    const boxes = Object.values(this.doc.entities).filter((e): e is PropEntity => e.kind === 'prop' && e.visible).flatMap((prop) => {
      const asset = lookup(prop.assetId);
      const tags = asset?.tags ?? [];
      if (!asset?.dimensions || tags.some((t) => t === 'wall' || t === 'ceiling' || t === 'curtain')) return [];
      const [w, h, d] = asset.dimensions;
      const [sx, sy, sz] = prop.transform.scale.map(Math.abs) as Vec3;
      const soft = tags.includes('bed') || tags.includes('couch') || tags.includes('sofa');
      const anchors = (asset.anchors as AnchorDef[] | undefined) ?? [];
      const seat = Math.max(0, ...anchors.filter((a) => a.type === 'lie_back' || a.type === 'sit').map((a) => a.position[1]));
      return [{
        x: prop.transform.position[0], z: prop.transform.position[2], yaw: prop.transform.rotationDeg[1] * DEG,
        hx: (w * sx) / 2, hz: (d * sz) / 2, top: prop.transform.position[1] + (soft && seat > 0 ? seat : h) * sy, soft,
      }];
    });
    return (x, z) => {
      if (Math.abs(x) > hw || Math.abs(z) > hd) return null;
      let best = null as (typeof boxes)[number] | null;
      for (const b of boxes) {
        const dx = x - b.x;
        const dz = z - b.z;
        const lx = dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw);
        const lz = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw);
        if (Math.abs(lx) <= b.hx && Math.abs(lz) <= b.hz && (!best || b.top > best.top)) best = b;
      }
      if (!best || best.top < 0.06) return { y: Math.max(0, best?.top ?? 0), kind: 'floor' };
      return { y: best.top, kind: best.soft && best.top <= 1 ? 'soft' : 'blocked' };
    };
  }

  /** L2 Chaos for characters over [start, end] (seeded), filling around their own blocks, as the Chaos button does. */
  chaos(who: readonly CharacterEntity[], start: number, end: number, seed = this.seed()): number {
    const characters: ChaosCharacter[] = who.map((c) => {
      const tracks = this.doc.timeline.tracks[c.id];
      const busy: ChaosCharacter['busy'] = {};
      for (const layer of ['upper', 'head', 'additive', 'face'] as const) busy[layer] = (tracks?.layers?.[layer] ?? []).filter((b) => !b.chaos);
      return { id: c.id, busy, postureAt: (t: number) => this.postureAt(c, t) };
    });
    const entries = planChaos(characters, {
      start, end, seed, newId: () => this.id(),
      clipInfo: (clipId) => {
        const clip = lookup(clipId)?.clip;
        return clip ? { duration: clip.duration, compatibleBases: clip.compatibleBases } : null;
      },
    });
    addReactionBlocks.apply(this.d, { entries: entries.map((e) => ({ id: e.characterId, layer: e.layer, block: e.block as ClipBlock })) });
    return entries.length;
  }

  /** A character's base posture at t (its Base block or S4 fall, else off the stack: the waiting clip, else its pose). */
  private postureAt(c: CharacterEntity, t: number): Posture | null {
    const tracks = this.doc.timeline.tracks[c.id];
    const base = withFallBlocks(tracks?.layers, tracks?.stackEvents)?.base ?? [];
    const block = [...base].reverse().find((b) => t >= b.start && t < b.start + b.length);
    if (block) return postureOf(block.clipId);
    const state = stackStateAt(tracks?.stackEvents, t);
    if (state && !state.on && state.off) return postureOf(state.off.clipId);
    return postureOf(c.attachment?.clipId ?? c.pose.clipId);
  }

  /** An empty voice slot on a character's Voice row (T2): where a line belongs, what it is, how it talks. */
  voiceSlot(character: CharacterEntity, start: number, length: number, label: string, talk: Partial<TalkSettings> = {}): void {
    addVoiceSlots.apply(this.d, { entries: [{ id: character.id, slot: { id: this.id(), start, length, label, talk: cleanTalk(talk) } }] });
  }

  /** BL3: the blanket covers the whole pile (S3 "Blanket over the pile"). */
  overPile(blanket: BlanketEntity, cover = 1, leak?: number): void {
    blanket.overPile = true;
    blanket.cover = cover;
    if (leak !== undefined) blanket.leak = leak;
  }

  /** BL3: a manual release of the trapped gas on the blanket's Events row (the gas bursts out of `side`). */
  release(blanket: BlanketEntity, t: number, side: ReleaseSide): SceneEvent {
    const event: SceneEvent = { id: this.id(), t, kind: 'release', presetId: `release:${side}`, palette: 'green', sizeScale: 1, seed: this.seed() };
    addEvents.apply(this.d, { entries: [{ id: blanket.id, event }] });
    return event;
  }

  /** Characters of the document (for checks). */
  characters(): CharacterEntity[] {
    return this.doc.order.map((id) => this.doc.entities[id]).filter((e): e is CharacterEntity => e?.kind === 'character');
  }
}

export type { SceneDoc, Id };
