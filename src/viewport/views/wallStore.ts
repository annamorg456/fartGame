// Dollhouse state shared with props (SPEC §9.2): the room's wall planes and the sides hidden from the camera right
// now. Wall-mounted props (asset tag "wall") hide with the wall they hang on. Derived viewport state only.
import { create } from 'zustand';
import type { WallPlane } from '../../rooms/wallVisibility.ts';

export interface WallState {
  planes: WallPlane[];
  hidden: string[];
}

export const useWalls = create<WallState>()(() => ({ planes: [], hidden: [] }));
