/// <reference lib="webworker" />
/** Runs panel detection off the main thread. Gets the page image as a Blob. */
import { detectRegions } from '../detect/detector.ts';
import { DEFAULT_PARAMS } from '../detect/types.ts';

interface Req { id: number; blob: Blob }

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, blob } = e.data;
  try {
    const bmp = await createImageBitmap(blob);
    // Let the browser do the heavy downscale; the detector's own box filter then has little left to do.
    const long = Math.max(bmp.width, bmp.height);
    const s = Math.min(1, DEFAULT_PARAMS.targetLongSide / long);
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const img = ctx.getImageData(0, 0, w, h);
    const det = detectRegions({ width: w, height: h, data: img.data });
    (self as unknown as Worker).postMessage({ id, det });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
