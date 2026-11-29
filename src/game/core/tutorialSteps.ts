// The guided tutorial (docs/work/W2-tutorial.md; the user, 2026-11-29: "create the tutorials, so it points of what to
// press, and after that it resets and creates the new world"): nine steps, played one beat at a time. Each beat shows
// the keys to press and what it is about (a HUD part by its test id, or a place in the house), and waits until the
// player has done it: `done` reads the tutorial's counters (kept by the runtime, cumulative since the tutorial started)
// against their values when the beat began. Info beats move on with Next. Pure (no React, no three).

/** What a beat points at: nothing, a part of the screen (its data-testid), or a place in the house. */
export type TutorialTarget =
  | { kind: 'none' }
  | { kind: 'hud'; id: string }
  | { kind: 'world'; id: 'marker' | 'fridge' | 'sophie'; label: string };

/** The world as the tutorial reads it (the runtime fills it every frame). Counts and seconds only ever grow. */
export interface TutorialCounters {
  /** The game's phase ('roam', 'cutscene', 'session', 'result'). */
  phase: string;
  /** Mouse look so far: the camera's yaw and pitch changes added up (radians). */
  looked: number;
  /** He stands at the floor marker. */
  atMarker: boolean;
  /** Seconds he walked sneaking (Shift held). */
  sneaked: number;
  camMode: 'third' | 'pov';
  /** Times the camera went to his eyes. */
  povs: number;
  /** The fridge's E prompt is up, the fridge is open, he carries a food, foods given so far. */
  nearFridge: boolean;
  fridgeOpen: boolean;
  carrying: boolean;
  fed: number;
  /** An E prompt for Sophie is up (give or talk). */
  nearSophie: boolean;
  /** A dialog is open. */
  dialog: boolean;
  /** Talks opened with her, and her farts at the end of a talk (the storm). */
  talks: number;
  storms: number;
  /** The Sniff prompt is up. */
  sniffPrompt: boolean;
  /** Sniff cut scenes started. */
  cutscenes: number;
  /** "Want more?" is asked now. */
  wantMore: boolean;
  /** Sessions started; the session's bar phase, farts, quick second bars shown; he passed out. */
  sessions: number;
  barPhase: string | null;
  farts: number;
  runBars: number;
  passedOut: boolean;
  /** The session ended with him passed out (false: she ran out of gas). */
  fainted: boolean;
  /** Seconds the clock ran fast (T held). */
  fastSeconds: number;
  /** Times the Esc menu opened, and whether it is open now. */
  menus: number;
  menuOpen: boolean;
  /** Next pressed (the info beats). */
  acks: number;
}

export type BeatId =
  | 'look' | 'walk' | 'sneak' | 'pov' | 'third' | 'to_fridge' | 'open_fridge' | 'pick_food' | 'to_sophie' | 'give' | 'gas_bar'
  | 'talk' | 'answer' | 'sniff' | 'watch' | 'want_more' | 'bar' | 'run' | 'meter' | 'result' | 'fast' | 'wait' | 'menu' | 'freeplay';

export interface TutorialBeat {
  id: BeatId;
  /** 1 to TUTORIAL_STEPS. */
  step: number;
  /** The key caps ('+', '/' and 'or' are drawn as words between them). */
  keys: readonly string[];
  text: string | ((c: TutorialCounters) => string);
  target: TutorialTarget;
  /** An info beat: Next (or Enter) moves on. */
  next?: boolean;
  /** How far along (0 to 1), for a bar under the text. */
  progress?: (c: TutorialCounters, at: TutorialCounters) => number;
  done: (c: TutorialCounters, at: TutorialCounters) => boolean;
}

export const TUTORIAL_STEPS = 9;

/** The steps' titles (1 to 9). */
export const STEP_TITLES: readonly string[] = [
  'Look around', 'Walk', 'His eyes', 'The fridge', 'Feed her', 'Talk', 'Sniff', 'The session', 'Last tips',
];

/** Mouse look the first step asks for (radians, yaw and pitch added up). */
export const LOOK_NEEDED = 1.4;
/** Seconds of sneaking the second step asks for. */
export const SNEAK_NEEDED = 1.5;
/** Seconds of fast-forward (T held) the last step asks for. */
export const FAST_NEEDED = 1.2;
/** Farts after which the run beat moves on even without a quick second bar (it never stalls on aim). */
export const RUN_GIVE_UP = 4;

const acked = (c: TutorialCounters, at: TutorialCounters): boolean => c.acks > at.acks;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const SOPHIE: TutorialTarget = { kind: 'world', id: 'sophie', label: 'Sophie' };

