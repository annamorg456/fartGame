// A session position on the lean runtime (docs/work/W3-seated.md "a registry of positions"): its baked beat library
// (game-pack anims, one set per his body: `<set>-<body>`) and what it changes in the baked house while it plays. The
// set's setup meta says the rest (where free roam picks up, her activity, the Bare coverage). Pure data.
import type { PositionId } from '../../core/contracts.ts';

export interface LeanPosition {
  id: PositionId;
  /** The baked set's name before his body. */
  set: string;
  /** What it is called (logs, notes). */
  label: string;
  /** Pieces of the baked house (by material) hidden while it plays, and those whose baked light is lifted meanwhile. */
  hide?: readonly string[];
  lift?: readonly string[];
}
