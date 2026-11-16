// FLESH1 (SPEC §39.2): uploads every character's soft-tissue frame (settle offsets and contact dents) right before the
// smooth passes and the scene render: after posing (priority -1) and attachments (0), before SMOOTH1's driver (0.85),
// whose deform pass reads the same data. The contacts come from the floor, the attachment surfaces and the other
// characters' bodies and hands at their final placement this frame. HAIR1 (SPEC §42): then the hair chains are solved
// against the same contacts (plus the pillow), with the scene wind and the fart gusts at each head. QR9 (§43.9): the
// garment chains the same way, with the gusts at the thighs and the joint wrinkles.
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Capsule } from '../../character/proxy/capsules.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { nearbyCharacters } from '../../character/softTissue/neighbors.ts';
import { centerOf, CONTACT_NEAR, contactCandidates, hairPlanes } from './contactSources.ts';
import { clothGusts, hairGusts, windSources } from './hairSources.ts';
import type { Vec3 } from '../../character/hair/vec.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { measureSteps } from '../frames/measureSteps.ts';
import { publishSpringFrame } from '../../character/springs/stats.ts';
import type { ContactPrimitive } from '../../character/softTissue/contacts.ts';

const NO_GUST: [number, number, number] = [0, 0, 0];

// PERF7: the per-frame maps and the hair contact list are reused (cleared every frame).
const runtimes = new Map<Id, CharacterRuntime>();
const capsules = new Map<Id, Capsule[]>();
const centers = new Map<Id, ReturnType<typeof centerOf>>();
const hairContacts: ContactPrimitive[] = [];
const clothPoints = new Map<Id, Vec3>();

/** QR9: where a character's skirt, dress or coat tails hang (the middle of the thighs), for the fart gusts. */
function clothPoint(own: readonly Capsule[]): Vec3 | null {
  let x = 0;
  let y = 0;
  let z = 0;
  let n = 0;
  for (const c of own) {
    if (c.id !== 'thigh_l' && c.id !== 'thigh_r') continue;
    x += (c.a[0] + c.b[0]) / 2;
    y += (c.a[1] + c.b[1]) / 2;
    z += (c.a[2] + c.b[2]) / 2;
    n++;
  }
  return n ? [x / n, y / n, z / n] : null;
}

export function SoftTissueDriver() {
  useTimedFrame('soft tissue', () => {
    // PERF7: every character posed this frame (priority -1): the spring and skip counters of this frame.
    publishSpringFrame();
    const doc = sceneAtPlayhead();
    runtimes.clear();
    capsules.clear();
    centers.clear();
    for (const [id, runtime] of characterRuntimes.entries()) {
      runtime.root.updateWorldMatrix(true, true);
      runtimes.set(id, runtime);
      capsules.set(id, runtime.proxy.capsules());
    }
    // PERF6: neighbours by a grid over the pelvis centers, once per frame (not every pair per character).
    for (const [id, own] of capsules) centers.set(id, centerOf(own));
    const near = nearbyCharacters(centers, CONTACT_NEAR);
    const t = playback.get().time;
    const wind = runtimes.size ? windSources(doc, t) : [];
    const gusts = runtimes.size ? hairGusts(docs.store.getState().doc, runtimes, t) : new Map();
    clothPoints.clear();
    for (const [id, own] of capsules) {
      const p = clothPoint(own);
      if (p) clothPoints.set(id, p);
    }
    const clothGust = runtimes.size ? clothGusts(docs.store.getState().doc, runtimes, clothPoints, t) : new Map<Id, Vec3>();
    for (const [id, runtime] of runtimes) {
      const own = capsules.get(id) ?? [];
      // CLIP2: the same primitives push garments and hair out; the hair also gets the pillow under the head.
      const planes = hairPlanes(doc, id, own);
      runtime.writeSoftTissue(contactCandidates(doc, id, capsules, runtimes, near.get(id)), own, planes);
      // QR9: the garment chains and wrinkles (the soft-tissue write cleared the tail they live in).
      if (!measureSteps.active) runtime.writeCloth({ wind, gust: clothGust.get(id) ?? NO_GUST, capsules: own, contacts: runtime.softContacts });
      // PERF6: the hair solve only feeds the picture; measure steps (cloth recording) skip it.
      if (measureSteps.active) continue;
      hairContacts.length = 0;
      for (const c of runtime.softContacts) hairContacts.push(c);
      for (const c of planes) hairContacts.push(c);
      runtime.writeHair({ wind, gust: gusts.get(id) ?? NO_GUST, capsules: own, contacts: hairContacts });
    }
  }, 0.84);
  return null;
}
