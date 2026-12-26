// Starts the dev server and a headless Chromium with a fake camera, for the
// browser tests. FAKE_VIDEO=file.y4m plays a video as the camera picture.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function boot() {
  const port = 5300 + Math.floor(Math.random() * 400), url = `http://localhost:${port}/`;
  const server = spawn(process.execPath, [join(root, 'server.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  if (process.env.FAKE_VIDEO) args.push(`--use-file-for-fake-video-capture=${process.env.FAKE_VIDEO}`);
  const browser = await chromium.launch({ args });

  // A page of its own, with everything that lands in the console as an error.
  async function open({ before, path = '', ...options } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: Number(process.env.DPR || 1), acceptDownloads: true, permissions: ['camera'], ...options });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (process.env.DEBUG) console.log('[page]', m.type(), m.text()); if (m.type() === 'error') errors.push(m.text()); });
    await before?.(page, ctx);
    await page.goto(url + path);
    await page.waitForFunction(() => window.digi, null, { timeout: 15000 });
    return { ctx, page, errors };
  }
  return { url, server, browser, open, close: async () => { await browser.close(); server.kill('SIGKILL'); } };
}

// A picture with something like a person in it, as a file for setInputFiles().
export async function sample(page, name = 'synthetic.jpg') {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 1600); sky.addColorStop(0, '#4d6fa8'); sky.addColorStop(1, '#2b2b33');
    g.fillStyle = sky; g.fillRect(0, 0, 1200, 1600);
    g.fillStyle = '#c98e6f'; g.beginPath(); g.ellipse(600, 640, 230, 300, 0, 0, 7); g.fill();
    g.fillStyle = '#31466b'; g.fillRect(300, 980, 600, 620);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(980, 220, 40, 0, 7); g.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
