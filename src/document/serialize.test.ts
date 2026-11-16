import { describe, expect, it } from 'vitest';
import { createEmptyDocument, createProp } from './factory.ts';
import { migrate } from './migrations.ts';
import { ProjectFileError, parseProject, serializeProject } from './serialize.ts';
import type { PropEntity, SceneDoc } from './types.ts';

function sampleDoc(): SceneDoc {
  const doc = createEmptyDocument('Sample', '2026-01-01T00:00:00.000Z');
  const plant = createProp('plant', 'prop.potted_plant_01', 'Plant', [0.5, 0, -1]);
  plant.transform.rotationDeg = [0, 33.5, 0];
  plant.materials = { leaves: { color: '#33aa44', roughness: 0.6 } };
  const table = { ...createProp('table', 'prop.side_table_01', 'Table'), locked: true, visible: false };
  doc.entities = { plant, table };
  doc.order = ['table', 'plant'];
  return doc;
}

function expectError(text: string, message: RegExp): ProjectFileError {
  try {
    parseProject(text);
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectFileError);
    expect((error as ProjectFileError).message).toMatch(message);
    return error as ProjectFileError;
  }
  throw new Error('expected parseProject to fail');
}

describe('project serialization', () => {
  it('round-trips a document, updating only updatedAt', () => {
    const doc = sampleDoc();
    const parsed = parseProject(serializeProject(doc, '2026-02-02T00:00:00.000Z'));
    expect(parsed).toEqual({ ...doc, meta: { ...doc.meta, updatedAt: '2026-02-02T00:00:00.000Z' } });
  });

  it('rejects non-JSON and non-object files with a readable message', () => {
    expectError('not json {', /not valid JSON/);
    expectError('[1, 2]', /unexpected file content/);
    expectError('"hello"', /unexpected file content/);
  });

  it('rejects files from a newer app version and files without a version', () => {
    expectError(JSON.stringify({ ...sampleDoc(), schemaVersion: 99 }), /newer Scene Studio/);
    const { schemaVersion: _drop, ...noVersion } = sampleDoc();
    expectError(JSON.stringify(noVersion), /no valid schemaVersion/);
  });

  it('lists the damaged fields', () => {
    const bad = sampleDoc() as unknown as { entities: { plant: { transform: { position: unknown } } } };
    bad.entities.plant.transform.position = [0, 'up', 0];
    const error = expectError(JSON.stringify(bad), /damaged or incomplete/);
    expect(error.details.join('\n')).toMatch(/entities\.plant\.transform\.position\.1/);
  });

  it('rejects inconsistent entity keys, parents and outliner order', () => {
    const doc = sampleDoc();
    expect(expectError(JSON.stringify({ ...doc, order: ['plant'] }), /damaged/).details.join()).toMatch(/order/);
    const orphan = sampleDoc();
    orphan.entities.plant = { ...orphan.entities.plant!, parentId: 'ghost' };
    expect(expectError(JSON.stringify(orphan), /damaged/).details.join()).toMatch(/missing parent/);
    const misKeyed = sampleDoc();
    misKeyed.entities.plant = { ...misKeyed.entities.plant!, id: 'other' };
    expect(expectError(JSON.stringify(misKeyed), /damaged/).details.join()).toMatch(/does not match/);
  });

  it('rejects unknown entity kinds and bad colors', () => {
    const doc = sampleDoc() as unknown as { entities: Record<string, Record<string, unknown>> };
    doc.entities.plant = { ...doc.entities.plant, kind: 'spaceship' };
    expectError(JSON.stringify(doc), /damaged/);
    const colors = sampleDoc();
    colors.entities.plant = { ...colors.entities.plant!, materials: { leaves: { color: 'green' } } } as PropEntity;
    expectError(JSON.stringify(colors), /damaged/);
  });
});

describe('migrations', () => {
  it('passes current documents through unchanged', () => {
    const raw = JSON.parse(serializeProject(sampleDoc())) as Record<string, unknown>;
    expect(migrate(raw)).toEqual(raw);
  });

  it('runs registered steps in order up to the target version', () => {
    const steps = {
      1: (doc: Record<string, unknown>) => ({ ...doc, log: ['1to2'] }),
      2: (doc: Record<string, unknown>) => ({ ...doc, log: [...(doc.log as string[]), '2to3'] }),
    };
    expect(migrate({ schemaVersion: 1 }, 3, steps)).toEqual({ schemaVersion: 3, log: ['1to2', '2to3'] });
    expect(migrate({ schemaVersion: 2, log: [] }, 3, steps)).toEqual({ schemaVersion: 3, log: ['2to3'] });
    expect(() => migrate({ schemaVersion: 1 }, 4, steps)).toThrow(/No migration from format 3/);
  });
});
