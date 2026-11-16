// The leash handle's grip (SPEC §49.4): a hand closes in a firm wrap (the hose grip) around the handle's loop while the
// handle key sampled at the playhead puts it in that hand (§49.3's time-aware grips, viewport/hands/handFrame.ts). The
// leash registers its keys as a timed hand source; installed once by the leash runtime. No React.
import type { SceneDoc } from '../../document/types.ts';
import { type HandKeySource, registerHandKeys } from '../hands/handFrame.ts';

/** Every leash's handle keys as a timed hand source. */
export function* leashHandKeys(doc: SceneDoc): Iterable<HandKeySource> {
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind === 'prop' && e.prank?.kind === 'leash' && e.prank.leash?.keys.length) yield { grip: 'hose', keys: e.prank.leash.keys };
  }
}

/** Registers the leash's hand source (idempotent). */
export function installLeashGrips(): void {
  registerHandKeys(leashHandKeys);
}
