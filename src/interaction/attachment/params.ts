// The six Placement values as named, keyable params (SPEC §33.2, §35): B14's placement tracks key them by id.
// Pure: get/set work on any object shaped like an Attachment (an Immer draft included).
import type { PlacementValues } from './model.ts';

export type PlacementKey = 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'roll';

export interface PlacementParam {
  /** Timeline param id, e.g. 'attachment.offset.z'. */
  id: string;
  key: PlacementKey;
  /** Placement section label (the first word is the positive direction). */
  label: string;
  unit: 'm' | 'deg';
  /** Half range shown by the slider (it re-centers past the ends; values are unbounded). */
  span: number;
  /** Base step (Shift ×0.1, Ctrl ×10). */
  step: number;
  get: (p: PlacementValues) => number;
  set: (p: PlacementValues, value: number) => void;
}

const offsetParam = (key: 'x' | 'y' | 'z', axis: 0 | 1 | 2, label: string): PlacementParam => ({
  id: `attachment.offset.${key}`, key, label, unit: 'm', span: 1, step: 0.01,
  get: (p) => p.offset[axis],
  set: (p, value) => {
    p.offset[axis] = value;
  },
});

const rotationParam = (key: 'yaw' | 'pitch' | 'roll', label: string): PlacementParam => ({
  id: `attachment.rotation.${key}`, key, label, unit: 'deg', span: 180, step: 1,
  get: (p) => p.rotationDeg[key],
  set: (p, value) => {
    p.rotationDeg[key] = value;
  },
});

/** In Placement section order: Forward/Back, Left/Right, Up/Down, Yaw, Pitch, Roll. */
export const PLACEMENT_PARAMS: readonly PlacementParam[] = [
  offsetParam('z', 2, 'Forward/Back'),
  offsetParam('x', 0, 'Left/Right'),
  offsetParam('y', 1, 'Up/Down'),
  rotationParam('yaw', 'Yaw'),
  rotationParam('pitch', 'Pitch'),
  rotationParam('roll', 'Roll'),
];

export function placementParam(key: PlacementKey): PlacementParam {
  const param = PLACEMENT_PARAMS.find((p) => p.key === key);
  if (!param) throw new Error(`Unknown placement key ${key}`);
  return param;
}

/** Values are unbounded but finite; stored rounded (0.1 mm, 0.01°) for clean files. */
export function cleanPlacementValue(param: PlacementParam, value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const f = param.unit === 'm' ? 10000 : 100;
  const r = Math.round(value * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
