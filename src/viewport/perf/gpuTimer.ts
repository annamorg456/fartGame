// GPU time per pass (PERF1, SPEC §45.1) with EXT_disjoint_timer_query_webgl2. Rules of the extension: only one
// TIME_ELAPSED query may be active, so queries never nest; results arrive in order a few frames later; a set
// GPU_DISJOINT flag makes every pending result undefined. So: even frames time the whole frame with one query, odd
// frames time segments (a stack of labels: opening a nested segment ends the parent's query and starts a new one, and
// closing it resumes the parent with a fresh query, so each label gets its exclusive time and the segments add up to
// the frame). Results are polled without blocking, once per frame. Off (zero GL calls) unless started, and never
// inside a render session (the probe does not begin frames there). React-free.
// PERF9 (SPEC §45.9): the adaptive controller needs every frame's GPU time, in production too: the timer runs from
// the viewport's frame timing (AdaptiveQuality.tsx) with whole-frame queries only (one query per frame) unless the
// perf probe asks for segments; every frame's total (whole, or its segments added up) goes to `onFrame` with the
// frame's start time.
import { RollingTable, type TableRow } from './frameStats.ts';

/** The part of WebGL2 the timer uses (a fake in tests). */
export interface TimerGl {
  createQuery(): WebGLQuery | null;
  deleteQuery(query: WebGLQuery | null): void;
  beginQuery(target: number, query: WebGLQuery): void;
  endQuery(target: number): void;
  getQueryParameter(query: WebGLQuery, pname: number): unknown;
  getParameter(pname: number): unknown;
  getExtension(name: string): unknown;
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
}

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface Piece {
  query: WebGLQuery;
  label: string;
}

interface PendingFrame {
  index: number;
  segmented: boolean;
  /** performance.now() when the frame began (PERF9: the controller keys GPU samples by it). */
  startedAt: number;
  pieces: Piece[];
}

/** The label of time outside every named segment (frame callbacks' own draws, clears, the tail of the frame). */
export const OTHER = 'other';
/** Frames kept for the averages. */
const WINDOW = 60;
/** Frames whose results never arrived are dropped after this many frames. */
const MAX_PENDING = 30;

export class GpuTimer {
  private gl: TimerGl | null = null;
  private ext: TimerExt | null = null;
  private pool: WebGLQuery[] = [];
  private pending: PendingFrame[] = [];
  private current: PendingFrame | null = null;
  private active: Piece | null = null;
  private stack: string[] = [];
  private index = 0;
  /** Whole-frame GPU ms (even frames). */
  readonly frames = new RollingTable(WINDOW);
  /** Exclusive GPU ms per segment (odd frames). */
  readonly segments = new RollingTable(WINDOW);
  /** Frames between issuing a query and reading it (the HUD shows it). */
  lag = 0;
  /** Disjoint batches dropped since start. */
  dropped = 0;
  /** PERF9: odd frames time segments (the perf probe sets it while mounted); off: every frame is one whole query. */
  segmentsWanted = false;
  /** PERF9: every frame's GPU ms (whole or segments added up) with its start time, as results arrive. */
  onFrame: ((ms: number, startedAt: number) => void) | null = null;

  /** True when the extension is there (after start). */
  get available(): boolean {
    return this.ext !== null;
  }

  /** Starts timing on a WebGL2 context; false when the extension is missing ("GPU n/a"). */
  start(gl: TimerGl): boolean {
    if (this.gl === gl) return this.ext !== null;
    this.stop();
    this.gl = gl;
    this.ext = (gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null) ?? null;
    return this.ext !== null;
  }

  /** Stops timing and frees every query. */
  stop(): void {
    const gl = this.gl;
    if (gl && this.ext) {
      if (this.active) gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      for (const frame of [...this.pending, ...(this.current ? [this.current] : [])]) for (const p of frame.pieces) gl.deleteQuery(p.query);
      for (const q of this.pool) gl.deleteQuery(q);
    }
    this.pool = [];
    this.pending = [];
    this.current = null;
    this.active = null;
    this.stack = [];
    this.gl = null;
    this.ext = null;
  }

