// The soft furniture's two surfaces (engine/press.ts' dents): as baked, and cut finer (engine/refine.ts) while somebody low
// is on it or beside it. The finer one is only on the mesh while a frame is drawn: the camera's raycasts and the rest of
// the house keep the baked one (and its tree), and a couch nobody sits on costs nothing.
import { Box3, type BufferGeometry, type Mesh, type Vector3 } from 'three';
import { refine } from './refine.ts';

/** How far round a piece somebody's middle counts as on it (m). */
const REACH = 0.75;

interface Piece {
  mesh: Mesh;
  coarse: BufferGeometry;
  fine: BufferGeometry;
  box: Box3;
}

export class SoftPieces {
  private readonly pieces: Piece[] = [];
  private shown: Piece[] = [];

  add(mesh: Mesh): void {
    mesh.updateWorldMatrix(true, false);
    const fine = refine(mesh.geometry, mesh.matrixWorld);
    const box = new Box3().setFromObject(mesh).expandByScalar(REACH);
    this.pieces.push({ mesh, coarse: mesh.geometry, fine, box });
  }

  /** For this frame's drawing: the finer surface where one of these middles is. */
  draw(middles: readonly Vector3[]): void {
    for (const p of this.pieces) {
      if (!middles.some((m) => p.box.containsPoint(m))) continue;
      p.mesh.geometry = p.fine;
      this.shown.push(p);
    }
  }

  /** After the frame. */
  drawn(): void {
    for (const p of this.shown) p.mesh.geometry = p.coarse;
    this.shown = [];
  }
}
