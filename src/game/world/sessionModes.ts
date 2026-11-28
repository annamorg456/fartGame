// What a session is for beyond the faint (docs/GAME_PLAN.md §8, §9 chapter 4; the contract's SessionMode): a rated round
// (contest training, the contest, a talent show: every girl does her acts, one press each, no runs, and then the round is
// over and he rates them), a guess (one act: she farts, he sniffs, then he guesses what she ate) and the tolerance duel (two guys side by side on the floor, each girl on her own man: the
// rival's meter climbs with the farts on him and a little of his neighbour's; whoever passes out first loses).
// The faint mode needs none of it. Pure apart from the session's clock it is given.
import type { GuyId, SessionMode, SessionRequest } from '../core/contracts.ts';
import { addFart, FAINT_AT, freshMeter, type MeterState, type PositionId as StinkPosition, tickMeter } from '../core/stink.ts';
import type { ToleranceId } from '../core/types.ts';
import { GUYS } from '../data/guys.ts';

/** Acts per girl in a rated round (core/requests' screens rate two each). */
export const RATE_ACTS_PER_GIRL = 2;
/** Of a fart on the other man, what reaches his neighbour (the board game's share, scene/session.ts stinkShare). */
export const NEIGHBOUR_SHARE = 0.35;
/** The duel ends this long after the rival's tap-out reaches him (his faint plays first). */
const RIVAL_OUT_HOLD = 3.4;

export type DuelResult = 'won' | 'lost' | 'draw';

export interface RivalState {
  id: GuyId;
  name: string;
  meter: MeterState;
  /** Scene time his last fart reaches him (the tap-out), then the duel ends; null while he lasts. */
  outAt: number | null;
}

export class SessionModes {
  readonly mode: SessionMode;
  /** Acts the rated round needs (0 outside a rated round). */
  readonly rateTotal: number;
  acts = 0;
  readonly rival: RivalState | null;

  constructor(req: SessionRequest) {
    this.mode = req.mode ?? 'faint';
    this.rateTotal = this.mode === 'rate' ? req.girls.length * RATE_ACTS_PER_GIRL : this.mode === 'guess' ? 1 : 0;
    const id = this.mode === 'duel' ? (req.guys?.[0] ?? null) : null;
    this.rival = id ? { id, name: GUYS[id].name, meter: freshMeter(0), outAt: null } : null;
  }

  /** The rival's tolerance (his meter's gains). */
  get rivalTolerance(): ToleranceId {
    return this.rival ? GUYS[this.rival.id].tolerance : 'average';
  }

  /** A rated round's or a guess's presses are single acts (no runs: each one is judged on its own). */
  get allowsRun(): boolean {
    return this.mode !== 'rate' && this.mode !== 'guess';
  }

  /** A round with a screen after it (the rating, the guess): no result card. */
  get screenAfter(): boolean {
    return this.mode === 'rate' || this.mode === 'guess';
  }

  /** A bar press became a fart (its first one, not a run's follow-up). */
  noteAct(): void {
    this.acts++;
  }

  /** Every girl has done her acts: the round is over (the rating or the guess comes after). */
  get roundOver(): boolean {
    return this.rateTotal > 0 && this.acts >= this.rateTotal;
  }

  /**
   * A fart lands in the duel: on the rival (`onHim` false: all of it) or on him (a share reaches the rival). Returns the
   * rival's meter after it (null outside a duel or when it was not on the rival). `reachAt`: when the smell reaches him.
   */
  rivalFart(stink: number, position: StinkPosition, onHim: boolean, reachAt: number): number | null {
    const r = this.rival;
    if (!r || r.outAt !== null) return null;
    const gain = onHim ? stink * NEIGHBOUR_SHARE : stink;
    // His own tolerance (the same gain as core/duel.ts guyGain; no clinic training for him).
    r.meter = addFart(r.meter, gain, position, GUYS[r.id].tolerance);
    if (r.meter.meter >= FAINT_AT - 1e-6) r.outAt = reachAt + RIVAL_OUT_HOLD;
    return onHim ? null : r.meter.meter;
  }

  /** Time passes for the rival too (his build-up, his recovery). */
  tick(dt: number): void {
    const r = this.rival;
    if (r && r.outAt === null) r.meter = tickMeter(r.meter, dt);
  }

  /** The rival is out and his tap-out has played: the duel is over. */
  rivalDone(now: number): boolean {
    return this.rival?.outAt != null && now >= this.rival.outAt;
  }

  /** The rival is going down (no new bar). */
  get rivalGoing(): boolean {
    return this.rival?.outAt != null;
  }

  /** The duel's result for a session that ended `outcome` with his meter at `meter`. */
  duelResult(outcome: 'fainted' | 'survived', meter: number): DuelResult | undefined {
    const r = this.rival;
    if (!r) return undefined;
    if (outcome === 'fainted') return r.outAt !== null ? 'draw' : 'lost';
    if (r.outAt !== null) return 'won';
    // Both ran out of gas first: the one with the lower meter lasted better.
    return Math.abs(meter - r.meter.meter) < 3 ? 'draw' : meter < r.meter.meter ? 'won' : 'lost';
  }
}
