/// <reference lib="webworker" />
/** Finds panels and lettering off the main thread. Gets the page image as a Blob. */
import { analysePage, TEXT_HEIGHT, textPage } from '../detect/page.ts';
import { DEFAULT_PARAMS } from '../detect/types.ts';

interface Req { id: number; blob: Blob }

function pixels(bmp: ImageBitmap, scale: number) {
  const s = Math.min(1, scale);
  const width = Math.max(1, Math.round(bmp.width * s)), height = Math.max(1, Math.round(bmp.height * s));
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { id, blob } = e.data;
  try {
    const bmp = await createImageBitmap(blob);
    // Let the browser do the heavy downscale; the detector's own box filter then has little left to do.
    const small = pixels(bmp, DEFAULT_PARAMS.targetLongSide / Math.max(bmp.width, bmp.height));
    const large = textPage(pixels(bmp, TEXT_HEIGHT / bmp.height));
    bmp.close();
    const det = analysePage(small, large);
    (self as unknown as Worker).postMessage({ id, det });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String((err as Error)?.message ?? err) });
  }
};
