// Hand props (SPEC §7.4): a phone and a book, built procedurally (self-made, no asset). Each prop is modelled in
// its own grip frame: +Y along the hand (toward the fingers), +Z out of the palm (the phone screen faces +Z), origin
// where the palm touches it. Follow-up #45 (SPEC §49.3): a lipstick and a makeup brush, held in a pinch with their tip
// past the fingers (`HAND_PROP_TIPS`: where the tip is, for hands that put it on a face).
import { BoxGeometry, ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three';

export type HandPropKind = 'phone' | 'book' | 'lipstick' | 'brush' | 'pendulum' | 'sock' | 'tshirt' | 'boxers';

/** Follow-up #45: the working tip of a prop in its grip frame (m along +Y), or null for props held as a whole. */
export const HAND_PROP_TIPS: Readonly<Record<HandPropKind, number | null>> = {
  phone: null, book: null, lipstick: 0.066, brush: 0.1, pendulum: null, sock: null, tshirt: null, boxers: null,
};

/**
 * Follow-up #61: props that hang from the pinch (their `hang` group points straight down whatever the hand does,
 * HandPropSlot.swing): the hypnotist's pendulum swings side to side (radians, seconds per swing), the laundry barely.
 */
export const HANGING: Partial<Readonly<Record<HandPropKind, { swing: number; period: number }>>> = {
  pendulum: { swing: 0.45, period: 1.6 }, sock: { swing: 0.06, period: 2.4 }, tshirt: { swing: 0.04, period: 2.8 }, boxers: { swing: 0.05, period: 2.6 },
};

const materials = new Map<string, MeshStandardMaterial>();
function material(key: string, make: () => MeshStandardMaterial): MeshStandardMaterial {
  let m = materials.get(key);
  if (!m) {
    m = make();
    materials.set(key, m);
  }
  return m;
}

function box(w: number, h: number, d: number, mat: MeshStandardMaterial, z: number): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), mat);
  mesh.position.z = z;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A round part along +Y from y0 to y1 (radii at both ends; a cone when one is 0). */
function round(r0: number, r1: number, y0: number, y1: number, mat: MeshStandardMaterial, segments = 16): Mesh {
  const geometry = r1 <= 0 ? new ConeGeometry(r0, y1 - y0, segments) : new CylinderGeometry(r1, r0, y1 - y0, segments);
  const mesh = new Mesh(geometry, mat);
  mesh.position.y = (y0 + y1) / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Lipstick: a dark case Ø 18 mm, a gold collar and the slanted red bullet (tip at HAND_PROP_TIPS.lipstick). */
function lipstick(group: Group): void {
  const caseMat = material('lipstick.case', () => new MeshStandardMaterial({ color: '#1a1416', roughness: 0.3, metalness: 0.5 }));
  const metal = material('lipstick.metal', () => new MeshStandardMaterial({ color: '#c9a45a', roughness: 0.25, metalness: 0.9 }));
  const red = material('lipstick.red', () => new MeshStandardMaterial({ color: '#b0203a', roughness: 0.35 }));
  group.add(round(0.009, 0.009, -0.025, 0.035, caseMat));
  group.add(round(0.0075, 0.0075, 0.035, 0.046, metal));
  const bullet = round(0.006, 0.006, 0.046, 0.06, red);
  group.add(bullet);
  const tip = round(0.006, 0, 0.06, HAND_PROP_TIPS.lipstick ?? 0.066, red);
  tip.rotation.z = 0.35;
  group.add(tip);
}

/** Makeup brush: a 12 cm wooden handle, a metal ferrule and a soft rose tuft (tip at HAND_PROP_TIPS.brush). */
function brush(group: Group): void {
  const wood = material('brush.wood', () => new MeshStandardMaterial({ color: '#2b1d17', roughness: 0.45 }));
  const metal = material('brush.metal', () => new MeshStandardMaterial({ color: '#bfc3c8', roughness: 0.3, metalness: 0.9 }));
  const tuft = material('brush.tuft', () => new MeshStandardMaterial({ color: '#e9b7b0', roughness: 0.95 }));
  group.add(round(0.0035, 0.0045, -0.05, 0.05, wood));
  group.add(round(0.0055, 0.0065, 0.05, 0.07, metal));
  group.add(round(0.0075, 0.009, 0.07, 0.085, tuft));
  group.add(round(0.009, 0, 0.085, HAND_PROP_TIPS.brush ?? 0.1, tuft));
}

/** A flat piece of cloth hanging in the hang group: w × h, its top edge `top` m under the pinch, x off centre. */
function cloth(w: number, h: number, mat: MeshStandardMaterial, top: number, x = 0, tilt = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, 0.012), mat);
  mesh.position.set(x, -top - h / 2, 0);
  mesh.rotation.z = tilt;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Follow-up #61: the hanging props (self-made): built along −Y from the pinch inside a `hang` group. */
