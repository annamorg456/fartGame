import {
  BackSide, Bone, BoxGeometry, type BufferAttribute, DynamicDrawUsage, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial,
  Raycaster, Scene, ShaderLib, Skeleton, SkinnedMesh, Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { patchMaskedMaterial, createBodyMask } from '../../character/outfit/maskMaterial.ts';
import { createProp } from '../../document/factory.ts';
import { setStyleOverrides } from '../../document/commands/styleOverrides.ts';
import { createDocStore } from '../../document/store.ts';
import type { Entity } from '../../document/types.ts';
import { resolveAnimeSettings } from '../../style/anime/settings.ts';
import type { OutlineScope } from '../../style/outline.ts';
import { OUTLINE_NORMAL_ATTRIBUTE } from '../../style/outlineNormals.ts';
import { applyHulls, ensureOutlineNormals, HULL, hullState, restoreHulls } from './hulls.ts';
import { createOutlineMaterialUniforms, outlineFragment, outlinePatchFor, outlineVertex } from './outlineShader.ts';

const outline = resolveAnimeSettings(undefined).outline;

function propScene(entities: Record<string, Entity>, material = new MeshStandardMaterial()) {
  const scene = new Scene();
  const group = new Group();
  group.userData = { entityId: 'p1', ssStyleRole: 'prop' };
  const mesh = new Mesh(new BoxGeometry(), material);
  group.add(mesh);
  scene.add(group);
  const inputs = (scope: OutlineScope = 'all') => ({ outline, scope, entities });
  return { scene, mesh, inputs };
}

const hullOf = (mesh: Mesh): Mesh | undefined => mesh.children.find((c) => c.userData[HULL]) as Mesh | undefined;

describe('hull meshes (ANIME4, §46.5)', () => {
  it('adds a back-face hull that shares the geometry, casts nothing and is never picked; restore takes it out', () => {
    const { scene, mesh, inputs } = propScene({ p1: createProp('p1', 'prop.test', 'Test') });
    applyHulls(scene, inputs());
    const hull = hullOf(mesh);
    expect(hull).toBeDefined();
    expect(hull!.geometry).toBe(mesh.geometry);
    expect(hull!.castShadow).toBe(false);
    expect(hull!.receiveShadow).toBe(false);
    expect((hull!.material as MeshStandardMaterial).side).toBe(BackSide);
    expect(mesh.geometry.getAttribute(OUTLINE_NORMAL_ATTRIBUTE)).toBeDefined();
    const ray = new Raycaster(new Vector3(0, 0, 5), new Vector3(0, 0, -1));
    expect(ray.intersectObject(scene, true).every((hit) => !hit.object.userData[HULL])).toBe(true);
    expect(hullState.hulls).toBe(1);
    restoreHulls();
    expect(hullOf(mesh)).toBeUndefined();
    // The same hull comes back next frame (created once).
    applyHulls(scene, inputs());
    expect(hullOf(mesh)).toBe(hull);
    restoreHulls();
  });

  it('follows the per-object override and the profile scope', () => {
    const prop = createProp('p1', 'prop.test', 'Test');
    const off = propScene({ p1: { ...prop, styleOverrides: { outline: { mode: 'off' } } } });
    applyHulls(off.scene, off.inputs());
    expect(hullOf(off.mesh)).toBeUndefined();
    restoreHulls();
    const scoped = propScene({ p1: prop });
    applyHulls(scoped.scene, scoped.inputs('characters'));
    expect(hullOf(scoped.mesh)).toBeUndefined();
    expect(hullState.scope).toBe('characters');
    restoreHulls();
    const thick = propScene({ p1: { ...prop, styleOverrides: { outline: { thickness: 2, color: '#ff0000' } } } });
    applyHulls(thick.scene, thick.inputs());
    expect(hullOf(thick.mesh)).toBeDefined();
    restoreHulls();
  });

  it('skips materials the outline cannot draw and unstyled roles', () => {
    const basic = propScene({ p1: createProp('p1', 'prop.test', 'Test') }, new MeshBasicMaterial() as unknown as MeshStandardMaterial);
    applyHulls(basic.scene, basic.inputs());
    expect(hullOf(basic.mesh)).toBeUndefined();
    restoreHulls();
    const helper = propScene({});
    helper.mesh.parent!.userData.ssStyleRole = 'helper';
    applyHulls(helper.scene, helper.inputs());
    expect(hullOf(helper.mesh)).toBeUndefined();
    restoreHulls();
  });

  it('skins like its source and shares instance matrices', () => {
    const bone = new Bone();
    const skinned = new SkinnedMesh(new BoxGeometry(), new MeshStandardMaterial());
    skinned.add(bone);
    skinned.bind(new Skeleton([bone]));
    const instanced = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 3);
    const scene = new Scene();
    const group = new Group();
    group.userData = { entityId: 'p1', ssStyleRole: 'prop' };
    group.add(skinned, instanced);
    scene.add(group);
    applyHulls(scene, { outline, scope: 'all', entities: { p1: createProp('p1', 'prop.test', 'Test') } });
    const skinHull = hullOf(skinned) as Mesh & { isSkinnedMesh?: boolean; skeleton?: Skeleton };
    expect(skinHull.isSkinnedMesh).toBe(true);
    expect(skinHull.skeleton).toBe(skinned.skeleton);
    const instHull = hullOf(instanced) as InstancedMesh;
    expect(instHull.instanceMatrix).toBe(instanced.instanceMatrix);
    expect(instHull.count).toBe(3);
    restoreHulls();
  });

  it('uses the geometry normals for dynamic positions (the blanket cloth)', () => {
    const geometry = new BoxGeometry();
    (geometry.getAttribute('position') as BufferAttribute).setUsage(DynamicDrawUsage);
    expect(ensureOutlineNormals(geometry)).toBe(false);
    expect(geometry.getAttribute(OUTLINE_NORMAL_ATTRIBUTE)).toBeUndefined();
  });
});

