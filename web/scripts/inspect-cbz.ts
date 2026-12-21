/**
 * Run the detector over a real CBZ, locally, and write contact sheets with the detected panels drawn on.
 * Pages are decoded and downscaled by Chromium exactly like the app's worker does.
 * Nothing leaves the machine; the output folder should not be committed.
 *
 *   node scripts/inspect-cbz.ts <file.cbz> <outdir> [--from N] [--to N] [--pages 3,17,58] [--cell px] [--rtl]
 */
import { mkdirSync, openAsBlob, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { detectRegions } from '../src/detect/detector.ts';
import { orderPanels } from '../src/detect/order.ts';
import { DEFAULT_PARAMS, type Params } from '../src/detect/types.ts';
import { isPageName, naturalSort } from '../src/lib/names.ts';
import { readZipEntry, readZipIndex } from '../src/lib/zip.ts';

const [file, out, ...rest] = process.argv.slice(2);
if (!file || !out) {
  console.error('usage: node scripts/inspect-cbz.ts <file.cbz> <outdir> [--from N] [--to N] [--rtl] [--param key=value ...]');
  process.exit(1);
}
const arg = (k: string) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
const rtl = rest.includes('--rtl');
const params: Partial<Params> = {};
rest.forEach((a, i) => {
  if (a === '--param') { const [k, v] = rest[i + 1].split('='); (params as Record<string, number>)[k] = Number(v); }
});
mkdirSync(out, { recursive: true });

const blob = await openAsBlob(file);
const pages = (await readZipIndex(blob)).filter((e) => isPageName(e.name)).sort((a, b) => naturalSort(a.name, b.name));
const from = Number(arg('--from') ?? 1), to = Math.min(pages.length, Number(arg('--to') ?? pages.length));

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');

const PER_SHEET = 12, COLS = 4, CELL_W = Number(arg('--cell') ?? 360);
const results: unknown[] = [];
let sheet: { idx: number; cells: string[] } = { idx: 0, cells: [] };

async function flush() {
  if (sheet.cells.length === 0) return;
  const jpeg = await page.evaluate(async ({ cells, cols, cellW }) => {
    const imgs = await Promise.all(cells.map((u) => fetch(u).then((r) => r.blob()).then(createImageBitmap)));
    const cellH = Math.max(...imgs.map((b) => b.height));
    const c = new OffscreenCanvas(cols * cellW, Math.ceil(imgs.length / cols) * cellH);
    const g = c.getContext('2d')!;
    g.fillStyle = '#222'; g.fillRect(0, 0, c.width, c.height);
    imgs.forEach((b, i) => g.drawImage(b, (i % cols) * cellW, Math.floor(i / cols) * cellH));
    const r = new FileReader();
    return new Promise<string>((res) => { r.onload = () => res(r.result as string); c.convertToBlob({ type: 'image/jpeg', quality: 0.82 }).then((bl) => r.readAsDataURL(bl)); });
  }, { cells: sheet.cells, cols: COLS, cellW: CELL_W });
  const name = `sheet-${String(sheet.idx).padStart(3, '0')}.jpg`;
  writeFileSync(join(out, name), Buffer.from(jpeg.split(',')[1], 'base64'));
  sheet = { idx: sheet.idx + 1, cells: [] };
}

const only = arg('--pages')?.split(',').map(Number);
for (let n = from; n <= to; n++) {
  if (only && !only.includes(n)) continue;
  const e = pages[n - 1];
  const bytes = await readZipEntry(blob, e);
  const { w, h, rgba } = await page.evaluate(async ({ b64, target }) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bin]));
    const s = Math.min(1, target / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    (globalThis as unknown as { __bmp: ImageBitmap }).__bmp = bmp;
    const data = g.getImageData(0, 0, w, h).data;
    const r = new FileReader();
    const url = await new Promise<string>((res) => { r.onload = () => res(r.result as string); r.readAsDataURL(new Blob([data])); });
    return { w, h, rgba: url.split(',')[1] };
  }, { b64: Buffer.from(bytes).toString('base64'), target: DEFAULT_PARAMS.targetLongSide });
  const t0 = performance.now();
  const det = detectRegions({ width: w, height: h, data: new Uint8Array(Buffer.from(rgba, 'base64')) }, params);
  const ms = performance.now() - t0;
  const quads = orderPanels(det.quads, rtl, params.orderSlack ?? DEFAULT_PARAMS.orderSlack);
  results.push({ page: n, name: e.name, w, h, kind: det.kind, gutter: det.gutter, count: quads.length, ms: Math.round(ms), quads });
  console.log(`p${String(n).padStart(3)}  ${det.kind.padEnd(9)} panels ${String(quads.length).padStart(2)}  gutter ${String(det.gutter).padStart(3)}  ${ms.toFixed(0)} ms`);

  const cell = await page.evaluate(async ({ quads, n, kind, cellW }) => {
    const bmp = (globalThis as unknown as { __bmp: ImageBitmap }).__bmp;
    const s = cellW / bmp.width;
    const c = new OffscreenCanvas(cellW, Math.round(bmp.height * s) + 22);
    const g = c.getContext('2d')!;
    g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 22, cellW, Math.round(bmp.height * s));
    bmp.close();
    g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif';
    g.fillText(`p${n} · ${quads.length} · ${kind}`, 6, 16);
    const W = cellW, H = c.height - 22;
    quads.forEach((q: number[][], i: number) => {
      g.strokeStyle = ['#ff3b30', '#34c759', '#0a84ff', '#ff9f0a', '#bf5af2', '#64d2ff'][i % 6];
      g.lineWidth = 3;
      g.beginPath();
      q.forEach(([x, y], k) => (k ? g.lineTo(x * W, 22 + y * H) : g.moveTo(x * W, 22 + y * H)));
      g.closePath(); g.stroke();
      const cx = q.reduce((a, p) => a + p[0], 0) / 4 * W, cy = 22 + q.reduce((a, p) => a + p[1], 0) / 4 * H;
      g.fillStyle = 'rgba(0,0,0,0.75)'; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.fillText(String(i + 1), cx, cy + 5); g.textAlign = 'left';
    });
    const r = new FileReader();
    return new Promise<string>((res) => { r.onload = () => res(r.result as string); c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }).then((bl) => r.readAsDataURL(bl)); });
  }, { quads, n, kind: det.kind, cellW: CELL_W });
  sheet.cells.push(cell);
  if (sheet.cells.length === PER_SHEET) await flush();
}
await flush();
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
await browser.close();
