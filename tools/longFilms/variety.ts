// Follow-up #62 (asked for in chat: "the films feel repetitive and unnatural: same shots, same beat pattern"): the
// seeded variety pieces every other part of the film kit draws from, in place of index cycling (`list[i % n]`,
// `n % 2 ? a : b`) and fixed time grids. Pure and deterministic: no Math.random, no Date; a film seeds them from its
// slug, so a rerun writes the same file.
//
//   const r = rng('prank-my-film');                  // or rng(seedOf(slug) + 3), or r.fork('cameras')
//   const kinds = new Picker<Kind>([['puff', 3], ['wet', 2], ['silent', 1], ['long', 1]], r.fork('kinds'));
//   const farter = new ShuffleBag([0, 1, 2], r.fork('who'));       // each once per round, never twice running
//   for (const at of irregularTimes(8, 170, r.fork('times'), { min: 6, max: 8 })) rows.push(row(at, farter.next(), kinds.next(), takes.next()));

/** A seed from a text (the film's slug, a label): 1 … 2 147 483 646. */
export function seedOf(text: string): number {
  let h = 7;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) % 2147483629;
  return (h % 2147483646) + 1;
}

export interface Rng {
  /** [0, 1). */
  next(): number;
  /** [a, b). */
  range(a: number, b: number): number;
  /** 0 … n − 1. */
  int(n: number): number;
  chance(p: number): boolean;
  pick<T>(list: readonly T[]): T;
  /** An independent stream named `label` (adding a draw to one stream leaves the others as they were). */
  fork(label: string): Rng;
}

/** A Park–Miller stream (the generator `randomTimes` and the pacing fills already use). */
export function rng(seed: number | string): Rng {
  const start = typeof seed === 'string' ? seedOf(seed) : (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  let x = start;
  // The first draws of neighbouring seeds lie close together: run it in.
  for (let i = 0; i < 3; i++) x = (x * 48271) % 2147483647;
  const next = (): number => (x = (x * 48271) % 2147483647) / 2147483647;
  return {
    next,
    range: (a, b) => a + next() * (b - a),
    int: (n) => Math.min(n - 1, Math.floor(next() * n)),
    chance: (p) => next() < p,
    pick: (list) => {
      if (!list.length) throw new Error('pick from an empty list');
      return list[Math.min(list.length - 1, Math.floor(next() * list.length))]!;
    },
    fork: (label) => rng((start * 31 + seedOf(label)) % 2147483646),
  };
}

/**
 * A shuffle bag: every item comes once per round in a seeded order, and never the same item twice running (also not
 * across a refill). `next(ok)` takes the first item left in the round that `ok` accepts (the others stay in the bag);
 * when the round has none it refills; when only the last drawn item is acceptable it comes again; when nothing is
 * acceptable it throws.
 */
export class ShuffleBag<T> {
  private left: T[] = [];
  private last: T | undefined;
  private drawn = false;
  private readonly items: readonly T[];
  private readonly r: Rng;

  constructor(items: readonly T[], r: Rng) {
    if (!items.length) throw new Error('an empty shuffle bag');
    this.items = items;
    this.r = r;
  }

  private refill(): void {
    const list = [...this.items];
    for (let i = list.length - 1; i > 0; i--) {
      const j = this.r.int(i + 1);
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    // Keep what is still in the bag at the front (it has waited longest).
    this.left = [...this.left, ...list.filter((x) => !this.left.includes(x))];
  }

  next(ok: (item: T) => boolean = () => true): T {
    for (let round = 0; round < 2; round++) {
      const i = this.left.findIndex((x) => ok(x) && !(this.drawn && x === this.last));
      if (i >= 0) return this.take(i);
      this.refill();
    }
    const again = this.left.findIndex((x) => ok(x));
    if (again < 0) throw new Error('nothing in the shuffle bag is acceptable');
    return this.take(again);
  }

  private take(i: number): T {
    const [item] = this.left.splice(i, 1);
    this.last = item as T;
    this.drawn = true;
    return item as T;
  }
}

/**
 * A weighted pick that never gives the same item twice running (`memory`: how many of the last picks stay excluded,
 * default 1). `next(ok)` narrows the choice; when the memory leaves nothing, the memory is ignored; when `ok` leaves
 * nothing it throws.
 */
export class Picker<T> {
  private readonly recent: T[] = [];
  private readonly entries: ReadonlyArray<readonly [T, number]>;
  private readonly r: Rng;
  private readonly memory: number;

  constructor(entries: ReadonlyArray<readonly [T, number]>, r: Rng, memory = 1) {
    this.entries = entries;
    if (!this.entries.some(([, w]) => w > 0)) throw new Error('a picker with nothing to pick');
    this.r = r;
    this.memory = memory;
  }

  /** Every item with the same weight. */
  static even<T>(items: readonly T[], r: Rng, memory = 1): Picker<T> {
    return new Picker(items.map((x) => [x, 1] as const), r, memory);
  }

  next(ok: (item: T) => boolean = () => true): T {
    const open = this.entries.filter(([x, w]) => w > 0 && ok(x));
    if (!open.length) throw new Error('nothing in the picker is acceptable');
    const fresh = open.filter(([x]) => !this.recent.includes(x));
    const pool = fresh.length ? fresh : open;
    let at = this.r.next() * pool.reduce((s, [, w]) => s + w, 0);
    let chosen = pool[pool.length - 1]![0];
    for (const [x, w] of pool) {
      at -= w;
      if (at < 0) {
        chosen = x;
        break;
      }
    }
    this.recent.push(chosen);
    while (this.recent.length > this.memory) this.recent.shift();
    return chosen;
  }
}

export interface TimesOptions {
  /** The shortest and longest gap between two times (s). */
  min: number;
  max: number;
  /** Spans no time may fall in ([from, to]); a time that lands in one moves to just after it. */
  avoid?: ReadonlyArray<readonly [number, number]>;
}

/**
 * Uneven times in [from, to): gaps drawn between `min` and `max`, and never two gaps running from the same third of
 * that range (so no stretch reads as a grid). The seeded replacement for `from + k * GAP`.
 */
export function irregularTimes(from: number, to: number, r: Rng, o: TimesOptions): number[] {
  const out: number[] = [];
  let at = from;
  let band = -1;
  for (let guard = 0; guard < 100000; guard++) {
    let u = r.next();
    if (Math.floor(u * 3) === band) u = (u + 1 / 3 + r.next() / 3) % 1;
    band = Math.floor(u * 3);
    at += o.min + u * (o.max - o.min);
    for (const [a, b] of o.avoid ?? []) if (at >= a && at <= b) at = b + 0.05 + r.next() * 0.4;
    if (at >= to) break;
    out.push(Math.round(at * 100) / 100);
  }
  return out;
}

/** True when [a, b] overlaps one of the spans. */
export const overlaps = (spans: ReadonlyArray<readonly [number, number]>, a: number, b: number): boolean => spans.some(([x, y]) => a < y && b > x);
