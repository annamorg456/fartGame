// The per-frame inputs a character view hands its runtime from the document at the playhead (CharacterView's frame
// loop, before the pose update): skin, soft tissue, breathing, hair and clothing motion (keyframeable), the S3
// struggle, the head-box yaw limit (follow-up #44), Physicality, matched walks and hand frames. No React.
import { BOXED_HEAD_YAW } from '../../animation/life/rig.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { seedFromId } from '../../character/head/blink.ts';
import { DEFAULT_CLOTH_MOTION } from '../../character/outfit/clothMotionAmount.ts';
import { DEFAULT_HAIR_MOTION } from '../../character/hair/styleMotion.ts';
import { skinParams } from '../../character/materials/skinDetail.ts';
import { makeupParams } from '../../character/materials/makeup.ts';
import { DEFAULT_BREATHING } from '../../character/softTissue/breathing.ts';
import { DEFAULT_SOFT_AMOUNT } from '../../character/softTissue/secondaryMotion.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { struggleAt } from '../../stacking/struggle.ts';
import { walkTimesFor } from '../feet/feetPlan.ts';
import { handFrameOf } from '../hands/handFrame.ts';
import { enclosureAt } from '../life/place.ts';
import { physicalFrame } from '../physical/physicalFrames.ts';

/** Sets the runtime's playhead inputs: `scene` = the document at the playhead, `raw` = the stored one, `t` = its time. */
export function applyPlayheadInputs(runtime: CharacterRuntime, id: Id, shown: CharacterEntity, scene: SceneDoc, raw: SceneDoc, t: number): void {
  runtime.setSkin(skinParams(shown.skin));
  // Follow-up #45 (§49.5): makeup at the playhead (amounts keyframeable).
  runtime.setMakeup(makeupParams(shown.makeup));
  // FLESH1: Soft-tissue motion at the playhead (keyframeable).
  runtime.setSoftTissue(shown.softTissue ?? DEFAULT_SOFT_AMOUNT);
  // FLESH2: Breathing at the playhead (keyframeable).
  runtime.setBreathing(shown.breathing ?? DEFAULT_BREATHING);
  // HAIR1: Hair motion at the playhead (keyframeable).
  runtime.setHairMotion(shown.hairMotion ?? DEFAULT_HAIR_MOTION);
  // QR9: Clothing motion at the playhead (keyframeable).
  runtime.setClothMotion(shown.clothMotion ?? DEFAULT_CLOTH_MOTION);
  // S3: the squished bottom struggles (arms and head) with 3+ on top.
  runtime.setStruggle(struggleAt(scene, id, t), seedFromId(id));
  // Follow-up #44: a head inside a head box stays within BOXED_HEAD_YAW of the chest (look targets too).
  runtime.setHeadLimit(enclosureAt(raw, id, t) === 'head' ? BOXED_HEAD_YAW : null);
  // ANQ3: Physicality at the playhead, the impulses that hit this body and its root path.
  runtime.setPhysical(physicalFrame(raw, id, shown, runtime, t));
  // QR2: walk cycles matched to the path speed, grips and hand poses.
  runtime.setWalkTimes(runtime.height > 0 ? walkTimesFor(raw, id, runtime.height / 1.7) : null);
  // Follow-up #45 (§49.3): grips of what the hands hold at t, and the hand prop at the playhead (keyframeable).
  runtime.setHands(handFrameOf(raw, id, t));
  runtime.setHandProp(shown.pose.handProp);
}
