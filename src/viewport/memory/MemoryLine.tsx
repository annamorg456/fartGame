// PERF11 (SPEC §45.11): the perf HUD's memory line: packed morph textures (and what three's dense layout would hold),
// the evictable caches (held / unused) with the evictions so far, and staged swaps in flight.
import { evictionStats } from '../../assets/eviction.ts';
import { morphPackingActive, morphTextureStats } from '../../character/morphs/morphState.ts';
import { transferStats } from '../../character/softTissue/correctiveMorphs.ts';
import { stagingStats } from '../../character/staging.ts';

const mb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(0);

export function MemoryLine() {
  const m = morphTextureStats;
  const e = evictionStats;
  return (
    <span title={`PERF11: morph textures packed (dense layout) · evictable caches held / unused (evicted so far) · staged swaps in flight (last ms)\nmorphs built at first draw ${m.builtSync}, prepared ahead ${m.builtStaged}; garment correctives kept ${transferStats.kept}, skipped ${transferStats.skipped}`}>
      morph {morphPackingActive() ? `${mb(m.bytes)} (${mb(m.denseBytes)})` : 'dense'} MB · cache {mb(e.cachedBytes)}/{mb(e.unusedBytes)} MB ({e.evicted} out)
      {stagingStats.pending > 0 ? ` · staging ${stagingStats.pending}` : stagingStats.staged > 0 ? ` · staged ${stagingStats.lastMs.toFixed(0)} ms` : ''}
    </span>
  );
}
