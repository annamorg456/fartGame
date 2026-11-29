// The game's perf gate (docs/EFFICIENCY_PLAN.md §5, GAME_BATCHES.md E1 step 1): `npm run game:perf [-- options]`.
// Serves the production build (`dist/`, `vite preview`) and plays the core loop in headless Chrome on the GPU at
// 1920x1080 with real frame sync (`?perf&benchSync`: a gl.finish after every frame, so a frame costs CPU + GPU):
//   cold: a fresh Chrome profile (no HTTP or shader cache): the title, New game, the creator's Start, free roam;
//   then free roam (idle and walking), the stairs and the upstairs (W1: the entrance hall with the landing seen up the
//   stairwell, the landing with the hall seen down it), a forced fart and the Sniff cut scene, the floor face-sit
//   session (Auto timing), W3's couch real sit and dinner, W4's bed face-sit and dutch oven (its duvet over them);
//   warm: the same profile again (caches warm): the title, Continue, free roam.
// It reads the page's own numbers (window.passOut.perf(): draw calls, triangles, GPU programs, texture memory), the
// frame times (requestAnimationFrame deltas, p50 / p95), the JS the page loaded (gzip) and the first download (bytes,
// files), writes docs/perf/game-perf-<engine>.json and prints one line per measure. `--engine lean` (the default) checks
// the budgets of §5 and exits 1 when one is over; `--engine studio` measures today's runtime (the baseline, no budget).
//
//   --engine lean|studio   the runtime (game.html?engine=…)
//   --build                build first (else dist/ must exist; it is rebuilt when older than src/)
//   --no-warm              skip the warm load
//   --scenes roam,upstairs,cutscene,session,couch,dinner,bed,dutch,box,closet,arrivals   which scenes to measure (default all; upstairs and arrivals: the lean runtime only)
//   --session-room kitchen|living    where the floor face-sit happens (W6: default the kitchen floor; the session opens
//                  with the lie-down cut scene, measured as its own scene 'intro')
//   --timeout-min N        give up on the cold load after N minutes (lean 6, studio 40)
//   --out FILE             the report (default docs/perf/game-perf-<engine>.json)
/* global window, requestAnimationFrame */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { acquireHeavy } from './heavyLock.mjs';
import { confirmAdult } from './gameDriver.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const ENGINE = option('engine', 'lean');
const SCENES = option('scenes', 'roam,upstairs,cutscene,session,couch,dinner,bed,dutch,box,closet,arrivals').split(',');
const SESSION_ROOM = option('session-room', 'kitchen');
const TIMEOUT_MIN = Number(option('timeout-min', ENGINE === 'studio' ? '40' : '6'));
const OUT = option('out', join(ROOT, 'docs', 'perf', `game-perf-${ENGINE}.json`));
const PORT = Number(process.env.GAME_PORT) || 5190;
const WIDTH = 1920;
const HEIGHT = 1080;

/** §5 of the plan (every budget is a maximum). */
export const BUDGETS = {
  coldMs: 30_000,
  warmMs: 8_000,
  programs: 10,
  programsAdded: 0,
  calls: 150,
  triangles: 400_000,
  textureMB: 200,
  p50: 16,
  p95: 22,
  jsGzipMB: 3,
  downloadMB: 60,
};

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  let latest = 0;
  for (const name of readdirSync(path)) latest = Math.max(latest, newest(join(path, name)));
  return latest;
}

function ensureBuild() {
  const built = newest(join(ROOT, 'dist', 'game.html'));
  const stale = built === 0 || ['src', 'game.html', 'vite.config.ts', 'package.json', 'public/game/pack.json', 'asset-pipeline/node/gameBuild'].some((p) => newest(join(ROOT, p)) > built);
  if (!flag('build') && !stale) return;
  log(flag('build') ? 'building (--build)' : 'dist/ is older than the sources: building');
  const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, GAME_HEAVY_HELD: '1' } });
  if (r.status !== 0) throw new Error('the build failed');
}

