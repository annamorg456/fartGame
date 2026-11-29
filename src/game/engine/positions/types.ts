// A session position on the lean runtime (docs/work/W3-seated.md "a registry of positions"): its baked beat library
// (game-pack anims, one set per his body: `<set>-<body>`). The set's setup meta says the rest (where free roam picks up,
// her activity, the baked pieces to hide, the Bare coverage). Pure data.
import type { PositionId } from '../../core/contracts.ts';

export interface LeanPosition {
  id: PositionId;
  /** The baked set's name before his body. */
  set: string;
  /** What it is called (logs, notes). */
  label: string;
}
