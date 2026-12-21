/** Draws the app icon (a page with three panels) into public/. Run: node scripts/gen-icons.ts */
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { Canvas } from './raster.ts';

for (const size of [192, 512]) {
  const u = size / 100;
  const cv = new Canvas(size, size, [17, 17, 17]);
  cv.rect(22 * u, 14 * u, 78 * u, 86 * u, [245, 245, 240]);
  const ink: [number, number, number] = [255, 176, 32];
  cv.rect(27 * u, 19 * u, 73 * u, 46 * u, ink);
  cv.fillPoly([[27 * u, 50 * u], [47 * u, 50 * u], [52 * u, 81 * u], [27 * u, 81 * u]], [60, 60, 64]);
  cv.fillPoly([[51 * u, 50 * u], [73 * u, 50 * u], [73 * u, 81 * u], [56 * u, 81 * u]], [60, 60, 64]);
  const png = new PNG({ width: size, height: size });
  png.data = Buffer.from(cv.data);
  writeFileSync(`public/icon-${size}.png`, PNG.sync.write(png));
}
