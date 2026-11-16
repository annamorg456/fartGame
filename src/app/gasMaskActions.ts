// Gas mask actions (SPEC §23.8, P7): add the mask from Library → Pranks (on the selected character's face, its hose's
// free end behind the nearest other character's hips), attach the free end to a bone, a prop or the world at the
// playhead (a step key; the end moves there smoothly), re-attach it after a gizmo drop, edit the hose and fit, and take
// the mask off at the playhead. Right-click menu entries: "Attach hose end to…" on characters and props.
import { Vector3 } from 'three';
import type { AssetEntry } from '../assets/manifest.ts';
import { addEntities } from '../document/commands/entities.ts';
import { type GasMaskPatch, setGasMask, setGasMaskStyle, setHoseKeys } from '../document/commands/gasMask.ts';
import { createId, createProp } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, PropEntity, SceneDoc, Vec3 } from '../document/types.ts';
import {
  defaultGasMask, HOSE_BONES, hipsTarget, type HoseTarget, sampleEnd, withKey,
} from '../interaction/pranks/gasMask/model.ts';
import { defaultPrank, GAS_MASK_STYLES } from '../interaction/pranks/model.ts';
import { freeSpot } from '../interaction/placement.ts';
import type { ContextMenuContext, ContextMenuItem } from '../viewport/contextMenu/registry.ts';
import { createFrame } from '../particles/path.ts';
import { boneFrame } from '../viewport/particles/frames.ts';
import { rootOf } from '../viewport/objects.ts';
import { editor } from './editorStore.ts';
import { randomSeed } from './eventActions.ts';
import { playback } from './playback.ts';

const doc = (): SceneDoc => docs.store.getState().doc;
/** A dropped free end this close to a character's hips (m) attaches to them. */
const HIPS_SNAP = 0.25;

const v = new Vector3();

/** World position of an entity's root now (viewport), else its document position. */
function worldPosition(id: Id): Vec3 | null {
  const root = rootOf(id);
  if (root) {
    root.updateWorldMatrix(true, false);
    root.getWorldPosition(v);
    return [v.x, v.y, v.z];
  }
  const e = doc().entities[id];
  return e ? [...e.transform.position] : null;
}

/** The nearest other character to `characterId` (by root position), or null. */
function nearestOther(d: SceneDoc, characterId: Id | null): Id | null {
  const from = characterId ? worldPosition(characterId) : null;
  let best: Id | null = null;
  let bestD = Infinity;
  for (const id of d.order) {
    if (id === characterId || d.entities[id]?.kind !== 'character') continue;
    const p = worldPosition(id);
    if (!p) continue;
    const dist = from ? Math.hypot(p[0] - from[0], p[2] - from[2]) : 0;
    if (dist < bestD) {
      bestD = dist;
      best = id;
    }
  }
  return best;
}

/**
 * Adds a gas mask (one step): on the selected character's face, with its hose end at the hips of the nearest other
 * character (from behind), else free on the floor in front of the wearer.
 */
export function addGasMask(asset: AssetEntry | undefined): Id {
  const d = doc();
  const maskId = createId();
  const endId = createId();
  const wearer = editor.get().selection.find((s) => d.entities[s]?.kind === 'character') ?? null;
  const spot = freeSpot(Object.values(d.entities).filter((e) => e.kind !== 'light').map((e) => e.transform.position));
  const mask = createProp(maskId, asset?.id ?? 'prop.gas_mask', asset?.name ?? 'Gas mask', spot);
  mask.prank = { ...defaultPrank('gasmask', randomSeed()), mask: defaultGasMask(endId) };
  if (wearer) {
    mask.prank.holder = { characterId: wearer, socket: 'face' };
    mask.parentId = wearer;
  }
  const friend = nearestOther(d, wearer);
  const base = wearer ? worldPosition(wearer) : null;
  const endSpot: Vec3 = base ? [base[0] + 0.45, 0.03, base[2] + 0.45] : [spot[0] + 0.5, 0.03, spot[2]];
  const end = createProp(endId, 'prop.gas_mask_hose_end', 'Hose end', endSpot);
  end.prank = { ...defaultPrank('hoseend', randomSeed()), hose: { maskId, keys: [{ t: 0, target: friend ? hipsTarget(friend) : { type: 'free' } }] } };
  end.parentId = maskId;
  docs.dispatch(addEntities, { entities: [mask, end], label: 'Add gas mask' });
  editor.select([maskId]);
  return maskId;
}

/** Follow-up #32: the mask's style (Classic, Military, Retro, Hazmat, Party). */
export function setMaskStyle(id: Id, assetId: string): void {
  const label = GAS_MASK_STYLES.find((s) => s.assetId === assetId)?.label ?? 'Gas mask';
  docs.dispatch(setGasMaskStyle, { id, assetId, label: `Gas mask style: ${label}` });
}

export function editGasMask(id: Id, patch: GasMaskPatch, label: string, coalesce?: string): void {
  docs.dispatch(setGasMask, { id, patch, label, ...(coalesce ? { coalesce: `${coalesce}:${id}` } : {}) });
}

/** Takes the mask off at `t` (default: the playhead), or keeps it on (null). */
export function takeOffAt(id: Id, t: number | null = playback.get().time): void {
  editGasMask(id, { offAt: t }, t === null ? 'Keep gas mask on' : 'Take gas mask off');
}

/** The hose end prop of a mask (or the end itself), or null. */
export function hoseEndOf(id: Id, d: SceneDoc = doc()): PropEntity | null {
  const e = d.entities[id];
  if (e?.kind !== 'prop') return null;
  if (e.prank?.kind === 'hoseend') return e;
  const endId = e.prank?.mask?.endId;
  const end = endId ? d.entities[endId] : undefined;
  return end?.kind === 'prop' && end.prank?.hose ? end : null;
}