describe('outline shader (ANIME4)', () => {
  it('patches the Standard, Lambert and Phong shaders (also after the body mask), cull after the extrusion', () => {
    for (const lib of [ShaderLib.physical, ShaderLib.lambert, ShaderLib.phong]) {
      const vs = outlineVertex(lib.vertexShader);
      const fs = outlineFragment(lib.fragmentShader);
      expect(vs).toContain('gl_Position.xy += ssOff * gl_Position.w;');
      expect(vs).toContain('objectNormal = ssOutlineNormal;');
      expect(fs).not.toContain('#include <lights_fragment_begin>');
      expect(fs).toContain('outgoingLight = mix( ssOutlineInk');
    }
    const masked = new MeshStandardMaterial();
    patchMaskedMaterial(masked, createBodyMask(16));
    const shader = { vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader, uniforms: {} };
    masked.onBeforeCompile(shader as never, undefined as never);
    outlinePatchFor(createOutlineMaterialUniforms())(shader as never);
    const extrude = shader.vertexShader.indexOf('gl_Position.xy += ssOff');
    const cull = shader.vertexShader.indexOf('gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 )');
    expect(extrude).toBeGreaterThan(0);
    expect(cull).toBeGreaterThan(extrude);
    expect(Object.keys(shader.uniforms)).toEqual(expect.arrayContaining(['ssOutlineView', 'ssOutlineMat', 'ssOutlineInk', 'ssMaskTex']));
  });

  it('works on every class the variants style', () => {
    for (const material of [new MeshStandardMaterial(), new MeshLambertMaterial(), new MeshPhongMaterial()]) {
      const { scene, mesh, inputs } = propScene({ p1: createProp('p1', 'prop.test', 'Test') }, material as MeshStandardMaterial);
      applyHulls(scene, inputs());
      const hullMaterial = hullOf(mesh)!.material as MeshStandardMaterial;
      expect(hullMaterial.type).toBe(material.type);
      expect(hullMaterial.polygonOffset).toBe(true);
      restoreHulls();
    }
  });
});

describe('outline override command (ANIME4)', () => {
  it('is one undo step per drag and stores nothing for Auto', () => {
    let t = 0;
    const store = createDocStore(undefined, () => t);
    store.store.setState((s) => ({ ...s, doc: { ...s.doc, entities: { p1: createProp('p1', 'prop.test', 'Test') }, order: ['p1'] } }));
    for (const thickness of [1.5, 2, 2.5]) {
      store.dispatch(setStyleOverrides, { ids: ['p1'], outline: { thickness }, coalesce: 'thickness' });
      t += 10;
    }
    const prop = () => store.store.getState().doc.entities.p1 as Entity & { styleOverrides?: unknown };
    expect(prop().styleOverrides).toEqual({ outline: { thickness: 2.5 } });
    store.dispatch(setStyleOverrides, { ids: ['p1'], outline: { mode: 'off' } });
    store.undo();
    expect(prop().styleOverrides).toEqual({ outline: { thickness: 2.5 } });
    store.undo();
    expect(prop().styleOverrides).toBeUndefined();
    store.dispatch(setStyleOverrides, { ids: ['p1'], outline: { mode: 'auto' } });
    expect(prop().styleOverrides).toBeUndefined();
  });
});
