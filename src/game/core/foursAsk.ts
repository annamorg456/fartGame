// Her on all fours in the floor session (W5; docs/work/W5-box-and-closet.md: "also make her go on all fours"): in the
// floor face-sit (the rug or the kitchen floor), one of her questions between beats is "Want me on all fours?". Yes:
// the session goes on with her on all fours over his face (the stink model's all-fours strength, 1.2); no: she stays
// as she is and does not ask again in that session. Asked once a session, after a few farts, while he is not close to
// fainting and no faint is on its way, and only when the place's all-fours library is there. Pure.

/** She asks from this many farts on, and not once his meter is this high (he is close to the edge: no change then). */
export const FOURS_ASK_FROM = 3;
export const FOURS_ASK_BELOW = 85;

export type FoursChoice = 'fours' | 'stay';

/** The answers in the dialog box ('stay' is the "keep going as it is" answer). */
export const FOURS_CHOICES: ReadonlyArray<{ id: FoursChoice; label: string }> = [
  { id: 'fours', label: 'All fours.' },
  { id: 'stay', label: 'Stay like this.' },
];

export interface FoursAskContext {
  /** Farts so far in the session. */
  farts: number;
  /** His stink meter (0 to 100). */
  meter: number;
  /** She already asked in this session. */
  asked: boolean;
  /** The session is the floor face-sit and the place's all-fours library is baked. */
  canSwitch: boolean;
  /** A faint is on its way (the tap-out beat): no question now. */
  fainting: boolean;
}

/** Whether she asks now (checked between beats, after the bare question). */
export function foursAskDue(c: FoursAskContext): boolean {
  return !c.asked && c.canSwitch && !c.fainting && c.farts >= FOURS_ASK_FROM && c.meter < FOURS_ASK_BELOW;
}

/** The line keys (data/lines/positions.ts). */
export const FOURS_ASK_KEY = 'fours_ask';
export const foursReplyKey = (c: FoursChoice): string => (c === 'fours' ? 'fours_yes' : 'fours_no');
