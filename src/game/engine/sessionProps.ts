// A session's props on the lean runtime (W5, docs/work/W5-box-and-closet.md): the furniture a position's stage adds to
// the house (game-pack props: the glass head box, the closet's three pieces), placed where the stage put them (the
// set's setup meta `props`, tools/gamePack/sessionProps.ts) and drawn with the programs the game already has: the room
// program with a flat light at the room's mean (as the movable coffee table), the glass with the blob shadow's
// transparent basic material (no program is added). Shown per where the lens is: the closet's two closets (the film's
// set trick: from inside the big one, its front wall gone while the lens stands at its front; from the room the small
// one), and a little darker while the lens is inside the closet (the films expose its inside under the room). No React.
import { Color, DataTexture, Group, type Material, type Mesh, MeshBasicMaterial, type MeshStandardMaterial, type Object3D, type PerspectiveCamera, SRGBColorSpace } from 'three';
import { loadGlb, loadPack } from './assets.ts';
import { LIGHT, roomMaterial, WHITE } from './materials.ts';

type Vec3 = [number, number, number];
export type PropShow = 'always' | 'inside' | 'insideBack' | 'outside';

export interface PropPlacement {
  asset: string;
  at: Vec3;
  yaw: number;
  scale: Vec3;
  show: PropShow;
}

/** The volume that is "inside" (the big closet): its centre, half sizes and yaw, and from where the lens is at its front. */
export interface InsideBox {
  at: Vec3;
  half: Vec3;
  yaw: number;
  frontZ: number;
}

/** The exposure while the lens is inside the closet (the films expose its inside under the room's). */
export const INSIDE_EXPOSURE = 0.72;

/** Where the lens is for the props' `show`: inside the closet's volume, and at its front (its doorway side). */
export function lensPlace(p: { x: number; y: number; z: number }, box: InsideBox | null): { inside: boolean; atFront: boolean } {
  if (!box) return { inside: false, atFront: false };
  const a = (box.yaw * Math.PI) / 180;
  const dx = p.x - box.at[0];
  const dz = p.z - box.at[2];
  // World to the box's own axes (yaw about +Y, as three rotates: x' = x cos + z sin... inverted).
  const lx = dx * Math.cos(a) - dz * Math.sin(a);
  const lz = dx * Math.sin(a) + dz * Math.cos(a);
  const ly = p.y - box.at[1];
  const inside = Math.abs(lx) < box.half[0] && Math.abs(ly) < box.half[1] && Math.abs(lz) < box.half[2];
  return { inside, atFront: inside && lz > box.frontZ };
}

/** Whether a prop shows from where the lens is. */
export function propVisible(show: PropShow, lens: { inside: boolean; atFront: boolean }): boolean {
  switch (show) {
    case 'inside':
      return lens.inside;
    case 'insideBack':
      return lens.inside && !lens.atFront;
    case 'outside':
      return !lens.inside;
    default:
      return true;
  }
}

let glassMap: DataTexture | null = null;
/** A white map for the glass (with the blob shadow's colour space: the same program as every unlit map). */
function glassTexture(): DataTexture {
  if (glassMap) return glassMap;
  glassMap = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  glassMap.colorSpace = SRGBColorSpace;
  glassMap.needsUpdate = true;
  return glassMap;
}

const isGlass = (m: MeshStandardMaterial): boolean => /glass/i.test(m.name) || (m as unknown as { transmission?: number }).transmission! > 0;

export class SessionProps {
  readonly group = new Group();
  private readonly items: Array<{ object: Object3D; show: PropShow }> = [];
  private dimmed = false;

  private constructor(private readonly inside: InsideBox | null) {
    this.group.name = 'session-props';
  }

  /** The placements' props, lit at `lightMean` (the room's baked mean light). */
  static async load(placements: readonly PropPlacement[], inside: InsideBox | null, lightMean: number): Promise<SessionProps> {
    const props = new SessionProps(inside);
    const pack = (await loadPack()) as { props?: Record<string, { glb: string }> };
    for (const p of placements) {
      const entry = pack.props?.[p.asset];
      if (!entry) throw new Error(`The session prop ${p.asset} is not baked (npm run pipeline -- game-pack props)`);
      const gltf = await loadGlb(entry.glb);
      const object = gltf.scene.clone(true);
      object.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as MeshStandardMaterial;
        mesh.material = isGlass(src)
          ? new MeshBasicMaterial({ map: glassTexture(), color: new Color(0.86, 0.95, 0.94), transparent: true, opacity: 0.07, depthWrite: false })
          : roomMaterial(src.map ?? null, src.color ?? new Color(1, 1, 1), WHITE, lightMean * 1.4, src.alphaTest > 0 ? src.alphaTest : 0);
        if (isGlass(src)) mesh.renderOrder = 2;
      });
      object.position.set(p.at[0], p.at[1], p.at[2]);
      object.rotation.set(0, (p.yaw * Math.PI) / 180, 0);
      object.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      object.name = `prop-${p.asset}`;
      props.group.add(object);
      props.items.push({ object, show: p.show });
    }
    return props;
  }

  /** Every frame: what shows from where the lens is (the closet's two closets), and its inside a little darker. */
  follow(camera: PerspectiveCamera): void {
    const lens = lensPlace(camera.position, this.inside);
    for (const it of this.items) it.object.visible = propVisible(it.show, lens);
    if (lens.inside !== this.dimmed) {
      this.dimmed = lens.inside;
      LIGHT.exposure.value = lens.inside ? INSIDE_EXPOSURE : 1;
    }
  }

  /** Off the scene; the exposure back. */
  dispose(): void {
    this.group.removeFromParent();
    if (this.dimmed) LIGHT.exposure.value = 1;
    this.dimmed = false;
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) (mesh.material as Material).dispose();
    });
  }
}