async function startPreview() {
  const child = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://localhost:${PORT}/game.html`);
      if (res.ok && /<title>Pass Out/.test(await res.text())) return child;
    } catch {
      // not up yet
    }
    await sleep(300);
  }
  child.kill();
  throw new Error(`vite preview did not answer on ${PORT}`);
}

/** The dist/ file behind a URL of the preview server (null for other hosts). */
function distFile(url) {
  const u = new URL(url);
  if (u.port !== String(PORT)) return null;
  const path = join(ROOT, 'dist', decodeURIComponent(u.pathname));
  return existsSync(path) && statSync(path).isFile() ? path : null;
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
function frameStats(deltas) {
  const s = [...deltas].sort((a, b) => a - b);
  return { frames: s.length, p50: +pct(s, 0.5).toFixed(2), p95: +pct(s, 0.95).toFixed(2), max: +(s.at(-1) ?? 0).toFixed(1), over50: s.filter((d) => d > 50).length };
}

/** Collects requestAnimationFrame deltas in the page for `ms` (the first frame after a long task is kept: hitches count). */
const collectFrames = (page, ms) => page.evaluate((span) => new Promise((res) => {
  const out = [];
  let last = performance.now();
  const start = last;
  const f = (now) => {
    out.push(now - last);
    last = now;
    if (now - start < span) requestAnimationFrame(f);
    else res(out.slice(1));
  };
  requestAnimationFrame(f);
}), ms);

const state = (page) => page.evaluate(() => window.passOut?.state() ?? null);
const perf = (page) => page.evaluate(() => window.passOut?.perf?.() ?? null);

async function waitFor(page, what, fn, arg, timeout) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 250 });
  } catch (e) {
    throw new Error(`never happened: ${what} (${String(e).split('\n')[0]})`, { cause: e });
  }
}

/** Waits until no loading screen has been up for `quietMs`. */
async function waitQuiet(page, timeout, quietMs = 2500) {
  const until = Date.now() + timeout;
  let since = 0;
  while (Date.now() < until) {
    const busy = await page.evaluate(() => !!window.passOut?.loading?.());
    if (busy) since = 0;
    else if (!since) since = Date.now();
    else if (Date.now() - since >= quietMs) return;
    await sleep(250);
  }
  throw new Error('the loading screen never went away');
}

