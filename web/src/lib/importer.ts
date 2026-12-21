import { readArchive, ImportError } from './archive.ts';
import { put, type Comic } from './db.ts';
import { comicDir, deleteComicFiles, writePage } from './opfs.ts';

export { ImportError };

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function titleOf(fileName: string): string {
  return fileName.replace(/\.(cbz|cbr|cb7|zip|rar|7z)$/i, '').replace(/[_]+/g, ' ').trim() || fileName;
}

async function makeCover(blob: Blob): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(blob, { resizeWidth: 320, resizeQuality: 'medium' });
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    bmp.close();
    return await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  } catch {
    return null;
  }
}

/**
 * Extract every page image into OPFS (comics/<id>/0001.jpg ...) and create the library record.
 * The original archive is not kept, so reading never has to re-parse it.
 */
export async function importComic(file: File, onProgress: (done: number, total: number) => void): Promise<Comic> {
  const id = newId();
  const dir = await comicDir(id, true);
  const pages: string[] = [];
  let cover: Blob | null = null;
  try {
    const kind = await readArchive(file, async (p, i, n) => {
      const ext = p.name.split('.').pop()!.toLowerCase();
      const name = `${String(i + 1).padStart(4, '0')}.${ext}`;
      await writePage(dir, name, p.data);
      pages.push(name);
      if (i === 0) cover = await makeCover(p.data);
      onProgress(i + 1, n);
    });
    const comic: Comic = {
      id,
      title: titleOf(file.name),
      format: kind,
      pages,
      cover,
      addedAt: Date.now(),
      lastReadAt: 0,
      dir: null,
      page: 0,
      panel: 0,
      fullPage: false,
    };
    await put('comics', comic);
    navigator.storage.persist?.().catch(() => {});
    return comic;
  } catch (e) {
    await deleteComicFiles(id);
    if (e instanceof DOMException && e.name === 'QuotaExceededError') {
      throw new ImportError('Not enough browser storage for this comic. Delete some comics and try again.');
    }
    throw e;
  }
}
