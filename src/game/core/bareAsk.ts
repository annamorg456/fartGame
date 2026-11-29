// Going bare in a session (docs/GAME_FEEDBACK.md 7; docs/work/W6-session-place-and-bare.md §2): the first time his
// stink meter passes 40 in a session, the girl on him asks whether she keeps her underwear on or takes it off. "Take
// them off": she is Bare for the rest of that session (POV off and V refused, the session's Bare camera coverage; back to
// her outfit after it). Asked once a session; if he says keep them on, once more around 80 (after at least one more
// fart). Never when the session is already Bare (the dress level), with the setting "Ask about going bare" off, when the
// session cannot show her Bare (her Bare outfit or the position's Bare camera coverage not baked, a position under a
// blanket), or while a faint is on its way. Pure.

/** His meter at which she asks the first time, and the second time (after "keep them on"). */
export const BARE_ASK_AT = 40;
export const BARE_ASK_AGAIN_AT = 80;

export type BareChoice = 'keep' | 'off';

/** The answers in the dialog box (ids the smoke check knows: 'keep' is the "keep going as it is" answer). */
export const BARE_CHOICES: ReadonlyArray<{ id: BareChoice; label: string }> = [
  { id: 'keep', label: 'Keep them on' },
  { id: 'off', label: 'Take them off' },
];

export interface BareAskState {
  /** How many times she asked in this session (0 to 2). */
  asked: number;
  /** The fart count when she last asked. */
  askedAtFart: number;
  /** His last answer was "keep them on". */
  kept: boolean;
  /** She is Bare now (the dress level, or she took them off). */
  bare: boolean;
}

/** A session's start: Bare from the start when the dress level is Bare (then she never asks). */
export const freshBareAsk = (bareFromStart: boolean): BareAskState => ({ asked: 0, askedAtFart: 0, kept: false, bare: bareFromStart });

export interface BareAskContext {
  /** His stink meter (0 to 100). */
  meter: number;
  /** Farts so far in the session. */
  farts: number;
  /** The setting "Ask about going bare". */
  enabled: boolean;
  /** The session can show her Bare: her Bare outfit and the position's Bare camera coverage are baked. */
  canBare: boolean;
  /** A faint is on its way (the tap-out beat): no question now. */
  fainting: boolean;
}

export type BareAskDue = 'first' | 'again' | null;

/** Whether she asks now (checked between beats), and which time. */
export function bareAskDue(s: BareAskState, c: BareAskContext): BareAskDue {
  if (s.bare || !c.enabled || !c.canBare || c.fainting) return null;
  if (s.asked === 0 && c.meter >= BARE_ASK_AT) return 'first';
  if (s.asked === 1 && s.kept && c.meter >= BARE_ASK_AGAIN_AT && c.farts > s.askedAtFart) return 'again';
  return null;
}

/** His answer: "off" makes her Bare for the rest of the session; "keep" leaves one more question around 80. */
export function answerBare(s: BareAskState, choice: BareChoice, farts: number): BareAskState {
  return { asked: s.asked + 1, askedAtFart: farts, kept: choice === 'keep', bare: s.bare || choice === 'off' };
}

/** The line pool of the question (data/lines/bare.ts). */
export const bareAskKey = (due: Exclude<BareAskDue, null>): string => (due === 'first' ? 'bare_ask' : 'bare_ask_again');

/** The line pool of her answer to his choice. */
export const bareReplyKey = (choice: BareChoice): string => (choice === 'off' ? 'bare_off' : 'bare_keep');
