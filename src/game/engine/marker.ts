// The tutorial's floor marker (docs/work/W2-tutorial.md step 2): a glowing ring on the floor where he should walk,
// pulsing gently. An unlit sRGB map on a transparent plane, the same material settings as the characters' blob shadow
// (character.ts), so it draws with a program the loading screen already compiled (none is added during play). No React.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Scene, type Vector3 } from 'three';

const SIZE = 128;
/** The ring's diameter on the floor (m). */
const DIAMETER = 1.1;

function ringTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const g = c.getContext('2d')!;
  const mid = SIZE / 2;
  // A soft glow, then a bright ring, then a faint fill: readable on the light wood floor and on the rugs.
  const glow = g.createRadialGradient(mid, mid, mid * 0.5, mid, mid, mid);
  glow.addColorStop(0, 'rgba(255,214,90,0)');
  glow.addColorStop(0.72, 'rgba(255,214,90,0.55)');
  glow.addColorStop(1, 'rgba(255,214,90,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, SIZE, SIZE);
  g.strokeStyle = 'rgba(255,236,160,0.95)';
  g.lineWidth = SIZE * 0.07;
  g.beginPath();
  g.arc(mid, mid, mid * 0.72, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(255,214,90,0.18)';
  g.beginPath();
  g.arc(mid, mid, mid * 0.66, 0, Math.PI * 2);
  g.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export class FloorMarker {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private t = 0;

  constructor() {
    const material = new MeshBasicMaterial({ map: ringTexture(), transparent: true, depthWrite: false });
    this.mesh = new Mesh(new PlaneGeometry(DIAMETER, DIAMETER), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'tutorial-marker';
    this.mesh.visible = false;
  }

  /** On the floor at x, z (or hidden with null). */
  place(at: { x: number; z: number } | null): void {
    this.mesh.visible = !!at;
    if (at) this.mesh.position.set(at.x, 0.02, at.z);
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  /** Where the arrow over it points (a little above the floor). */
  point(out: Vector3): Vector3 {
    return out.set(this.mesh.position.x, 0.25, this.mesh.position.z);
  }

  /** The pulse (scale and brightness). */
  update(dt: number): void {
    if (!this.mesh.visible) return;
    this.t += dt;
    const k = 0.5 + 0.5 * Math.sin(this.t * 3.2);
    this.mesh.scale.setScalar(0.92 + 0.12 * k);
    this.mesh.material.opacity = 0.7 + 0.3 * k;
  }

  addTo(scene: Scene): void {
    if (!this.mesh.parent) scene.add(this.mesh);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}
