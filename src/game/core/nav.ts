// Walking in the house (docs/GAME_PLAN.md §4.1): a floor grid of where a body's centre may stand: inside a room (kept
// `radius` from its walls), through a doorway (the passage between two rooms, narrowed by `radius`), never inside a
// piece of furniture that blocks walking (its footprint grown by `radius`). He slides along walls with it; Sophie's
// walks are A* paths on it, string-pulled to the fewest straight legs. Pure, no three.js.

/** [x0, z0, x1, z1] on the floor, metres. */
export type Rect = readonly [number, number, number, number];
export type WallSide = 'north' | 'south' | 'east' | 'west';
export interface Opening { wall: WallSide; rect: Rect }
export interface Point { x: number; z: number }

export interface NavInput {
  rooms: readonly Rect[];
  openings: readonly Opening[];
  obstacles: readonly Rect[];
  radius: number;
  /** Grid step (m), default 0.05. */
  step?: number;
}

const inside = (r: Rect, x: number, z: number): boolean => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3];
const grow = (r: Rect, d: number): Rect => [r[0] - d, r[1] - d, r[2] + d, r[3] + d];

/** The walkable strip through a doorway: across the wall far enough to reach both rooms' kept-in areas. */
export function passage(o: Opening, radius: number, wall = 0.25): Rect {
  const [x0, z0, x1, z1] = o.rect;
  const reach = radius + wall;
  return o.wall === 'north' || o.wall === 'south'
    ? [x0 + radius, z0 - reach, x1 - radius, z1 + reach]
    : [x0 - reach, z0 + radius, x1 + reach, z1 - radius];
}

export class NavGrid {
  readonly step: number;
  readonly x0: number;
  readonly z0: number;
  readonly nx: number;
  readonly nz: number;
  private readonly free: Uint8Array;

