// The physical layer's inputs per character and frame (ANQ3, SPEC §44.6), set by CharacterView before it poses:
// Physicality at the playhead, the document's impulses (cached per document; world directions, turned into the body's
// frame by the layer), the live fart blasts in the face (HAIR1's gust geometry: a fart of someone
// else aimed at its head within reach recoils the head, strength from the gust's peak, timed by the gas's travel), and
// the root path of a free-standing character with transform keys (pendulum arm swing). No React.
import { Euler, Quaternion, Vector3 } from 'three';
import { coverGas } from '../../app/coverState.ts';
import { useAssets } from '../../app/assets.ts';
import { clipLookup, prankState } from '../../app/prankActions.ts';
import { type DocImpulse, documentImpulses } from '../../animation/physical/impulses.ts';
import type { PhysicalFrame } from '../../animation/physical/layer.ts';
import { clampPhysicality, type PhysicalImpulse, RESPONSE_WINDOW } from '../../animation/physical/responses.ts';
import type { RootPath } from '../../animation/physical/swing.ts';
import { sampleTransform } from '../../animation/timeline/sample.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { gustAt, GUST_SPEED, gustReach, PRESET_GUST } from '../../character/hair/gusts.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { eventAttach, eventSpec } from '../../particles/events.ts';
import type { PathFrame } from '../../particles/path.ts';
import { eventShape } from '../../particles/shape.ts';
import { boneFrame } from '../particles/frames.ts';
import { physicalState } from './ragdollDriver.ts';

const DEG = Math.PI / 180;
/** Gusts weaker than this at their peak do not recoil the head. */
const MIN_BLAST = 0.06;

interface DocCache {
  raw: SceneDoc | null;
  registry: unknown;
  impulses: Map<Id, DocImpulse[]>;
  paths: Map<Id, RootPath | null>;
}

let cache: DocCache = { raw: null, registry: null, impulses: new Map(), paths: new Map() };

function docCache(raw: SceneDoc): DocCache {
  const registry = useAssets.getState().registry;
  if (cache.raw !== raw || cache.registry !== registry) cache = { raw, registry, impulses: new Map(), paths: new Map() };
  return cache;
}

function impulsesOf(raw: SceneDoc, id: Id): DocImpulse[] {
  const c = docCache(raw);
  let list = c.impulses.get(id);
  if (!list) {
    list = documentImpulses(raw, id, prankState(raw).derived, clipLookup(useAssets.getState().registry));
    c.impulses.set(id, list);
  }
  return list;
}

const euler = new Euler();
const quat = new Quaternion();
const fwd = new Vector3();

/** The root path of a free-standing character with two or more transform keys (null otherwise). */
function pathOf(raw: SceneDoc, id: Id): RootPath | null {
  const c = docCache(raw);
  if (c.paths.has(id)) return c.paths.get(id) ?? null;
  const keys = raw.timeline.tracks[id]?.transformKeys;
  const entity = raw.entities[id];
  let path: RootPath | null = null;
  if (keys && keys.length >= 2 && entity?.kind === 'character' && !entity.attachment && !raw.timeline.tracks[id]?.attachKeys?.length) {
    path = (t) => {
      const k = sampleTransform(keys, t);
      if (!k) return { x: 0, y: 0, z: 0, yaw: 0 };
      quat.setFromEuler(euler.set(k.rotationDeg[0] * DEG, k.rotationDeg[1] * DEG, k.rotationDeg[2] * DEG, 'XYZ'));
      fwd.set(0, 0, 1).applyQuaternion(quat);
      return { x: k.position[0], y: k.position[1], z: k.position[2], yaw: Math.atan2(fwd.x, fwd.z) };
    };
  }
  c.paths.set(id, path);
  return path;
}

const frame: PathFrame = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] };
const head = new Vector3();
const up = new Vector3();
const hq = new Quaternion();

/** v turned by a frame's quaternion. */
function turn(q: PathFrame['quaternion'], v: readonly [number, number, number]): [number, number, number] {
  hq.set(q[0], q[1], q[2], q[3]);
  const r = new Vector3(v[0], v[1], v[2]).applyQuaternion(hq);
  return [r.x, r.y, r.z];
}

/**
 * Fart blasts at this character's face now: every fart of someone else whose gust reaches its head (live geometry,
 * like HAIR1). The head is measured at the neck joint + 12 cm up (the recoil itself does not move it).
 */
function blasts(raw: SceneDoc, id: Id, runtime: CharacterRuntime, t: number): PhysicalImpulse[] {
  const out: PhysicalImpulse[] = [];
  let trapped: ReturnType<typeof coverGas>['trapped'] | null = null;
  for (const [sourceId, tracks] of Object.entries(raw.timeline.tracks)) {
    if (sourceId === id || raw.entities[sourceId]?.kind !== 'character') continue;
    for (const event of tracks.events ?? []) {
      if (event.kind !== 'fart' || t < event.t || t > event.t + RESPONSE_WINDOW + 0.8) continue;
      const preset = PRESET_GUST[event.presetId] ?? 0.8;
      if (preset <= 0) continue;
      trapped ??= coverGas(raw).trapped;
      if (trapped.has(event.id)) continue;
      const attach = eventAttach(event);
      if (!boneFrame(sourceId, attach.bone, attach.offset, frame)) continue;
      const neck = runtime.boneWorld('neck_01');
      if (!neck) continue;
      neck.getWorldPosition(head);
      head.add(up.set(0, 0.12, 0));
      const shape = eventShape(event);
      const input = {
        t: event.t, source: [...frame.position] as [number, number, number],
        direction: turn(frame.quaternion, eventSpec(event).params.direction), size: event.sizeScale, strength: preset * (shape.strength ?? 1),
      };
      const r = head.distanceTo(new Vector3(...input.source));
      if (r >= gustReach(input.size)) continue;
      const arrive = event.t + r / GUST_SPEED;
      // The gust's peak (inside its hold) gives the strength and the direction.
      const g = gustAt(input, [head.x, head.y, head.z], arrive + 0.1);
      const amp = Math.hypot(g[0], g[1], g[2]);
      if (amp < MIN_BLAST) continue;
      out.push({ t: arrive, kind: 'blast', strength: Math.min(1.2, amp), world: [g[0] / amp, g[1] / amp, g[2] / amp], key: `blast:${event.id}` });
    }
  }
  return out;
}

/** The physical frame of a character now (`shown` = its entity at the playhead), or null with Physicality 0. */
export function physicalFrame(raw: SceneDoc, id: Id, shown: CharacterEntity, runtime: CharacterRuntime, t: number): PhysicalFrame | null {
  const amount = physicalState.bypass ? 0 : clampPhysicality(shown.physicality);
  if (amount <= 0) return null;
  const base = impulsesOf(raw, id);
  const blast = blasts(raw, id, runtime, t);
  const impulses = blast.length ? [...base, ...blast] : base;
  return { amount, impulses, path: pathOf(raw, id) };
}
