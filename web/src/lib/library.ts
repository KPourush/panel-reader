import { all, del, delPrefix, get, type Comic, type Series } from './db.ts';
import { naturalSort } from './names.ts';
import { deleteComicFiles } from './opfs.ts';

export type SortKey = 'recent' | 'title';

export type ShelfItem =
  | { kind: 'series'; series: Series; volumes: Comic[]; lastReadAt: number; progress: number; current: Comic | null }
  | { kind: 'comic'; comic: Comic; lastReadAt: number; progress: number };

export function progressOf(c: Comic): number {
  if (c.lastReadAt === 0 || c.pages.length === 0) return 0;
  return (c.page + 1) / c.pages.length;
}

export function sortVolumes(vs: Comic[]): Comic[] {
  return vs.slice().sort((a, b) => naturalSort(a.title, b.title));
}

/** The volume to open from "Continue": the last one read, or the next one if that is finished. */
export function continueVolume(vols: Comic[]): Comic | null {
  if (vols.length === 0) return null;
  const read = vols.filter((v) => v.lastReadAt > 0).sort((a, b) => b.lastReadAt - a.lastReadAt)[0];
  if (!read) return vols[0];
  const i = vols.indexOf(read);
  if (read.page >= read.pages.length - 1 && i + 1 < vols.length) return vols[i + 1];
  return read;
}

export async function loadShelf(sort: SortKey): Promise<ShelfItem[]> {
  const [comics, series] = await Promise.all([all<Comic>('comics'), all<Series>('series')]);
  const items: ShelfItem[] = [];
  for (const s of series) {
    const volumes = sortVolumes(comics.filter((c) => c.seriesId === s.id));
    if (volumes.length === 0) continue;
    const pages = volumes.reduce((n, v) => n + v.pages.length, 0);
    const read = volumes.reduce((n, v) => n + progressOf(v) * v.pages.length, 0);
    items.push({
      kind: 'series',
      series: s,
      volumes,
      lastReadAt: Math.max(s.addedAt, ...volumes.map((v) => Math.max(v.lastReadAt, v.addedAt))),
      progress: pages ? read / pages : 0,
      current: continueVolume(volumes),
    });
  }
  for (const c of comics.filter((c) => !c.seriesId || !series.some((s) => s.id === c.seriesId))) {
    items.push({ kind: 'comic', comic: c, lastReadAt: Math.max(c.lastReadAt, c.addedAt), progress: progressOf(c) });
  }
  const title = (i: ShelfItem) => (i.kind === 'series' ? i.series.title : i.comic.title);
  return sort === 'title' ? items.sort((a, b) => naturalSort(title(a), title(b))) : items.sort((a, b) => b.lastReadAt - a.lastReadAt);
}

export async function loadSeries(id: string): Promise<{ series: Series; volumes: Comic[] } | null> {
  const series = await get<Series>('series', id);
  if (!series) return null;
  const volumes = sortVolumes((await all<Comic>('comics')).filter((c) => c.seriesId === id));
  return { series, volumes };
}

/** Next volume in the same series, if any. */
export async function nextVolume(c: Comic): Promise<Comic | null> {
  if (!c.seriesId) return null;
  const vols = sortVolumes((await all<Comic>('comics')).filter((v) => v.seriesId === c.seriesId));
  const i = vols.findIndex((v) => v.id === c.id);
  return i >= 0 && i + 1 < vols.length ? vols[i + 1] : null;
}

export async function deleteComic(id: string): Promise<void> {
  await del('comics', id);
  await delPrefix('detections', `${id}/`);
  await delPrefix('overrides', `${id}/`);
  await deleteComicFiles(id);
}

export async function deleteSeries(id: string): Promise<void> {
  const vols = (await all<Comic>('comics')).filter((c) => c.seriesId === id);
  for (const v of vols) await deleteComic(v.id);
  await del('series', id);
}

export const STATUS: Record<string, string> = {
  '1': 'Ongoing', '2': 'Completed', '3': 'Licensed', '4': 'Publishing finished', '5': 'Cancelled', '6': 'On hiatus',
};
