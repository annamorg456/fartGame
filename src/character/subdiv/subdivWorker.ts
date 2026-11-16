// SMOOTH1: builds subdivision tables off the main thread. Level 1 (and the fitted cage) is posted first, level 2
// right after; the main thread caps a mesh's detail at the highest level that has arrived.
import { type BaseResult, buildBase, buildLevel2, type LevelData, levelBuffers, type SubdivOptions } from './build.ts';
import type { CageInput } from './topology.ts';

export interface SubdivRequest {
  id: number;
  input: CageInput;
  options: SubdivOptions;
}

export type SubdivResponse =
  | { id: number; kind: 'base'; base: BaseResult }
  | { id: number; kind: 'level2'; level: LevelData }
  | { id: number; kind: 'error'; message: string };

self.onmessage = (event: MessageEvent<SubdivRequest>) => {
  const { id, input, options } = event.data;
  try {
    const { base, state } = buildBase(input, options);
    // The level-2 build still reads the level-1 rest positions: send copies of the shared arrays.
    const level1 = { ...base.level1, rest: base.level1.rest.slice() };
    const sent: BaseResult = { ...base, fitted: base.fitted.slice(), level1 };
    const message: SubdivResponse = { id, kind: 'base', base: sent };
    const transfer = [sent.weld.buffer, sent.rep.buffer, sent.fitted.buffer, ...levelBuffers(level1)] as ArrayBuffer[];
    self.postMessage(message, { transfer });
    const level = buildLevel2(state);
    const reply: SubdivResponse = { id, kind: 'level2', level };
    self.postMessage(reply, { transfer: levelBuffers(level) });
  } catch (error: unknown) {
    const reply: SubdivResponse = { id, kind: 'error', message: error instanceof Error ? error.message : String(error) };
    self.postMessage(reply);
  }
};
