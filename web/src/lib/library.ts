import { all, del, delPrefix, type Comic } from './db.ts';
import { deleteComicFiles } from './opfs.ts';

export type SortKey = 'recent' | 'title';

export async function listComics(sort: SortKey): Promise<Comic[]> {
  const comics = await all<Comic>('comics');
  if (sort === 'title') {
    const c = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    return comics.sort((a, b) => c.compare(a.title, b.title));
  }
  return comics.sort((a, b) => Math.max(b.lastReadAt, b.addedAt) - Math.max(a.lastReadAt, a.addedAt));
}

export async function deleteComic(id: string): Promise<void> {
  await del('comics', id);
  await delPrefix('detections', `${id}/`);
  await delPrefix('overrides', `${id}/`);
  await deleteComicFiles(id);
}

export function progressOf(c: Comic): number {
  if (c.lastReadAt === 0 || c.pages.length === 0) return 0;
  return (c.page + 1) / c.pages.length;
}