async function launch(profile) {
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chrome', headless: true, viewport: { width: WIDTH, height: HEIGHT },
    args: [`--use-angle=${process.env.PASS_OUT_ANGLE ?? 'd3d11'}`, '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required'],
  });
  // The adults-only gate (src/game/ageGate.ts) confirmed, as a player confirms it once (else it covers New game).
  await ctx.addInitScript(() => {
    try {
      window.localStorage.setItem('passOut.adultConfirmed.v1', 'yes');
    } catch {
      // Storage blocked: the gate shows.
    }
  });
  // A busy page can keep a persistent context's Chrome alive after close(): stop whatever still runs on this profile.
  const close = ctx.close.bind(ctx);
  ctx.close = async () => {
    await Promise.race([close().catch(() => undefined), sleep(20_000)]);
    if (process.platform === 'win32') {
      const dir = profile.replace(/'/g, "''");
      const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${dir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
    }
  };
  return ctx;
}

function trackDownloads(page) {
  const files = new Map();
  page.on('response', (r) => {
    const file = distFile(r.url());
    if (file && r.status() < 400) files.set(file, statSync(file).size);
  });
  return files;
}

const url = () => `http://localhost:${PORT}/game.html?perf&benchSync&engine=${ENGINE}${ENGINE === 'lean' ? '&tier=medium' : ''}`;

async function measureScene(page, name, ms, run) {
  log(`scene: ${name}`);
  const before = await perf(page);
  const frames = await Promise.all([collectFrames(page, ms), run?.() ?? Promise.resolve()]).then(([f]) => f);
  const after = await perf(page);
  // The frame time: the engine's own work per frame where it reports it (the lean runtime: logic + draw + the GPU's
  // finish with benchSync); rAF intervals are capped at the display's 60 Hz in headless Chrome, so they read 16.7 ms
  // for any frame that fits (kept as `interval`, with its hitches over 50 ms).
  const work = await page.evaluate((n) => window.passOut?.frameWork?.(n) ?? null, frames.length);
  const interval = frameStats(frames);
  const stats = work?.length ? { ...frameStats(work), interval } : interval;
  const numbers = after ?? before;
  const out = { ...stats, calls: numbers?.calls ?? null, triangles: numbers?.triangles ?? null, programs: numbers?.programs ?? null, textureMB: numbers ? +(numbers.textureBytes / MB).toFixed(1) : null };
  log(`  ${name}: p50 ${out.p50} ms, p95 ${out.p95} ms, max ${out.max} ms (${out.frames} frames, ${out.over50} over 50 ms)${work?.length ? ` [interval p50 ${interval.p50}, p95 ${interval.p95}, ${interval.over50} over 50 ms]` : ''}, calls ${out.calls}, triangles ${out.triangles}, programs ${out.programs}, textures ${out.textureMB} MB`);
  return out;
}

async function coldRun(report) {
  const profile = join(tmpdir(), `pass-out-perf-${ENGINE}`);
  rmSync(profile, { recursive: true, force: true });
  const ctx = await launch(profile);
  try {
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(TIMEOUT_MIN * 60_000);
    page.on('pageerror', (e) => log('PAGE ERROR', String(e).slice(0, 300)));
    const files = trackDownloads(page);
    const start = Date.now();
    await page.goto(url(), { timeout: 120_000 });
    await confirmAdult(page);
    await waitFor(page, 'the title', () => window.passOut?.state().phase === 'title', undefined, TIMEOUT_MIN * 60_000);
    report.cold.titleMs = Date.now() - start;
    log(`title after ${report.cold.titleMs} ms`);
    const tNew = Date.now();
    await page.click('[data-testid="new-game"]');
    await waitFor(page, 'the creator', () => window.passOut.state().phase === 'creator', undefined, TIMEOUT_MIN * 60_000);
    await page.click('[data-testid="creator-start"]');
    await waitFor(page, 'free roam', () => window.passOut.state().phase === 'roam', undefined, TIMEOUT_MIN * 60_000);
    await waitQuiet(page, TIMEOUT_MIN * 60_000);
    report.cold.playingMs = Date.now() - tNew;
    log(`New game to playing: ${report.cold.playingMs} ms`);
    // The first download: everything the page fetched up to playing.
    let bytes = 0;
    let js = 0;
    for (const [file, size] of files) {
      bytes += size;
      if (file.endsWith('.js')) js += gzipSync(readFileSync(file)).length;
    }
    report.download = { files: files.size, MB: +(bytes / MB).toFixed(2), jsGzipMB: +(js / MB).toFixed(2) };
    log(`first download: ${report.download.files} files, ${report.download.MB} MB (JS ${report.download.jsGzipMB} MB gzip)`);
    const ready = await perf(page);
    report.programsAtPlaying = ready?.programs ?? null;

    if (SCENES.includes('roam')) {
      report.scenes.roamIdle = await measureScene(page, 'free roam (idle)', 6000);
      report.scenes.roamWalk = await measureScene(page, 'free roam (walking)', 6000, async () => {
        await page.evaluate(() => window.passOut.input.hold('KeyW', true));
        await sleep(3000);
        await page.evaluate(() => { window.passOut.input.hold('KeyW', false); window.passOut.input.hold('KeyD', true); });
        await sleep(2500);
        await page.evaluate(() => window.passOut.input.hold('KeyD', false));
      });
    }
    if (SCENES.includes('upstairs') && ENGINE === 'lean') {
      // The entrance hall looking up the stairs (the landing drawn through the stairwell), then the landing looking
      // along it and down the stairwell (the entrance hall drawn under it), walking a few steps; back down after.
      const view = (x, z, yaw, level) => page.evaluate((v) => window.passOut.teleport(v.x, v.z, v.yaw, v.level), { x, z, yaw, level });
      await view(6.6, 4.3, -135, 0);
      await sleep(1500);
      report.scenes.stairsHall = await measureScene(page, 'the entrance hall and the stairs', 4000);
      await view(6.4, 0.3, 0, 1);
      await sleep(1500);
      report.scenes.upstairs = await measureScene(page, 'the landing (upstairs)', 6000, async () => {
        await page.evaluate(() => window.passOut.input.hold('KeyW', true));
        await sleep(2000);
        await page.evaluate(() => window.passOut.input.hold('KeyW', false));
      });
      await view(-3.3, 1.7, -150, 0);
      await sleep(1000);
    }
    if (SCENES.includes('cutscene')) {
      // Sophie at the stove, him a metre behind her, her fart, F.
      await page.evaluate(() => window.passOut.girlPlace('sophie', 'cook'));
      await sleep(1500);
      const her = (await state(page)).sophie;
      await page.evaluate((h) => window.passOut.teleport(h.x + 0.9, h.z + 0.45, -115), her);
      await sleep(800);
      await page.evaluate(() => window.passOut.forceFart('sophie'));
      await waitFor(page, 'the Sniff prompt', () => window.passOut.state().prompt?.kind === 'sniff', undefined, 30_000);
      await page.evaluate(() => window.passOut.input.press('KeyF'));
      await waitFor(page, 'the cut scene', () => window.passOut.state().phase === 'cutscene', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 800);
      report.scenes.cutscene = await measureScene(page, 'the Sniff cut scene', 6000);
      // Its end: "want more?" (no) or straight back to free roam.
      await waitFor(page, 'the end of the cut scene', () => window.passOut.state().phase !== 'cutscene' || !!window.passOut.state().dialog, undefined, 120_000);
      const d = await page.evaluate(() => {
        const dialog = window.passOut.game.get().dialog;
        if (!dialog) return null;
        const no = dialog.choices.find((c) => c.id === 'no') ?? dialog.choices.at(-1);
        window.passOut.game.set({ dialog: null });
        dialog.onPick(no.id);
        return dialog.text;
      });
      if (d) log(`  answered "${d}" with no`);
      await waitFor(page, 'free roam after the cut scene', () => window.passOut.state().phase === 'roam', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 1500);
    }
    if (SCENES.includes('session')) {
      await page.evaluate((room) => {
        window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 90, mood: 80 } } }));
        window.passOut.autoBar(true);
        window.passOut.sessionNow({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], room });
      }, SESSION_ROOM);
      // W6: the lie-down cut scene opens the session (its own scene), then the session.
      await waitFor(page, 'the lie-down cut scene or the session', () => ['cutscene', 'session'].includes(window.passOut.state().phase), undefined, TIMEOUT_MIN * 60_000);
      if ((await state(page)).phase === 'cutscene') {
        await waitQuiet(page, TIMEOUT_MIN * 60_000, 500);
        report.scenes.intro = await measureScene(page, 'the lie-down cut scene', 4000);
      }
      await waitFor(page, 'the session', () => window.passOut.state().phase === 'session', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 800);
      report.scenes.session = await measureScene(page, 'the floor face-sit session', 12000);
      await page.evaluate(() => { window.passOut.autoBar(false); window.passOut.endSessionNow(); });
      await waitFor(page, 'free roam after the session', () => window.passOut.state().phase === 'roam' || window.passOut.state().phase === 'result', undefined, 120_000);
    }
    // W3: the seated sessions (the couch real sit with the pillows hidden, dinner behind her chair in the kitchen).
    for (const [scene, position, situation, label] of [['couch', 'couch_sit', 'movie_night', 'the couch real sit'], ['dinner', 'behind_chair', 'dinner', 'dinner behind her chair']]) {
      if (!SCENES.includes(scene)) continue;
      await page.evaluate(([p, s]) => {
        window.passOut.game.patchSave((v) => ({ ...v, meter: 0, girls: { ...v.girls, sophie: { ...v.girls.sophie, gas: 90, mood: 80 } } }));
        window.passOut.autoBar(true);
        window.passOut.sessionNow({ situation: s, position: p, girls: ['sophie'] });
      }, [position, situation]);
      await waitFor(page, label, () => window.passOut.state().phase === 'session', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 800);
      report.scenes[scene] = await measureScene(page, label, 12000);
      await page.evaluate(() => { window.passOut.autoBar(false); window.passOut.endSessionNow(); });
      await waitFor(page, `free roam after ${label}`, () => window.passOut.state().phase === 'roam' || window.passOut.state().phase === 'result', undefined, 120_000);
    }
    // W4: bedtime on the bed (Auto timing), the face-sit and the dutch oven.
    for (const [key, position, name] of [['bed', 'bed_facesit', 'the bed face-sit'], ['dutch', 'dutch_oven', 'the dutch oven']]) {
      if (!SCENES.includes(key)) continue;
      await page.evaluate((pos) => {
        window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 90, mood: 80 } } }));
        window.passOut.autoBar(true);
        window.passOut.sessionNow({ situation: 'bedtime', position: pos, girls: ['sophie'] });
      }, position);
      await waitFor(page, name, () => window.passOut.state().phase === 'session', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 800);
      report.scenes[key] = await measureScene(page, name, 12000);
      await page.evaluate(() => { window.passOut.autoBar(false); window.passOut.endSessionNow(); });
      await waitFor(page, `free roam after ${name}`, () => window.passOut.state().phase === 'roam' || window.passOut.state().phase === 'result', undefined, 120_000);
    }
    // W5: the fart box and hide and seek's closet (Auto timing), their props in the scene.
    for (const [name, label, req] of [
      ['box', 'the fart box session', { situation: 'want_more', position: 'fart_box', girls: ['sophie'], room: 'bedroom' }],
      ['closet', 'the closet session', { situation: 'hide_seek', position: 'all_fours', girls: ['sophie'], room: 'bedroom' }],
    ]) {
      if (!SCENES.includes(name) || ENGINE !== 'lean') continue;
      await page.evaluate((r) => {
        window.passOut.game.patchSave((s) => ({ ...s, meter: 0, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 90, mood: 80 } } }));
        window.passOut.autoBar(true);
        window.passOut.sessionNow(r);
      }, req);
      await waitFor(page, label, () => window.passOut.state().phase === 'session', undefined, TIMEOUT_MIN * 60_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 800);
      report.scenes[name] = await measureScene(page, label, 12000);
      await page.evaluate(() => { window.passOut.autoBar(false); window.passOut.endSessionNow(); });
      await waitFor(page, `free roam after ${label}`, () => window.passOut.state().phase === 'roam' || window.passOut.state().phase === 'result', undefined, 120_000);
      await waitQuiet(page, TIMEOUT_MIN * 60_000, 1000);
    }
    if (SCENES.includes('arrivals') && ENGINE === 'lean') {
      // E3C: what loads while he plays, each for the first time: a friend (her parts and clips) coming in, and a session's
      // set. The frame intervals are the point: a hitch is a frame over 50 ms (the plan's target: none).
      await page.evaluate(() => { void window.passOut.teleport(-3.3, 1.7, -150, 0); });
      await sleep(1000);
      report.scenes.arrival = await measureScene(page, 'a friend arrives (loaded on the way)', 9000, () => page.evaluate(() => void window.passOut.visit('maya', true)));
      report.scenes.setLoad = await measureScene(page, 'a new session set loads and starts', 5000, () => page.evaluate(() => {
        void window.passOut.startSession({ situation: 'bedtime', position: 'real_sit', girls: ['sophie'] });
      }));
      await waitFor(page, 'the real sit', () => window.passOut.state().phase === 'session', undefined, TIMEOUT_MIN * 60_000);
      await page.evaluate(() => window.passOut.endSessionNow());
      await waitFor(page, 'free roam after the real sit', () => window.passOut.state().phase === 'roam' || window.passOut.state().phase === 'result', undefined, 120_000);
    }
    const end = await perf(page);
    report.programsAtEnd = end?.programs ?? null;
    // Let the save be written before the warm run continues it.
    await sleep(1500);
    await page.close();
  } finally {
    await ctx.close().catch(() => undefined);
  }
  return profile;
}

