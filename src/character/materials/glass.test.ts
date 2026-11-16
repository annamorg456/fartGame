import { BoxGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { applyGlassMode, CHEAP_GLASS_OPACITY, glassModeFor, isGlass } from './glass.ts';

describe('glass modes (BOX1)', () => {
  it('swaps physical glass for a cheap transparent material and back; other materials stay', () => {
    const glass = new MeshPhysicalMaterial({ name: 'glass', transmission: 1, roughness: 0.04 });
    const frame = new MeshStandardMaterial({ name: 'frame' });
    const root = new Group();
    const pane = new Mesh(new BoxGeometry(), glass);
    pane.castShadow = true;
    const body = new Mesh(new BoxGeometry(), frame);
    root.add(pane, body);

    expect(applyGlassMode(root, glassModeFor(false))).toBe(true);
    const cheap = pane.material as MeshStandardMaterial;
    expect(isGlass(cheap)).toBe(false);
    expect(cheap.transparent).toBe(true);
    expect(cheap.depthWrite).toBe(false);
    expect(cheap.opacity).toBe(CHEAP_GLASS_OPACITY);
    expect(pane.castShadow).toBe(false);
    expect(body.material).toBe(frame);

    applyGlassMode(root, 'cheap');
    expect(pane.material).toBe(cheap);
    applyGlassMode(root, glassModeFor(true));
    expect(pane.material).toBe(glass);
    expect(applyGlassMode(new Group().add(new Mesh(new BoxGeometry(), frame)), 'cheap')).toBe(false);
  });

  it('PERF3: the editor profile asks for thin glass; Final and renders keep physical glass', () => {
    expect(glassModeFor(true, false, 'thin')).toBe('thin');
    expect(glassModeFor(true, false, 'physical')).toBe('physical');
    expect(glassModeFor(false, false, 'thin')).toBe('cheap');
    expect(glassModeFor(true, true, 'physical')).toBe('thin');
  });
});