  /** Open named segments (0 = at the frame's root). */
  get depth(): number {
    return this.stack.length;
  }

  /** True while a frame is being timed (wrappers check this before doing anything). */
  get timing(): boolean {
    return this.current !== null;
  }

  /** Starts a frame: polls earlier results, then opens the whole-frame query or the root segment. */
  beginFrame(): void {
    if (!this.gl || !this.ext) return;
    if (this.current) this.endFrame();
    this.poll();
    this.index++;
    this.current = { index: this.index, segmented: this.segmentsWanted && this.index % 2 === 1, startedAt: performance.now(), pieces: [] };
    this.stack = [];
    this.open(this.current.segmented ? OTHER : 'frame');
  }

  /** Ends the frame's last query and queues the frame for polling. */
  endFrame(): void {
    if (!this.current) return;
    this.close();
    this.pending.push(this.current);
    this.current = null;
    this.stack = [];
    while (this.pending.length > MAX_PENDING) this.release(this.pending.shift() as PendingFrame);
  }

  /** Opens a named segment (odd frames only; a no-op otherwise). */
  push(label: string): void {
    if (!this.current?.segmented) return;
    this.stack.push(label);
    this.open(label);
  }

  /** Closes the innermost segment and resumes its parent. */
  pop(): void {
    if (!this.current?.segmented || this.stack.length === 0) return;
    this.stack.pop();
    this.open(this.stack.at(-1) ?? OTHER);
  }

  /** Renames the innermost segment from here on (per-light shadow maps inside one shadow pass). */
  relabel(label: string): void {
    if (!this.current?.segmented || this.stack.length === 0) return;
    this.stack[this.stack.length - 1] = label;
    this.open(label);
  }

  /** Average GPU ms per frame (whole-frame queries) and the exclusive ms per segment. */
  table(): { frameMs: number; rows: TableRow[] } {
    return { frameMs: this.frames.total(), rows: this.segments.rows() };
  }

  private open(label: string): void {
    const gl = this.gl;
    const ext = this.ext;
    const frame = this.current;
    if (!gl || !ext || !frame) return;
    if (this.active) gl.endQuery(ext.TIME_ELAPSED_EXT);
    const query = this.pool.pop() ?? gl.createQuery();
    if (!query) {
      this.active = null;
      return;
    }
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.active = { query, label };
    frame.pieces.push(this.active);
  }

  private close(): void {
    if (this.gl && this.ext && this.active) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.active = null;
  }

  private release(frame: PendingFrame): void {
    for (const p of frame.pieces) this.pool.push(p.query);
  }

  /** Reads every frame whose results are in (in order), without blocking. */
  private poll(): void {
    const gl = this.gl;
    const ext = this.ext;
    if (!gl || !ext || this.pending.length === 0) return;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      for (const frame of this.pending) this.release(frame);
      this.pending = [];
      this.dropped++;
      return;
    }
    while (this.pending.length > 0) {
      const frame = this.pending[0] as PendingFrame;
      const last = frame.pieces.at(-1);
      if (last && !gl.getQueryParameter(last.query, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const totals = new Map<string, number>();
      let sum = 0;
      for (const p of frame.pieces) {
        const ms = Number(gl.getQueryParameter(p.query, gl.QUERY_RESULT)) / 1e6;
        totals.set(p.label, (totals.get(p.label) ?? 0) + ms);
        sum += ms;
      }
      (frame.segmented ? this.segments : this.frames).push(totals);
      this.onFrame?.(sum, frame.startedAt);
      this.lag = this.index - frame.index;
      this.release(frame);
    }
  }
}

/** The viewport's timer (PERF9: the frame timing starts it; the perf probe adds segments in dev builds and with ?perf). */
export const gpuTimer = new GpuTimer();
