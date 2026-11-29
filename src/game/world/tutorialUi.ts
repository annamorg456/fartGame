// The guided tutorial's screen state, shared between the lean runtime (engine/tutorial.ts writes it) and the screens
// (ui/TutorialCoach.tsx reads it): the coach card of the beat being played, where its world target is on screen, the end
// card, the "Play the tutorial first?" question; and the runtime's actions behind the buttons (Next, Skip, Start your
// game, Back to the title). Plain zustand state and functions, no React.
import { create } from 'zustand';
import type { TutorialTarget } from '../core/tutorialSteps.ts';

export interface CoachView {
  beat: string;
  step: number;
  of: number;
  title: string;
  text: string;
  keys: readonly string[];
  target: TutorialTarget;
  /** An info beat (Next moves on). */
  next: boolean;
  /** 0 to 1, or null when the beat has no progress bar. */
  progress: number | null;
}

/** A world target on screen (CSS px of the window): `visible` false when it is behind the camera or off screen. */
export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

export interface TutorialCard {
  kind: 'done' | 'skipped';
  /** The saved game a new game would replace ("Theo, day 3"), or null. */
  replaces: string | null;
  /** The new game's settings in words ("Average, Dressed"). */
  choice: string;
}

interface TutorialUi {
  /** The tutorial is running (its world is up). */
  active: boolean;
  coach: CoachView | null;
  point: ScreenPoint | null;
  card: TutorialCard | null;
  /** The "Play the tutorial first?" question over the title. */
  asking: boolean;
  /** The creator was opened for the tutorial (its Start reads "Start the tutorial"). */
  forTutorial: boolean;
}

export const useTutorialUi = create<TutorialUi>()(() => ({ active: false, coach: null, point: null, card: null, asking: false, forTutorial: false }));

export interface TutorialActions {
  next(): void;
  skip(): void;
  /** Back to the tutorial from the Skip card. */
  resume(): void;
  startGame(): void;
  toTitle(): void;
}

let actions: TutorialActions | null = null;

/** Set by the running tutorial; null when none runs. */
export function setTutorialActions(a: TutorialActions | null): void {
  actions = a;
}

export const tutorialActions: TutorialActions = {
  next: () => actions?.next(),
  skip: () => actions?.skip(),
  resume: () => actions?.resume(),
  startGame: () => actions?.startGame(),
  toTitle: () => actions?.toTitle(),
};

/**
 * Whether New game with no saved game asks "Play the tutorial first?": always for players; scripted browsers (the
 * smoke checks, the perf gate) only with `?tutorialAsk`, so the scripts that click New game go straight to the creator.
 */
export function asksTutorial(): boolean {
  if (typeof navigator === 'undefined' || !navigator.webdriver) return true;
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('tutorialAsk');
}
