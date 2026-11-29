import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { gameRelease } from './tools/viteGameRelease.ts';
import { threeMorphHook } from './tools/viteThreeMorphHook.ts';

const root = import.meta.dirname;

// Same resolution order as asset-pipeline/node/paths.ts: env, config/local.json, default.
// The dev hub reads raw downloaded sources from the pipeline work dir (outside the repo).
function pipelineWorkDir(): string | null {
  const localConfig = join(root, 'asset-pipeline', 'config', 'local.json');
  const fromConfig = existsSync(localConfig)
    ? (JSON.parse(readFileSync(localConfig, 'utf8')) as { workDir?: string }).workDir
    : undefined;
  const dir = resolve(process.env.SS_PIPELINE_WORK ?? fromConfig ?? join(root, 'asset-pipeline', '.work'));
  return existsSync(dir) ? dir : null;
}

const workDir = pipelineWorkDir();

/**
 * `vite build` builds the game alone (E3C): game.html, no studio page or code, only the baked files it loads
 * (tools/viteGameRelease.ts), relative addresses (itch.io serves a game from a subfolder). SS_STUDIO_BUILD=1
 * (npm run build:studio, the studio's own checks) builds the studio editor and the game page with all of public/.
 */
const studioBuild = !!process.env.SS_STUDIO_BUILD;

export default defineConfig(({ command }) => ({
  base: command === 'build' && !studioBuild ? './' : '/',
  // PERF11: packed morph textures need a hook in three's WebGLMorphtargets (builds and pre-bundled dev deps).
  plugins: [react(), threeMorphHook(), ...(studioBuild ? [] : [gameRelease(root)])],
  optimizeDeps: { rolldownOptions: { plugins: [threeMorphHook()] } },
  // R1: the video encoder Worker imports Mediabunny as an ES module.
  worker: { format: 'es' },
  define: {
    __SS_WORK_DIR__: JSON.stringify(workDir && command === 'serve' ? workDir.replace(/\\/g, '/') : ''),
  },
  build: {
    copyPublicDir: studioBuild,
    rolldownOptions: {
      input: { game: join(root, 'game.html') },
    },
  },
  server: {
    // The game fork: 5190 (the studio uses 5180, its exports 5182 and 5183; 5173 is another local project). A
    // parallel lane sets its own port through GAME_PORT (docs/GAME_LANES.md).
    port: Number(process.env.GAME_PORT) || 5190,
    strictPort: true,
    fs: { allow: [root, ...(workDir ? [workDir] : [])] },
  },
}));
