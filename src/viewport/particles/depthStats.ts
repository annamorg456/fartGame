// PERF3 (SPEC §45.3): which source the soft-particle depth used in the last frame (ParticleDepth.tsx writes it; the
// perf HUD and the render probe read it).

export type ParticleDepthSource = 'off' | 'composer' | 'prepass' | 'casters';

export const particleDepthStats: { source: ParticleDepthSource } = { source: 'off' };
