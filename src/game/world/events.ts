// What happened in the world, for whoever counts it (lane LA's story, at the merge): a girl fed, a session's end with
// its real situation, position and girls, a girl arriving. The world emits; the story's runtime (ui/logic/runtime.ts)
// listens. Plain functions, no React.
import type { FartGirlId, GirlId, PositionId, SituationId } from '../core/contracts.ts';
import { game } from './store.ts';

export type WorldEvent =
  | { kind: 'fed'; girl: GirlId }
  | {
    kind: 'session'; outcome: 'fainted' | 'survived' | 'done'; situation: SituationId; position: PositionId; girls: readonly FartGirlId[];
    /** Every position it played in (an escalation can switch it). */
    positions: readonly PositionId[];
  }
  | { kind: 'visit'; girl: GirlId };

type Listener = (e: WorldEvent) => void;

const listeners = new Set<Listener>();

/** Listens to the world's events; returns the unsubscribe. */
export function onWorldEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function emitWorld(e: WorldEvent): void {
  // Free play and the tutorial count nothing for the story.
  if (!game.saves()) return;
  for (const fn of [...listeners]) {
    try {
      fn(e);
    } catch (error) {
      console.error('world event listener', e, error);
    }
  }
}
