// Places every attached character each frame (SPEC §33.1, §29.3): bottom to top, so a character resting on another
// one resolves against bones that are already placed. Runs after the character views have posed their skeletons
// (they use priority -1). Also publishes the viewport camera for the attach/detach actions. B14: resolves the scene at
// the playhead, so attachment step keys and placement keys apply. BL2: characters in a bed action are then adapted to
// the bed (pelvis on the mattress, head on the pillow, feet planted) before anything stacked on them resolves.
// QR1: then the Fit layer (viewport/fit/applyFit.ts). CLIP1: then the Contact fix layer at the playhead (free-standing characters first, as they are under any stack).
// S3: each level sways around its anchor and join / leave events hop (viewport/stackMotion.ts) before the levels above.
// ANQ3: last, a fall, faint or S4 collapse in progress puts its baked ragdoll frame on the body (physical/ragdollDriver.ts).
// QR2: free characters' feet follow their foot plan and the ground, "stand on" feet the surface (feet/applyFeet.ts),
// then resting hands find their targets (hands/applyHands.ts), before the Contact fix.
// QR3: an automatic transition's root blend (sitting down from the spot it stood on, standing up toward the spot it
// will stand on) right after the placement (polish/transitionRoot.ts).
import { Vector3 } from 'three';
import { playback } from '../app/playback.ts';
import { sceneAtPlayhead } from '../app/timelineActions.ts';
import { resolutionOrder } from '../interaction/attachment/model.ts';
import { adaptBedPose } from './bed/bedAdaptation.ts';
import { applyContactFix } from './contacts/applyContactFix.ts';
import { applyFit } from './fit/applyFit.ts';
import { docCharacter, resolvedRoot } from './gizmo/attachmentSpace.ts';
import { rootOf, viewState } from './objects.ts';
import { applyStackSettle } from './stackSettle.ts';
import { applyStackMotion, stackMotionFrame } from './stackMotion.ts';
import { docs } from '../document/store.ts';
import { useTimedFrame } from './perf/useTimedFrame.ts';
import { applyRagdollFor } from './physical/ragdollDriver.ts';
import { applyFeet } from './feet/applyFeet.ts';
import { applyHands } from './hands/applyHands.ts';
import { applyTransitionRoot } from './polish/transitionRoot.ts';
import { characterRuntimes } from './views/characterRuntimes.ts';

const scale = new Vector3();

export function AttachmentSync() {
  useTimedFrame('attachments', (state) => {
    viewState.camera = state.camera;
    // B14: attachments and placement at the playhead (step keys and placement keys).
    const doc = sceneAtPlayhead();
    const t = playback.get().time;
    const motion = stackMotionFrame(docs.store.getState().doc, doc, t);
    const raw = docs.store.getState().doc;
    for (const [id, entity] of Object.entries(doc.entities)) {
      if (entity.kind !== 'character' || entity.attachment) continue;
      applyFeet(id, raw, doc, t);
      applyHands(id, raw, doc, t);
      applyContactFix(id, t);
      // ANQ3: falls and faints settle on whatever is below (ragdoll-lite), after everything else posed the body.
      applyRagdollFor(id, raw, doc, t);
    }
    for (const id of resolutionOrder(doc)) {
      const entity = docCharacter(doc, id);
      const group = rootOf(id);
      if (!entity || !group) continue;
      const root = resolvedRoot(entity);
      if (!root) continue;
      root.decompose(group.position, group.quaternion, scale);
      const runtime = characterRuntimes.get(id);
      applyTransitionRoot(id, raw, t, group, runtime && runtime.height > 0 ? runtime.height / 1.7 : 1);
      // S3: stack sway around the anchor and the join / leave hop.
      applyStackMotion(motion, entity, group);
      // S2: a re-snapped stack level eases into its new place over 0.3 s.
      applyStackSettle(id, group);
      group.scale.set(1, 1, 1);
      group.updateMatrixWorld(true);
      adaptBedPose(id, doc, t);
      // QR1: legs, back and arms fit what the character sits or lies on, before the Contact fix.
      applyFit(id, doc, t);
      applyFeet(id, raw, doc, t);
      applyHands(id, raw, doc, t);
      applyContactFix(id, t);
      applyRagdollFor(id, raw, doc, t);
    }
  });
  return null;
}
