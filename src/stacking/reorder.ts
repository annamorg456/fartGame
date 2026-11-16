// Stack reorder and removal (SPEC §29.2, S2), pure planning over the document's attachments. A stack is a tree of
// slots: the base slot (a furniture attachment or a free-standing spot) and one slot per level (an anchor on the
// slot below, a pose family, a placement). Reordering swaps the characters between two slots, so the shape stays valid
// and everyone above re-snaps onto whoever is below them now. Removing a character gives its slot to the one resting
// on it (its pose kept when the anchor allows it); anyone whose anchor the new pose does not offer is refitted onto a
// free anchor (`refit`). The plans are lists of changes that one command applies (document/commands/stack.ts); the
// editor eases the re-snapped characters over SETTLE_SECONDS. Pure: no three.js, no React.
import { anchorKey, isPredefined, occupants } from '../interaction/anchors.ts';
import { type Attachment, type AttachmentPose, isAttachmentPose, STANDING_IDLE_CLIP, wouldCycle } from '../interaction/attachment/model.ts';
import type { StackAnchor } from './anchors.ts';
import { stackPoses } from './anchors.ts';

type Id = string;
type Vec3 = [number, number, number];
type Sex = 'female' | 'male';

/** The re-snap ease after a removal or a reorder (SPEC §29.2: 0.3 s). */
export const SETTLE_SECONDS = 0.3;

/** Smoothstep settle weight (0 at the re-snap, 1 when settled). */
export function settleWeight(elapsed: number, duration = SETTLE_SECONDS): number {
  if (!(duration > 0) || !Number.isFinite(elapsed)) return 1;
  const x = Math.min(1, Math.max(0, elapsed / duration));
  return x * x * (3 - 2 * x);
}

/** What the planners need to know about the clip library (the app wires the manifest in). */
export interface StackCatalog {
  /** The stack anchors a character offers while playing `clipId` (its posture's anchors when the clip has none). */
  anchors(clipId: string): ReadonlyArray<Pick<StackAnchor, 'id' | 'poses' | 'supportHeight'>>;
  /** The installed clip of a pose family for a sex, or null. */
  clip(pose: AttachmentPose, sex: Sex): string | null;
  /** True when `clipId` is installed for the sex. */
  has(clipId: string, sex: Sex): boolean;
  /** The pose family of a clip, or null (standing idles and gestures). */
  family(clipId: string): AttachmentPose | null;
}

/** The document view the planners read (structurally a SceneDoc). */
export interface StackView {
  entities: Record<Id, {
    kind: string;
    attachment?: Attachment | null;
    pose?: { clipId: string };
    source?: { sex: Sex };
    transform?: { position: Vec3; rotationDeg: Vec3 };
  }>;
}

/** One character's new stack state (applied by the `restack` command). */
export interface StackChange {
  id: Id;
  attachment: Attachment | null;
  clipId: string;
  /** Free-standing spot (only for characters that stand free after the change). */
  position?: Vec3;
  rotationDeg?: Vec3;
}

interface SlotState {
  attachment: Attachment | null;
  clipId: string;
  position: Vec3;
  rotationDeg: Vec3;
}

/** A working copy of the characters' slots; `changes()` lists what differs from the document. */
export class StackWork {
  private readonly slots = new Map<Id, SlotState>();
  readonly gone = new Set<Id>();

  constructor(readonly view: StackView, readonly catalog: StackCatalog) {}

  has(id: Id): boolean {
    return this.view.entities[id]?.kind === 'character' && !this.gone.has(id);
  }

  slot(id: Id): SlotState {
    let s = this.slots.get(id);
    if (!s) {
      const e = this.view.entities[id];
      s = {
        attachment: e?.attachment ? structuredClone(e.attachment) : null,
        clipId: e?.attachment?.clipId ?? e?.pose?.clipId ?? '',
        position: [...(e?.transform?.position ?? [0, 0, 0])] as Vec3,
        rotationDeg: [...(e?.transform?.rotationDeg ?? [0, 0, 0])] as Vec3,
      };
      this.slots.set(id, s);
    }
    return s;
  }

  sex(id: Id): Sex {
    return this.view.entities[id]?.source?.sex ?? 'female';
  }

  /** The pose family a character is in: its attachment pose, else its clip's family, else standing. */
  pose(id: Id): AttachmentPose | 'stand' {
    const s = this.slot(id);
    return s.attachment?.pose ?? this.catalog.family(s.clipId) ?? 'stand';
  }

  /** The character below `id`, or null. */
  below(id: Id): Id | null {
    const t = this.slot(id).attachment?.target;
    return t?.type === 'character' && this.has(t.id) ? t.id : null;
  }

  /** Characters resting on `id`, sorted by id (stable plans). */
  uppers(id: Id): Id[] {
    return Object.keys(this.view.entities)
      .filter((other) => other !== id && this.has(other) && this.slot(other).attachment?.target.type === 'character'
        && (this.slot(other).attachment?.target as { id: Id }).id === id)
      .sort();
  }

