// PERF1 (SPEC §45.1): useFrame with the callback's CPU time counted under a system name (cpuScopes.ts); several
// instances of one view share a name. A pass-through while the perf probe is off.
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { cpuScopes } from './cpuScopes.ts';

export function useTimedFrame(name: string, callback: RenderCallback, priority?: number): void {
  useFrame((state, delta, frame) => {
    if (!cpuScopes.enabled) return callback(state, delta, frame);
    const start = performance.now();
    try {
      callback(state, delta, frame);
    } finally {
      cpuScopes.add(name, performance.now() - start);
    }
  }, priority);
}
