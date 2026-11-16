// Shadow budget (SPEC §34.2, LGT1): once per frame, from the scene at the playhead (on/off can be keyed), picks the
// lights that cast a shadow: the nearest lit lamp only among practical lights (§9.4), then at most the profile's
// budget (Final's export quality: 4 maps, 8 in High, a point light counting 2; none in Solid); adaptive quality drops
// extra shadows first. The store only changes when the result does, so lights re-render only then.
// PERF2 (SPEC §45.2): Preview counts shadow renders (a cube map is 6) and keeps a stable allocation: the lights with a
// shadow map are a sticky union (seeded per document with every light that could be shadowed, as if all were on),
// and members outside today's allocation only get shadow intensity 0 (LightView), so switches never recompile.
// HOUSE3 (SPEC §47.4): in a house with the profile's houseLampShadows 'visible' (the editor) only a lamp in the rooms
// the main view sees may cast the lamp shadow (the one nearest them); the other lamps keep lighting. Renders: 'all'.
import { useRef } from 'react';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { Id, SceneDoc, Vec3 } from '../../document/types.ts';
import { lampLightPosition } from '../../rooms/lighting/lamps.ts';
import { allocateShadows, type ShadowCandidate } from '../../rooms/lighting/lightEntity.ts';
import { type LampState, shadowLamp } from '../../rooms/lighting/resolve.ts';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { useQualitySettings } from '../lighting/quality.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { sameIds, stableUnion } from '../shadows/budget.ts';
import { cellsBounds, cellsTouching } from '../../rooms/visibility.ts';
import { cellCulling } from '../room/cellCulling.ts';

interface Budget {
  budget: number;
  cubeCost: number;
  lampShadow: boolean;
  /** HOUSE3: the rooms in view whose lamps may cast the lamp shadow (null = every lamp, the room centre rule). */
  rooms?: readonly string[] | null;
}

/** HOUSE3: the lamps in `rooms` of the loaded house and the point they are ranked from (null: no filter). */
function lampFilter(rooms: readonly string[] | null | undefined): { keep: (p: Vec3) => boolean; center: Vec3 } | null {
  const house = cellCulling.house;
  if (!house || !rooms) return null;
  const shown = new Set(rooms);
  const bounds = cellsBounds(house, rooms);
  const center: Vec3 = bounds ? [(bounds.min[0] + bounds.max[0]) / 2, 1, (bounds.min[2] + bounds.max[2]) / 2] : [0, 1, 0];
  return { keep: (p) => cellsTouching(house, [p[0], p[2], p[0], p[2]]).some((c) => shown.has(c)), center };
}

/** The lights `scene` shadows now; `potential` treats every shadow-casting light as on (the stable union's seed). */
function allocate(scene: SceneDoc, { budget, cubeCost, lampShadow, rooms }: Budget, potential: boolean): { shadowed: Id[]; over: Id[] } {
  const candidates: ShadowCandidate[] = [];
  const lamps: LampState[] = [];
  const filter = potential ? null : lampFilter(rooms);
  for (const id of scene.order) {
    const e = scene.entities[id];
    if (e?.kind !== 'light' || !e.castShadow || !e.visible) continue;
    // LGT2: a light a rig switched off (flashlight: everything else) needs no shadow map.
    if (!potential && (!e.on || e.intensity <= 0 || (e.rigDim?.factor ?? 1) <= 0)) continue;
    if (e.practical) {
      const lamp = scene.entities[e.practical.propId];
      if (lamp?.kind !== 'prop' || !lamp.visible) continue;
      const position = lampLightPosition(lamp, e.transform.position);
      if (filter && !filter.keep(position)) continue;
      lamps.push({ id, position, on: true });
    } else candidates.push({ id, type: e.type });
  }
  const lamp = lampShadow ? shadowLamp(lamps, filter?.center) : null;
  if (lamp) candidates.push({ id: lamp, type: 'practical' });
  return allocateShadows(candidates, budget, cubeCost);
}

export function ShadowBudget() {
  const { shadowBudget, lampShadow, cubeShadowCost, stableLights, houseLampShadows } = useQualitySettings();
  const last = useRef('');
  const seed = useRef<{ doc: SceneDoc | null; key: string; ids: Id[] }>({ doc: null, key: '', ids: [] });

  useTimedFrame('lights', () => {
    const scene = sceneAtPlayhead();
    const rooms = houseLampShadows === 'visible' ? cellCulling.visibleNow() : null;
    const budget: Budget = { budget: shadowBudget, cubeCost: cubeShadowCost, lampShadow, rooms };
    const { shadowed, over } = allocate(scene, budget, false);
    let casting: readonly Id[] = shadowed;
    if (stableLights) {
      const doc = docs.store.getState().doc;
      const key = `${shadowBudget}|${cubeShadowCost}|${lampShadow}`;
      if (seed.current.doc !== doc || seed.current.key !== key) {
        seed.current = { doc, key, ids: allocate(doc, budget, true).shadowed };
      }
      const previous = useViewportLighting.getState().casting;
      const exists = (id: Id): boolean => scene.entities[id]?.kind === 'light';
      const next = stableUnion(previous, shadowed, exists, seed.current.ids);
      casting = sameIds(next, previous) ? previous : next;
    }
    const key = `${shadowBudget}|${cubeShadowCost}|${shadowed.join(',')}|${over.join(',')}|${casting.join(',')}`;
    if (key === last.current) return;
    last.current = key;
    useViewportLighting.setState({ shadowed, casting, overBudget: over, budget: shadowBudget, cubeCost: cubeShadowCost });
  }, -1.5);

  return null;
}
