// QR4 (SPEC §43.4): eye rotation without eye bones. The body's `eyes` mesh (both eyeballs, skinned to the head) gets
// a vertex patch that turns each eyeball about its own centre before the morphs and the skinning (face presets shift
// the eyes almost rigidly, so their delta still lands on the turned eye). The centres are measured once from the
// geometry in bind space (X = the character's left, Y up, Z forward): per side the bounding box, the centre the
// front-most point minus the radius. Rotations are yaw (toward the left) and pitch (down) in the head's rest frame.
// No React; three.js only.
import { Matrix3, Matrix4, type MeshStandardMaterial, Quaternion, type SkinnedMesh, Vector3 } from 'three';
import { type EyeDetailUniforms, patchEyeDetail } from '../materials/eyes.ts';
import { addShaderPatch, replaceOnce } from '../materials/shaderPatch.ts';

const DEG = Math.PI / 180;

interface EyeUniforms {
  ssEyeCL: { value: Vector3 };
  ssEyeCR: { value: Vector3 };
  ssEyeRL: { value: Matrix3 };
  ssEyeRR: { value: Matrix3 };
  ssEyeAxis: { value: Vector3 };
  ssEyeSplit: { value: number };
}

export type EyeSide = 'l' | 'r';

const m4 = new Matrix4();
const qa = new Quaternion();
const qb = new Quaternion();
const va = new Vector3();

export class EyeGaze {
  /** Eye centres in bind space (look-at aims start here). */
  readonly centers: Record<EyeSide, Vector3>;
  private readonly uniforms: EyeUniforms;
  /** Bind-space rotation → geometry space (the mesh's bind matrix rotation). */
  private readonly toGeometry: Quaternion;
  private readonly last = { l: [Number.NaN, Number.NaN], r: [Number.NaN, Number.NaN] };

  private readonly detail: { material: MeshStandardMaterial; centers: Record<EyeSide, Vector3>; axis: Vector3; split: number; bind: Matrix3; radius: number };

  private constructor(mesh: SkinnedMesh, centers: Record<EyeSide, Vector3>, geometryCenters: Record<EyeSide, Vector3>, axis: Vector3, split: number, radius: number) {
    this.centers = centers;
    this.detail = { material: mesh.material as MeshStandardMaterial, centers: geometryCenters, axis, split, bind: new Matrix3().setFromMatrix4(mesh.bindMatrix), radius };
    const bindRotation = new Quaternion();
    mesh.bindMatrix.decompose(va, bindRotation, new Vector3());
    this.toGeometry = bindRotation;
    this.uniforms = {
      ssEyeCL: { value: geometryCenters.l }, ssEyeCR: { value: geometryCenters.r },
      ssEyeRL: { value: new Matrix3() }, ssEyeRR: { value: new Matrix3() },
      ssEyeAxis: { value: axis }, ssEyeSplit: { value: split },
    };
    const material = mesh.material as MeshStandardMaterial;
    const uniforms = this.uniforms;
    addShaderPatch(material, 'ss-eye-gaze', (shader) => {
      Object.assign(shader.uniforms, uniforms);
      const head = 'uniform vec3 ssEyeCL;\nuniform vec3 ssEyeCR;\nuniform mat3 ssEyeRL;\nuniform mat3 ssEyeRR;\nuniform vec3 ssEyeAxis;\nuniform float ssEyeSplit;\n';
      let vs = replaceOnce(shader.vertexShader, '#include <beginnormal_vertex>', `#include <beginnormal_vertex>
	bool ssEyeLeft = dot( position, ssEyeAxis ) > ssEyeSplit;
	objectNormal = ( ssEyeLeft ? ssEyeRL : ssEyeRR ) * objectNormal;`, 'eye gaze normal');
      vs = replaceOnce(vs, '#include <begin_vertex>', `#include <begin_vertex>
	{
		vec3 ssEyeC = ssEyeLeft ? ssEyeCL : ssEyeCR;
		transformed = ( ssEyeLeft ? ssEyeRL : ssEyeRR ) * ( transformed - ssEyeC ) + ssEyeC;
	}`, 'eye gaze vertex');
      shader.vertexShader = head + vs;
    });
  }

