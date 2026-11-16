// project.json <-> SceneDoc. Parsing validates (zod) and migrates, and turns failures into readable messages.
import { migrate } from './migrations.ts';
import { sceneDocSchema } from './schema.ts';
import type { SceneDoc } from './types.ts';

export class ProjectFileError extends Error {
  constructor(message: string, readonly details: string[] = []) {
    super(message);
    this.name = 'ProjectFileError';
  }
}

export function serializeProject(doc: SceneDoc, now = new Date().toISOString()): string {
  return `${JSON.stringify({ ...doc, meta: { ...doc.meta, updatedAt: now } }, null, 2)}\n`;
}

export function parseProject(text: string): SceneDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectFileError('This is not a Scene Studio project: the file is not valid JSON.');
  }
  return parseProjectValue(raw);
}

/** Validates and migrates an already decoded document (project.json content, a template's `doc`). */
export function parseProjectValue(raw: unknown): SceneDoc {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ProjectFileError('This is not a Scene Studio project: unexpected file content.');
  }
  let migrated: Record<string, unknown>;
  try {
    migrated = migrate(raw as Record<string, unknown>);
  } catch (error) {
    throw new ProjectFileError((error as Error).message);
  }
  const result = sceneDocSchema.safeParse(migrated);
  if (!result.success) {
    const details = result.error.issues.slice(0, 8).map((issue) => `${issue.path.join('.') || '(file)'}: ${issue.message}`);
    throw new ProjectFileError('The project file is damaged or incomplete.', details);
  }
  return result.data;
}