export const BEATS: readonly TutorialBeat[] = [
  {
    id: 'look', step: 1, keys: ['Click', '+', 'Mouse'], target: { kind: 'none' },
    text: 'Click the view, then move the mouse to look around.',
    progress: (c, at) => clamp01((c.looked - at.looked) / LOOK_NEEDED),
    done: (c, at) => c.looked - at.looked >= LOOK_NEEDED,
  },
  {
    id: 'walk', step: 2, keys: ['W', 'A', 'S', 'D'], target: { kind: 'world', id: 'marker', label: 'Here' },
    text: 'Walk to the glowing marker on the floor. W goes where the camera looks.',
    done: (c) => c.atMarker,
  },
  {
    id: 'sneak', step: 2, keys: ['Shift', '+', 'W'], target: { kind: 'none' },
    text: 'Hold Shift while you walk to sneak: slow, quiet steps.',
    progress: (c, at) => clamp01((c.sneaked - at.sneaked) / SNEAK_NEEDED),
    done: (c, at) => c.sneaked - at.sneaked >= SNEAK_NEEDED,
  },
  {
    id: 'pov', step: 3, keys: ['V'], target: { kind: 'none' },
    text: 'Press V to see through his eyes.',
    done: (c) => c.camMode === 'pov',
  },
  {
    id: 'third', step: 3, keys: ['V'], target: { kind: 'none' },
    text: 'V again: the camera goes back behind him.',
    done: (c) => c.camMode === 'third' && c.povs > 0,
  },
  {
    id: 'to_fridge', step: 4, keys: ['W', 'A', 'S', 'D'], target: { kind: 'world', id: 'fridge', label: 'Fridge' },
    text: 'Sophie is hungry. Walk to the fridge in the kitchen.',
    done: (c) => c.nearFridge || c.fridgeOpen || c.carrying,
  },
  {
    id: 'open_fridge', step: 4, keys: ['E'], target: { kind: 'hud', id: 'use-prompt' },
    text: (c) => (c.nearFridge ? 'Press E to open the fridge.' : 'Back to the fridge, then E to open it.'),
    done: (c) => c.fridgeOpen || c.carrying,
  },
  {
    id: 'pick_food', step: 4, keys: ['1', '2', '3', 'or', 'Click'], target: { kind: 'hud', id: 'fridge' },
    text: (c) => (c.fridgeOpen ? 'Pick a food: a number key or a click. ♥ marks her favourites.' : 'Open the fridge again (E) and pick a food.'),
    done: (c) => c.carrying || c.fed > 0,
  },
  {
    id: 'to_sophie', step: 5, keys: ['W', 'A', 'S', 'D'], target: SOPHIE,
    text: 'Bring it to Sophie on the couch.',
    done: (c) => (c.nearSophie && c.carrying) || c.fed > 0,
  },
  {
    id: 'give', step: 5, keys: ['E'], target: { kind: 'hud', id: 'use-prompt' },
    text: (c) => (c.nearSophie ? 'Press E to give it to her.' : 'Closer to her, then E to give it.'),
    done: (c) => c.fed > 0,
  },
  {
    id: 'gas_bar', step: 5, keys: [], target: { kind: 'hud', id: 'hud-gas' }, next: true,
    text: 'Her gas bar: the food turns into gas. In the game it takes a while (beans 3 hours); here it is quick.',
    done: acked,
  },
  {
    id: 'talk', step: 6, keys: ['E'], target: SOPHIE,
    text: (c) => (c.talks > 0 ? 'Talk to her again: E next to her.' : 'She is loaded now. Press E next to her to talk.'),
    done: (c) => c.dialog || c.storms > 0 || c.sniffPrompt,
  },
  {
    id: 'answer', step: 6, keys: ['1', '2', '3', 'or', 'Click'], target: { kind: 'hud', id: 'dialog' },
    text: (c) => (c.dialog ? 'Answer with 1 to 3 (or a click). Keep talking: she has a storm coming.' : 'Talk to her again: E next to her.'),
    done: (c) => c.storms > 0 || c.sniffPrompt || c.cutscenes > 0,
  },
  {
    id: 'sniff', step: 7, keys: ['F', 'or', 'Click'], target: { kind: 'hud', id: 'sniff-button' },
    text: 'She got up and let one go. Press F (or the SNIFF button) to go and sniff.',
    done: (c) => c.cutscenes > 0,
  },
  {
    id: 'watch', step: 7, keys: [], target: { kind: 'none' },
    text: 'He goes over and sniffs: the sniff first, then his reaction. She smirks.',
    // Over when the cut scene is (or when "want more?" comes up at its end).
    done: (c) => c.cutscenes > 0 && (c.phase !== 'cutscene' || c.wantMore),
  },
  {
    id: 'want_more', step: 8, keys: ['1', 'or', 'Click'], target: { kind: 'hud', id: 'dialog' },
    text: 'She wants more. Say yes: a session starts.',
    done: (c) => c.sessions > 0,
  },
  {
    id: 'bar', step: 8, keys: ['Space'], target: { kind: 'hud', id: 'fart-bar' },
    text: 'You are her now. The cursor sweeps the bar: press Space to stop it. The middle is DEADLY; her gas makes it wider.',
    done: (c) => c.farts > 0 || c.passedOut,
  },
  {
    id: 'run', step: 8, keys: ['Space'], target: { kind: 'hud', id: 'fart-bar' },
    text: (c) => (c.barPhase === 'run' ? 'A quick second bar! Space again, fast: STRONG and DEADLY start a run of 2 or 3.'
      : 'Aim for the middle: a STRONG or DEADLY hit opens a quick second bar.'),
    done: (c) => (c.runBars > 0 && c.barPhase !== 'run') || c.farts >= RUN_GIVE_UP || c.passedOut || c.phase === 'result',
  },
  {
    id: 'meter', step: 8, keys: ['Space'], target: { kind: 'hud', id: 'session-meter' },
    text: 'His stink meter fills with every fart. At 100 he passes out. Keep going!',
    done: (c) => c.passedOut || c.phase === 'result',
  },
  {
    id: 'result', step: 8, keys: ['Enter'], target: { kind: 'hud', id: 'result-card' },
    text: (c) => (c.fainted || c.phase !== 'result'
      ? 'He passed out. The result card: the farts, the deadly ones, the longest run, his time. Continue with Enter.'
      : 'She ran out of gas before he passed out: in the game, feed her more. Continue with Enter.'),
    done: (c) => c.sessions > 0 && c.phase === 'roam',
  },
  {
    id: 'fast', step: 9, keys: ['T'], target: { kind: 'hud', id: 'hud-clock' },
    text: 'Hold T to fast-forward the clock: food digests, the day goes on.',
    progress: (c, at) => clamp01((c.fastSeconds - at.fastSeconds) / FAST_NEEDED),
    done: (c, at) => c.fastSeconds - at.fastSeconds >= FAST_NEEDED,
  },
  {
    id: 'wait', step: 9, keys: [], target: { kind: 'hud', id: 'wait-gas' }, next: true,
    text: 'No gas yet? "Wait for gas" skips ahead until she has some (or tells you to feed her).',
    done: acked,
  },
  {
    id: 'menu', step: 9, keys: ['Esc'], target: { kind: 'none' }, next: true,
    text: 'Esc opens the menu: settings, the keys, save and quit. Try it (Resume or Esc closes it).',
    done: (c, at) => (c.menus > at.menus && !c.menuOpen) || acked(c, at),
  },
  {
    id: 'freeplay', step: 9, keys: [], target: { kind: 'none' }, next: true,
    text: 'On the title, Free play starts any scenario at once (nothing is saved). That\'s the tutorial!',
    done: acked,
  },
];

