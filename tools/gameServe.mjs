// `npm run game`: the game as players get it (docs/EFFICIENCY_PLAN.md §4.4): a game-only production build (game.html
// and its chunks, no studio) into dist-game/, rebuilt when the sources are newer, served by `vite preview`
// on port 5190 (GAME_PORT) and opened at /game.html. `npm run game:dev` is the dev server for developers.
//   npm run game [-- --no-open] [--build]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist-game');
const PORT = Number(process.env.GAME_PORT) || 5190;
const args = process.argv.slice(2);
const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let latest = 0;
  for (const name of readdirSync(path)) latest = Math.max(latest, newest(join(path, name)));
  return latest;
}

const built = newest(join(OUT, 'game.html'));
const stale = built === 0 || ['src', 'game.html', 'vite.config.ts', 'package.json', 'public/game/pack.json', 'asset-pipeline/node/gameBuild'].some((p) => newest(join(ROOT, p)) > built);
if (args.includes('--build') || stale) {
  console.log('building the game (game-only) into dist-game/ ...');
  const r = spawnSync(process.execPath, [vite, 'build', '--outDir', 'dist-game', '--emptyOutDir'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const open = args.includes('--no-open') ? [] : ['--open', '/game.html'];
const child = spawn(process.execPath, [vite, 'preview', '--outDir', 'dist-game', '--port', String(PORT), '--strictPort', ...open], { cwd: ROOT, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
