/** Minimal promise wrapper around IndexedDB. Stores: comics, detections, overrides, settings. */
import type { Quad, PageKind, TextBlock } from '../detect/types.ts';
import type { LinkedSource, PageRef } from './pages.ts';

export type Dir = 'ltr' | 'rtl';

/** A series = one folder of a Mihon local source (cover.jpg + details.json + volumes). id = folder name. */
export interface Series {
  id: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genre?: string[];
  /** Mihon status code: 0 unknown, 1 ongoing, 2 completed, 3 licensed, 4 publishing finished, 5 cancelled, 6 on hiatus */
  status?: string;
  cover: Blob | null;
  addedAt: number;
}

export interface Comic {
  id: string;
  /** Series (folder) this volume belongs to, or null for a standalone comic. */
  seriesId: string | null;
  title: string;
  format: string;
  /** Pages in reading order. */
  pages: PageRef[];
  /** Set when the CBZ is read in place from the linked device folder (nothing copied). */
  linked?: LinkedSource;
  cover: Blob | null;
  addedAt: number;
  lastReadAt: number;
  /** Reading direction for this comic; null = use the global default. */
  dir: Dir | null;
  page: number;
  panel: number;
  fullPage: boolean;
}

export interface DetectionRecord { key: string; v: number; kind: PageKind; quads: Quad[]; text: TextBlock[] }
export interface OverrideRecord { key: string; quads: Quad[]; updatedAt: number }

type StoreName = 'comics' | 'series' | 'detections' | 'overrides' | 'settings';

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('panel-reader', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        const has = (n: string) => db.objectStoreNames.contains(n);
        if (!has('comics')) db.createObjectStore('comics', { keyPath: 'id' });
        if (!has('series')) db.createObjectStore('series', { keyPath: 'id' });
        if (!has('detections')) db.createObjectStore('detections', { keyPath: 'key' });
        if (!has('overrides')) db.createObjectStore('overrides', { keyPath: 'key' });
        if (!has('settings')) db.createObjectStore('settings');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: StoreName, mode: IDBTransactionMode = 'readonly'): Promise<IDBObjectStore> {
  return (await open()).transaction(name, mode).objectStore(name);
}

export async function get<T>(name: StoreName, key: string): Promise<T | undefined> {
  return wrap((await store(name)).get(key));
}
export async function put(name: StoreName, value: unknown, key?: string): Promise<void> {
  await wrap((await store(name, 'readwrite')).put(value, key));
}
export async function del(name: StoreName, key: string): Promise<void> {
  await wrap((await store(name, 'readwrite')).delete(key));
}
export async function all<T>(name: StoreName): Promise<T[]> {
  return wrap((await store(name)).getAll());
}
/** Delete every key starting with prefix (keys are "<comicId>/<page>"). */
export async function delPrefix(name: StoreName, prefix: string): Promise<void> {
  const s = await store(name, 'readwrite');
  await wrap(s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff')));
}

export const pageKey = (comicId: string, page: number) => `${comicId}/${page}`;

export async function getDefaultDir(): Promise<Dir> {
  return (await get<Dir>('settings', 'defaultDir')) ?? 'ltr';
}
export async function setDefaultDir(d: Dir): Promise<void> {
  await put('settings', d, 'defaultDir');
}

/** How tall capitals should at least appear in panel view, in CSS px. 0 = lettering is never enlarged. */
export const TEXT_SIZES = { off: 0, normal: 10, large: 13 };
export type TextSize = keyof typeof TEXT_SIZES;
export async function getTextSize(): Promise<TextSize> {
  return (await get<TextSize>('settings', 'textSize')) ?? 'normal';
}
export async function setTextSize(t: TextSize): Promise<void> {
  await put('settings', t, 'textSize');
}

export async function updateComic(id: string, patch: Partial<Comic>): Promise<Comic | undefined> {
  const c = await get<Comic>('comics', id);
  if (!c) return undefined;
  const next = { ...c, ...patch };
  await put('comics', next);
  return next;
}