async function warmRun(report, profile) {
  const ctx = await launch(profile);
  try {
    const page = ctx.pages()[0] ?? await ctx.newPage();
    page.setDefaultTimeout(TIMEOUT_MIN * 60_000);
    const start = Date.now();
    await page.goto(url(), { timeout: 120_000 });
    await confirmAdult(page);
    await waitFor(page, 'the title', () => window.passOut?.state().phase === 'title', undefined, TIMEOUT_MIN * 60_000);
    report.warm.titleMs = Date.now() - start;
    // The title reads the save slot (IndexedDB) after it shows: Continue turns on a moment later.
    const canContinue = await page.waitForSelector('[data-testid="continue"]:not([disabled])', { timeout: 4000 }).catch(() => null);
    const tGo = Date.now();
    if (canContinue) await page.click('[data-testid="continue"]');
    else {
      await page.click('[data-testid="new-game"]');
      await waitFor(page, 'the creator', () => window.passOut.state().phase === 'creator', undefined, TIMEOUT_MIN * 60_000);
      await page.click('[data-testid="creator-start"]');
    }
    await waitFor(page, 'free roam', () => window.passOut.state().phase === 'roam', undefined, TIMEOUT_MIN * 60_000);
    await waitQuiet(page, TIMEOUT_MIN * 60_000);
    report.warm.playingMs = Date.now() - tGo;
    report.warm.loadMs = Date.now() - start;
    report.warm.how = canContinue ? 'continue' : 'new game';
    log(`warm: title ${report.warm.titleMs} ms, ${report.warm.how} to playing ${report.warm.playingMs} ms (page open to playing ${report.warm.loadMs} ms)`);
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

function check(report) {
  const fails = [];
  const over = (name, value, budget) => {
    if (value === null || value === undefined) fails.push(`${name}: not measured`);
    else if (value > budget) fails.push(`${name}: ${value} > ${budget}`);
  };
  over('cold load, New game to playing (ms)', report.cold.playingMs, BUDGETS.coldMs);
  if (report.warm.loadMs !== undefined) over('warm load (ms)', report.warm.loadMs, BUDGETS.warmMs);
  over('GPU programs', report.programsAtEnd, BUDGETS.programs);
  if (report.programsAtEnd !== null && report.programsAtPlaying !== null) over('GPU programs added after loading', report.programsAtEnd - report.programsAtPlaying, BUDGETS.programsAdded);
  for (const [name, s] of Object.entries(report.scenes)) {
    over(`${name} draw calls`, s.calls, BUDGETS.calls);
    over(`${name} triangles`, s.triangles, BUDGETS.triangles);
    over(`${name} texture memory (MB)`, s.textureMB, BUDGETS.textureMB);
    over(`${name} frame p50 (ms)`, s.p50, BUDGETS.p50);
    over(`${name} frame p95 (ms)`, s.p95, BUDGETS.p95);
  }
  over('JS bundle (MB gzip)', report.download.jsGzipMB, BUDGETS.jsGzipMB);
  over('first download (MB)', report.download.MB, BUDGETS.downloadMB);
  return fails;
}

const release = await acquireHeavy(`the perf gate (${ENGINE})`);
let preview = null;
let code = 0;
const report = { engine: ENGINE, date: new Date().toISOString(), viewport: `${WIDTH}x${HEIGHT}`, cold: {}, warm: {}, scenes: {}, download: {}, budgets: BUDGETS };
try {
  ensureBuild();
  preview = await startPreview();
  log(`serving dist/ on ${PORT}; engine ${ENGINE}`);
  const profile = await coldRun(report);
  if (!flag('no-warm')) await warmRun(report, profile);
  rmSync(profile, { recursive: true, force: true });
  if (ENGINE === 'lean') {
    const fails = check(report);
    report.fails = fails;
    if (fails.length) {
      code = 1;
      for (const f of fails) log(`OVER BUDGET: ${f}`);
    } else log('PERF GATE PASSED');
  } else log('baseline measured (no budget for the studio runtime)');
} catch (error) {
  code = 1;
  report.error = String(error);
  log('PERF GATE FAILED:', String(error).slice(0, 500));
} finally {
  preview?.kill();
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  log(`report: ${OUT}`);
  release();
}
process.exit(code);
