// Cloth bake worker (SPEC §44.1, BLQ1): runs a bake (bake.ts) off the main thread and streams the encoded frames
// back in small chunks, plus a full-precision checkpoint every 10 frames. One job at a time: a new job or a cancel
// stops the running one at its next chunk (it yields between chunks so messages get through).
import { CHECKPOINT_EVERY, type Checkpoint, ClothBaker } from './bake.ts';
import { BOUNDS_FLOATS, encodeFrame, PARTICLE_U16 } from './cache.ts';
import type { BakeInputs, BakeStatic } from './inputs.ts';

export type BakeRequest =
  | { kind: 'bake'; id: number; statics: BakeStatic; inputs: BakeInputs; checkpoint: Checkpoint | null }
  | { kind: 'cancel'; id: number };

export type BakeResponse =
  | { kind: 'frames'; id: number; start: number; count: number; data: Uint16Array; bounds: Float32Array; total: number }
  | { kind: 'checkpoint'; id: number; checkpoint: Checkpoint }
  | { kind: 'done'; id: number; ms: number }
  | { kind: 'error'; id: number; message: string };

/** Frames per posted chunk, and the longest stretch of work between two yields (ms). */
const CHUNK = 6;
const SLICE_MS = 40;

let active = 0;

const post = (message: BakeResponse, transfer: ArrayBuffer[] = []): void => {
  self.postMessage(message, { transfer });
};

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function run(id: number, statics: BakeStatic, inputs: BakeInputs, checkpoint: Checkpoint | null): Promise<void> {
  const started = performance.now();
  const baker = new ClothBaker(statics, inputs);
  const per = baker.n * PARTICLE_U16;
  let data = new Uint16Array(CHUNK * per);
  let bounds = new Float32Array(CHUNK * BOUNDS_FLOATS);
  let start = -1;
  let count = 0;
  const flush = (): void => {
    if (count === 0) return;
    post({ kind: 'frames', id, start, count, data, bounds, total: inputs.frames }, [data.buffer as ArrayBuffer, bounds.buffer as ArrayBuffer]);
    data = new Uint16Array(CHUNK * per);
    bounds = new Float32Array(CHUNK * BOUNDS_FLOATS);
    count = 0;
    start = -1;
  };
  const add = (f: number): void => {
    if (start < 0) start = f;
    encodeFrame(baker.positions, baker.normals, baker.n, data, count * per, bounds, count * BOUNDS_FLOATS);
    count++;
    if (f % CHECKPOINT_EVERY === 0) post({ kind: 'checkpoint', id, checkpoint: baker.checkpoint() });
    if (count === CHUNK) flush();
  };
  baker.begin(checkpoint);
  // A resumed bake already has its checkpoint frame in the cache.
  if (!checkpoint) add(baker.frame);
  let slice = performance.now();
  while (!baker.done()) {
    add(baker.next());
    if (performance.now() - slice > SLICE_MS) {
      flush();
      await pause();
      if (active !== id) return;
      slice = performance.now();
    }
  }
  flush();
  post({ kind: 'done', id, ms: performance.now() - started });
}

self.onmessage = (event: MessageEvent<BakeRequest>) => {
  const request = event.data;
  if (request.kind === 'cancel') {
    if (active === request.id) active = 0;
    return;
  }
  active = request.id;
  run(request.id, request.statics, request.inputs, request.checkpoint).catch((error: unknown) => {
    post({ kind: 'error', id: request.id, message: error instanceof Error ? error.message : String(error) });
  });
};
