// Accent-colored bounding box around a selected object, refreshed every frame (it follows gizmo drags).
import { useFrame } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo } from 'react';
import { Box3, Box3Helper, Color, type Material, type Object3D } from 'three';
import { measureSteps } from './frames/measureSteps.ts';

export function SelectionBox({ target }: { target: RefObject<Object3D | null> }) {
  const helper = useMemo(() => {
    const h = new Box3Helper(new Box3(), new Color('#7c9cff'));
    h.raycast = () => undefined;
    return h;
  }, []);

  useFrame(() => {
    if (target.current && !measureSteps.active) helper.box.setFromObject(target.current);
  });

  useEffect(() => () => {
    helper.geometry.dispose();
    (helper.material as Material).dispose();
  }, [helper]);

  return <primitive object={helper} />;
}
