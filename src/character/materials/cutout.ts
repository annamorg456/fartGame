// Alpha cards (hair, beards, brows, lashes) are cut out, never blended (SPEC §5.6): GLTFLoader turns alphaMode BLEND
// into transparent + no depth write, which sorts badly. Alpha-to-coverage smooths the cut edges under MSAA.
// The game fork: the post stack renders single-sampled (PostFx multisampling 0), where alpha-to-coverage becomes a
// dither pattern (white specks along every card edge in a real-time frame; renders average it out by supersampling).
// The game turns it off for a plain cut-out (`setCardCoverage(false)` before any character loads).
import { DoubleSide, type MeshStandardMaterial } from 'three';

export const CARD_ALPHA_TEST = 0.18;

let coverage = true;

/** Alpha-to-coverage on the cards made from now on (the studio: on; the game: off). */
export function setCardCoverage(on: boolean): void {
  coverage = on;
}

export function cutoutMaterial(material: MeshStandardMaterial): MeshStandardMaterial {
  const m = material.clone();
  Object.assign(m, { transparent: false, depthWrite: true, alphaTest: CARD_ALPHA_TEST, alphaToCoverage: coverage, side: DoubleSide });
  return m;
}
