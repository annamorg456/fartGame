import { describe, expect, it } from 'vitest';
import { addCamera, setActiveCamera, setCamera, setCameraView } from './commands/camera.ts';
import { addEntity, duplicateEntities, removeEntities, setTransform } from './commands/entities.ts';
import { createCamera, createCharacter, createEmptyDocument, createProp } from './factory.ts';
import { parseProject, serializeProject } from './serialize.ts';
import { createDocStore } from './store.ts';
import type { CameraEntity } from './types.ts';

function setup() {
  const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
  docs.dispatch(addEntity, { entity: createCharacter('hero', 'female', 'Hero') });
  docs.dispatch(addEntity, { entity: createProp('vase', 'prop.vase', 'Vase', [1, 0, 0]) });
  const cam = (id: string): CameraEntity => docs.store.getState().doc.entities[id] as CameraEntity;
  return { docs, cam, doc: () => docs.store.getState().doc };
}

describe('camera commands (C1)', () => {
  it('the first camera becomes active; later ones do not', () => {
    const { docs, doc } = setup();
    docs.dispatch(addCamera, { entity: createCamera('cam1', 'Camera 1') });
    docs.dispatch(addCamera, { entity: createCamera('cam2', 'Camera 2') });
    expect(doc().activeCameraId).toBe('cam1');
    docs.dispatch(setActiveCamera, { id: 'cam2' });
    expect(doc().activeCameraId).toBe('cam2');
    docs.dispatch(setActiveCamera, { id: 'hero' });
    expect(doc().activeCameraId).toBe('cam2');
    docs.undo();
    expect(doc().activeCameraId).toBe('cam1');
  });

  it('patches are nested, clamped, and never target the camera itself', () => {
    const { docs, cam } = setup();
    docs.dispatch(addCamera, { entity: createCamera('cam1', 'Camera 1') });
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { focalLengthMm: 1000, dof: { fStop: 0.1 }, effects: { grain: 3 } } });
    expect(cam('cam1').focalLengthMm).toBe(300);
    expect(cam('cam1').dof.fStop).toBe(0.95);
    expect(cam('cam1').dof.enabled).toBe(false);
    expect(cam('cam1').effects).toEqual({ vignette: 0, grain: 1, motionBlur: 0 });
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { lookAt: { targetId: 'cam1' }, follow: { targetId: 'cam1' } } });
    expect(cam('cam1').lookAt).toBeUndefined();
    expect(cam('cam1').follow).toBeUndefined();
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { follow: { targetId: 'hero', offset: [0, 1, 3] } } });
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { follow: { smoothing: 9 } } });
    expect(cam('cam1').follow).toEqual({ targetId: 'hero', offset: [0, 1, 3], space: 'world', smoothing: 3 });
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { follow: null } });
    expect('follow' in cam('cam1')).toBe(false);
  });

  it('removing a target drops constraints and focus; removing the active camera hands over', () => {
    const { docs, cam, doc } = setup();
    docs.dispatch(addCamera, { entity: createCamera('cam1', 'Camera 1') });
    docs.dispatch(addCamera, { entity: createCamera('cam2', 'Camera 2') });
    docs.dispatch(setCamera, {
      ids: ['cam2'],
      patch: { lookAt: { targetId: 'hero' }, follow: { targetId: 'vase' }, dof: { enabled: true, focus: { type: 'target', targetId: 'hero' } } },
    });
    docs.dispatch(removeEntities, { ids: ['hero', 'cam1'] });
    expect(cam('cam2').lookAt).toBeUndefined();
    expect(cam('cam2').follow?.targetId).toBe('vase');
    expect(cam('cam2').dof.focus).toEqual({ type: 'distance', distance: 3 });
    expect(doc().activeCameraId).toBe('cam2');
    docs.undo();
    expect(cam('cam2').lookAt).toEqual({ targetId: 'hero' });
    expect(doc().activeCameraId).toBe('cam1');
  });

  it('cameras keep scale 1; set camera to view is one step and clears roll', () => {
    const { docs, cam } = setup();
    docs.dispatch(addCamera, { entity: createCamera('cam1', 'Camera 1') });
    docs.dispatch(setTransform, { id: 'cam1', transform: { scale: [2, 2, 2] } });
    expect(cam('cam1').transform.scale).toEqual([1, 1, 1]);
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { rollDeg: 12 } });
    docs.dispatch(setCameraView, { id: 'cam1', position: [1, 2, 3], rotationDeg: [-10, 20, 0], focalLengthMm: 24.4 });
    expect(cam('cam1').transform.position).toEqual([1, 2, 3]);
    expect(cam('cam1').rollDeg).toBe(0);
    expect(cam('cam1').focalLengthMm).toBe(24.4);
    docs.undo();
    expect(cam('cam1').rollDeg).toBe(12);
    docs.dispatch(duplicateEntities, { pairs: [{ from: 'cam1', to: 'cam1b' }], offset: [0.5, 0, 0.5] });
    expect(cam('cam1b').kind).toBe('camera');
  });

  it('round-trips through the project file; stale references are dropped on load', () => {
    const { docs, doc } = setup();
    docs.dispatch(addCamera, { entity: createCamera('cam1', 'Camera 1') });
    docs.dispatch(setCamera, { ids: ['cam1'], patch: { lookAt: { targetId: 'hero', bone: 'head' }, shake: { enabled: true, type: 'impact', triggerAt: 1 } } });
    const loaded = parseProject(serializeProject(doc()));
    expect(loaded.entities.cam1).toEqual(doc().entities.cam1);
    expect(loaded.activeCameraId).toBe('cam1');
    const raw = JSON.parse(serializeProject(doc())) as { entities: Record<string, unknown>; order: string[]; activeCameraId: string };
    delete raw.entities.hero;
    raw.order = raw.order.filter((id) => id !== 'hero');
    const pruned = parseProject(JSON.stringify(raw));
    expect((pruned.entities.cam1 as CameraEntity).lookAt).toBeUndefined();
  });
});
