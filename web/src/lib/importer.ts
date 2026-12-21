/**
 * Import CBZ/CBR files, optionally as a Mihon-style local-source folder:
 *
 *   <root>/<Series>/cover.jpg
 *   <root>/<Series>/details.json     {title, author, artist, description, genre[], status}
 *   <root>/<Series>/Vol. 01.cbz ...
 *
 * CBZ: the archive is copied as-is into OPFS (comics/<id>/archive.cbz) and pages are read in place.
 * CBR and others: pages are extracted with libarchive into comics/<id>/0001.jpg ...
 */
import { ImportError, readWithLibarchive, sniff } from './archive.ts';
import { all, get, put, type Comic, type Series } from './db.ts';
import { isPageName, naturalSort } from './names.ts';
import { comicDir, deleteComicFiles, writePage } from './opfs.ts';
import { ARCHIVE_FILE, pageBlob, type PageRef } from './pages.ts';
import { readZipIndex, ZipError } from './zip.ts';

export { ImportError };

export const ARCHIVE_RE = /\.(cbz|cbr|cb7|zip|rar|7z)$/i;
const COVER_RE = /^cover\.(jpe?g|png|webp)$/i;

export type Progress = (text: string) => void;

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function stripExt(name: string): string {
  return name.replace(ARCHIVE_RE, '').replace(/_+/g, ' ').trim() || name;
}

const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e9 ? 2 : 1)} GB`;

export async function makeThumb(blob: Blob): Promise<Blob | null> {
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

async function ensureSpace(bytes: number): Promise<void> {
  const est = await navigator.storage.estimate?.();
  if (!est?.quota) return;
  const free = est.quota - (est.usage ?? 0);
  if (free < bytes * 1.02 + 20e6) {
    throw new ImportError(`Not enough browser storage: this needs ${gb(bytes)}, about ${gb(Math.max(0, free))} is available. Delete some comics or free space on the phone.`);
  }
}

/** Import one archive as a comic (volume). */
export async function importComic(file: File, seriesId: string | null, onProgress: Progress): Promise<Comic> {
  const id = newId();
  const dir = await comicDir(id, true);
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const kind = sniff(head);
  let pages: PageRef[] = [];
  try {
    let zipped = false;
    if (kind === 'zip') {
      try {
        const idx = await readZipIndex(file);
        const imgs = idx.filter((e) => isPageName(e.name)).sort((a, b) => naturalSort(a.name, b.name));
        if (imgs.length === 0) throw new ImportError('No images found in this archive.');
        if (imgs.some((e) => e.encrypted)) throw new ImportError('This archive is password-protected. Encrypted CBZ files are not supported.');
        const odd = imgs.find((e) => e.method !== 0 && e.method !== 8);
        if (!odd) {
          await ensureSpace(file.size);
          const fh = await dir.getFileHandle(ARCHIVE_FILE, { create: true });
          const w = await fh.createWritable();
          let copied = 0, lastPct = -1;
          const count = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, ctl) {
              copied += chunk.byteLength;
              const pct = Math.floor((copied / file.size) * 100);
              if (pct !== lastPct) { lastPct = pct; onProgress(`copying ${pct}% of ${gb(file.size)}`); }
              ctl.enqueue(chunk);
            },
          });
          await file.stream().pipeThrough(count).pipeTo(w);
          pages = imgs.map((e) => ({ name: e.name, z: { method: e.method, csize: e.csize, usize: e.usize, lho: e.lho } }));
          zipped = true;
        }
      } catch (e) {
        if (e instanceof ImportError) throw e;
        if (!(e instanceof ZipError)) throw e;
        console.warn('zip reader failed, trying libarchive', e);
      }
    }
    if (!zipped) {
      await ensureSpace(file.size);
      await readWithLibarchive(file, async (p, i, n) => {
        const ext = p.name.split('.').pop()!.toLowerCase();
        const name = `${String(i + 1).padStart(4, '0')}.${ext}`;
        await writePage(dir, name, p.data);
        pages.push({ name });
        onProgress(`extracting page ${i + 1}/${n}`);
      });
    }
    const cover = await makeThumb(await pageBlob({ id }, pages[0]));
    const comic: Comic = {
      id,
      seriesId,
      title: stripExt(file.name),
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
      throw new ImportError('Browser storage is full. Delete some comics and try again.');
    }
    throw e;
  }
}

interface MihonDetails { title?: string; author?: string; artist?: string; description?: string; genre?: string[] | string; status?: string | number }

export async function upsertSeries(folder: string, files: File[], titleFallback = folder): Promise<Series> {
  const existing = await get<Series>('series', folder);
  const detailsFile = files.find((f) => f.name.toLowerCase() === 'details.json');
  const coverFile = files.find((f) => COVER_RE.test(f.name));
  let d: MihonDetails = {};
  if (detailsFile) {
    try { d = JSON.parse(await detailsFile.text()); } catch { /* ignore a broken details.json */ }
  }
  const s: Series = {
    id: folder,
    title: d.title?.trim() || existing?.title || titleFallback,
    author: d.author ?? existing?.author,
    artist: d.artist ?? existing?.artist,
    description: d.description ?? existing?.description,
    genre: Array.isArray(d.genre) ? d.genre : typeof d.genre === 'string' ? d.genre.split(',').map((g) => g.trim()).filter(Boolean) : existing?.genre,
    status: d.status !== undefined ? String(d.status) : existing?.status,
    cover: coverFile ? (await makeThumb(coverFile)) ?? existing?.cover ?? null : existing?.cover ?? null,
    addedAt: existing?.addedAt ?? Date.now(),
  };
  await put('series', s);
  return s;
}

export interface ImportResult { imported: number; skipped: string[]; errors: string[] }

/**
 * Import a picked folder (files carry webkitRelativePath) or a list of loose files.
 * Each archive's parent folder becomes its series; loose files become standalone comics.
 */
export async function importFiles(files: File[], onProgress: Progress): Promise<ImportResult> {
  const res: ImportResult = { imported: 0, skipped: [], errors: [] };
  const byFolder = new Map<string, File[]>();
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const parts = rel.split('/');
    const folder = parts.length >= 2 ? parts[parts.length - 2] : '';
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder)!.push(f);
  }
  const known = await all<Comic>('comics');
  const folders = [...byFolder.keys()].sort(naturalSort);
  for (const folder of folders) {
    const group = byFolder.get(folder)!;
    const archives = group.filter((f) => ARCHIVE_RE.test(f.name)).sort((a, b) => naturalSort(a.name, b.name));
    if (archives.length === 0) continue; // e.g. the root folder with only .nomedia
    const series = folder ? await upsertSeries(folder, group) : null;
    for (let i = 0; i < archives.length; i++) {
      const f = archives[i];
      const label = series ? `${series.title} · ${stripExt(f.name)}` : f.name;
      if (known.some((c) => c.seriesId === (series?.id ?? null) && c.title === stripExt(f.name))) {
        res.skipped.push(label);
        continue;
      }
      try {
        await importComic(f, series?.id ?? null, (t) => onProgress(`${label}: ${t}`));
        res.imported++;
      } catch (e) {
        res.errors.push(`${label}: ${e instanceof ImportError ? e.message : `import failed (${(e as Error)?.message ?? e})`}`);
      }
    }
  }
  return res;
}
