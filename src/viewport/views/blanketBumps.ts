// Fart bumps under a blanket (SPEC §28.1 item 7, BL1): every fart event of a character over the bed inflates a bump at
// its hips for the bump's life (src/blanket/fartBump.ts). No React.
import type { BlanketBump } from '../../blanket/blanketMesh.ts';
import { BUMP_LIFE, fartBump } from '../../blanket/fartBump.ts';
import type { SceneDoc } from '../../document/types.ts';
import type { BedBody } from './blanketBodies.ts';

export function blanketBumps(scene: SceneDoc, bodies: readonly BedBody[], t: number): BlanketBump[] {
  const out: BlanketBump[] = [];
  for (const body of bodies) {
    for (const event of scene.timeline.tracks[body.id]?.events ?? []) {
      if (event.kind !== 'fart') continue;
      const dt = t - event.t;
      if (dt < 0 || dt > BUMP_LIFE) continue;
      const bump = fartBump(body.pelvis[0], body.pelvis[2], dt, event.sizeScale);
      if (bump) out.push(bump);
    }
  }
  return out;
}
