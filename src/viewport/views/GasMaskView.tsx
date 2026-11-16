// The gas mask in the viewport each frame (SPEC §23.8, P7), after the characters are posed (−1), attached (0) and the
// prank props placed (0.2), before the particles draw (0.5):
// - the mask goes on the wearer's face (head bind pose, gasMaskFrames.ts); after the take-off time it moves to the
//   right hand; worn, it hides the wearer's glasses and clothespin;
// - the hose end goes to its target at the playhead (smooth move after a key); a dragged end is left to the gizmo;
// - the hose is solved from the port to the end (hose.ts: sag, kept length, resting on bodies and furniture) and drawn
//   as a corrugated tube with the travelling gas puffs as bulges;
// - both eye windows fill with swirling gas from the fill level (fill.ts) in the captured farts' colors;
// - the filter canister lets out a faint wisp while there is gas inside; taking the mask off releases the rest as a
//   burst at the face;
// - farts that are not captured by the attached rule are measured here (source within 20 cm of the opening) and the
//   answer recorded (app/gasMaskState.ts).
import { memo, useEffect, useMemo } from 'react';
import { useDocShallow } from '../../app/editorStore.ts';
import type { Id } from '../../document/types.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { MaskRuntime } from '../pranks/maskRuntime.ts';

export function GasMaskView() {
  const ids = useDocShallow((s) => s.doc.order.filter((id) => {
    const e = s.doc.entities[id];
    return e?.kind === 'prop' && e.prank?.kind === 'gasmask';
  }));
  return <>{ids.map((id) => <MaskView key={id} id={id} />)}</>;
}

const MaskView = memo(function MaskView({ id }: { id: Id }) {
  const runtime = useMemo(() => new MaskRuntime(id), [id]);
  useEffect(() => () => runtime.dispose(), [runtime]);
  useTimedFrame('pranks', () => runtime.frame(), 0.25);
  return <>{runtime.objects.map((o) => <primitive key={o.uuid} object={o} />)}</>;
});