/** Every hose end in the scene with its mask's name (menus). */
export function hoseEnds(d: SceneDoc = doc()): Array<{ endId: Id; maskName: string }> {
  const out: Array<{ endId: Id; maskName: string }> = [];
  for (const id of d.order) {
    const e = d.entities[id];
    if (e?.kind !== 'prop' || e.prank?.kind !== 'hoseend' || !e.prank.hose) continue;
    out.push({ endId: id, maskName: d.entities[e.prank.hose.maskId]?.name ?? 'Gas mask' });
  }
  return out;
}

/**
 * Attaches the free end to `target` from `t` on (default: the playhead): a step key (the end moves there smoothly).
 * A free target keeps the end where it is now.
 */
export function attachHoseEnd(endId: Id, target: HoseTarget, t = playback.get().time, label = 'Attach hose end'): void {
  const end = hoseEndOf(endId);
  if (!end?.prank?.hose) return;
  const keys = withKey(end.prank.hose.keys, end.prank.hose.keys.length <= 1 && t < 1 / 60 ? 0 : t, target);
  let transform: { position: Vec3 } | undefined;
  if (target.type === 'free') {
    const p = worldPosition(end.id);
    if (p) transform = { position: p };
  }
  docs.dispatch(setHoseKeys, { id: end.id, keys, label, ...(transform ? { transform } : {}) });
}

/** Removes the attach key at `t` (the first key can only change its target). */
export function deleteHoseKey(endId: Id, t: number): void {
  const end = hoseEndOf(endId);
  if (!end?.prank?.hose) return;
  const keys = end.prank.hose.keys.filter((k, i) => i === 0 || Math.abs(k.t - t) > 1e-6);
  docs.dispatch(setHoseKeys, { id: end.id, keys, label: 'Delete hose end key' });
}

const frame = createFrame();

/** The hips position of a character now (viewport), or null. */
function hipsNow(characterId: Id): Vec3 | null {
  const hips = HOSE_BONES[0];
  if (!hips || !boneFrame(characterId, hips.bone, hips.offset, frame)) return null;
  return [frame.position[0], frame.position[1], frame.position[2]];
}

/**
 * After a gizmo drop of a hose end (inside its transaction): near a character's hips it attaches there at the
 * playhead, else it becomes free where it was dropped (when it was attached at the playhead).
 */
export function dropHoseEnd(endId: Id): void {
  const d = doc();
  const end = hoseEndOf(endId, d);
  if (!end?.prank?.hose) return;
  const t = playback.get().time;
  const p = end.transform.position;
  const maskId = end.prank.hose.maskId;
  const mask = d.entities[maskId];
  const wearer = mask?.kind === 'prop' && mask.prank?.holder ? mask.prank.holder.characterId : null;
  let snap: Id | null = null;
  let best = HIPS_SNAP;
  for (const id of d.order) {
    if (d.entities[id]?.kind !== 'character' || id === wearer) continue;
    const h = hipsNow(id);
    if (!h) continue;
    const dist = Math.hypot(h[0] - p[0], h[1] - p[1], h[2] - p[2]);
    if (dist < best) {
      best = dist;
      snap = id;
    }
  }
  const current = sampleEnd(end.prank.hose.keys, t).target;
  const target: HoseTarget = snap ? hipsTarget(snap) : { type: 'free' };
  if (target.type === 'free' && current.type === 'free') return;
  const keys = withKey(end.prank.hose.keys, end.prank.hose.keys.length <= 1 && t < 1 / 60 ? 0 : t, target);
  docs.dispatch(setHoseKeys, { id: end.id, keys, label: snap ? 'Attach hose end to hips' : 'Free hose end' });
}

/** Right-click entries: "Attach hose end to…" on a character (bones) or a prop (the clicked point). */
export function gasMaskMenuItems(ctx: ContextMenuContext): ContextMenuItem[] {
  const d = doc();
  const ends = hoseEnds(d);
  const id = ctx.targetId;
  if (!ends.length || !id) return [];
  const target = d.entities[id];
  const label = (maskName: string): string => (ends.length > 1 ? `Attach hose end (${maskName}) to…` : 'Attach hose end to…');
  if (target?.kind === 'character') {
    return ends.map(({ endId, maskName }) => ({
      id: `gasmask-attach-${endId}`, section: 'attach', label: label(maskName),
      children: HOSE_BONES.map((b) => ({
        id: `gasmask-attach-${endId}-${b.bone}`, section: 'gasmask', label: `${b.label} of ${target.name}`,
        run: () => attachHoseEnd(endId, { type: 'bone', characterId: id, bone: b.bone, offset: [...b.offset] }),
      })),
    }));
  }
  if (target?.kind === 'prop' && target.prank?.kind !== 'gasmask' && target.prank?.kind !== 'hoseend') {
    const root = rootOf(id);
    let offset: Vec3 = [0, 0, 0];
    if (root && ctx.point) {
      root.updateWorldMatrix(true, false);
      const local = root.worldToLocal(new Vector3(...ctx.point));
      offset = [local.x, local.y, local.z];
    }
    return ends.map(({ endId, maskName }) => ({
      id: `gasmask-attach-${endId}-prop`, section: 'attach', label: `${label(maskName).replace('…', '')} this point`,
      run: () => attachHoseEnd(endId, { type: 'object', id, offset }),
    }));
  }
  return [];
}
