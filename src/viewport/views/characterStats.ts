// Live numbers about built characters (measured height, triangles) for the Properties panel and the dev HUD.
// Runtime-derived, never saved.
import { create } from 'zustand';
import type { Id } from '../../document/types.ts';

export interface CharacterStat {
  triangles: number;
  /** Standing height in metres (morphs × height scale). */
  heightM: number;
}

interface StatsState {
  stats: Record<Id, CharacterStat>;
}

export const useCharacterStats = create<StatsState>()(() => ({ stats: {} }));

export const characterStats = {
  set(id: Id, stat: CharacterStat): void {
    const prev = useCharacterStats.getState().stats[id];
    if (prev && prev.triangles === stat.triangles && Math.abs(prev.heightM - stat.heightM) < 1e-4) return;
    useCharacterStats.setState((s) => ({ stats: { ...s.stats, [id]: stat } }));
  },
  remove(id: Id): void {
    if (!(id in useCharacterStats.getState().stats)) return;
    useCharacterStats.setState((s) => {
      const { [id]: _removed, ...rest } = s.stats;
      return { stats: rest };
    });
  },
};
