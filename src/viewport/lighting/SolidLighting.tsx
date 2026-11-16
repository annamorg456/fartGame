// Solid viewport mode (SPEC §34.5, LGT2): a headlight that follows the view plus a flat fill, no shadow maps and no
// post stack (the renderer tone maps with AgX at exposure 1, since the composer is not mounted). The only place a
// flat ambient light is allowed (§34.1). Shadow maps are switched off for the whole renderer while it is mounted,
// and it renders the frame itself (no composer).
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { AgXToneMapping, type DirectionalLight, type Object3D } from 'three';

export function SolidLighting() {
  const get = useThree((s) => s.get);
  const light = useRef<DirectionalLight>(null);
  const target = useRef<Object3D>(null);

  useEffect(() => {
    const { gl } = get();
    const saved = { shadows: gl.shadowMap.enabled, toneMapping: gl.toneMapping, exposure: gl.toneMappingExposure };
    gl.shadowMap.enabled = false;
    gl.toneMapping = AgXToneMapping;
    gl.toneMappingExposure = 1;
    return () => {
      gl.shadowMap.enabled = saved.shadows;
      gl.toneMapping = saved.toneMapping;
      gl.toneMappingExposure = saved.exposure;
    };
  }, [get]);

  useEffect(() => {
    if (light.current && target.current) light.current.target = target.current;
  }, []);

  // Headlight: at the view, shining where it looks (slightly from above so shapes read).
  useFrame(({ camera }) => {
    const l = light.current;
    const t = target.current;
    if (!l || !t) return;
    l.position.copy(camera.position).add({ x: 0, y: 0.6, z: 0 });
    camera.getWorldDirection(t.position).multiplyScalar(5).add(camera.position);
    t.updateMatrixWorld();
  }, 0.6);

  // R3F does not render by itself while frame hooks with a positive priority exist (camera rig, capture): the
  // composer renders at 1 in the other modes, so Solid renders the frame there itself.
  useFrame(({ gl, scene, camera }) => {
    gl.render(scene, camera);
  }, 1);

  return (
    <>
      <ambientLight intensity={1.1} />
      <object3D ref={target} />
      <directionalLight ref={light} intensity={2.2} />
    </>
  );
}
