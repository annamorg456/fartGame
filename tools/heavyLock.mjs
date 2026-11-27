// One heavy job at a time across the game's parallel lanes (docs/GAME_LANES.md): a headless browser, the full test
// suite, the build or a pipeline run. The lock is a directory in %LOCALAPPDATA%\SceneStudio (outside every checkout)
// holding its owner's pid; a lock whose owner is gone is stale and taken over. tools/gameDriver.mjs takes it around
// every browser run by itself; anything else heavy runs through the wrapper:
//
//   node tools/heavyLock.mjs npm test
//   node tools/heavyLock.mjs npm run build
//
// The wrapped command gets GAME_HEAVY_HELD=1, so a browser run inside it does not wait for its own lock.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'SceneStudio');
export const LOCK_DIR = join(BASE, 'game-heavy.lock');
const OWNER = join(LOCK_DIR, 'owner.json');

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function owner() {
  try {
    return JSON.parse(readFileSync(OWNER, 'utf8'));
  } catch {
    return null;
  }
}

function stale() {
  const o = owner();
  if (o) return !alive(o.pid);
  // A lock directory without its owner file: a crash between the two writes, or a write in progress.
  try {
    return Date.now() - statSync(LOCK_DIR).mtimeMs > 30_000;
  } catch {
    return true;
  }
}

/** Waits for the lock and takes it; returns the release function (also called when the process exits). */
export async function acquireHeavy(what = 'a heavy job') {
  if (process.env.GAME_HEAVY_HELD === '1') return () => undefined;
  mkdirSync(BASE, { recursive: true });
  let said = 0;
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(OWNER, JSON.stringify({ pid: process.pid, lane: process.env.GAME_LANE ?? 'main', what, since: new Date().toISOString() }));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (stale()) {
        rmSync(LOCK_DIR, { recursive: true, force: true });
        continue;
      }
      if (Date.now() - said > 60_000) {
        const o = owner();
        console.log(`waiting for the heavy-job lock (lane ${o?.lane ?? '?'}: ${o?.what ?? '?'} since ${o?.since ?? '?'})`);
        said = Date.now();
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (owner()?.pid === process.pid) rmSync(LOCK_DIR, { recursive: true, force: true });
  };
  process.once('exit', release);
  return release;
}

// The wrapper: node tools/heavyLock.mjs <command...>
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('usage: node tools/heavyLock.mjs <command...>');
    process.exit(2);
  }
  const release = await acquireHeavy(args.join(' ').slice(0, 80));
  const child = spawn(args.join(' '), { shell: true, stdio: 'inherit', env: { ...process.env, GAME_HEAVY_HELD: '1' } });
  const stop = () => child.kill();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  child.on('exit', (code, signal) => {
    release();
    process.exit(code ?? (signal ? 1 : 0));
  });
}
