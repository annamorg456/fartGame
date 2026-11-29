// Drives the game in one headless Chrome on the GPU with an in-process dev server (no HMR, no file watching), as
// tools/filmStills.mjs does for the studio. Shared by the smoke check (tools/gameSmoke.mjs) and scripted visual
// checks. The port and the Chrome profile come from the lane's environment (GAME_PORT, default 5190;
// GAME_CHROME_PROFILE, default pass-out-chrome: docs/GAME_LANES.md). Every run holds the heavy-job lock
// (tools/heavyLock.mjs) from the start until `close()`, so two lanes never run a browser at once.
/* global window, document, requestAnimationFrame */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { createServer } from 'vite';
import { spawnSync } from 'node:child_process';
import { acquireHeavy } from './heavyLock.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Starts the server and the browser and opens game.html; resolves once `window.passOut` is there. */
export async function startGame({ port = Number(process.env.GAME_PORT) || 5190, width = 1280, height = 720, log = true, engine = process.env.GAME_ENGINE ?? 'studio', query = '' } = {}) {
  const release = await acquireHeavy('the game in headless Chrome');
  let vite;
  try {
    vite = await createServer({
      root: ROOT, configFile: join(ROOT, 'vite.config.ts'), logLevel: 'error',
      server: { port, strictPort: true, hmr: false, watch: null },
    });
    await vite.listen();
  } catch (error) {
    await vite?.close().catch(() => undefined);
    release();
    throw error;
  }
  // A persistent profile in the temp folder keeps Chrome's GPU shader cache between runs (a fresh profile compiles
  // every shader of the house again, which takes minutes on an integrated GPU).
  const profile = join(tmpdir(), process.env.GAME_CHROME_PROFILE || 'pass-out-chrome');
  const browser = await chromium.launchPersistentContext(profile, {
    channel: 'chrome', headless: true, viewport: { width, height },
    args: [`--use-angle=${process.env.PASS_OUT_ANGLE ?? 'd3d11'}`, '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required'],
  }).catch(async (error) => {
    await vite.close().catch(() => undefined);
    release();
    throw error;
  });
  const close = async () => {
    await Promise.race([browser.close().catch(() => undefined), sleep(20_000)]);
    // E1: a persistent context whose page was busy can leave its Chrome running: stop every Chrome still on this run's
    // profile folder (only ours: the folder is this driver's own).
    if (process.platform === 'win32') {
      const dir = profile.replace(/'/g, "''");
      const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${dir}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
    }
    await vite.close().catch(() => undefined);
    release();
  };
  try {
    // The adults-only gate (src/game/ageGate.ts) is confirmed for the scripted checks, as a player confirms it once.
    await browser.addInitScript(() => {
      try {
        window.localStorage.setItem('passOut.adultConfirmed.v1', 'yes');
      } catch {
        // Storage blocked: the gate shows.
      }
    });
    const page = browser.pages()[0] ?? await browser.newPage();
    page.setDefaultTimeout(0);
    const errors = [];
    page.on('pageerror', (e) => {
      errors.push(String(e));
      if (log) console.log(`page error: ${String(e).slice(0, 400)}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) console.log(`http ${r.status()}: ${r.url()}`);
    });
    page.on('console', (m) => {
      if (log && (m.type() === 'error' || m.type() === 'warning')) console.log(`console ${m.type()}: ${m.text().slice(0, 300)}`);
    });
    // The lean runtime is game.html's default; the studio runtime is opt-in (game.html?engine=studio).
    const params = [engine === 'studio' ? 'engine=studio' : 'engine=lean', query].filter(Boolean).join('&');
    await page.goto(`http://localhost:${port}/game.html${params ? `?${params}` : ''}`, { timeout: 300_000 });
    await page.waitForFunction(() => !!window.passOut, undefined, { timeout: 600_000 });
    await enterAgeGate(page);
    return { page, browser, vite, close, errors };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * A fresh browser profile shows the 18+ gate over the page (src/game/ageGate.ts, remembered in the profile): enter, as a
 * player would, so the scripts' clicks reach the game. Call again after a reload on a profile that never entered.
 */
export async function enterAgeGate(page) {
  const gate = await page.$('text=I am 18 or older, enter');
  if (gate) await gate.click();
}

/**
 * The 18+ notice (src/game/ageGate.ts) covers a fresh browser profile until it is confirmed: press its "enter" button as
 * a player would (a profile that confirmed it before shows no notice).
 */
export async function confirmAdult(page) {
  const enter = page.getByRole('button', { name: 'I am 18 or older, enter' });
  if (await enter.isVisible({ timeout: 5_000 }).catch(() => false)) await enter.click();
  else await enter.waitFor({ state: 'visible', timeout: 3_000 }).then(() => enter.click()).catch(() => undefined);
}

/** Waits until no loading screen has been up for `quietMs` (the scene is ready and the late rooms streamed in). */
export async function waitLoaded(page, { timeout = 900_000, quietMs = 4000 } = {}) {
  const until = Date.now() + timeout;
  let quietSince = 0;
  while (Date.now() < until) {
    const visible = await page.evaluate(async () => {
      const { useSceneLoading } = await import('/src/viewport/loading/sceneLoading.ts');
      return useSceneLoading.getState().visible;
    });
    if (visible) quietSince = 0;
    else if (!quietSince) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return;
    await sleep(500);
  }
  throw new Error('the scene did not finish loading');
}

/** Frames per second the page draws over `ms` (requestAnimationFrame). */
export function measureFps(page, ms = 3000) {
  return page.evaluate((span) => new Promise((res) => {
    let n = 0;
    const t = performance.now();
    const f = () => {
      n++;
      if (performance.now() - t < span) requestAnimationFrame(f);
      else res(Math.round((n / (span / 1000)) * 10) / 10);
    };
    requestAnimationFrame(f);
  }), ms);
}

/**
 * A screenshot of the game into `dir/name.png`: the 3D frame read from the canvas inside the render loop (a page
 * screenshot with WebGL on screen crashes headless Chrome on this GPU) with the page's HTML (the HUD, prompts, menus)
 * captured with the canvas hidden and laid over it.
 */
export async function shot(page, dir, name) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.png`);
  const hasCanvas = await page.evaluate(() => !!document.querySelector('.game-viewport canvas'));
  const vp = page.viewportSize() ?? { width: 1280, height: 720 };
  let base = null;
  if (hasCanvas) {
    // A frame within 90 s (a frame that never comes is a stalled page: say why and shoot the HTML alone).
    const url = await page.evaluate(() => Promise.race([window.passOut.capture(1), new Promise((r) => setTimeout(() => r(null), 90_000))]));
    if (url) base = await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(vp.width, vp.height, { fit: 'fill' }).png().toBuffer();
    else {
      const why = await page.evaluate(async () => {
        const { useSceneLoading } = await import('/src/viewport/loading/sceneLoading.ts');
        const { useHouseStream } = await import('/src/viewport/room/houseStream.ts');
        const st = window.passOutThree?.();
        return { loading: useSceneLoading.getState(), stream: useHouseStream.getState().phase, frameloop: st?.frameloop };
      });
      console.log(`no frame for ${name} within 90 s: ${JSON.stringify(why).slice(0, 400)}`);
    }
  }
  await page.evaluate(() => {
    const c = document.querySelector('.game-viewport');
    if (c) c.style.visibility = 'hidden';
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
  });
  const dom = await page.screenshot({ type: 'png', omitBackground: true });
  await page.evaluate(() => {
    const c = document.querySelector('.game-viewport');
    if (c) c.style.visibility = '';
    document.body.style.background = '';
    document.documentElement.style.background = '';
  });
  const out = base ? await sharp(base).composite([{ input: dom }]).png().toBuffer() : dom;
  writeFileSync(file, out);
  return file;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
