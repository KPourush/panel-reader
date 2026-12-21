/** Reading page images back out of OPFS. Used by the reader and by the detection worker. */
import { mimeOf } from './names.ts';
import { readZipEntry } from './zip.ts';

/** A page: either a file of its own in comics/<id>/, or an entry inside comics/<id>/archive.cbz. */
export interface PageRef {
  name: string;
  z?: { method: number; csize: number; usize: number; lho: number };
}

export const ARCHIVE_FILE = 'archive.cbz';

async function dirOf(comicId: string): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return (await root.getDirectoryHandle('comics')).getDirectoryHandle(comicId);
}

export async function pageBlob(comicId: string, ref: PageRef | string): Promise<Blob> {
  const r: PageRef = typeof ref === 'string' ? { name: ref } : ref;
  const dir = await dirOf(comicId);
  if (r.z) {
    const archive = await (await dir.getFileHandle(ARCHIVE_FILE)).getFile();
    const data = await readZipEntry(archive, { name: r.name, encrypted: false, ...r.z });
    return new Blob([data as BlobPart], { type: mimeOf(r.name) });
  }
  return (await dir.getFileHandle(r.name)).getFile();
}
