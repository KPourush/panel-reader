/**
 * Archive formats. CBZ is read in place, page by page (see zip.ts). CBR/RAR (RAR4 and RAR5)
 * and anything else go through libarchive.js (WASM), which needs the whole file in memory,
 * so very large CBRs can fail in the browser.
 */
import { isPageName, mimeOf, naturalSort } from './names.ts';

export interface PageEntry { name: string; data: Blob }

export class ImportError extends Error {}

export type ArchiveKind = 'zip' | 'rar4' | 'rar5' | 'other';

export function sniff(head: Uint8Array): ArchiveKind {
  if (head[0] === 0x50 && head[1] === 0x4b) return 'zip';
  const rar = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  if (rar.every((b, i) => head[i] === b)) return head[6] === 0x01 ? 'rar5' : 'rar4';
  return 'other';
}

/** Above this, libarchive.js (which copies the whole archive into WASM memory) is likely to run out of memory on a phone. */
export const LIBARCHIVE_MAX_BYTES = 1_000_000_000;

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

/** Extract every image with libarchive and hand them to onPage in natural filename order. */
export async function readWithLibarchive(file: File, onPage: (p: PageEntry, i: number, n: number) => Promise<void>): Promise<void> {
  if (file.size > LIBARCHIVE_MAX_BYTES) {
    throw new ImportError(
      `${(file.size / 1e9).toFixed(1)} GB is too big for the browser's RAR reader (it has to load the whole file into memory). ` +
      'Convert it to CBZ, or use the Android app.',
    );
  }
  const { Archive } = await libarchive();
  let archive;
  try {
    archive = await Archive.open(file);
  } catch (e) {
    throw new ImportError(`Not a readable CBZ/CBR archive (${(e as Error).message ?? e}).`);
  }
  try {
    let encrypted: boolean | null = null;
    try { encrypted = await archive.hasEncryptedData(); } catch (e) {
      throw new ImportError(`Not a readable CBZ/CBR archive (${(e as Error).message ?? e}).`);
    }
    if (encrypted === true) {
      throw new ImportError('This archive is password-protected. Encrypted CBR/CBZ files are not supported.');
    }
    const entries: { path: string; file: File }[] = [];
    try {
      // One pass over the archive (per-file extraction is quadratic on solid RAR archives).
      // Its per-entry callback can fire after the promise resolves, so read the result list instead.
      await archive.extractFiles();
      const list = (await archive.getFilesArray()) as { file: File; path: string }[];
      for (const entry of list) {
        if (!(entry.file instanceof Blob)) continue; // not extracted
        const p = entry.path ?? '';
        const full = p.endsWith(entry.file.name) ? p : p + entry.file.name;
        if (isPageName(full)) entries.push({ path: full, file: entry.file });
      }
    } catch (e) {
      if (e instanceof ImportError) throw e;
      throw new ImportError(`Could not extract this archive: ${(e as Error).message ?? e}. It may be damaged, too large, or use an unsupported RAR feature.`);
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
