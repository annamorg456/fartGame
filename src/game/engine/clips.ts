// The baked clip sets (game-pack anims): one GLB of AnimationClips per set, its clips' metadata from pack.json.
import type { AnimationClip } from 'three';
import { type ClipMeta, loadGlb, loadPack } from './assets.ts';
import { calmArms } from './walkCalm.ts';

/** The roam clips whose arm swing is calmed. */
const CALM = new Set(['walk', 'sneak']);

export interface ClipSet {
  name: string;
  clips: Map<string, AnimationClip>;
  meta: Record<string, ClipMeta>;
}

const sets = new Map<string, Promise<ClipSet>>();

/** A set by name (roam-sophie, roam-him-<body>, cut-<body>, session-<body>), loaded once. */
export function clipSet(name: string): Promise<ClipSet> {
  let p = sets.get(name);
  if (!p) {
    p = (async () => {
      const pack = await loadPack();
      const entry = (pack.anims as Record<string, { glb: string; clips: Record<string, ClipMeta> }> | undefined)?.[name];
      if (!entry) throw new Error(`The clip set ${name} is not baked (npm run pipeline -- game-pack anims)`);
      const gltf = await loadGlb(entry.glb);
      const clips = new Map<string, AnimationClip>();
      // The roam walks with a calmer arm swing (engine/walkCalm.ts; GAME_FEEDBACK 1).
      for (const c of gltf.animations) clips.set(c.name, name.startsWith('roam-') && CALM.has(c.name) ? calmArms(c) : c);
      return { name, clips, meta: entry.clips };
    })();
    sets.set(name, p);
  }
  return p;
}

/** A clip of a set (throws when missing: a bake gap is a bug). */
export function clipOf(set: ClipSet, name: string): AnimationClip {
  const c = set.clips.get(name);
  if (!c) throw new Error(`${set.name}: no clip ${name}`);
  return c;
}
