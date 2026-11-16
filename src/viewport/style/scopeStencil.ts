// The room stencil bit of the anime frame (ANIME5, SPEC §46.5): the anime edge pass's "Room only" scope draws lines
// only where the room shell or a room-owned prop is the visible surface. Their toon variants write STENCIL_ROOM
// wherever their fragments pass the depth test; every other styled material (characters, props, blankets, the shadow
// catcher, hull outlines) clears it the same way, so the bit always belongs to the front-most styled surface whatever
// the draw order. Only the room bit is written (write mask): the window glass keeps writing STENCIL_WINDOW with every
// bit, so its pixels are never room and the backdrop test is unchanged. Source materials are never touched (§46.0):
// these fields live on the variants, which only anime frames draw. Stencil state is GL state, not a program change.
import { AlwaysStencilFunc, KeepStencilOp, type Material, ReplaceStencilOp } from 'three';
import { STENCIL_ROOM } from '../../rooms/roomRuntime.ts';

/** Sets a style material to mark (`room`) or clear the room bit where it draws. */
export function setScopeStencil(material: Material, room: boolean): void {
  material.stencilWrite = true;
  material.stencilFunc = AlwaysStencilFunc;
  material.stencilRef = room ? STENCIL_ROOM : 0;
  material.stencilFuncMask = 0xff;
  material.stencilWriteMask = STENCIL_ROOM;
  material.stencilFail = KeepStencilOp;
  material.stencilZFail = KeepStencilOp;
  material.stencilZPass = ReplaceStencilOp;
}

/**
 * The variant of a source: a source that already uses the stencil (the window glass) keeps its own state (copied by
 * the clone); everything else marks or clears the room bit.
 */
export function applyScopeStencil(variant: Material, source: Material, room: boolean): void {
  if (source.stencilWrite) return;
  setScopeStencil(variant, room);
}
