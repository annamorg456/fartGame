// The game's production build (E3C; vite.config.ts): beside the bundle, only what the game loads. The baked files pack.json
// names, packed (asset-pipeline/node/gameBuild/gameAssets.ts) into <out>/game; index.html (a copy of game.html, so the
// bare address of any static host opens the game); the hosts' own files of public/ (_redirects, _headers); credits.html
// (the CC-BY authors have to be named where the game is: public/assets/CREDITS.json) and the age gate's page untouched.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { writeGameAssets } from '../asset-pipeline/node/gameBuild/gameAssets.ts';
import { creditsPage } from './gameCredits.ts';

/** Files of public/ the hosts read (Netlify). */
const HOST_FILES = ['_redirects', '_headers'];

export function gameRelease(root: string): Plugin {
  let out = join(root, 'dist');
  let failed = false;
  return {
    name: 'game-release',
    apply: 'build',
    configResolved(config) {
      out = join(root, config.build.outDir);
    },
    buildEnd(error) {
      failed = !!error;
    },
    async closeBundle() {
      if (failed || !existsSync(join(out, 'game.html'))) return;
      const report = await writeGameAssets(join(root, 'public', 'game'), join(out, 'game'));
      const mb = (n: number): string => `${(n / 1e6).toFixed(1)} MB`;
      this.info(`game assets: ${report.files} files, ${mb(report.from)} as baked, ${mb(report.to)} shipped (${report.shared} shared images)`);
      copyFileSync(join(out, 'game.html'), join(out, 'index.html'));
      for (const f of HOST_FILES) if (existsSync(join(root, 'public', f))) copyFileSync(join(root, 'public', f), join(out, f));
      const credits = join(root, 'public', 'assets', 'CREDITS.json');
      if (existsSync(credits)) writeFileSync(join(out, 'credits.html'), creditsPage(JSON.parse(readFileSync(credits, 'utf8')) as Parameters<typeof creditsPage>[0]));
    },
  };
}
