// Dev and review hooks of the baked blanket cloth (SPEC §44.1, BLQ1; split from clothBakes.ts in PERF6): each bake's
// state and clearance, its recorded inputs as plain arrays, and the live pose against the recording. §49.2: scene
// times map to bake frames through the bake's window (bakeWindow.ts). No React.
import { clearance } from '../../blanket/cloth/diagnostics.ts';
import { bakeFrameOf } from '../../blanket/cloth/bakeWindow.ts';
import { type BakeInputs, emptyInputs } from '../../blanket/cloth/inputs.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { bakeRecords, bakeSynced } from './clothBakes.ts';
import { recordFrame, type SlotMap } from './clothInputs.ts';

/** Dev hook: each bake's state and, every `step` frames, how close the cloth comes to the bodies. */
export function clothDebug(step = 15): Array<Record<string, unknown>> {
  return [...bakeRecords().values()].map((bake) => {
    const n = bake.cache.n;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const frames: Array<{ f: number; min: number; inside: number; slot: number }> = [];
    for (let f = 0; f < bake.cache.frames; f += step) {
      if (!bake.cache.readFrame(f, pos, nrm)) continue;
      const c = clearance(pos, bake.inputs, f);
      frames.push({ f, min: Math.round(c.min * 1000) / 1000, inside: c.inside, slot: c.slot });
    }
    return {
      id: bake.target.id, start: bake.statics.start, from: bake.target.from, frames: bake.cache.frames, valid: bake.cache.validPrefix(), key: bake.key,
      complete: bake.complete, slots: [...bake.slots], clearance: frames,
    };
  });
}

/** Dev hook: a bake's static part and recorded inputs as plain arrays (replay it in Node). */
export function clothDump(id: Id): Record<string, unknown> | null {
  const bake = bakeRecords().get(id) ?? [...bakeRecords().values()][0];
  if (!bake) return null;
  return {
    statics: bake.statics, frames: bake.inputs.frames, params: Array.from(bake.inputs.params),
    capsules: Array.from(bake.inputs.capsules), bumps: Array.from(bake.inputs.bumps), grabs: Array.from(bake.inputs.grabs),
  };
}

/** Dev hook: why a baked frame is (not) shown at scene time t — the live pose against the recording. */
export function clothVerify(scene: SceneDoc, t: number): Array<Record<string, unknown>> {
  return [...bakeRecords().values()].map((bake) => {
    const probe = emptyInputs(1);
    const complete = recordFrame(bake.target, scene, t, bake.slots, probe, 0, false);
    const frame = Math.min(bake.inputs.frames - 1, Math.max(0, bakeFrameOf(t, bake.target.from)));
    const f0 = Math.floor(frame);
    const f1 = Math.min(bake.inputs.frames - 1, f0 + 1);
    const u = frame - f0;
    const worst = (arr: 'params' | 'capsules' | 'bumps', stride: number): { diff: number; index: number; recorded: number; live: number } => {
      let diff = 0;
      let index = -1;
      let recorded = 0;
      let live = 0;
      for (let i = 0; i < stride; i++) {
        const r = bake.inputs[arr];
        const value = r[f0 * stride + i]! + (r[f1 * stride + i]! - r[f0 * stride + i]!) * u;
        const d = Math.abs(value - probe[arr][i]!);
        if (d > diff) {
          diff = d;
          index = i;
          recorded = value;
          live = probe[arr][i]!;
        }
      }
      return { diff, index, recorded, live };
    };
    const caps = worst('capsules', probe.capsules.length);
    return {
      id: bake.target.id, complete, valid: bake.cache.isValid(f0), synced: bakeSynced(bake), params: worst('params', probe.params.length),
      capsules: { ...caps, slot: Math.floor(caps.index / 7), component: caps.index % 7 }, bumps: worst('bumps', probe.bumps.length),
      slots: [...bake.slots], t,
    };
  });
}

/** Dev hook: the largest capsule difference of a one-frame record (made with the bake's slots) from the recording. */
export function diffRecorded(id: Id, probe: BakeInputs, t: number): { diff: number; slot: number; component: number } | null {
  const bake = bakeRecords().get(id);
  if (!bake) return null;
  const frame = Math.min(bake.inputs.frames - 1, Math.max(0, bakeFrameOf(t, bake.target.from)));
  const f0 = Math.floor(frame);
  const f1 = Math.min(bake.inputs.frames - 1, f0 + 1);
  const u = frame - f0;
  const stride = probe.capsules.length;
  let best = { diff: 0, slot: -1, component: -1 };
  for (let i = 0; i < stride; i++) {
    const r = bake.inputs.capsules;
    const value = r[f0 * stride + i]! + (r[f1 * stride + i]! - r[f0 * stride + i]!) * u;
    const d = Math.abs(value - probe.capsules[i]!);
    if (d > best.diff) best = { diff: d, slot: Math.floor(i / 7), component: i % 7 };
  }
  return best;
}

/** Dev hook: a bake's body slots (to record probes comparable with it). */
export const bakeSlots = (id: Id): SlotMap | null => bakeRecords().get(id)?.slots ?? null;