  /** Measures the eyes mesh (null when it is missing or not two eyeballs). */
  static create(mesh: SkinnedMesh | undefined): EyeGaze | null {
    const pos = mesh?.geometry.getAttribute('position');
    if (!mesh || !pos || pos.count < 8) return null;
    const bind = mesh.bindMatrix;
    const p = new Vector3();
    let mid = 0;
    for (let i = 0; i < pos.count; i++) mid += p.fromBufferAttribute(pos, i).applyMatrix4(bind).x;
    mid /= pos.count;
    const min = { l: new Vector3(Infinity, Infinity, Infinity), r: new Vector3(Infinity, Infinity, Infinity) };
    const max = { l: new Vector3(-Infinity, -Infinity, -Infinity), r: new Vector3(-Infinity, -Infinity, -Infinity) };
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(bind);
      const side: EyeSide = p.x > mid ? 'l' : 'r';
      min[side].min(p);
      max[side].max(p);
    }
    if (!Number.isFinite(min.l.x) || !Number.isFinite(min.r.x)) return null;
    const center = (side: EyeSide): Vector3 => {
      const r = (max[side].y - min[side].y) / 2;
      return new Vector3((min[side].x + max[side].x) / 2, (min[side].y + max[side].y) / 2, max[side].z - r);
    };
    const centers = { l: center('l'), r: center('r') };
    const unbind = m4.copy(bind).invert();
    const geometryCenters = { l: centers.l.clone().applyMatrix4(unbind), r: centers.r.clone().applyMatrix4(unbind) };
    // The bind X axis in geometry space and the split plane between the eyes.
    const origin = new Vector3(0, 0, 0).applyMatrix4(unbind);
    const axis = new Vector3(1, 0, 0).applyMatrix4(unbind).sub(origin).normalize();
    const split = axis.dot(geometryCenters.l.clone().add(geometryCenters.r).multiplyScalar(0.5));
    const radius = Math.max(1e-4, (max.l.y - min.l.y + max.r.y - min.r.y) / 4);
    return new EyeGaze(mesh, centers, geometryCenters, axis, split, radius);
  }

  /** QR5: the close-up eye shading (eyes.ts) on the same material, measured with this geometry. */
  patchDetail(u: EyeDetailUniforms): void {
    const d = this.detail;
    u.ssEdCL.value.copy(d.centers.l);
    u.ssEdCR.value.copy(d.centers.r);
    u.ssEdAxis.value.copy(d.axis);
    u.ssEdSplit.value = d.split;
    u.ssEdToBind.value.copy(d.bind);
    u.ssEdRadius.value = d.radius;
    patchEyeDetail(d.material, u);
  }

  /** Turns the eyes (degrees, head rest frame: yaw toward the left, pitch down). */
  set(l: { yaw: number; pitch: number }, r: { yaw: number; pitch: number }): void {
    this.write('l', l.yaw, l.pitch, this.uniforms.ssEyeRL.value);
    this.write('r', r.yaw, r.pitch, this.uniforms.ssEyeRR.value);
  }

  /** The current eye angles (degrees) of a side. */
  angles(side: EyeSide): { yaw: number; pitch: number } {
    const [yaw, pitch] = this.last[side];
    return { yaw: yaw ?? 0, pitch: pitch ?? 0 };
  }

  private write(side: EyeSide, yaw: number, pitch: number, out: Matrix3): void {
    const y = Math.round(yaw * 100) / 100;
    const p = Math.round(pitch * 100) / 100;
    const last = this.last[side];
    if (last[0] === y && last[1] === p) return;
    last[0] = y;
    last[1] = p;
    // Bind space: R = Ry(yaw) · Rx(pitch); geometry space: G⁻¹ · R · G.
    qa.setFromAxisAngle(va.set(0, 1, 0), y * DEG).multiply(qb.setFromAxisAngle(va.set(1, 0, 0), p * DEG));
    const g = this.toGeometry;
    qb.copy(g).invert().multiply(qa).multiply(g);
    out.setFromMatrix4(m4.makeRotationFromQuaternion(qb));
  }
}
