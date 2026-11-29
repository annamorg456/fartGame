// A session's position parts on the lean runtime (W5, docs/work/W5-box-and-closet.md), beside flow.ts's floor face-sit
// path: the registered position's library (engine/positions/: the fart box, the closet, all fours on the floor), its
// props in the scene (sessionProps.ts: the glass box, the closet's pieces), her line as it starts, and the floor
// session's all-fours question (foursQuestion.ts). flow.ts calls these at the session's start, every frame and at its
// end. No React.
import type { FartGirlId, SessionRequest } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { floorPlaceOfRoom } from '../scene/stages/floorPlaces.ts';
import { lineFor } from '../world/talk.ts';
import { say } from './bareQuestion.ts';
import type { ClipSet } from './clips.ts';
import { FoursQuestion } from './foursQuestion.ts';
import type { LeanPosition } from './positions/index.ts';
import { type InsideBox, type PropPlacement, SessionProps } from './sessionProps.ts';
import { type LeanWorld, leanWorld } from './world.ts';

export interface PositionParts {
  lean: LeanPosition | null;
  props: SessionProps | null;
  fours: FoursQuestion | null;
}

const NONE: PositionParts = { lean: null, props: null, fours: null };
let current: PositionParts = NONE;

/** The parts of the session starting now: the position's props in the scene, or (the floor face-sit) her all-fours question. */
export async function positionParts(w: LeanWorld, set: ClipSet, req: SessionRequest, look: HisLook, lean: LeanPosition | null, fours: boolean): Promise<PositionParts> {
  endPositionParts();
  const girl: FartGirlId = req.girls[0] ?? 'sophie';
  if (!lean) {
    current = { lean: null, props: null, fours: !fours ? null : FoursQuestion.forPlace(look, floorPlaceOfRoom(req.room), girl) };
    return current;
  }
  const setup = set.meta['setup/him'];
  // (E2B's positions carry their props as one GLB, loaded by their own `enter`: positions/props.ts.)
  const placements = Array.isArray(setup?.props) ? (setup.props as PropPlacement[]) : [];
  let props: SessionProps | null = null;
  if (placements.length) {
    // Lit by the room the stage is in (its focus: his face).
    const focus = (setup?.focus as [number, number, number] | undefined) ?? placements[0]!.at;
    const room = w.house?.roomAt(focus[0], focus[2], 0);
    props = await SessionProps.load(placements, (setup?.inside as InsideBox | undefined) ?? null, room?.lightMean ?? 0.2);
    w.scene.add(props.group);
  }
  current = { lean, props, fours: null };
  return current;
}

/** Her line in the dialog box as the position's session starts (the box: "Head in.", the closet: "Found you."). */
export function sayStartLine(parts: PositionParts, girl: FartGirlId): void {
  const line = parts.lean?.startLine;
  if (line) say(GIRL_LOOKS[girl].name, lineFor(line.key, girl, line.fallback), 2.6);
}

/** Every session frame, after the scene player posed the lens: the props for where the lens is. */
export function followPositionParts(w: LeanWorld): void {
  current.props?.follow(w.camera);
}

/** The session is over: its props leave the scene, and the haze held in them with them (no box-shaped cloud in the room). */
export function endPositionParts(): void {
  if (current.props) {
    current.props.dispose();
    leanWorld()?.clouds.clear();
  }
  current = NONE;
}
