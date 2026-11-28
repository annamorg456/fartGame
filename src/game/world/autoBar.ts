// Auto timing for the bar (docs/GAME_PLAN.md §15.5: a setting for players who only want to watch, off by default): one
// press per bar when the cursor is inside the zone it aims for (a natural spread: DEADLY 30 %, STRONG 45 %, normal
// 25 %), after a moment to see the bar, settling for less if the cursor keeps slipping past a narrow zone.
import { type BarZones, cursorAt } from '../core/bar.ts';

type Aim = 'deadly' | 'strong' | 'normal';

export interface BarNow {
  /** 'aim' (the main bar) or 'run' (a run's quick bar). */
  phase: 'aim' | 'run';
  /** Identifies this bar (a new key draws a new aim). */
  key: string;
  /** Seconds since this bar came up. */
  aimT: number;
  period: number;
  zones: BarZones;
}

export class AutoBar {
  private aim: { key: string; zone: Aim } | null = null;

  /** True when the press should come now. */
  press(b: BarNow): boolean {
    if (this.aim?.key !== b.key) {
      const x = Math.random();
      this.aim = { key: b.key, zone: x < 0.3 ? 'deadly' : x < 0.75 ? 'strong' : 'normal' };
    }
    if (b.aimT < (b.phase === 'run' ? 0.15 : 0.35)) return false;
    const aim = this.aim.zone;
    const zone: Aim = b.aimT > 3 ? 'normal' : b.aimT > 1.8 && aim === 'deadly' ? 'strong' : aim;
    return Math.abs(cursorAt(b.aimT, b.period) - 0.5) <= b.zones[zone] * 0.8;
  }
}
