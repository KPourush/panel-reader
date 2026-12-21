/**
 * Linked comics folder: the user picks their comics folder once (Mihon local-source layout) and
 * CBZs are read in place from the device. Nothing is uploaded or copied. Uses showDirectoryPicker
 * (Chrome 132+ on Android). Android Chrome does not keep the permission between sessions yet, so
 * the library offers a one-tap "Reconnect folder".
 */
import { sniff } from './archive.ts';
import { all, delPrefix, get, put, type Comic } from './db.ts';
import { ARCHIVE_RE, importComic, ImportError, makeThumb, stripExt, upsertSeries, type ImportResult, type Progress } from './importer.ts';
import { isPageName, naturalSort } from './names.ts';
import { pageBlob, setRootProvider, type PageRef } from './pages.ts';
import { readZipIndex } from './zip.ts';

type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle> };
type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>;
  values(): AsyncIterable<FileSystemHandle>;
};

export const canLinkFolder = (): boolean => typeof (window as PickerWindow).showDirectoryPicker === 'function';

export async function getRoot(): Promise<FileSystemDirectoryHandle | undefined> {
  return get<FileSystemDirectoryHandle>('settings', 'root');
}
setRootProvider(getRoot);

export type Access = 'none' | 'granted' | 'prompt';

/** Is a folder linked, and can we read it right now? */
export async function folderAccess(): Promise<{ access: Access; name?: string }> {
  const root = (await getRoot()) as PermHandle | undefined;
  if (!root) return { access: 'none' };
  const st = (await root.queryPermission?.({ mode: 'read' })) ?? 'granted';
  return { access: st === 'granted' ? 'granted' : 'prompt', name: root.name };
}

/** Ask again for read access. Must be called from a tap. */
export async function reconnect(): Promise<boolean> {
  const root = (await getRoot()) as PermHandle | undefined;
  if (!root) return false;
  const st = (await root.requestPermission?.({ mode: 'read' })) ?? 'granted';
  return st === 'granted';
}

/** Let the user pick the comics folder. Must be called from a tap. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const h = await (window as PickerWindow).showDirectoryPicker!({ id: 'comics', mode: 'read' });
    await put('settings', h, 'root');
    return h;
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return null;
    throw e;
  }
}

async function listDir(dir: FileSystemDirectoryHandle) {
  const files: FileSystemFileHandle[] = [];
  const dirs: FileSystemDirectoryHandle[] = [];
  for await (const h of (dir as PermHandle).values()) {
    if (h.name.startsWith('.')) continue;
    if (h.kind === 'file') files.push(h as FileSystemFileHandle);
    else dirs.push(h as FileSystemDirectoryHandle);
  }
  return { files, dirs };
}

/**
 * Index the linked folder: every sub-folder is a series (cover.jpg, details.json, volumes).
 * Archives directly in the picked folder form a series named after that folder.
 * CBZ: only the zip directory is read (milliseconds, even for multi-GB files); pages are read on demand.
 * CBR: can't be read in place in the browser, so it is extracted into app storage as before.
 */
export async function scanFolder(onProgress: Progress): Promise<ImportResult> {
  const root = await getRoot();
  if (!root) throw new ImportError('No folder linked.');
  const res: ImportResult = { imported: 0, skipped: [], errors: [] };
  const known = await all<Comic>('comics');
  const top = await listDir(root);
  const groups: { dir: FileSystemDirectoryHandle; path: string[]; files: FileSystemFileHandle[] }[] = [];
  if (top.files.some((f) => ARCHIVE_RE.test(f.name))) groups.push({ dir: root, path: [], files: top.files });
  for (const d of top.dirs.sort((a, b) => naturalSort(a.name, b.name))) {
    groups.push({ dir: d, path: [d.name], files: (await listDir(d)).files });
  }
  for (const g of groups) {
    const archives = g.files.filter((f) => ARCHIVE_RE.test(f.name)).sort((a, b) => naturalSort(a.name, b.name));
    if (archives.length === 0) continue;
    const meta = await Promise.all(g.files.filter((f) => /^(cover\.(jpe?g|png|webp)|details\.json)$/i.test(f.name)).map((f) => f.getFile()));
    const seriesName = g.path[0] ?? root.name;
    const series = await upsertSeries(seriesName, meta);
    for (const fh of archives) {
      const title = stripExt(fh.name);
      const label = `${series.title} · ${title}`;
      try {
        const file = await fh.getFile();
        const existing = known.find((c) => c.seriesId === series.id && c.title === title);
        if (existing && (!existing.linked || (existing.linked.size === file.size && existing.linked.mtime === file.lastModified))) {
          res.skipped.push(label);
          continue;
        }
        onProgress(`${label}: reading index`);
        const kind = sniff(new Uint8Array(await file.slice(0, 8).arrayBuffer()));
        if (kind !== 'zip') {
          if (existing) { res.skipped.push(label); continue; }
          await importComic(file, series.id, (t) => onProgress(`${label}: ${t}`));
          res.imported++;
          continue;
        }
        const idx = await readZipIndex(file);
        const imgs = idx.filter((e) => isPageName(e.name)).sort((a, b) => naturalSort(a.name, b.name));
        if (imgs.length === 0) throw new ImportError('No images found in this archive.');
        if (imgs.some((e) => e.encrypted)) throw new ImportError('This archive is password-protected.');
        const odd = imgs.find((e) => e.method !== 0 && e.method !== 8);
        if (odd) throw new ImportError(`Uses ZIP compression method ${odd.method}; only stored and deflate are supported.`);
        const pages: PageRef[] = imgs.map((e) => ({ name: e.name, z: { method: e.method, csize: e.csize, usize: e.usize, lho: e.lho } }));
        const linked = { path: [...g.path, fh.name], size: file.size, mtime: file.lastModified };
        const id = existing?.id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        const cover = await makeThumb(await pageBlob({ id, linked }, pages[0]));
        const comic: Comic = existing
          ? { ...existing, pages, linked, cover, page: Math.min(existing.page, pages.length - 1) }
          : { id, seriesId: series.id, title, format: 'zip', pages, linked, cover, addedAt: Date.now(), lastReadAt: 0, dir: null, page: 0, panel: 0, fullPage: false };
        if (existing) await delPrefix('detections', `${existing.id}/`); // file changed: detect again
        await put('comics', comic);
        res.imported++;
      } catch (e) {
        res.errors.push(`${label}: ${e instanceof ImportError ? e.message : `could not read (${(e as Error)?.message ?? e})`}`);
      }
    }
  }
  return res;
}
