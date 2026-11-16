// Attachment model (SPEC §33.1, ATT1): one record for every way a character rests on something (sit, lie, stand on,
// kneel, lean). Plain data stored in `CharacterEntity.attachment`; the math lives in resolve.ts, the commands in
// document/commands/attachment.ts. Pure: no three.js, no React.
type Id = string;
type Vec3 = [number, number, number];

export const ATTACHMENT_POSES = [
  'sit', 'sit-cross-legged', 'sit-legs-dangling', 'crouch-inside', 'lay-back', 'lay-front', 'lay-side', 'kneel', 'stand-on', 'lean',
] as const;
export type AttachmentPose = (typeof ATTACHMENT_POSES)[number];

export type AttachmentTarget = { type: 'object'; id: Id } | { type: 'character'; id: Id } | { type: 'floor' };

/** The computed attach frame for `anchor: 'auto'`, in target space (bone space for characters, when `bone` is set). */
export interface AutoFrame {
  position: Vec3;
  /** Frame up (surface normal). */
  normal: Vec3;
  /** Frame forward (the character's facing), projected onto the surface plane. */
  forward: Vec3;
  bone?: string;
}

/** The target's world transform captured when followTarget is turned off (SPEC §33.1: later target motion is ignored). */
export interface FrozenFrame {
  position: Vec3;
  /** Quaternion [x, y, z, w]. */
  quaternion: [number, number, number, number];
  scale: Vec3;
}

export interface PlacementValues {
  /** Metres in attach-frame space: x = left, y = up, z = forward (the character's facing). Unbounded. */
  offset: Vec3;
  /** Degrees, unbounded: yaw around up, pitch around left, roll around forward (applied yaw, then pitch, then roll). */
  rotationDeg: { yaw: number; pitch: number; roll: number };
}

export interface Attachment extends PlacementValues {
  target: AttachmentTarget;
  /** Predefined anchor id (furniture §8.1, stack §29.1; B10/S1), or 'auto' (autoFrame). */
  anchor: string;
  autoFrame?: AutoFrame;
  pose: AttachmentPose;
  /** A specific clip within the pose family; default from the family. */
  clipId?: string;
  followTarget: boolean;
  frozenFrame?: FrozenFrame;
}

export const ZERO_PLACEMENT: Readonly<PlacementValues> = { offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 } };

export function isAttachmentPose(value: unknown): value is AttachmentPose {
  return typeof value === 'string' && (ATTACHMENT_POSES as readonly string[]).includes(value);
}

/** Labels for the pose dropdown. */
export const POSE_LABELS: Record<AttachmentPose, string> = {
  sit: 'Sit',
  'sit-cross-legged': 'Sit cross-legged',
  'sit-legs-dangling': 'Sit, legs dangling',
  'crouch-inside': 'Crouch inside',
  'lay-back': 'Lie on back',
  'lay-front': 'Lie face down',
  'lay-side': 'Lie on side',
  kneel: 'Kneel',
  'stand-on': 'Stand on',
  lean: 'Lean',
};

/** Default clip per pose family (SPEC §33.1, the B9 library). */
export const FAMILY_DEFAULT_CLIP: Record<AttachmentPose, string> = {
  sit: 'clip.sit_couch',
  'sit-cross-legged': 'clip.sit_cross_legged',
  'sit-legs-dangling': 'clip.sit_legs_dangling',
  'crouch-inside': 'clip.crouch_inside',
  'lay-back': 'clip.lie_back',
  'lay-front': 'clip.lay_front',
  'lay-side': 'clip.lie_side',
  kneel: 'clip.kneel',
  'stand-on': 'clip.stand_neutral',
  lean: 'clip.lean_wall',
};

/** The clip a free-standing character gets after a detach (SPEC §33.2: standing idle). */
export const STANDING_IDLE_CLIP = 'clip.idle_breathing';

/** Default clip for a family: the library's first clip of that family (by order) when given, else the static map. */
export function defaultClipForFamily(pose: AttachmentPose, clips: ReadonlyArray<{ id: string; family?: string; order?: number }> = []): string {
  const mapped = FAMILY_DEFAULT_CLIP[pose];
  if (clips.some((c) => c.id === mapped)) return mapped;
  const first = clips.filter((c) => c.family === pose).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))[0];
  return first?.id ?? mapped;
}

