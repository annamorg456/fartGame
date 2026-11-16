// The base clip request of PoseController.setPose (film fix F45, runner/notes/F45.md). A clip loads asynchronously, and
// a load that lands after another clip was asked for is dropped (`requested` no longer names it). Asking for the clip
// that already plays must drop a pending load too: stepping quickly from clip A to B and back to A (a render's
// pre-roll through a span where B plays, fast scrubbing) otherwise kept `requested` on B, B's late load passed the
// check and replaced A, and the character stayed in B (a lying man left kneeling, his rider turned onto her back).

export interface ClipRequest {
  /** Start loading the wanted clip. */
  load: boolean;
  /** The clip whose load may land and play ('' = none). */
  requested: string;
}

/** What a base clip request does, given the clip that plays (`active`) and the one still loading (`requested`). */
export function requestBaseClip(wanted: string, active: string | undefined, requested: string): ClipRequest {
  if (wanted === active) return { load: false, requested: '' };
  if (wanted === requested) return { load: false, requested };
  return { load: true, requested: wanted };
}