  /** The bottom of the stack `id` is in. */
  base(id: Id): Id {
    let cur = id;
    const seen = new Set<Id>();
    for (let next = this.below(cur); next && !seen.has(next); next = this.below(cur)) {
      seen.add(cur);
      cur = next;
    }
    return cur;
  }

  /** The clip for a pose and sex: `preferred` when installed for that sex and of that family, else the family clip. */
  clipFor(pose: AttachmentPose | 'stand', sex: Sex, preferred?: string): string | null {
    if (preferred && this.catalog.has(preferred, sex) && (pose === 'stand' ? !this.catalog.family(preferred) : this.catalog.family(preferred) === pose)) {
      return preferred;
    }
    if (pose !== 'stand') return this.catalog.clip(pose, sex);
    return preferred && this.catalog.has(preferred, sex) ? preferred : STANDING_IDLE_CLIP;
  }

  set(id: Id, slot: Partial<SlotState>): void {
    Object.assign(this.slot(id), slot);
  }

  /** The changed characters (gone ones excluded), in document key order. */
  changes(): StackChange[] {
    const out: StackChange[] = [];
    for (const [id, s] of this.slots) {
      if (this.gone.has(id)) continue;
      const e = this.view.entities[id];
      if (!e) continue;
      const before = JSON.stringify([e.attachment ?? null, e.attachment?.clipId ?? e.pose?.clipId ?? '', e.transform?.position, e.transform?.rotationDeg]);
      if (JSON.stringify([s.attachment, s.clipId, s.position, s.rotationDeg]) === before) continue;
      out.push({
        id, attachment: s.attachment ? structuredClone(s.attachment) : null, clipId: s.clipId,
        ...(s.attachment ? {} : { position: [...s.position] as Vec3, rotationDeg: [...s.rotationDeg] as Vec3 }),
      });
    }
    return out;
  }
}

/** The first playable pose of an anchor for a sex (its listed order), `wanted` first when listed and playable. */
function playablePose(work: StackWork, anchor: Pick<StackAnchor, 'poses'>, sex: Sex, wanted?: AttachmentPose | 'stand'): AttachmentPose | null {
  const poses = stackPoses(anchor).filter((p) => work.catalog.clip(p, sex) !== null);
  if (wanted && wanted !== 'stand' && poses.includes(wanted)) return wanted;
  return poses[0] ?? null;
}

/**
 * Makes everyone above `lower` sit on anchors its clip offers: an upper keeps its anchor (and pose) when the anchor
 * exists and is free, else it moves to a free anchor allowing its pose, else to a free anchor with that anchor's first
 * playable pose, else it stands free at its last free-standing spot. Recurses up the stack.
 */
export function refit(work: StackWork, lower: Id, depth = 0): void {
  if (depth > 16) return;
  const anchors = work.catalog.anchors(work.slot(lower).clipId);
  const uppers = work.uppers(lower);
  const taken = new Set<string>();
  const keep = new Set<Id>();
  for (const u of uppers) {
    const a = work.slot(u).attachment?.anchor ?? '';
    if (anchors.some((x) => x.id === a) && !taken.has(a)) {
      taken.add(a);
      keep.add(u);
    }
  }
  for (const u of uppers) {
    if (keep.has(u)) continue;
    const s = work.slot(u);
    const sex = work.sex(u);
    const free = anchors.filter((x) => !taken.has(x.id));
    const own = s.attachment?.pose;
    const same = own ? free.find((x) => stackPoses(x).includes(own) && work.catalog.clip(own, sex) !== null) : undefined;
    const pick = same ?? free.find((x) => playablePose(work, x, sex) !== null);
    const pose = pick ? (same && own ? own : playablePose(work, pick, sex)) : null;
    const clipId = pose ? work.clipFor(pose, sex, s.clipId) : null;
    if (pick && pose && clipId && s.attachment) {
      taken.add(pick.id);
      work.set(u, { attachment: { ...s.attachment, anchor: pick.id, pose, clipId }, clipId });
    } else {
      // Nowhere to go on this character: stand free (its last free-standing spot, standing idle).
      work.set(u, { attachment: null, clipId: STANDING_IDLE_CLIP });
    }
  }
  for (const u of work.uppers(lower)) refit(work, u, depth + 1);
}

/** `id` takes `slot` (another character's place): its pose kept where the anchor allows it. */
function takeSlot(work: StackWork, id: Id, from: SlotState): void {
  const sex = work.sex(id);
  const own = work.pose(id);
  if (!from.attachment) {
    const clipId = work.clipFor(work.catalog.family(from.clipId) ?? 'stand', sex, from.clipId) ?? from.clipId;
    work.set(id, { attachment: null, clipId, position: [...from.position] as Vec3, rotationDeg: [...from.rotationDeg] as Vec3 });
    return;
  }
  const target = from.attachment.target;
  let pose: AttachmentPose = from.attachment.pose;
  if (target.type === 'character') {
    const anchor = work.catalog.anchors(work.slot(target.id).clipId).find((a) => a.id === from.attachment?.anchor);
    pose = (anchor ? playablePose(work, anchor, sex, own) : null) ?? (own !== 'stand' ? own : pose);
  }
  const clipId = work.clipFor(pose, sex, pose === own ? work.slot(id).clipId : from.clipId) ?? work.slot(id).clipId;
  work.set(id, { attachment: { ...structuredClone(from.attachment), pose, clipId }, clipId });
}

