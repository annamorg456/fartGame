// Main-thread side of the cloth bake (SPEC §44.1, BLQ1): posts a job to the bake worker (bakeWorker.ts) and hands the
// streamed frames and checkpoints to the caller. Without workers (tests, old browsers) the same bake runs on the main
// thread in ~8 ms slices. One job at a time: starting a job cancels the running one.
import { CHECKPOINT_EVERY, type Checkpoint, ClothBaker } from './bake.ts';
import { BOUNDS_FLOATS, encodeFrame, PARTICLE_U16 } from './cache.ts';
import type { BakeInputs, BakeStatic } from './inputs.ts';
import type { BakeRequest, BakeResponse } from './bakeWorker.ts';

export interface BakeHandlers {
  /** Encoded frames start … start + count − 1; `total` = the bake's frame count. */
  frames(start: number, count: number, data: Uint16Array, bounds: Float32Array, total: number): void;
  checkpoint(c: Checkpoint): void;
  done(ms: number): void;
  error(message: string): void;
}

export interface BakeJob {
  cancel(): void;
}

let worker: Worker | null | undefined;
let nextId = 1;
const jobs = new Map<number, BakeHandlers>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === 'undefined' ? null : new Worker(new URL('./bakeWorker.ts', import.meta.url), { type: 'module', name: 'cloth-bake' });
    worker?.addEventListener('message', (event: MessageEvent<BakeResponse>) => {
      const reply = event.data;
      const job = jobs.get(reply.id);
      if (!job) return;
      if (reply.kind === 'frames') job.frames(reply.start, reply.count, reply.data, reply.bounds, reply.total);
      else if (reply.kind === 'checkpoint') job.checkpoint(reply.checkpoint);
      else if (reply.kind === 'done') {
        jobs.delete(reply.id);
        job.done(reply.ms);
      } else {
        jobs.delete(reply.id);
        job.error(reply.message);
      }
    });
    worker?.addEventListener('error', (event) => {
      console.warn('Cloth bake worker failed; baking on the main thread', event.message);
      worker = null;
      for (const job of jobs.values()) job.error('worker failed');
      jobs.clear();
    });
  } catch {
    worker = null;
  }
  return worker;
}

/** Starts a bake (from a checkpoint or from frame 0); the running job, if any, is cancelled. */
export function startBake(statics: BakeStatic, inputs: BakeInputs, checkpoint: Checkpoint | null, handlers: BakeHandlers): BakeJob {
  const id = nextId++;
  for (const old of [...jobs.keys()]) cancel(old);
  const w = getWorker();
  if (!w) return mainThreadBake(id, statics, inputs, checkpoint, handlers);
  jobs.set(id, handlers);
  const request: BakeRequest = { kind: 'bake', id, statics, inputs, checkpoint };
  w.postMessage(request);
  return { cancel: () => cancel(id) };
}

function cancel(id: number): void {
  if (!jobs.delete(id)) return;
  const request: BakeRequest = { kind: 'cancel', id };
  worker?.postMessage(request);
}

function mainThreadBake(id: number, statics: BakeStatic, inputs: BakeInputs, checkpoint: Checkpoint | null, handlers: BakeHandlers): BakeJob {
  jobs.set(id, handlers);
  const started = performance.now();
  const baker = new ClothBaker(statics, inputs);
  const per = baker.n * PARTICLE_U16;
  let begun = false;
  const emit = (f: number): void => {
    const data = new Uint16Array(per);
    const bounds = new Float32Array(BOUNDS_FLOATS);
    encodeFrame(baker.positions, baker.normals, baker.n, data, 0, bounds, 0);
    handlers.frames(f, 1, data, bounds, inputs.frames);
    if (f % CHECKPOINT_EVERY === 0) handlers.checkpoint(baker.checkpoint());
  };
  const slice = (): void => {
    if (!jobs.has(id)) return;
    try {
      const end = performance.now() + 8;
      if (!begun) {
        baker.begin(checkpoint);
        begun = true;
        if (!checkpoint) emit(baker.frame);
      }
      while (!baker.done() && performance.now() < end) emit(baker.next());
      if (baker.done()) {
        jobs.delete(id);
        handlers.done(performance.now() - started);
        return;
      }
      setTimeout(slice, 0);
    } catch (error: unknown) {
      jobs.delete(id);
      handlers.error(error instanceof Error ? error.message : String(error));
    }
  };
  setTimeout(slice, 0);
  return { cancel: () => jobs.delete(id) };
}
