// The fart smoke's rules (engine/clouds.ts; the user, 2026-11-30: green, sometimes brown for a deadly one, and a trail
// that keeps rising from her hips).
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BROWN_SHARE, Clouds, type FartFrom, fartTint, fartWay, PRESSED, STINK_HIPS, stinkStrength, WISP_EVERY } from './clouds.ts';

const KINDS = ['puff', 'long', 'deadly', 'silent', 'sputter', 'squeak', 'wet'];

describe('the smoke\'s colour', () => {
  it('is green for every kind (green over red, far over blue), never near white', () => {
    for (const kind of [...KINDS, 'something else']) {
      const [r, g, b] = fartTint(kind, 0.99);
      expect(g, kind).toBeGreaterThanOrEqual(r);
      expect(g - b, kind).toBeGreaterThan(0.25);
      expect(Math.max(r, g, b), kind).toBeLessThan(0.75);
    }
  });

  it('is brown for some of the deadly ones only', () => {
    const [r, g, b] = fartTint('deadly', BROWN_SHARE - 0.01);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(fartTint('deadly', BROWN_SHARE)).not.toEqual([r, g, b]);
    expect(fartTint('puff', 0)).toEqual(fartTint('puff', 0.9));
  });
});

/** Where every puff of a fresh cloud is after `t` seconds (the shader's own path), and which are at his lens. */
function puffs(clouds: Clouds, t: number): { at: Vector3; lens: boolean }[] {
  const g = clouds.mesh.geometry;
  const [birth, vel, color] = ['iBirth', 'iVel', 'iColor'].map((n) => g.getAttribute(n)!) as [ReturnType<typeof g.getAttribute>, ReturnType<typeof g.getAttribute>, ReturnType<typeof g.getAttribute>];
  const out: { at: Vector3; lens: boolean }[] = [];
  for (let k = 0; k < birth.count; k++) {
    if (birth.getW(k) < -1) continue;
    const go = (1 - Math.exp(-t * 0.9)) / 0.9;
    out.push({ at: new Vector3(birth.getX(k) + vel.getX(k) * go, birth.getY(k) + vel.getY(k) * go, birth.getZ(k) + vel.getZ(k) * go), lens: vel.getW(k) < 0 && color.getW(k) < 0 });
  }
  return out;
}

describe('where it goes', () => {
  /** A girl on his face: her bottom at 0.24 m, back-down; his eyes under it. */
  const onFace = (): FartFrom => ({ at: new Vector3(0, 0.24, 0), dir: new Vector3(0, -0.6, -0.8), side: new Vector3(1, 0, 0), face: new Vector3(0, 0.18, -0.03) });

  it('is pressed on a face it sits on, blown at one a little way off, free otherwise', () => {
    expect(fartWay(onFace())).toBe('pressed');
    expect(fartWay({ ...onFace(), face: new Vector3(0, 0.1, -0.4) })).toBe('aimed');
    // In front of her, or far off.
    expect(fartWay({ ...onFace(), face: new Vector3(0, 1, 0.6) })).toBe('free');
    expect(fartWay({ ...onFace(), face: new Vector3(0, 0.2, -3) })).toBe('free');
    expect(fartWay({ ...onFace(), face: null })).toBe('free');
    expect(PRESSED).toBeLessThan(0.25);
  });

  it('pressed, it goes into him and out at both sides, not into the girl behind her', () => {
    const clouds = new Clouds();
    clouds.fart(onFace(), 'puff', 1);
    const at = puffs(clouds, 4);
    expect(at.length).toBeGreaterThan(8);
    // Another girl sits back to back with her: nothing is blown 35 cm behind her.
    for (const p of at) expect(Math.abs(p.at.z), 'behind her').toBeLessThan(0.35);
    expect(at.some((p) => p.at.x > 0.25)).toBe(true);
    expect(at.some((p) => p.at.x < -0.25)).toBe(true);
    expect(at.filter((p) => Math.hypot(p.at.x, p.at.z) < 0.3 && p.at.y < 0.4).length).toBeGreaterThan(2);
  });

  it('starts on her bottom, not behind it', () => {
    const clouds = new Clouds();
    clouds.fart({ at: new Vector3(0, 0.9, 0), dir: new Vector3(0, -0.5, -0.86), side: new Vector3(1, 0, 0), face: null }, 'puff', 1);
    for (const p of puffs(clouds, 0)) expect(p.at.distanceTo(new Vector3(0, 0.9, 0))).toBeLessThan(0.05);
    // Then the way it points.
    for (const p of puffs(clouds, 3)) expect(p.at.z).toBeLessThan(0);
  });

  it('comes at his eyes in his own view only', () => {
    const eye = new PerspectiveCamera();
    eye.position.set(0, 0.15, -0.1);
    eye.lookAt(0, 0.3, 0.1);
    eye.updateMatrixWorld();
    const film = new Clouds();
    film.fart(onFace(), 'puff', 1);
    expect(puffs(film, 1).some((p) => p.lens)).toBe(false);
    const clouds = new Clouds();
    clouds.fart({ ...onFace(), lens: eye }, 'puff', 1);
    const at = puffs(clouds, 3).filter((p) => p.lens);
    expect(at.length).toBeGreaterThan(8);
    const ahead = new Vector3();
    eye.getWorldDirection(ahead);
    for (const p of at) {
      const d = p.at.clone().sub(eye.position);
      expect(d.dot(ahead), 'in front of him').toBeGreaterThan(0);
      expect(d.length(), 'at his eyes').toBeLessThan(0.75);
    }
  });
});

describe('her stinky hips', () => {
  it('keeps smelling for a while, thinning out over the second half', () => {
    expect(stinkStrength(STINK_HIPS, STINK_HIPS)).toBe(1);
    expect(stinkStrength(STINK_HIPS / 2, STINK_HIPS)).toBe(1);
    expect(stinkStrength(STINK_HIPS / 4, STINK_HIPS)).toBeCloseTo(0.5, 5);
    expect(stinkStrength(0, STINK_HIPS)).toBe(0);
  });

  it('rises from wherever her hips are, one smell per girl, and stops', () => {
    const clouds = new Clouds();
    let asked = 0;
    const source = (at: Vector3, back: Vector3): boolean => {
      asked++;
      at.set(asked, 0.9, 0);
      back.set(0, 0, 1);
      return true;
    };
    clouds.stink('sophie', source, 'puff', 2);
    clouds.stink('sophie', source, 'deadly', 2);
    expect(clouds.stinking).toBe(1);
    for (let t = 0; t < 1; t += 1 / 60) clouds.update(1 / 60);
    expect(asked).toBeGreaterThan(0.4 / WISP_EVERY / 2);
    for (let t = 0; t < 1.2; t += 1 / 60) clouds.update(1 / 60);
    expect(clouds.stinking).toBe(0);
    const before = asked;
    clouds.update(1);
    expect(asked).toBe(before);
  });

  it('ends with the clouds cleared', () => {
    const clouds = new Clouds();
    clouds.stink('maya', () => true, 'puff');
    clouds.clear();
    expect(clouds.stinking).toBe(0);
  });
});
