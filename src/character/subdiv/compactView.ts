// PERF4 (SPEC §45.4): one character's compact copy of a shared smooth-level geometry (compact.ts). It shares every
// attribute of the level geometry (no extra vertex memory) and owns only its index, rebuilt when the set of hidden
// cells changes (outfit changes: body mask cells, pair masks of inner garments). What may leave the index is decided
// by the profile: 'masked' only what the view's shadow materials hide too (image-identical in every pass, renders
// included), 'all' everything the view's material hides (the editor, whose shadows come from the level-0 cages).
import { BufferAttribute, BufferGeometry, type Material } from 'three';
import { plainLooksOf } from '../materials/shaderPatch.ts';
import { anyHidden, cellSlots, type CellSlots, compactTriangles, hiddenSlots, sameFlags } from './compact.ts';

export type CompactMode = 'masked' | 'all';

const slotsOf = new WeakMap<BufferGeometry, CellSlots | null>();

function slotsFor(geometry: BufferGeometry): CellSlots | null {
  if (slotsOf.has(geometry)) return slotsOf.get(geometry) ?? null;
  const cells = geometry.getAttribute('maskCell');
  const slots = cells && geometry.index ? cellSlots(cells.array) : null;
  slotsOf.set(geometry, slots);
  return slots;
}

/** The vertex cull a material's shader patches declare by `maskCell` (null = none). */
function cullOf(material: Material): ((cell: number) => boolean) | null {
  const tests: Array<(cell: number) => boolean> = [];
  for (const look of plainLooksOf(material)) if (look.hidesCell) tests.push(look.hidesCell);
  if (tests.length === 0) return null;
  return (cell) => tests.some((test) => test(cell));
}

/**
 * The cells that may leave the index: hidden by the view's material and, in 'masked' mode, by every one of its shadow
 * materials too (null = nothing may leave).
 */
export function compactCull(mode: CompactMode, view: Material, shadows: readonly Material[]): ((cell: number) => boolean) | null {
  const own = cullOf(view);
  if (!own || mode === 'all') return own;
  const others = shadows.map(cullOf);
  if (others.some((c) => c === null)) return null;
  return (cell) => own(cell) && others.every((c) => c!(cell));
}

/** One character's compact index of one shared level geometry. */
export class CompactLevel {
  private flags: Uint8Array | null = null;
  private scratch: Uint8Array | undefined;
  private compact: BufferGeometry | null = null;

  constructor(private readonly shared: BufferGeometry) {}

  /** The geometry to draw now: this character's compact copy, or the shared geometry when nothing is hidden. */
  geometry(hides: ((cell: number) => boolean) | null): BufferGeometry {
    const slots = slotsFor(this.shared);
    const index = this.shared.index;
    if (!slots || !index || !hides) {
      this.flags = null;
      this.drop();
      return this.shared;
    }
    const next = hiddenSlots(slots, hides, this.scratch);
    if (sameFlags(this.flags, next)) {
      this.scratch = next;
      return this.compact ?? this.shared;
    }
    this.scratch = this.flags ?? undefined;
    this.flags = next;
    this.drop();
    if (!anyHidden(next)) return this.shared;
    const kept = compactTriangles(index.array, slots.slot, next);
    if (kept.length === index.count) return this.shared;
    const geometry = new BufferGeometry();
    geometry.name = `${this.shared.name}:compact`;
    for (const [name, attribute] of Object.entries(this.shared.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(new BufferAttribute(kept, 1));
    geometry.boundingSphere = this.shared.boundingSphere?.clone() ?? null;
    geometry.boundingBox = this.shared.boundingBox?.clone() ?? null;
    this.compact = geometry;
    return geometry;
  }

  /** Triangles left out of the index now. */
  get removed(): number {
    const index = this.shared.index;
    return this.compact && index ? (index.count - (this.compact.index?.count ?? 0)) / 3 : 0;
  }

  dispose(): void {
    this.drop();
  }

  /** Frees the compact index only: the shared attributes are detached first, so their GPU buffers stay. */
  private drop(): void {
    const geometry = this.compact;
    if (!geometry) return;
    this.compact = null;
    for (const name of Object.keys(geometry.attributes)) geometry.deleteAttribute(name);
    geometry.dispose();
  }
}