/**
 * Removal (delete or "Take out"): the characters resting on a removed one take the place of the lowest removed
 * character under them (the first by id takes it, the others rest on it); then everything above is refitted.
 */
export function planRemoval(view: StackView, catalog: StackCatalog, removed: readonly Id[]): StackWork {
  const work = new StackWork(view, catalog);
  const doomed = new Set(removed.filter((id) => view.entities[id]?.kind === 'character'));
  // Slots of the doomed characters as they are now (before anyone moves).
  const slotOf = new Map<Id, SlotState>();
  for (const id of doomed) slotOf.set(id, structuredClone(work.slot(id)));
  const lowestDoomed = (id: Id): Id => {
    let cur = id;
    const seen = new Set<Id>();
    for (;;) {
      const t = slotOf.get(cur)?.attachment?.target;
      if (t?.type !== 'character' || !doomed.has(t.id) || seen.has(t.id)) return cur;
      seen.add(cur);
      cur = t.id;
    }
  };
  for (const id of doomed) work.gone.add(id);
  const heirs = new Map<Id, Id>();
  const touched: Id[] = [];
  for (const id of Object.keys(view.entities).sort()) {
    if (!work.has(id)) continue;
    const t = work.slot(id).attachment?.target;
    if (t?.type !== 'character' || !doomed.has(t.id)) continue;
    const place = lowestDoomed(t.id);
    const heir = heirs.get(place);
    if (heir === undefined) {
      heirs.set(place, id);
      takeSlot(work, id, slotOf.get(place)!);
    } else {
      const s = work.slot(id);
      if (s.attachment) work.set(id, { attachment: { ...s.attachment, target: { type: 'character', id: heir } } });
    }
    touched.push(id);
  }
  const bases = new Set(touched.map((id) => work.base(id)));
  for (const b of bases) refit(work, b);
  return work;
}

/** Swaps two characters of a stack between their slots (reorder); everyone above re-snaps onto the new occupants. */
export function planSwap(view: StackView, catalog: StackCatalog, a: Id, b: Id): StackWork | null {
  const work = new StackWork(view, catalog);
  if (a === b || !work.has(a) || !work.has(b) || work.base(a) !== work.base(b)) return null;
  const sa = structuredClone(work.slot(a));
  const sb = structuredClone(work.slot(b));
  const swap = (id: Id): Id => (id === a ? b : id === b ? a : id);
  const remap = (att: Attachment | null): Attachment | null =>
    att && att.target.type === 'character' ? { ...att, target: { type: 'character', id: swap(att.target.id) } } : att;
  const others = Object.keys(view.entities).filter((id) => id !== a && id !== b && work.has(id));
  for (const id of others) {
    const s = work.slot(id);
    if (s.attachment?.target.type === 'character' && (s.attachment.target.id === a || s.attachment.target.id === b)) {
      work.set(id, { attachment: remap(s.attachment) });
    }
  }
  const fill = (id: Id, from: SlotState): void => {
    const pose = from.attachment?.pose ?? work.catalog.family(from.clipId) ?? 'stand';
    const clipId = work.clipFor(pose, work.sex(id), from.clipId) ?? from.clipId;
    const attachment = remap(from.attachment);
    if (attachment) work.set(id, { attachment: { ...attachment, clipId }, clipId });
    else work.set(id, { attachment: null, clipId, position: [...from.position] as Vec3, rotationDeg: [...from.rotationDeg] as Vec3 });
  };
  fill(a, sb);
  fill(b, sa);
  refit(work, work.base(a));
  return work;
}

/** The neighbour to swap with for "Move up" (the first character resting on it) or "Move down" (the one below). */
export function swapPartner(view: StackView, catalog: StackCatalog, id: Id, direction: 'up' | 'down'): Id | null {
  const work = new StackWork(view, catalog);
  if (!work.has(id)) return null;
  return direction === 'down' ? work.below(id) : (work.uppers(id)[0] ?? null);
}

/** True when the changes leave no loops and no changed character takes an anchor someone else holds (the command
 *  refuses plans that do). */
export function validChanges(view: StackView, changes: readonly StackChange[]): boolean {
  const entities: Record<Id, { kind: string; attachment?: Attachment | null }> = {};
  for (const [id, e] of Object.entries(view.entities)) entities[id] = { kind: e.kind, attachment: e.attachment ?? null };
  for (const c of changes) {
    if (entities[c.id]?.kind !== 'character' || (c.attachment && !isAttachmentPose(c.attachment.pose))) return false;
    entities[c.id] = { kind: 'character', attachment: c.attachment };
  }
  for (const c of changes) {
    const att = c.attachment;
    if (!att) continue;
    if (att.target.type !== 'floor' && (att.target.id === c.id || !entities[att.target.id])) return false;
    if (wouldCycle({ entities }, c.id, att.target)) return false;
    if (isPredefined(att.anchor) && occupants({ entities }, c.id).has(anchorKey(att.target, att.anchor))) return false;
  }
  return true;
}
