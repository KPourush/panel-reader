/** Panels for a page: user override if saved, else cached detection, else run the worker. */
import { orderPanels } from '../detect/order.ts';
import { DETECTOR_VERSION, type Detection, type PageKind, type Quad } from '../detect/types.ts';
import type { PageRef } from './pages.ts';
import { del, get, pageKey, put, type Comic, type DetectionRecord, type OverrideRecord } from './db.ts';

export interface PagePanels {
  quads: Quad[];
  source: 'override' | 'detected' | 'failed';
  kind: PageKind | 'override';
  error?: string;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, (r: { det?: Detection; error?: string }) => void>();
const inflight = new Map<string, Promise<DetectionRecord>>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../worker/detect.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const cb = pending.get(e.data.id);
      pending.delete(e.data.id);
      cb?.(e.data);
    };
  }
  return worker;
}

function runDetection(comicId: string, ref: PageRef): Promise<{ det?: Detection; error?: string }> {
  return new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    getWorker().postMessage({ id, comicId, ref });
  });
}

async function detection(comic: Comic, page: number): Promise<DetectionRecord> {
  const key = pageKey(comic.id, page);
  const cached = await get<DetectionRecord>('detections', key);
  if (cached && cached.v === DETECTOR_VERSION) return cached;
  let p = inflight.get(key);
  if (!p) {
    p = (async () => {
      const r = await runDetection(comic.id, comic.pages[page]);
      if (!r.det) throw new Error(r.error ?? 'detection failed');
      const rec: DetectionRecord = { key, v: DETECTOR_VERSION, kind: r.det.kind, quads: r.det.quads };
      await put('detections', rec);
      return rec;
    })().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

const FULL: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];

export async function getPanels(comic: Comic, page: number, rtl: boolean): Promise<PagePanels> {
  const ov = await get<OverrideRecord>('overrides', pageKey(comic.id, page));
  if (ov && ov.quads.length > 0) return { quads: ov.quads, source: 'override', kind: 'override' };
  try {
    const d = await detection(comic, page);
    return { quads: orderPanels(d.quads, rtl), source: 'detected', kind: d.kind };
  } catch (e) {
    return { quads: [FULL], source: 'failed', kind: 'empty', error: String((e as Error).message ?? e) };
  }
}

/** Warm the detection cache for upcoming pages. */
export function prefetch(comic: Comic, pages: number[]): void {
  for (const p of pages) if (p >= 0 && p < comic.pages.length) detection(comic, p).catch(() => {});
}

export async function saveOverride(comicId: string, page: number, quads: Quad[]): Promise<void> {
  await put('overrides', { key: pageKey(comicId, page), quads, updatedAt: Date.now() } satisfies OverrideRecord);
}

export async function resetOverride(comicId: string, page: number): Promise<void> {
  await del('overrides', pageKey(comicId, page));
}