/** Best-effort family of a clip id (migration of old anchors, where no manifest is at hand). */
export function familyFromClipId(clipId: string | undefined): AttachmentPose {
  const id = clipId ?? '';
  if (id.includes('cross_legged')) return 'sit-cross-legged';
  if (id.includes('dangling')) return 'sit-legs-dangling';
  if (id.includes('crouch')) return 'crouch-inside';
  if (id.includes('lie_back')) return 'lay-back';
  if (id.includes('lay_front') || id.includes('lie_front')) return 'lay-front';
  if (id.includes('lie_side')) return 'lay-side';
  if (id.includes('kneel')) return 'kneel';
  if (id.includes('lean')) return 'lean';
  return 'sit';
}

export function createAttachment(target: AttachmentTarget, pose: AttachmentPose, frame?: AutoFrame, anchor = 'auto'): Attachment {
  return {
    target, anchor, ...(frame ? { autoFrame: cloneFrame(frame) } : {}), pose,
    offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 }, followTarget: true,
  };
}

function cloneFrame(frame: AutoFrame): AutoFrame {
  return {
    position: [...frame.position], normal: [...frame.normal], forward: [...frame.forward], ...(frame.bone ? { bone: frame.bone } : {}),
  };
}

export function targetId(target: AttachmentTarget): Id | null {
  return target.type === 'floor' ? null : target.id;
}

/** Minimal view of the document the graph helpers need. */
export interface AttachGraph {
  entities: Record<Id, { kind: string; attachment?: Attachment | null }>;
}

/** True when attaching `characterId` to `target` would make a loop (A on B on … on A). */
export function wouldCycle(graph: AttachGraph, characterId: Id, target: AttachmentTarget): boolean {
  let next = targetId(target);
  const seen = new Set<Id>();
  while (next) {
    if (next === characterId) return true;
    if (seen.has(next)) return true;
    seen.add(next);
    const entity = graph.entities[next];
    next = entity?.kind === 'character' && entity.attachment ? targetId(entity.attachment.target) : null;
  }
  return false;
}

/**
 * Attached characters in resolution order: every character comes after the character it is attached to (bottom to top,
 * SPEC §29.3), so a stack level resolves against bones that are already placed. Cycles (never stored) are skipped.
 */
export function resolutionOrder(graph: AttachGraph): Id[] {
  const out: Id[] = [];
  const state = new Map<Id, 'visiting' | 'done'>();
  const visit = (id: Id): boolean => {
    const s = state.get(id);
    if (s === 'done') return true;
    if (s === 'visiting') return false;
    const entity = graph.entities[id];
    const attachment = entity?.kind === 'character' ? entity.attachment : null;
    if (!attachment) {
      state.set(id, 'done');
      return true;
    }
    state.set(id, 'visiting');
    const below = attachment.target.type === 'character' ? attachment.target.id : null;
    const ok = below === null || visit(below);
    state.set(id, 'done');
    if (ok) out.push(id);
    return ok;
  };
  for (const id of Object.keys(graph.entities).sort()) visit(id);
  return out;
}

/** Characters attached (directly) to one of `ids`. */
export function attachedTo(graph: AttachGraph, ids: ReadonlySet<Id>): Id[] {
  return Object.entries(graph.entities)
    .filter(([, e]) => e.kind === 'character' && e.attachment && ids.has(targetId(e.attachment.target) ?? ''))
    .map(([id]) => id);
}

/** Copy/paste payload: the relative values only, so it works between characters on different targets (SPEC §33.2). */
export function copyPlacement(a: PlacementValues): PlacementValues {
  return { offset: [...a.offset], rotationDeg: { ...a.rotationDeg } };
}

/**
 * Where a detached character stands (SPEC §33.2): on the floor next to the target, on the side facing the camera,
 * turned toward the camera. `center` is the target's world center, `radius` its horizontal half-size (m).
 */
export function detachSpot(center: Vec3, radius: number, camera: Vec3 | null, gap = 0.35): { position: Vec3; yawDeg: number } {
  let dx = camera ? camera[0] - center[0] : 0;
  let dz = camera ? camera[2] - center[2] : 1;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) {
    dx = 0;
    dz = 1;
  } else {
    dx /= len;
    dz /= len;
  }
  const d = Math.max(0, radius) + gap;
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  const position: Vec3 = [round(center[0] + dx * d), 0, round(center[2] + dz * d)];
  // Characters face +Z at yaw 0; yaw turns them toward (dx, dz).
  const yawDeg = Math.round((Math.atan2(dx, dz) * 180) / Math.PI * 10) / 10;
  return { position, yawDeg: Object.is(yawDeg, -0) ? 0 : yawDeg };
}