  constructor(input: NavInput) {
    this.step = input.step ?? 0.05;
    const all = input.rooms;
    this.x0 = Math.min(...all.map((r) => r[0])) - 0.5;
    this.z0 = Math.min(...all.map((r) => r[1])) - 0.5;
    const x1 = Math.max(...all.map((r) => r[2])) + 0.5;
    const z1 = Math.max(...all.map((r) => r[3])) + 0.5;
    this.nx = Math.ceil((x1 - this.x0) / this.step);
    this.nz = Math.ceil((z1 - this.z0) / this.step);
    this.free = new Uint8Array(this.nx * this.nz);
    const rooms = input.rooms.map((r) => grow(r, -input.radius));
    const passages = input.openings.map((o) => passage(o, input.radius));
    const blocked = input.obstacles.map((r) => grow(r, input.radius));
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        const x = this.x0 + (i + 0.5) * this.step;
        const z = this.z0 + (j + 0.5) * this.step;
        const open = rooms.some((r) => inside(r, x, z)) || passages.some((r) => inside(r, x, z));
        this.free[j * this.nx + i] = open && !blocked.some((r) => inside(r, x, z)) ? 1 : 0;
      }
    }
  }

  private cell(x: number, z: number): [number, number] {
    return [Math.floor((x - this.x0) / this.step), Math.floor((z - this.z0) / this.step)];
  }

  private freeAt(i: number, j: number): boolean {
    return i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.free[j * this.nx + i] === 1;
  }

  walkable(x: number, z: number): boolean {
    const [i, j] = this.cell(x, z);
    return this.freeAt(i, j);
  }

  /**
   * Moves from (x, z) by (dx, dz), sliding along what blocks it: the whole move, else each axis alone, in small
   * sub-steps so a fast frame never tunnels through a thin wall.
   */
  slide(x: number, z: number, dx: number, dz: number): Point {
    const dist = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(dist / (this.step * 0.8)));
    let px = x;
    let pz = z;
    for (let k = 0; k < n; k++) {
      const sx = dx / n;
      const sz = dz / n;
      if (this.walkable(px + sx, pz + sz)) {
        px += sx;
        pz += sz;
      } else if (this.walkable(px + sx, pz)) px += sx;
      else if (this.walkable(px, pz + sz)) pz += sz;
    }
    return { x: px, z: pz };
  }

  /** The nearest walkable point (a spiral search up to `max` m), or null. */
  nearestWalkable(x: number, z: number, max = 1.5): Point | null {
    if (this.walkable(x, z)) return { x, z };
    const [ci, cj] = this.cell(x, z);
    const rings = Math.ceil(max / this.step);
    for (let r = 1; r <= rings; r++) {
      let best: Point | null = null;
      let bestD = Infinity;
      for (let j = cj - r; j <= cj + r; j++) {
        for (let i = ci - r; i <= ci + r; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || !this.freeAt(i, j)) continue;
          const px = this.x0 + (i + 0.5) * this.step;
          const pz = this.z0 + (j + 0.5) * this.step;
          const d = Math.hypot(px - x, pz - z);
          if (d < bestD) {
            bestD = d;
            best = { x: px, z: pz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** True when the straight line from a to b stays on walkable ground (sampled every half step). */
  clearLine(a: Point, b: Point): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(d / (this.step * 0.5)));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (!this.walkable(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
    return true;
  }

  /** A* over the grid (8 neighbours, no corner cutting), string-pulled: the waypoints after `from`, ending at `to`. */
  findPath(from: Point, to: Point): Point[] | null {
    const start = this.nearestWalkable(from.x, from.z);
    const goal = this.nearestWalkable(to.x, to.z);
    if (!start || !goal) return null;
    const [si, sj] = this.cell(start.x, start.z);
    const [gi, gj] = this.cell(goal.x, goal.z);
    const n = this.nx * this.nz;
    const g = new Float32Array(n).fill(Infinity);
    const came = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = new MinHeap();
    const s = sj * this.nx + si;
    const goalIndex = gj * this.nx + gi;
    g[s] = 0;
    heap.push(s, Math.hypot(gi - si, gj - sj));
    const dirs: ReadonlyArray<readonly [number, number, number]> = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
    ];
    while (heap.size) {
      const cur = heap.pop();
      if (cur === goalIndex) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = cur % this.nx;
      const cj = (cur - ci) / this.nx;
      for (const [di, dj, cost] of dirs) {
        const ni = ci + di;
        const nj = cj + dj;
        if (!this.freeAt(ni, nj)) continue;
        if (di && dj && (!this.freeAt(ci + di, cj) || !this.freeAt(ci, cj + dj))) continue;
        const next = nj * this.nx + ni;
        const ng = g[cur]! + cost;
        if (ng < g[next]!) {
          g[next] = ng;
          came[next] = cur;
          heap.push(next, ng + Math.hypot(gi - ni, gj - nj));
        }
      }
    }
    if (goalIndex !== s && came[goalIndex] === -1) return null;
    const raw: Point[] = [];
    for (let k = goalIndex; k !== -1 && k !== s; k = came[k]!) {
      const i = k % this.nx;
      raw.push({ x: this.x0 + (i + 0.5) * this.step, z: this.z0 + ((k - i) / this.nx + 0.5) * this.step });
    }
    raw.reverse();
    raw.push(goal);
    // String pulling: from each kept point, jump to the farthest point still in a clear line.
    const out: Point[] = [];
    let anchor: Point = start;
    let k = 0;
    while (k < raw.length) {
      let far = k;
      for (let m = raw.length - 1; m > k; m--) {
        if (this.clearLine(anchor, raw[m]!)) {
          far = m;
          break;
        }
      }
      out.push(raw[far]!);
      anchor = raw[far]!;
      k = far + 1;
    }
    return out;
  }
}

/** A binary min-heap of grid indices by priority. */
class MinHeap {
  private readonly items: number[] = [];
  private readonly prio: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, p: number): void {
    this.items.push(item);
    this.prio.push(p);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.prio[parent]! <= this.prio[i]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.items[0]!;
    const lastItem = this.items.pop()!;
    const lastPrio = this.prio.pop()!;
    if (this.items.length) {
      this.items[0] = lastItem;
      this.prio[0] = lastPrio;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.items.length && this.prio[l]! < this.prio[m]!) m = l;
        if (r < this.items.length && this.prio[r]! < this.prio[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.items[a], this.items[b]] = [this.items[b]!, this.items[a]!];
    [this.prio[a], this.prio[b]] = [this.prio[b]!, this.prio[a]!];
  }
}

/** Length of a path from `from` through `points` (m). */
export function pathLength(from: Point, points: readonly Point[]): number {
  let d = 0;
  let prev = from;
  for (const p of points) {
    d += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
  }
  return d;
}
