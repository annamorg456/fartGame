// QR8 (SPEC §43.8): soft furniture. Every frame, after the characters are posed and placed (attachments 0, soft
// tissue 0.84) and before SMOOTH1's driver (0.85), each soft piece is deformed by the contact proxies of the bodies on
// it and by the imprints of bodies that just left it (softSources.ts). Pieces with nothing on them stay at rest; a
// piece whose primitives are exactly last frame's is not rewritten. Measure steps (cloth recording) skip it.
// QR12 (SPEC §43.12): with the profile's softFurniture 'editor' (Preview, Solid) the pieces re-deform at most every
// 1/30 s of scene time while playing; paused, scrubbing, Final and renders deform exactly every frame.
import { Box3 } from 'three';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { SoftPrimitive } from '../../rooms/soft/deform.ts';
import { softAmountOf } from '../../rooms/soft/regions.ts';
import { measureSteps } from '../frames/measureSteps.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { deformPiece, pieceWorldBox, softPieces } from './softPieces.ts';
import { bodiesOf, imprintPrimitives, livePrimitives } from './softSources.ts';

const box = new Box3();
const prims: SoftPrimitive[] = [];

/** QR12: editor deformations per second of scene time while playing (softFurniture 'editor'). */
export const EDITOR_SOFT_HZ = 30;
/** The scene-time slot of the last editor deformation while playing (NaN = exact mode or paused). */
let lastSlot = Number.NaN;

/** Deforms every soft piece for the current frame (also called by tools that step the scene). */
export function updateSoftFurniture(): void {
  const pieces = softPieces();
  if (pieces.size === 0) return;
  const scene = sceneAtPlayhead();
  const raw = docs.store.getState().doc;
  const t = playback.get().time;
  const bodies = bodiesOf(scene, characterRuntimes.entries());
  for (const piece of pieces.values()) {
    const prop = scene.entities[piece.id];
    const amount = prop?.kind === 'prop' && prop.visible ? softAmountOf(prop) : 0;
    prims.length = 0;
    if (amount > 0) {
      pieceWorldBox(piece, box).expandByScalar(0.05);
      livePrimitives(box, bodies, prims);
      imprintPrimitives(piece, raw, t, amount, prims);
    }
    deformPiece(piece, prims, amount);
  }
}

export function SoftFurnitureDriver() {
  useTimedFrame('soft furniture', (state) => {
    if (measureSteps.active) return;
    const { time, playing } = playback.get();
    if (playing && state.frameloop !== 'never' && currentQualitySettings().softFurniture === 'editor') {
      const slot = Math.floor(time * EDITOR_SOFT_HZ);
      if (slot === lastSlot) return;
      lastSlot = slot;
    } else lastSlot = Number.NaN;
    updateSoftFurniture();
  }, 0.842);
  return null;
}
