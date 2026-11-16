// The leash in the viewport each frame (SPEC §49.4), right after the gas mask (0.25) and before the particles (0.5):
// the handle goes to its key at the playhead (a hand's fist, a prop point, or free; a dragged handle is left to the
// gizmo), the cuffs go on the wearer's wrists and the link and lead ropes are solved and drawn (leashRuntime.ts).
import { memo, useEffect, useMemo } from 'react';
import { useDocShallow } from '../../app/editorStore.ts';
import type { Id } from '../../document/types.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { LeashRuntime } from '../pranks/leashRuntime.ts';

export function LeashView() {
  const ids = useDocShallow((s) => s.doc.order.filter((id) => {
    const e = s.doc.entities[id];
    return e?.kind === 'prop' && e.prank?.kind === 'leash';
  }));
  return <>{ids.map((id) => <OneLeash key={id} id={id} />)}</>;
}

const OneLeash = memo(function OneLeash({ id }: { id: Id }) {
  const runtime = useMemo(() => new LeashRuntime(id), [id]);
  useEffect(() => () => runtime.dispose(), [runtime]);
  useTimedFrame('pranks', () => runtime.frame(), 0.26);
  return <>{runtime.objects.map((o) => <primitive key={o.uuid} object={o} />)}</>;
});
