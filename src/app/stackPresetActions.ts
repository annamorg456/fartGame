// Stack presets and "Add to stack" in the app (SPEC §29.2, S2). A preset starts from the selected character (its
// stack base) or a selected bed / couch / seat (a new base on a free spot), gets the base into the preset's pose
// (lying on a bed, sitting on a seat, standing, face down), reuses the stack's chain and the other selected
// characters, adds shipped-preset characters for the rest, and applies the plan in one undo step. Chaos stacks are
// seeded; Reroll replans the same people with a new seed.
import { create } from 'zustand';
import { characterFromPreset, uniqueName } from '../character/presets/preset.ts';
import { SHIPPED_PRESETS } from '../data/characters/index.ts';
import { restack } from '../document/commands/stack.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Entity, Id } from '../document/types.ts';
import { type AttachmentPose, createAttachment, STANDING_IDLE_CLIP } from '../interaction/attachment/model.ts';
import { ceilingLimit } from '../rooms/ceiling.ts';
import { stackOptionLabel, stackPoses } from '../stacking/anchors.ts';
import { mainChain, planStackPreset, PRESET_MAX_PEOPLE, PRESET_MIN_PEOPLE, type StackPresetId, STACK_PRESETS } from '../stacking/presets.ts';
import { refit, type StackWork, validChanges } from '../stacking/reorder.ts';
import { MAX_STACK_DEPTH, stackLevels } from '../stacking/solver.ts';
import { beginStackSettle } from '../viewport/stackSettle.ts';
import { isBed, isCouch } from './blanketActions.ts';
import { editor } from './editorStore.ts';
import { randomSeed } from './eventActions.ts';
import { newCharacterOffset } from './poseActions.ts';
import {
  ceilingHeight, character, doc, type FurnitureSpot, freeSpotOn, heightOf, liveRootHeight, nearestSpot, newWork, spotRoot,
  stackBaseOf, stackCatalog, stackMemberIds, stackView,
} from './stackCatalog.ts';

/** Editor-only stack state: the last chaos seed per base (Reroll), bases whose ceiling warning was dismissed. */
interface StackUiState {
  chaos: Record<Id, { seed: number }>;
  dismissed: Record<Id, boolean>;
}

export const useStackUi = create<StackUiState>()(() => ({ chaos: {}, dismissed: {} }));

function newCharacters(count: number, near: [number, number, number], presetId?: string): CharacterEntity[] {
  const names = Object.values(doc().entities).map((e) => e.name);
  const out: CharacterEntity[] = [];
  for (let i = 0; i < count; i++) {
    const preset = SHIPPED_PRESETS.find((p) => p.id === presetId)
      ?? SHIPPED_PRESETS[Math.floor(Math.random() * SHIPPED_PRESETS.length)];
    if (!preset) break;
    const name = uniqueName(preset.name, names);
    names.push(name);
    out.push(characterFromPreset(preset, createId(), name, [near[0] + 0.7 + i * 0.5, 0, near[2] + 0.6], newCharacterOffset()));
  }
  return out;
}

interface BaseSetup {
  base: Id;
  /** A new base character (on a furniture spot). */
  add: CharacterEntity[];
  /** The base's slot in the preset's pose (null: keep it as it is). */
  apply: ((work: StackWork) => void) | null;
  baseRoot: number;
  baseClip: string;
}

const preset = (id: StackPresetId) => STACK_PRESETS.find((p) => p.id === id)!;

function onSpot(work: StackWork, id: Id, spot: FurnitureSpot, pose: AttachmentPose): string | null {
  const clipId = stackCatalog.clip(pose, work.sex(id));
  if (!clipId) return null;
  work.set(id, { attachment: { ...createAttachment({ type: 'object', id: spot.prop.id }, pose, undefined, spot.anchor), clipId }, clipId });
  return clipId;
}

/** The pose a preset wants its base in, and the furniture it needs. */
const BASE_POSE: Record<StackPresetId, { pose: AttachmentPose | null; spot: 'bed' | 'couch' | 'seat' | null; anchors: string[] }> = {
  'pile-bed': { pose: 'lay-back', spot: 'bed', anchors: ['belly', 'back', 'chest'] },
  dogpile: { pose: 'lay-front', spot: null, anchors: ['back'] },
  'couch-pile': { pose: 'sit', spot: 'couch', anchors: ['lap'] },
  'lap-tower': { pose: 'sit', spot: 'seat', anchors: ['lap'] },
  'shoulder-tower': { pose: null, spot: null, anchors: ['shoulders'] },
  chaos: { pose: null, spot: null, anchors: [] },
};

