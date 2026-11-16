// Animation layers (SPEC §30.1, L1): plain data shared by the document, the Pose tab and the layered mixer. The Base
// layer is the Pose tab's default clip (PoseParams.clipId); the upper, head and additive layers each hold at most one
// action outside the timeline (B14 adds blocks per layer). Face (morphs only) has no clips yet (V1, P2).

/** Layers that hold actions on top of the base. */
export type ActionLayer = 'upper' | 'head' | 'additive';

export const ACTION_LAYERS: readonly ActionLayer[] = ['upper', 'head', 'additive'];

export const LAYER_LABELS: Readonly<Record<ActionLayer, string>> = { upper: 'Upper body', head: 'Head', additive: 'Additive' };

/** One action on a layer: the clip, its weight (0–1), speed (0.25–2×), start offset (s) and loop flag. */
export interface LayerAction {
  /** Manifest id, e.g. 'clip.waving'. */
  clipId: string;
  weight: number;
  speed: number;
  offset: number;
  /** On: the clip wraps. Off: it plays once and holds its last frame (repeating after a short hold in the editor). */
  loop: boolean;
}

export type LayerActions = Record<ActionLayer, LayerAction | null>;

export const NO_LAYER_ACTIONS: Readonly<LayerActions> = { upper: null, head: null, additive: null };

export const emptyLayerActions = (): LayerActions => ({ upper: null, head: null, additive: null });

export const LAYER_WEIGHT_RANGE = [0, 1] as const;
