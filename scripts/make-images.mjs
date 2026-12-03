// Renders art/icon.svg to the PNG icon sizes Chrome needs, plus the 440x280
// Web Store promo tile. Run after editing the artwork: `node scripts/make-images.mjs`
import { loadPlaywright } from './playwright.mjs';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const svg = await readFile(resolve(root, 'art/icon.svg'), 'utf8');
const sized = (n) => svg.replace('<svg ', `<svg width="${n}" height="${n}" `);

const { chromium } = await loadPlaywright();
const browser = await chromium.launch();

await mkdir(resolve(root, 'public/icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized(size)}</body></html>`);
  await page.screenshot({ path: resolve(root, `public/icons/icon-${size}.png`), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
}

await mkdir(resolve(root, 'store'), { recursive: true });
const promo = await browser.newPage({ viewport: { width: 440, height: 280 }, deviceScaleFactor: 1 });
await promo.setContent(`<html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:20px;padding:0 26px;box-sizing:border-box;
  background:linear-gradient(135deg,#0d1117,#1b2a4a);color:#f0f6fc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif">
  ${sized(104)}
  <div><div style="font-size:34px;font-weight:700;letter-spacing:-0.5px">Actions Lens</div>
  <div style="font-size:15px;line-height:1.45;color:#9198a1;margin-top:6px;white-space:nowrap">Timing charts, jump-to-error and<br>failure context for GitHub Actions</div></div>
  </body></html>`);
await promo.screenshot({ path: resolve(root, 'store/promo-440x280.png') });

await browser.close();
console.log('Wrote public/icons/*.png and store/promo-440x280.png');