export interface TutorialState {
  /** The beat being played (BEATS.length: finished). */
  index: number;
  /** The counters when it began. */
  at: TutorialCounters;
}

export const startState = (c: TutorialCounters): TutorialState => ({ index: 0, at: c });

export const beatOf = (s: TutorialState): TutorialBeat | null => BEATS[s.index] ?? null;

export const finished = (s: TutorialState): boolean => s.index >= BEATS.length;

/** One tick: the next beat when the current one is done (at most one beat a tick), else the same state. */
export function stepState(s: TutorialState, c: TutorialCounters): TutorialState {
  const beat = beatOf(s);
  if (!beat || !beat.done(c, s.at)) return s;
  return { index: s.index + 1, at: c };
}

/** The beat's text now. */
export function beatText(beat: TutorialBeat, c: TutorialCounters): string {
  return typeof beat.text === 'function' ? beat.text(c) : beat.text;
}

/** Counters at the start of a tutorial (nothing done yet). */
export function zeroCounters(): TutorialCounters {
  return {
    phase: 'roam', looked: 0, atMarker: false, sneaked: 0, camMode: 'third', povs: 0, nearFridge: false, fridgeOpen: false, carrying: false,
    fed: 0, nearSophie: false, dialog: false, talks: 0, storms: 0, sniffPrompt: false, cutscenes: 0, wantMore: false, sessions: 0,
    barPhase: null, farts: 0, runBars: 0, passedOut: false, fainted: false, fastSeconds: 0, menus: 0, menuOpen: false, acks: 0,
  };
}
