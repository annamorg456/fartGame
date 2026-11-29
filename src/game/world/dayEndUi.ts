// The day card's state (world/dayEnd.ts sets it; the HUD shows it): a banner per time of day, the dark of sleep. Split
// from dayEnd.ts so the screens read it without the studio runtime (E1). No React.
import { create } from 'zustand';

export interface DayCard {
  title: string;
  sub?: string;
  /** A full-screen fade to dark (sleep) instead of a banner. */
  dark: boolean;
}

export const useDayEnd = create<{ card: DayCard | null; sleeping: boolean }>()(() => ({ card: null, sleeping: false }));
