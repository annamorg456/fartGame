// The session screen's state (zustand): the bar, the meters, whose turn it is, the faint, the result card. Written by
// the session run (world/sessionRun.ts) a few times a frame at most; read by ui/SessionHud.tsx and ui/ResultCard.tsx.
import { create } from 'zustand';
import { type BarZones, zonesFor } from '../core/bar.ts';
import type { FartGirlId, PositionId, SessionMode } from '../core/contracts.ts';
import type { SessionResult } from '../core/session.ts';
import type { HitZone } from '../core/stink.ts';

export type BarPhase = 'setup' | 'aim' | 'run' | 'playing' | 'ask' | 'break' | 'faint' | 'done';

export interface SessionUi {
  phase: BarPhase;
  cursor: number;
  zones: BarZones;
  /** 1 on the main bar; 2–3 on a run's quick bars. */
  run: number;
  /** 0–1 of the run window left. */
  runLeft: number;
  /** 0–1: the 8 s timing ring since the last fart reached him. */
  ring: number;
  lastHit: HitZone | null;
  meter: number;
  /** The gas of the girl whose turn it is. */
  gas: number;
  farts: number;
  pov: boolean;
  /** POV is off and V refused (no position does this now: Bare has POV too, core/dress.ts). */
  povOff?: boolean;
  /** C stops it (the lean runtime; not in the tutorial). */
  canStop?: boolean;
  passedOut: boolean;
  result: SessionResult | null;
  /** The girl whose turn it is (her name on the gas meter). */
  girl: FartGirlId;
  /** Every girl of the session and her gas. */
  girls: Array<{ id: FartGirlId; gas: number }>;
  /** All the girls on him at once: how many (0: one at a time). */
  together: number;
  position: PositionId;
  /** Seconds left of a break. */
  breakLeft: number;
  /** What the session is for (a rated round, the duel, or the faint). */
  mode: SessionMode;
  /** The duel's rival and his meter. */
  rival: { name: string; meter: number } | null;
  /** A rated round's acts so far and in all. */
  acts: { done: number; total: number } | null;
}

export const useSessionUi = create<SessionUi>()(() => ({
  phase: 'setup', cursor: 0, zones: zonesFor(50), run: 1, runLeft: 0, ring: 0, lastHit: null, meter: 0, gas: 0, farts: 0, pov: false,
  passedOut: false, result: null, girl: 'sophie', girls: [], together: 0, position: 'floor_facesit', breakLeft: 0, mode: 'faint', rival: null, acts: null,
}));
