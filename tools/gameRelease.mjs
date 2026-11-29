// `npm run game:release [-- --no-build] [-- --no-check]`: the game as a folder and a zip any static host takes (Netlify, itch.io), in release/ (git-ignored).
// Nothing is uploaded. It builds (npm run build: the game alone, tools/viteGameRelease.ts), copies dist/ to
// release/pass-out/, then checks that copy as a player's first visit: served by a plain static server from a subfolder
// (itch.io's way), opened by a fresh Chrome profile with nothing but the mouse and the keyboard: the 18+ gate, New game,
// the creator, free roam, back to the title, free play's face-sit on the rug, a fart on the bar, and no request may fail.
// Only then is release/pass-out.zip written (index.html at its root). The build and the check need the heavy-job lock
// (the npm script takes it). Screenshots: release/check/.
/* global window */
import { spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { zipSync } from 'fflate';
import { shot } from './gameDriver.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'release');
const FOLDER = join(OUT, 'pass-out');
const PORT = Number(process.env.GAME_PORT) || 5190;
const args = process.argv.slice(2);
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(join(dir, e.name)) : [join(dir, e.name)]));
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.ogg': 'audio/ogg',
  '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
};

/** A plain static server: files as they are under /play/, index.html for the folder, 404 for anything else. */
function serve(dir, port) {
  const counted = { files: 0, bytes: 0, missing: [], list: [] };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const rel = path.startsWith('/play/') ? path.slice('/play/'.length) || 'index.html' : null;
    const file = rel === null ? null : normalize(join(dir, rel));
    if (!file || !file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) {
      counted.missing.push(path);
      res.writeHead(404).end();
      return;
    }
    counted.files++;
    counted.bytes += statSync(file).size;
    counted.list.push(`${statSync(file).size} ${rel}`);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  return new Promise((done, fail) => {
    server.on('error', fail);
    server.listen(port, '127.0.0.1', () => done({ server, counted }));
  });
}

/** A player's first visit to the built game (throws on the first thing that does not work). */
async function check(dir) {
  const { server, counted } = await serve(dir, PORT);
  const profile = mkdtempSync(join(tmpdir(), 'pass-out-release-'));
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chrome', headless: true, viewport: { width: 1280, height: 720 },
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required'],
  });
  const shots = join(OUT, 'check');
  rmSync(shots, { recursive: true, force: true });
  const errors = [];
  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (e) => errors.push(`page error: ${e}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    const started = Date.now();
    // ?perf only adds the read-only hooks the screenshots use; everything below is clicks and keys.
    await page.goto(`http://127.0.0.1:${PORT}/play/?perf`);
    const gate = page.getByRole('button', { name: 'I am 18 or older, enter' });
    await gate.waitFor({ state: 'visible' });
    log('the 18+ gate after', Date.now() - started, 'ms');
    await page.screenshot({ path: join(shots, 'r01-gate.png') });
    await gate.click();
    await page.getByTestId('title').waitFor();
    await page.waitForFunction(() => !!window.passOut);
    await shot(page, shots, 'r02-title');
    await page.getByTestId('new-game').click();
    await page.getByTestId('creator-name').fill('Theo');
    const at = Date.now();
    await page.getByTestId('creator-start').click();
    await page.waitForFunction(() => window.passOut.state().phase === 'roam');
    log('New game to playing:', Date.now() - at, 'ms;', counted.files, 'files,', mb(counted.bytes), 'downloaded so far');
    const first = { ...counted };
    writeFileSync(join(shots, 'first-download.txt'), `${counted.list.join('\n')}\n`);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyW');
    await shot(page, shots, 'r03-roam');
    const p = (await page.evaluate(() => window.passOut.state())).player;
    log('he walked to', p.x.toFixed(2), p.z.toFixed(2));
    await page.keyboard.press('Escape');
    await page.getByTestId('quit').click();
    await page.getByTestId('title').waitFor();
    await page.getByTestId('free-play').click();
    await page.getByTestId('fp-facesit_floor').click();
    await page.getByTestId('fp-start').click();
    await page.waitForFunction(() => window.passOut.state().phase === 'session' && window.passOut.session().phase === 'aim');
    await shot(page, shots, 'r04-session');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => window.passOut.session().farts > 0);
    await page.waitForTimeout(2600);
    await shot(page, shots, 'r05-fart');
    await page.waitForFunction(() => window.passOut.session().meter > 0, undefined, { timeout: 20_000 });
    const res = await page.request.get(`http://127.0.0.1:${PORT}/play/credits.html`);
    if (!res.ok() || !/CC-BY/.test(await res.text())) throw new Error('credits.html is missing or names no CC-BY author');
    // Chrome asks for a favicon by itself; anything else the game asked for has to be there.
    const missing = counted.missing.filter((m) => !m.endsWith('/favicon.ico'));
    if (missing.length) throw new Error(`files the game asked for that are not in the build: ${missing.slice(0, 8).join(', ')}`);
    const real = errors.filter((e) => !/favicon/.test(e) && !(/404/.test(e) && counted.missing.some((m) => m.endsWith('/favicon.ico'))));
    if (real.length) throw new Error(`${real.length} errors on the page: ${real.slice(0, 3).join(' | ').slice(0, 500)}`);
    return { firstFiles: first.files, firstBytes: first.bytes };
  } finally {
    await browser.close().catch(() => undefined);
    server.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

if (!args.includes('--no-build')) {
  log('building');
  const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
if (!existsSync(join(DIST, 'index.html')) || !/<title>Pass Out/.test(readFileSync(join(DIST, 'index.html'), 'utf8'))) {
  console.error('dist/ holds no game build (npm run build)');
  process.exit(1);
}
rmSync(FOLDER, { recursive: true, force: true });
mkdirSync(FOLDER, { recursive: true });
cpSync(DIST, FOLDER, { recursive: true });
const files = filesIn(FOLDER);
const total = files.reduce((s, f) => s + statSync(f).size, 0);
log(`release/pass-out: ${files.length} files, ${mb(total)}`);
if (!args.includes('--no-check')) {
  const first = await check(FOLDER);
  log(`checked on a fresh profile: first download ${first.firstFiles} files, ${mb(first.firstBytes)}`);
}
// Mostly packed already (KTX2, meshopt, gzip): stored files keep the zip quick to write; the text is compressed.
const tree = {};
for (const f of files) tree[relative(FOLDER, f).replace(/\\/g, '/')] = [new Uint8Array(readFileSync(f)), { level: /\.(html|js|css|json|txt)$/.test(f) && readFileSync(f)[0] !== 0x1f ? 9 : 0 }];
const zip = zipSync(tree);
writeFileSync(join(OUT, 'pass-out.zip'), zip);
log(`release/pass-out.zip: ${mb(zip.length)}`);
