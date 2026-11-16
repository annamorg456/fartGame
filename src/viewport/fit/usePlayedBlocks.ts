// Follow-up #44: a character view publishes the blocks it plays for the Fit layer (fitBlocks.ts) and has the arms of
// its upper clips measured as they load (the same cached clips the mixer plays: the character's variants once its
// runtime is mounted; applyFit asks again every frame).
import { useEffect } from 'react';
import { loadClip, type ClipAssetSource } from '../../animation/clips/loader.ts';
import type { Sex } from '../../animation/clips/catalog.ts';
import type { Id } from '../../document/types.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { measureClipArms, playedBlocksById, type PlayedBlocks } from './fitBlocks.ts';

export function usePlayedBlocks(id: Id, blocks: PlayedBlocks | undefined, sex: Sex | undefined, source: ClipAssetSource | null): void {
  useEffect(() => {
    playedBlocksById.set(id, blocks ?? {});
    if (sex && source) {
      const runtime = characterRuntimes.get(id);
      const played = (clipId: string): string => runtime?.playedClipId(clipId) ?? clipId;
      measureClipArms(sex, new Set((blocks?.upper ?? []).map((b) => played(b.clipId))), (clipId) => loadClip(source, clipId, sex),
        (clipId) => source.get(clipId)?.clip?.activeArms);
    }
    return () => {
      playedBlocksById.delete(id);
    };
  }, [id, blocks, sex, source]);
}
