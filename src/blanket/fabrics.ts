// Fabric presets of blankets (SPEC §44.2, BLQ2): how the cloth simulates (mass, stiffness, thickness, friction) and
// how it looks (sheen, roughness, quilting, the hem binding). Beds default to the thick quilted duvet, couch throws to
// fleece; older files have no preset and get the default of their support. Pure.
import type { BedSupport } from './model.ts';
import { DUVET, type Fabric } from './cloth/xpbd.ts';

export type FabricId = 'quilted' | 'cotton' | 'fleece' | 'knit' | 'satin';

export interface QuiltLook {
  /** Quilting cell size (m) and how much the cells puff between the stitch lines (m, vertex offset). */
  cell: number;
  puff: number;
  /** Depth of the stitch grooves in the normals (0–1). */
  stitch: number;
}

export interface FabricLook {
  roughness: number;
  /** Sheen amount, roughness and how much of the tint the sheen keeps (0 = white). */
  sheen: number;
  sheenRoughness: number;
  sheenTint: number;
  /** Strength of the linen texture's normals (times the wrinkle amount's). */
  normal: number;
  quilt: QuiltLook | null;
  /** Hem binding radius (m): the rolled, stitched edge. */
  hem: number;
  /** How dark the folds get (curvature occlusion, 0–1). */
  occlusion: number;
}

export interface FabricPreset {
  id: FabricId;
  label: string;
  sim: Fabric;
  look: FabricLook;
}

const sim = (patch: Partial<Fabric>): Fabric => ({ ...DUVET, ...patch });

export const FABRICS: readonly FabricPreset[] = [
  {
    id: 'quilted', label: 'Quilted duvet', sim: DUVET,
    look: { roughness: 0.92, sheen: 0.35, sheenRoughness: 0.55, sheenTint: 0.3, normal: 0.6, quilt: { cell: 0.32, puff: 0.012, stitch: 0.8 }, hem: 0.016, occlusion: 0.55 },
  },
  {
    id: 'cotton', label: 'Cotton blanket',
    sim: sim({ mass: 1.4, bend: 0.12, margin: 0.02, restMargin: 0.012, selfDistance: 0.025, bodyFriction: 0.5 }),
    look: { roughness: 0.95, sheen: 0.2, sheenRoughness: 0.7, sheenTint: 0.2, normal: 1, quilt: null, hem: 0.008, occlusion: 0.45 },
  },
  {
    id: 'fleece', label: 'Fleece',
    sim: sim({ mass: 1.8, bend: 0.1, damping: 1.5, margin: 0.025, restMargin: 0.015, selfDistance: 0.03, bodyFriction: 0.7, furnitureFriction: 0.7 }),
    look: { roughness: 1, sheen: 0.8, sheenRoughness: 0.85, sheenTint: 0.7, normal: 0.35, quilt: null, hem: 0.01, occlusion: 0.5 },
  },
  {
    id: 'knit', label: 'Chunky knit',
    sim: sim({ mass: 2.2, stretch: 0.0008, shear: 0.008, bend: 0.15, margin: 0.03, restMargin: 0.018, selfDistance: 0.035, bodyFriction: 0.75, furnitureFriction: 0.75 }),
    look: { roughness: 0.98, sheen: 0.45, sheenRoughness: 0.8, sheenTint: 0.6, normal: 1.4, quilt: null, hem: 0.014, occlusion: 0.6 },
  },
  {
    id: 'satin', label: 'Satin',
    sim: sim({ mass: 1.0, bend: 0.2, damping: 0.8, margin: 0.012, restMargin: 0.008, selfDistance: 0.02, bodyFriction: 0.2, furnitureFriction: 0.25, selfFriction: 0.1 }),
    look: { roughness: 0.38, sheen: 1, sheenRoughness: 0.25, sheenTint: 0.85, normal: 0.25, quilt: null, hem: 0.006, occlusion: 0.4 },
  },
];

const BY_ID = new Map(FABRICS.map((f) => [f.id, f]));

export const isFabricId = (v: unknown): v is FabricId => typeof v === 'string' && BY_ID.has(v as FabricId);

/** The preset of a blanket: its own, else quilted on beds and fleece on couches. */
export function fabricOf(blanket: { fabric?: FabricId | undefined }, support: Pick<BedSupport, 'kind'> | null): FabricPreset {
  const own = blanket.fabric ? BY_ID.get(blanket.fabric) : undefined;
  return own ?? BY_ID.get(support?.kind === 'couch' ? 'fleece' : 'quilted')!;
}
