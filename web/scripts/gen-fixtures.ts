/**
 * Writes the synthetic fixtures shared by the web and Android tests:
 *   fixtures/pages/<name>.png       the page
 *   fixtures/expected/<name>.json   ground truth + the web detector's output (golden)
 * Run: npm run fixtures (from web/)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { detectRegions } from '../src/detect/detector.ts';
import { orderPanels } from '../src/detect/order.ts';
import { DETECTOR_VERSION } from '../src/detect/types.ts';
import { allPages } from './pages.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');
mkdirSync(join(root, 'pages'), { recursive: true });
mkdirSync(join(root, 'expected'), { recursive: true });

for (const page of allPages()) {
  const { canvas: cv } = page;
  const file = join(root, 'pages', `${page.name}.png`);
  const png = new PNG({ width: cv.w, height: cv.h });
  png.data = Buffer.from(cv.data);
  writeFileSync(file, PNG.sync.write(png, { colorType: 2 }));
  // run the detector on the decoded file, exactly as the tests will
  const img = PNG.sync.read(readFileSync(file));
  const det = detectRegions({ width: img.width, height: img.height, data: img.data });
  const quads = orderPanels(det.quads, page.rtl);
  const json = {
    name: page.name,
    image: `pages/${page.name}.png`,
    width: cv.w,
    height: cv.h,
    rtl: page.rtl,
    truth: { kind: page.kind, boxes: page.truth },
    golden: { detectorVersion: DETECTOR_VERSION, kind: det.kind, quads },
  };
  writeFileSync(join(root, 'expected', `${page.name}.json`), JSON.stringify(json, null, 1) + '\n');
  console.log(`${page.name.padEnd(16)} truth ${page.truth.length}  detected ${quads.length} (${det.kind})`);
}