function hanging(kind: HandPropKind, hang: Group): void {
  if (kind === 'pendulum') {
    // A thin gold chain (24 cm) and a polished gold weight with a small point under it.
    const gold = material('pendulum.gold', () => new MeshStandardMaterial({ color: '#e0b04a', roughness: 0.18, metalness: 1, emissive: '#3a2600', emissiveIntensity: 0.25 }));
    hang.add(round(0.0012, 0.0012, -0.24, 0, gold, 6));
    hang.add(round(0.02, 0.02, -0.28, -0.24, gold, 20));
    const point = round(0.02, 0, -0.3, -0.28, gold, 20);
    point.rotation.x = Math.PI;
    hang.add(point);
  } else if (kind === 'sock') {
    // A white sports sock with a red band: the leg (22 cm) and the foot turned forward.
    const white = material('sock.white', () => new MeshStandardMaterial({ color: '#eceae4', roughness: 0.95 }));
    const band = material('sock.band', () => new MeshStandardMaterial({ color: '#c0303a', roughness: 0.9 }));
    hang.add(round(0.034, 0.034, -0.03, 0, band));
    hang.add(round(0.032, 0.034, -0.22, -0.03, white));
    const foot = round(0.031, 0.03, 0, 0.13, white);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(0, -0.215, 0.06);
    hang.add(foot);
  } else if (kind === 'tshirt') {
    // A blue T-shirt held by the collar: the body (46 × 54 cm) and the two short sleeves.
    const blue = material('tshirt.blue', () => new MeshStandardMaterial({ color: '#2f6fd0', roughness: 0.92 }));
    hang.add(cloth(0.46, 0.54, blue, 0.01));
    hang.add(cloth(0.17, 0.15, blue, 0.03, -0.28, -0.5));
    hang.add(cloth(0.17, 0.15, blue, 0.03, 0.28, 0.5));
  } else {
    // Red boxer shorts held by the waistband: the band, the seat and the two legs.
    const red = material('boxers.red', () => new MeshStandardMaterial({ color: '#c8323c', roughness: 0.9 }));
    const band = material('boxers.band', () => new MeshStandardMaterial({ color: '#f2f0ea', roughness: 0.85 }));
    hang.add(cloth(0.36, 0.045, band, 0.005));
    hang.add(cloth(0.36, 0.14, red, 0.05));
    hang.add(cloth(0.17, 0.13, red, 0.19, -0.095));
    hang.add(cloth(0.17, 0.13, red, 0.19, 0.095));
  }
}

export function buildHandProp(kind: HandPropKind): Group {
  const group = new Group();
  group.name = `handprop:${kind}`;
  if (kind === 'phone') {
    const body = material('phone.body', () => new MeshStandardMaterial({ color: '#1d1f24', roughness: 0.35, metalness: 0.4 }));
    const screen = material('phone.screen', () => new MeshStandardMaterial({ color: '#0d1830', emissive: '#3b6fd6', emissiveIntensity: 0.45, roughness: 0.15 }));
    group.add(box(0.072, 0.148, 0.008, body, 0.004));
    group.add(box(0.066, 0.138, 0.001, screen, 0.0085));
  } else if (kind === 'book') {
    const cover = material('book.cover', () => new MeshStandardMaterial({ color: '#8c2f39', roughness: 0.7 }));
    const pages = material('book.pages', () => new MeshStandardMaterial({ color: '#efe7d2', roughness: 0.9 }));
    group.add(box(0.15, 0.22, 0.004, cover, 0.002));
    group.add(box(0.142, 0.212, 0.022, pages, 0.015));
    group.add(box(0.15, 0.22, 0.004, cover, 0.028));
  } else if (kind === 'lipstick') lipstick(group);
  else if (kind === 'brush') brush(group);
  else {
    const hang = new Group();
    hang.name = 'hang';
    hanging(kind, hang);
    group.add(hang);
  }
  return group;
}
