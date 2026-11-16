// Viewport icons of light objects (SPEC §34.2): sun (disc and rays), bulb (point and lamp lights), cone (spot, true
// to its angle) and rectangle (area, true to its size), each with a line along the direction the light shines (−Z).
// They show in the editor and hide in renders (a pending capture) and in Final (LGT2 sets `useLightHelpers`). Only the
// small handle is clickable.
import type { ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three';
import { create } from 'zustand';
import type { LightType } from '../../document/types.ts';

/** LGT2's Final mode hides the icons too. */
export const useLightHelpers = create<{ hidden: boolean }>()(() => ({ hidden: false }));

export const HELPER_COLORS = { on: '#ffd27a', off: '#7b8190', selected: '#7c9cff', warning: '#ff8a65' } as const;
const noRaycast = (): void => undefined;

function lines(points: number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  return geometry;
}

/** Line segments of a light's icon. Exported for the unit-free geometry checks. */
export function helperLines(type: LightType, opts: { angleDeg: number; width: number; height: number }): BufferGeometry {
  const p: number[] = [];
  const seg = (a: readonly [number, number, number], b: readonly [number, number, number]): void => {
    p.push(...a, ...b);
  };
  const circle = (r: number, z: number, n = 24): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const b = ((i + 1) / n) * Math.PI * 2;
      seg([Math.cos(a) * r, Math.sin(a) * r, z], [Math.cos(b) * r, Math.sin(b) * r, z]);
    }
  };
  switch (type) {
    case 'sun': {
      circle(0.14, 0);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        seg([Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0], [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0]);
      }
      seg([0, 0, 0], [0, 0, -0.9]);
      break;
    }
    case 'spot': {
      const depth = 0.45;
      const r = depth * Math.tan((Math.min(85, opts.angleDeg) * Math.PI) / 180);
      circle(r, -depth);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        seg([0, 0, 0], [Math.cos(a) * r, Math.sin(a) * r, -depth]);
      }
      seg([0, 0, 0], [0, 0, -depth * 1.4]);
      break;
    }
    case 'area': {
      const w = opts.width / 2;
      const h = opts.height / 2;
      seg([-w, -h, 0], [w, -h, 0]);
      seg([w, -h, 0], [w, h, 0]);
      seg([w, h, 0], [-w, h, 0]);
      seg([-w, h, 0], [-w, -h, 0]);
      seg([0, 0, 0], [0, 0, -0.35]);
      break;
    }
    case 'point':
    case 'practical': {
      const r = type === 'point' ? 0.12 : 0.07;
      circle(r, 0, 16);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        seg([Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3, 0], [Math.cos(a) * r * 1.9, Math.sin(a) * r * 1.9, 0]);
      }
      break;
    }
  }
  return lines(p);
}

export interface LightHelperProps {
  type: LightType;
  angleDeg: number;
  width: number;
  height: number;
  color: string;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
  onContextMenu?: (e: ThreeEvent<MouseEvent>) => void;
}

export function LightHelper({ type, angleDeg, width, height, color, onClick, onContextMenu }: LightHelperProps) {
  const geometry = useMemo(() => helperLines(type, { angleDeg, width, height }), [type, angleDeg, width, height]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const handle = type === 'practical' ? 0.04 : type === 'sun' ? 0.09 : 0.06;
  return (
    <>
      <lineSegments geometry={geometry} raycast={noRaycast} renderOrder={10}>
        <lineBasicMaterial color={color} toneMapped={false} depthTest={type !== 'practical'} transparent opacity={0.95} />
      </lineSegments>
      {type === 'area' ? (
        <mesh onClick={onClick} onContextMenu={onContextMenu}>
          <planeGeometry args={[width, height]} />
          <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.12} side={DoubleSide} depthWrite={false} />
        </mesh>
      ) : (
        <mesh onClick={onClick} onContextMenu={onContextMenu}>
          <sphereGeometry args={[handle, 12, 8]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
      )}
    </>
  );
}