/** Gets a base for the preset from the selection, or null (with a toast saying what to select). */
function setupBase(id: StackPresetId, start: Entity): BaseSetup | null {
  const want = BASE_POSE[id];
  const fail = (message: string): null => {
    editor.toast(message, 'error');
    return null;
  };
  if (start.kind === 'prop') {
    const bed = isBed(start);
    const seatType = bed && (id === 'pile-bed' || id === 'dogpile' || id === 'chaos') ? 'lie_back' : 'sit';
    if ((id === 'pile-bed' || id === 'dogpile') && !bed) return fail('Select a bed (or a character lying on one)');
    if (id === 'couch-pile' && !isCouch(start)) return fail('Select a couch (or a character sitting on one)');
    if (id === 'shoulder-tower') return fail('Select a standing character for a shoulder tower');
    const spot = freeSpotOn(start, seatType);
    if (!spot) return fail(`No free ${seatType === 'sit' ? 'seat' : 'place to lie'} on ${start.name}`);
    const [base] = newCharacters(1, start.transform.position);
    if (!base) return null;
    const pose: AttachmentPose = want.pose ?? (seatType === 'sit' ? 'sit' : 'lay-back');
    const clipId = stackCatalog.clip(pose, base.source.sex);
    if (!clipId) return fail('No pose for this spot is installed');
    return {
      base: base.id, add: [base], baseClip: clipId, baseRoot: spotRoot(spot, pose, base.source.sex),
      apply: (work) => { onSpot(work, base.id, spot, pose); },
    };
  }
  if (start.kind !== 'character') return fail('Select a character, a bed or a couch');
  const base = stackBaseOf(start.id);
  const entity = character(base)!;
  const work = newWork();
  const clip = work.slot(base).clipId;
  const offers = stackCatalog.anchors(clip).map((a) => a.id);
  const keep = want.anchors.length === 0 ? offers.length > 0 : want.anchors.some((a) => offers.includes(a));
  const root = liveRootHeight(base);
  if (keep) return { base, add: [], apply: null, baseRoot: root, baseClip: clip };
  const sex = entity.source.sex;
  if (want.spot) {
    const spot = nearestSpot(base, want.spot);
    if (!spot) return fail(want.spot === 'bed' ? 'No free bed: select a bed or a character lying on one' : 'No free seat: select a couch or a sitting character');
    const clipId = stackCatalog.clip(want.pose!, sex);
    if (!clipId) return fail('No pose for this spot is installed');
    return { base, add: [], baseClip: clipId, baseRoot: spotRoot(spot, want.pose!, sex, entity.body.height), apply: (w) => { onSpot(w, base, spot, want.pose!); } };
  }
  if (id === 'dogpile') {
    // Face down where it is: on its bed spot when that spot allows it, else on the floor at its free-standing spot.
    const clipId = stackCatalog.clip('lay-front', sex);
    if (!clipId) return fail('No face-down pose is installed');
    const att = entity.attachment;
    const onBed = att?.target.type === 'object' && isBed(doc().entities[att.target.id]);
    return {
      base, add: [], baseClip: clipId, baseRoot: onBed ? root : 0,
      apply: (w) => {
        if (onBed && att) w.set(base, { attachment: { ...att, pose: 'lay-front', clipId }, clipId });
        else w.set(base, { attachment: null, clipId });
      },
    };
  }
  // Shoulder tower / chaos from a pose without anchors: the base stands up where it last stood free.
  return { base, add: [], baseClip: STANDING_IDLE_CLIP, baseRoot: 0, apply: (w) => { w.set(base, { attachment: null, clipId: STANDING_IDLE_CLIP }); } };
}

/** The people for a preset: the base, its stack's members (by level), the other selected characters, then new ones. */
function gatherMembers(base: Id, count: number, add: CharacterEntity[]): { ids: Id[]; extra: CharacterEntity[]; leftover: Id[] } {
  const chain = stackMemberIds(base).filter((id) => id !== base);
  const levels = stackLevels(doc());
  const selected = editor.get().selection.filter((id) => id !== base && character(id) && !chain.includes(id)
    && levels.get(id)?.base !== base);
  const ids = [base, ...chain, ...selected].slice(0, count);
  const leftover = chain.filter((id) => !ids.includes(id));
  const near = character(base)?.transform.position ?? add[0]?.transform.position ?? [0, 0, 0];
  const extra = newCharacters(Math.max(0, count - ids.length), near);
  return { ids: [...ids, ...extra.map((c) => c.id)], extra, leftover };
}

