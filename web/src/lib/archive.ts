/**
 * Read page images out of CBZ (zip, via fflate) and CBR (RAR4/RAR5 and others, via libarchive.js WASM).
 * The format is picked from the file's magic bytes, not its extension (many .cbz files are really RAR).
 */
import { unzipSync } from 'fflate';

export interface PageEntry { name: string; data: Blob }

const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp',
};

export class ImportError extends Error {}

export function isPageName(path: string): boolean {
  const base = path.split('/').pop() ?? '';
  return IMAGE_RE.test(base) && !base.startsWith('.') && !path.includes('__MACOSX/');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalSort = (a: string, b: string) => collator.compare(a, b);

export function mimeOf(name: string): string {
  return MIME[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
}

export type ArchiveKind = 'zip' | 'rar4' | 'rar5' | 'other';

export function sniff(head: Uint8Array): ArchiveKind {
  if (head[0] === 0x50 && head[1] === 0x4b) return 'zip';
  const rar = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  if (rar.every((b, i) => head[i] === b)) return head[6] === 0x01 ? 'rar5' : 'rar4';
  return 'other';
}

/** Calls onPage for every image in the archive, in natural filename order. */
export async function readArchive(file: File, onPage: (p: PageEntry, i: number, n: number) => Promise<void>): Promise<ArchiveKind> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const kind = sniff(head);
  if (kind === 'zip') {
    try {
      await readZip(file, onPage);
      return kind;
    } catch (e) {
      if (e instanceof ImportError) throw e;
      // fall through: let libarchive try odd zips (e.g. unsupported compression methods)
      console.warn('fflate failed, trying libarchive', e);
    }
  }
  await readWithLibarchive(file, onPage);
  return kind;
}

async function readZip(file: File, onPage: (p: PageEntry, i: number, n: number) => Promise<void>) {
  const data = new Uint8Array(await file.arrayBuffer());
  const names: string[] = [];
  unzipSync(data, { filter: (f) => { if (isPageName(f.name)) names.push(f.name); return false; } });
  names.sort(naturalSort);
  if (names.length === 0) throw new ImportError('No images found in this archive.');
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const out = unzipSync(data, { filter: (f) => f.name === name });
    const bytes = out[name];
    if (!bytes) throw new Error(`Could not read ${name}`);
    await onPage({ name, data: new Blob([bytes as BlobPart], { type: mimeOf(name) }) }, i, names.length);
  }
}

let libarchiveReady: Promise<typeof import('libarchive.js')> | null = null;

function libarchive() {
  if (!libarchiveReady) {
    libarchiveReady = import('libarchive.js').then((m) => {
      m.Archive.init({ workerUrl: new URL('libarchive/worker-bundle.js', document.baseURI).href });
      return m;
    });
  }
  return libarchiveReady;
}

async function readWithLibarchive(file: File, onPage: (p: PageEntry, i: number, n: number) => Promise<void>) {
  const { Archive } = await libarchive();
  let archive;
  try {
    archive = await Archive.open(file);
  } catch (e) {
    throw new ImportError(`Not a readable CBZ/CBR archive (${(e as Error).message ?? e}).`);
  }
  try {
    if ((await archive.hasEncryptedData()) === true) {
      throw new ImportError('This archive is password-protected. Encrypted CBR/CBZ files are not supported.');
    }
    const entries: { path: string; file: File }[] = [];
    try {
      // extract everything in one pass (per-file extraction is quadratic on solid RAR archives)
      // (its per-entry callback can fire after the promise resolves, so read the result list instead)
      await archive.extractFiles();
      const list = (await archive.getFilesArray()) as { file: File & { name: string }; path: string }[];
      for (const entry of list) {
        if (!(entry.file instanceof Blob)) continue; // not extracted (e.g. unsupported entry)
        const p = entry.path ?? '';
        const full = p.endsWith(entry.file.name) ? p : p + entry.file.name;
        if (isPageName(full)) entries.push({ path: full, file: entry.file });
      }
    } catch (e) {
      throw new ImportError(`Could not extract this archive: ${(e as Error).message ?? e}. It may be damaged or use an unsupported RAR feature.`);
    }
    entries.sort((a, b) => naturalSort(a.path, b.path));
    if (entries.length === 0) throw new ImportError('No images found in this archive.');
    for (let i = 0; i < entries.length; i++) {
      const { path, file: f } = entries[i];
      await onPage({ name: path, data: new Blob([f], { type: mimeOf(path) }) }, i, entries.length);
    }
  } finally {
    await archive.close?.();
  }
}
