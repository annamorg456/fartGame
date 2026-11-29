// Every lean session position beyond the floor face-sit (W5; W3 and W4 add theirs here, one line each). Pure.
import { closetPosition } from './closet.ts';
import { fartBoxPosition } from './fartBox.ts';
import { floorFoursPosition } from './floorFours.ts';
import type { LeanPosition } from './types.ts';
import type { SessionRequest } from '../../core/contracts.ts';

export const LEAN_POSITIONS: readonly LeanPosition[] = [
  fartBoxPosition,
  closetPosition,
  floorFoursPosition,
];

/** The registered position that plays a request, or null (the floor face-sit's own path). */
export function leanPosition(req: SessionRequest): LeanPosition | null {
  return LEAN_POSITIONS.find((p) => p.plays(req)) ?? null;
}

export type { LeanPosition } from './types.ts';
