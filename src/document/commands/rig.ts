// Rig commands (SPEC §34.3, LGT2): add a video lighting rig (its lights, the dimming of the other lights and the
// environment override, one undo step) and remove one (its lights go, dimmed lights and the environment come back).
// Rig lights are ordinary light entities afterwards: every light command works on them.
import type { RigPlan } from '../../rooms/lighting/rigs/build.ts';
import type { Command } from '../store.ts';
import type { Id, SceneDoc } from '../types.ts';
import type { Draft } from 'immer';

export interface AddRigPayload {
  rigId: Id;
  plan: Pick<RigPlan, 'add' | 'dim' | 'environment'>;
  label: string;
}

/** Applies a rig plan to a document (draft or plain): lights at the end of the Outliner, in rig order. */
export function applyRigPlan(doc: SceneDoc | Draft<SceneDoc>, rigId: Id, plan: AddRigPayload['plan']): void {
  for (const light of plan.add) {
    if (doc.entities[light.id]) continue;
    doc.entities[light.id] = structuredClone(light);
    doc.order.push(light.id);
  }
  for (const [id, factor] of Object.entries(plan.dim)) {
    const light = doc.entities[id];
    if (light?.kind === 'light' && light.rig?.id !== rigId) light.rigDim = { rigId, factor: Math.min(1, Math.max(0, factor)) };
  }
  if (plan.environment !== null) doc.lighting.environmentOverride = { rigId, intensity: Math.max(0, plan.environment) };
}

export const addRig: Command<AddRigPayload> = {
  type: 'rig/add',
  label: ({ label }) => `Add ${label} rig`,
  apply: (doc, { rigId, plan }) => applyRigPlan(doc, rigId, plan),
};

/** Removes a rig's lights and undoes its dimming and environment override. */
export function removeRigFrom(doc: SceneDoc | Draft<SceneDoc>, rigId: Id): void {
  for (const [id, e] of Object.entries(doc.entities)) {
    if (e.kind !== 'light') continue;
    if (e.rig?.id === rigId) delete doc.entities[id];
    else if (e.rigDim?.rigId === rigId) delete e.rigDim;
  }
  doc.order = doc.order.filter((id) => doc.entities[id]);
  if (doc.lighting.environmentOverride?.rigId === rigId) doc.lighting.environmentOverride = null;
}

export const removeRig: Command<{ rigId: Id; label: string }> = {
  type: 'rig/remove',
  label: ({ label }) => `Remove ${label} rig`,
  apply: (doc, { rigId }) => removeRigFrom(doc, rigId),
};

/** Brings back every light a rig dimmed and the preset environment, keeping the rig's own lights. */
export const undimRig: Command<{ rigId: Id }> = {
  type: 'rig/undim',
  label: () => 'Restore dimmed lights',
  apply: (doc, { rigId }) => {
    for (const e of Object.values(doc.entities)) if (e.kind === 'light' && e.rigDim?.rigId === rigId) delete e.rigDim;
    if (doc.lighting.environmentOverride?.rigId === rigId) doc.lighting.environmentOverride = null;
  },
};

/** After a delete: a rig with no lights left gives back the lights it dimmed and the preset environment. */
export function dropOrphanRigEffects(doc: SceneDoc | Draft<SceneDoc>): void {
  const live = new Set<Id>();
  for (const e of Object.values(doc.entities)) if (e.kind === 'light' && e.rig) live.add(e.rig.id);
  for (const e of Object.values(doc.entities)) if (e.kind === 'light' && e.rigDim && !live.has(e.rigDim.rigId)) delete e.rigDim;
  const env = doc.lighting.environmentOverride;
  if (env && !live.has(env.rigId)) doc.lighting.environmentOverride = null;
}
