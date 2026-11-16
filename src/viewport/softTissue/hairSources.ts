// Wind and fart gusts for the hair (HAIR1, SPEC §42) and the clothes (QR9, §43.9) in the live scene: the wind every emitter carries now (the Wind
// effect, room fog, hand-placed spray/mist emitters; params at the playhead, world frames like the particles), and per
// character the gust of every nearby fart event aimed at its head (plus the own nudge of an upward fart). Farts
// trapped under a blanket do not gust. No React.
import { Vector3 } from 'three';
import { coverGas } from '../../app/coverState.ts';
import { gustAt, GUST_WINDOW, type GustInput, PRESET_GUST, selfGust } from '../../character/hair/gusts.ts';
import { clothGustAt, selfClothGust } from '../../character/outfit/clothSolve.ts';
import type { Vec3 } from '../../character/hair/vec.ts';
import { windFromEmitter, type WindSource } from '../../character/hair/wind.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { eventAttach, eventSpec } from '../../particles/events.ts';
import { eventShape } from '../../particles/shape.ts';
import type { PathFrame } from '../../particles/path.ts';
import { isActive } from '../../particles/schedule.ts';
import { attachFrame, boneFrame } from '../particles/frames.ts';

const frame: PathFrame = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] };
const HEAD = new Vector3();

/** v turned by the frame's quaternion. */
function turn(q: PathFrame['quaternion'], v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]];
  const w = q[3];
  const t: Vec3 = [2 * (u[1] * v[2] - u[2] * v[1]), 2 * (u[2] * v[0] - u[0] * v[2]), 2 * (u[0] * v[1] - u[1] * v[0])];
  return [
    v[0] + w * t[0] + (u[1] * t[2] - u[2] * t[1]),
    v[1] + w * t[1] + (u[2] * t[0] - u[0] * t[2]),
    v[2] + w * t[2] + (u[0] * t[1] - u[1] * t[0]),
  ];
}

/** Wind sources at scene time t (`scene` = the document at the playhead, keyed params applied). */
export function windSources(scene: SceneDoc, t: number): WindSource[] {
  const out: WindSource[] = [];
  for (const e of Object.values(scene.entities)) {
    if (e.kind !== 'emitter') continue;
    const p = e.params;
    if (p.effect !== 'wind' && p.effect !== 'fog' && e.presetId !== 'fresh-mist' && e.presetId !== 'spray-jet') continue;
    if (!attachFrame(e.attach, e.transform, frame)) continue;
    const source = windFromEmitter({
      effect: p.effect, presetId: e.presetId, speed: p.speed, turbulence: p.turbulence, turbulenceFreq: p.turbulenceFreq,
      spread: p.spread, cone: p.cone, direction: turn(frame.quaternion, p.direction), position: [...frame.position],
      seed: e.seed, visible: e.visible && t >= e.start, emitting: isActive(p, e.mode, e.start, t),
    });
    if (source) out.push(source);
  }
  return out;
}

/** The fart gust at every character's head now (world vectors; characters without one are absent). */
export function hairGusts(doc: SceneDoc, runtimes: ReadonlyMap<Id, CharacterRuntime>, t: number): Map<Id, Vec3> {
  return gusts(doc, runtimes, t, (input, id, sourceId) => {
    if (id === sourceId) return selfGust(input, t);
    runtimes.get(id)?.eyePosition(HEAD);
    return gustAt(input, [HEAD.x, HEAD.y, HEAD.z], t);
  });
}

/**
 * QR9: the fart gust at every character's garments now (world vectors): other characters' farts at the middle of the
 * thighs (where skirts, dresses and coat tails hang), the own fart puffing the own skirt or coat out.
 */
export function clothGusts(doc: SceneDoc, runtimes: ReadonlyMap<Id, CharacterRuntime>, points: ReadonlyMap<Id, Vec3>, t: number): Map<Id, Vec3> {
  return gusts(doc, runtimes, t, (input, id, sourceId) => {
    if (id === sourceId) return selfClothGust(input, t);
    const point = points.get(id);
    return point ? clothGustAt(input, point, t) : [0, 0, 0];
  });
}

/** Sums `at(gust, character, source)` over every fart event that can gust now (not trapped, not switched off). */
function gusts(doc: SceneDoc, runtimes: ReadonlyMap<Id, CharacterRuntime>, t: number, at: (input: GustInput, id: Id, sourceId: Id) => Vec3): Map<Id, Vec3> {
  const out = new Map<Id, Vec3>();
  const add = (id: Id, v: Vec3): void => {
    if (v[0] === 0 && v[1] === 0 && v[2] === 0) return;
    const prev = out.get(id) ?? [0, 0, 0];
    out.set(id, [prev[0] + v[0], prev[1] + v[1], prev[2] + v[2]]);
  };
  let trapped: ReturnType<typeof coverGas>['trapped'] | null = null;
  for (const [sourceId, tracks] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[sourceId]?.kind !== 'character') continue;
    for (const event of tracks.events ?? []) {
      if (event.kind !== 'fart' || event.hairGust === false || t < event.t || t > event.t + GUST_WINDOW) continue;
      const strength = PRESET_GUST[event.presetId] ?? 0.8;
      if (strength <= 0) continue;
      trapped ??= coverGas(doc).trapped;
      if (trapped.has(event.id)) continue;
      const attach = eventAttach(event);
      if (!boneFrame(sourceId, attach.bone, attach.offset, frame)) continue;
      // P6: the shaped direction and strength.
      const shape = eventShape(event);
      const input: GustInput = {
        t: event.t, source: [...frame.position], direction: turn(frame.quaternion, eventSpec(event).params.direction),
        size: event.sizeScale, strength: strength * (shape.strength ?? 1),
      };
      for (const id of runtimes.keys()) add(id, at(input, id, sourceId));
    }
  }
  return out;
}
