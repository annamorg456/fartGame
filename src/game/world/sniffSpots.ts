// Where the Sniff cut scene is staged at each activity spot (E2A; docs/GAME_PLAN.md §4.1, the user's "never a fart
// seated"): she always stands (from a seat she has got up to her stand spot), with her back to where he comes from; he
// walks in, kneels behind her and sniffs (scene/sniffStanding.ts). Per spot this picks her facing (at a seat: facing it,
// else the other ways round), how far round her he kneels (`angle`: the studio's kneelAngle) and the cameras' side (the
// studio's openSide) so that his walk in, his knees and his feet are on open floor (the nav grid keeps a body's radius
// off the furniture). The bake (tools/gamePack/animCuts.ts) and the lean free roam (her facing when she farts) both use
// it, so the scene starts where she stands. A spot with no clear way is not staged: nobody farts there in free roam.
// Pure (no React, no runtime).
import type { ActivityId } from '../core/contracts.ts';
import type { NavGrid } from '../core/nav.ts';
import { ACTIVITIES, type ActivitySpot } from '../data/activities.ts';

export interface SpotSniff {
  /** The staging's name in the baked sets (`spot:<spot key>`). */
  name: string;
  activity: ActivityId;
  spot: ActivitySpot;
  /** She got up from a seat (the standing staging at its stand point). */
  stoodUp: boolean;
  /** Her facing (degrees, 0 faces +Z). */
  herYaw: number;
  /** How far round her he kneels (degrees, + toward her right). */
  angle: number;
  /**
   * Got up from a seat: a step to her right (m, negative: her left) from the stand point before she turns (the couch:
   * past the coffee table's end, as the coordinator's couch_up staging), else 0.
   */
  aside: number;
  /** The cameras' side (+1 her right). */
  side: 1 | -1;
  /** Where he starts his walk in. */
  himAt: { x: number; z: number };
}

/** Activities nobody farts at in free roam: the fridge (not staged), asleep. */
const NO_FART = new Set<ActivityId>(['fridge', 'sleep', 'away']);
/** Spots with no room for the cameras: the entrance (W1's staircase stands where they would). */
const NO_STAGE = new Set(['entrance']);
/** First a straight or slightly turned kneel (with a step aside at a seat), then wider angles. */
const NEAR_ANGLES = [0, 30, -30];
const WIDE_ANGLES = [55, -55, 80, -80];
const ASIDES = [0, 0.6, -0.6];
/** Behind her (m): his knees (0.29), his feet, where his walk ends (0.7), a step more. */
const BEHIND = [0.3, 0.55, 0.7, 1.0];
/** Where his walk in starts (m behind her). */
const START = 1.9;

const DEG = Math.PI / 180;
const norm = (deg: number): number => ((((deg + 180) % 360) + 360) % 360) - 180;
const back = (yaw: number): { x: number; z: number } => ({ x: -Math.sin(yaw * DEG), z: -Math.cos(yaw * DEG) });
const right = (yaw: number): { x: number; z: number } => ({ x: -Math.cos(yaw * DEG), z: Math.sin(yaw * DEG) });

export const sniffName = (spot: ActivitySpot): string => `spot:${spot.key}`;

/** The straight way from a to b is open floor (every 10 cm). */
function clearLine(nav: NavGrid, a: { x: number; z: number }, b: { x: number; z: number }): boolean {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / 0.1));
  for (let i = 0; i <= n; i++) if (!nav.walkable(a.x + ((b.x - a.x) * i) / n, a.z + ((b.z - a.z) * i) / n)) return false;
  return true;
}

/** The cameras' side: the side of her whose floor two metres off (a little behind) is open. */
function openSide(nav: NavGrid, x: number, z: number, yaw: number): 1 | -1 {
  const r = right(yaw);
  const b = back(yaw);
  const score = (side: 1 | -1): number => {
    let n = 0;
    for (const k of [0.6, 1, 1.4]) if (nav.walkable(x + r.x * side * 2 * k + b.x * 0.9, z + r.z * side * 2 * k + b.z * 0.9)) n++;
    return n;
  };
  return score(-1) > score(1) ? -1 : 1;
}

/** The staging at a spot, or null when no facing and angle leave him a clear way in. */
export function planSpotSniff(activity: ActivityId, spot: ActivitySpot, nav: NavGrid): SpotSniff | null {
  if (NO_FART.has(activity) || NO_STAGE.has(spot.key)) return null;
  const [x, , z] = spot.stand.at;
  const stoodUp = !!spot.seat;
  const facings = stoodUp ? [spot.stand.yaw + 180, spot.stand.yaw, spot.stand.yaw + 90, spot.stand.yaw - 90] : [spot.stand.yaw];
  const tries: Array<{ herYaw: number; angle: number; aside: number }> = [];
  for (const herYaw of facings) for (const aside of stoodUp ? ASIDES : [0]) for (const angle of NEAR_ANGLES) tries.push({ herYaw, angle, aside });
  for (const herYaw of facings) for (const angle of WIDE_ANGLES) tries.push({ herYaw, angle, aside: 0 });
  for (const { herYaw, angle, aside } of tries) {
    const r = right(herYaw);
    const hx = x + r.x * aside;
    const hz = z + r.z * aside;
    // Her step aside is on open floor too.
    if (aside && !clearLine(nav, { x: x + r.x * Math.sign(aside) * 0.2, z: z + r.z * Math.sign(aside) * 0.2 }, { x: hx, z: hz })) continue;
    const yaw = herYaw - angle;
    const b = back(yaw);
    if (!BEHIND.every((d) => nav.walkable(hx + b.x * d, hz + b.z * d))) continue;
    const approach = { x: hx + b.x * 0.7, z: hz + b.z * 0.7 };
    let start = { x: hx + b.x * START, z: hz + b.z * START };
    if (!nav.walkable(start.x, start.z) || !clearLine(nav, start, approach)) {
      // A shorter walk in (he starts a metre behind her).
      start = { x: hx + b.x * 1.2, z: hz + b.z * 1.2 };
      if (!nav.walkable(start.x, start.z) || !clearLine(nav, start, approach)) continue;
    }
    return {
      name: sniffName(spot), activity, spot, stoodUp, herYaw: norm(herYaw), angle, aside, side: openSide(nav, hx, hz, yaw),
      himAt: { x: Math.round(start.x * 1000) / 1000, z: Math.round(start.z * 1000) / 1000 },
    };
  }
  return null;
}

/** Every staged spot (one staging per spot key; the couch seats serve TV, phone and reading alike). */
export function spotSniffs(nav: NavGrid): SpotSniff[] {
  const seen = new Set<string>();
  const out: SpotSniff[] = [];
  for (const [activity, def] of Object.entries(ACTIVITIES) as Array<[ActivityId, (typeof ACTIVITIES)[ActivityId]]>) {
    for (const spot of def.spots) {
      if (seen.has(spot.key)) continue;
      const plan = planSpotSniff(activity, spot, nav);
      if (!plan) continue;
      seen.add(spot.key);
      out.push(plan);
    }
  }
  return out;
}
