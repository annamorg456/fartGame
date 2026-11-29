// A position's own props on the lean runtime (E2B; tools/gamePack/propsBake.ts): the seat box's chair and bench, the gas
// mask and its hose end, from the set's props GLB. Each top-level node of the GLB is one prop on a bone of its own: a
// placed prop's bone stays at its node's transform (house space), a worn prop's bone is moved every frame by the
// position (the mask on his face, the hose end on her hips). Drawn as skinned meshes with the characters' cloth
// program (as the dutch oven's duvet: no new GPU program; a static mesh would be one), lit by the room's probe like the
// people. The mask's glass is left out (its eye windows read as open: his eyes show through). No React.
import { Bone, BufferAttribute, type BufferGeometry, Color, Group, Matrix4, type Mesh, type MeshStandardMaterial, type Object3D, type ShaderMaterial, Skeleton, SkinnedMesh } from 'three';
import { loadGlb } from '../assets.ts';
import { charMaterial } from '../materials.ts';
import type { LeanWorld } from '../world.ts';

/** Materials of a prop GLB not drawn (see-through parts the cloth program cannot draw). */
const SKIP = /(^|:)glass$/i;

/** A copy of a geometry in its holder's space, all on bone 0 (the cloth program's skinned variant). */
export function boneGeometry(src: BufferGeometry, rel: Matrix4): BufferGeometry {
  const g = src.clone();
  g.applyMatrix4(rel);
  const n = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const idx = new Uint16Array(n * 4);
  const wts = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) wts[i * 4] = 1;
  g.setAttribute('skinIndex', new BufferAttribute(idx, 4));
  g.setAttribute('skinWeight', new BufferAttribute(wts, 4));
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(name)) g.deleteAttribute(name);
  return g;
}

export class StageProps {
  readonly group = new Group();
  /** One bone per prop (the GLB's top-level node names). */
  readonly bones = new Map<string, Bone>();
  private readonly meshes: SkinnedMesh[] = [];

  private constructor(private readonly world: LeanWorld) {
    this.group.name = 'stage-props';
  }

  static async load(world: LeanWorld, glb: string): Promise<StageProps> {
    const p = new StageProps(world);
    const gltf = await loadGlb(glb);
    const scene = gltf.scene;
    scene.updateMatrixWorld(true);
    for (const holder of scene.children) {
      const bone = new Bone();
      bone.name = holder.name;
      bone.position.copy(holder.position);
      bone.quaternion.copy(holder.quaternion);
      bone.scale.copy(holder.scale);
      p.group.add(bone);
      p.bones.set(holder.name, bone);
      bone.updateMatrixWorld(true);
      const skeleton = new Skeleton([bone], [new Matrix4()]);
      const toHolder = holder.matrixWorld.clone().invert();
      holder.traverse((o: Object3D) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const src = mesh.material as MeshStandardMaterial;
        if (SKIP.test(src.name ?? '')) return;
        const rel = toHolder.clone().multiply(mesh.matrixWorld);
        const m = new SkinnedMesh(boneGeometry(mesh.geometry, rel), charMaterial('cloth', src.map ?? null, { tint: src.color?.clone() ?? new Color(1, 1, 1) }));
        m.name = `${holder.name}:${src.name ?? ''}`;
        m.frustumCulled = false;
        m.bind(skeleton, new Matrix4());
        p.group.add(m);
        p.meshes.push(m);
      });
    }
    world.scene.add(p.group);
    return p;
  }

  /** A prop's bone (the worn ones are placed by the position every frame). */
  bone(name: string): Bone | null {
    return this.bones.get(name) ?? null;
  }

  remove(): void {
    this.world.scene.remove(this.group);
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
      m.skeleton.dispose();
    }
    this.meshes.length = 0;
  }
}
