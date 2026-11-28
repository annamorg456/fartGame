// The request screen on show (GAME_LANES LA 6): which game, its set-up, and the callback with its result. The runner
// (run.ts) opens a screen and awaits it; ui/requests/RequestScreen.tsx shows it.
import { create } from 'zustand';
import type { FartGirlId, GuyId } from '../../core/contracts.ts';
import type { RequestFart } from '../../core/requests/farts.ts';
import type { GuessSetup, Roulette, SniffRound } from '../../core/requests/games.ts';
import type { FoodId, ToleranceId } from '../../core/types.ts';

export type ScreenSetup =
  | { kind: 'rate'; title: string; farts: RequestFart[]; girls: FartGirlId[]; judge?: GuyId }
  | { kind: 'guess'; setup: GuessSetup }
  | { kind: 'sniff'; rounds: SniffRound[] }
  | { kind: 'clinic'; tolerance: ToleranceId; meter: number; training: number }
  | { kind: 'roulette'; roulette: Roulette }
  | { kind: 'hide' }
  | { kind: 'tod' }
  | { kind: 'duel'; rival: GuyId; farts: Array<{ him: RequestFart; rival: RequestFart }>; tolerance: ToleranceId; training: number; meter: number };

export interface RequestResult {
  won: boolean;
  /** 0–100. */
  score: number;
  /** Mood change for the girl (or girls) who asked. */
  mood: number;
  /** His meter after it (when it changed), or points added to it. */
  meter?: number;
  meterAdd?: number;
  /** Clinic training points earned. */
  training?: number;
  /** A food won for the fridge. */
  food?: FoodId | null;
  /** Flags opened (truth or dare's dares). */
  flags?: string[];
  /** Hide and seek: the spot (the closet session follows). */
  spot?: string;
}

export interface OpenScreen {
  setup: ScreenSetup;
  girl: FartGirlId;
  done: (r: RequestResult) => void;
}

export const useRequest = create<{ screen: OpenScreen | null }>()(() => ({ screen: null }));

/** Opens a request screen and resolves with its result when it closes. */
export function showRequestScreen(setup: ScreenSetup, girl: FartGirlId): Promise<RequestResult> {
  return new Promise((resolve) => {
    useRequest.setState({
      screen: {
        setup, girl,
        done: (r) => {
          useRequest.setState({ screen: null });
          resolve(r);
        },
      },
    });
  });
}

export const requestOpen = (): boolean => useRequest.getState().screen !== null;