/** Builds a preset stack from the selection (one undo step). Returns the base id, or null. */
export function buildStackPreset(id: StackPresetId, people: number, seed = randomSeed()): Id | null {
  const startId = editor.get().selection[0];
  const start = startId ? doc().entities[startId] : undefined;
  if (!start) {
    editor.toast('Select a character, a bed or a couch first', 'error');
    return null;
  }
  const setup = setupBase(id, start);
  if (!setup) return null;
  const count = Math.min(PRESET_MAX_PEOPLE, Math.max(PRESET_MIN_PEOPLE, Math.round(people)));
  const { ids, extra, leftover } = gatherMembers(setup.base, count, setup.add);
  const add = [...setup.add, ...extra];
  const work = newWork(add);
  setup.apply?.(work);
  const plan = planStackPreset({
    preset: id, seed, catalog: stackCatalog, baseClip: setup.baseClip, baseRoot: setup.baseRoot, limit: ceilingLimit(ceilingHeight()),
    members: ids.map((m) => ({ sex: work.sex(m), height: add.find((c) => c.id === m)?.body.height ?? heightOf(m) })),
  });
  plan.levels.forEach((level, i) => {
    const m = ids[i + 1]!;
    const clipId = stackCatalog.clip(level.pose, work.sex(m));
    if (!clipId) return;
    const attachment = createAttachment({ type: 'character', id: ids[i]! }, level.pose, undefined, level.anchor);
    attachment.offset = [...level.offset];
    attachment.rotationDeg = { yaw: level.yawDeg, pitch: 0, roll: 0 };
    work.set(m, { attachment: { ...attachment, clipId }, clipId });
  });
  // Characters the plan did not place (the anchors ran out, or left over from the old stack) stand free.
  const placed = new Set(ids.slice(0, plan.levels.length + 1));
  const unused = [...ids.filter((m) => !placed.has(m)), ...leftover];
  const addUsed = add.filter((c) => placed.has(c.id));
  for (const m of unused) if (!add.some((c) => c.id === m)) work.set(m, { attachment: null, clipId: STANDING_IDLE_CLIP });
  refit(work, setup.base);
  const changes = work.changes();
  if (!validChanges(stackView(add), changes)) {
    editor.toast('This stack does not fit here (a spot is taken)', 'error');
    return null;
  }
  for (const c of addUsed) if (!changes.some((x) => x.id === c.id)) changes.push({ id: c.id, attachment: null, clipId: c.pose.clipId });
  beginStackSettle(stackMemberIds(setup.base));
  docs.dispatch(restack, { changes, add: addUsed, label: preset(id).label });
  if (id === 'chaos') useStackUi.setState((s) => ({ chaos: { ...s.chaos, [setup.base]: { seed } } }));
  useStackUi.setState((s) => ({ dismissed: { ...s.dismissed, [setup.base]: false } }));
  editor.select([setup.base]);
  const n = plan.levels.length + 1;
  editor.toast(n < count ? `${preset(id).label}: ${n} of ${count} fit` : `${preset(id).label}: ${n} people`, n < count ? 'info' : 'success');
  return setup.base;
}

/** Chaos Reroll: the same base and people count, a new seed (one undo step). */
export function rerollChaos(base: Id): void {
  const people = Math.max(PRESET_MIN_PEOPLE, Math.min(PRESET_MAX_PEOPLE, stackMemberIds(base).length));
  editor.select([base]);
  buildStackPreset('chaos', people, randomSeed());
}

/** "Add to stack": a new character (a shipped preset, random by default) on the top's first free anchor. */
export function addToStack(memberId: Id, presetId?: string): Id | null {
  const base = stackBaseOf(memberId);
  const work = newWork();
  const chain = mainChain(work, base);
  const top = chain[chain.length - 1]!;
  if (chain.length - 1 >= MAX_STACK_DEPTH) {
    editor.toast(`A stack can be at most ${MAX_STACK_DEPTH} levels high`, 'error');
    return null;
  }
  const [fresh] = newCharacters(1, character(base)?.transform.position ?? [0, 0, 0], presetId);
  if (!fresh) return null;
  const taken = new Set(work.uppers(top).map((u) => work.slot(u).attachment?.anchor));
  const anchors = stackCatalog.anchors(work.slot(top).clipId).filter((a) => !taken.has(a.id));
  const sex = fresh.source.sex;
  // A sensible pose: one that lets the stack go on (lying on lying, sitting on laps and shoulders), in anchor order.
  let choice: { anchor: string; pose: AttachmentPose; clipId: string } | null = null;
  for (const a of anchors) {
    for (const pose of stackPoses(a)) {
      const clipId = stackCatalog.clip(pose, sex);
      if (clipId && !choice) choice = { anchor: a.id, pose, clipId };
    }
  }
  if (!choice) {
    editor.toast(`Nowhere free to stack on ${character(top)?.name ?? 'the top'}`, 'error');
    return null;
  }
  const attachment = { ...createAttachment({ type: 'character', id: top }, choice.pose, undefined, choice.anchor), clipId: choice.clipId };
  attachment.rotationDeg.yaw = Math.round((Math.random() * 2 - 1) * 15);
  docs.dispatch(restack, {
    changes: [{ id: fresh.id, attachment, clipId: choice.clipId }], add: [fresh],
    label: `Add ${fresh.name} to the stack (${stackOptionLabel(choice.anchor, choice.pose)})`,
  });
  editor.select([fresh.id]);
  return fresh.id;
}

