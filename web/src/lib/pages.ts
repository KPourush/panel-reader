/**
 * Reading page images. A comic's pages live either
 *  - in a linked folder on the device (read in place through the File System Access API), or
 *  - in OPFS: comics/<id>/archive.cbz (copied CBZ) or comics/<id>/0001.jpg ... (extracted CBR).
 */
import { mimeOf } from './names.ts';
import { readZipEntry } from './zip.ts';

/** A page: an entry inside the comic's CBZ (z set), or an image file of its own in OPFS. */
export interface PageRef {
  name: string;
  z?: { method: number; csize: number; usize: number; lho: number };
}

/** Where a linked comic's CBZ sits, relative to the linked root folder. */
export interface LinkedSource {
  path: string[];
  size: number;
  mtime: number;
}

export interface PageSource {
  id: string;
  linked?: LinkedSource;
}

export const ARCHIVE_FILE = 'archive.cbz';

export class FolderAccessError extends Error {}

let rootProvider: (() => Promise<FileSystemDirectoryHandle | undefined>) | null = null;
/** The linked root folder handle comes from IndexedDB; set by linked.ts to avoid an import cycle. */
export function setRootProvider(f: () => Promise<FileSystemDirectoryHandle | undefined>) {
  rootProvider = f;
}

/** The CBZ file of a linked comic, straight from the device folder. */
export async function linkedFile(src: LinkedSource): Promise<File> {
  const root = await rootProvider?.();
  if (!root) throw new FolderAccessError('The comics folder is not linked any more. Link it again from the library.');
  let file: File;
  try {
    let dir = root;
    for (const part of src.path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    file = await (await dir.getFileHandle(src.path[src.path.length - 1])).getFile();
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new FolderAccessError('No access to the comics folder. Tap “Reconnect folder” in the library.');
    }
    if (name === 'NotFoundError') throw new FolderAccessError(`${src.path.join('/')} is no longer in the comics folder.`);
    throw e;
  }
  if (file.size !== src.size) {
    throw new FolderAccessError(`${src.path.join('/')} changed on disk. Tap “Rescan” in the library.`);
  }
  return file;
}

async function opfsDir(comicId: string): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return (await root.getDirectoryHandle('comics')).getDirectoryHandle(comicId);
}

export async function pageBlob(c: PageSource, ref: PageRef | string): Promise<Blob> {
  const r: PageRef = typeof ref === 'string' ? { name: ref } : ref;
  if (r.z) {
    const archive = c.linked
      ? await linkedFile(c.linked)
      : await (await (await opfsDir(c.id)).getFileHandle(ARCHIVE_FILE)).getFile();
    const data = await readZipEntry(archive, { name: r.name, encrypted: false, ...r.z });
    return new Blob([data as BlobPart], { type: mimeOf(r.name) });
  }
  return (await (await opfsDir(c.id)).getFileHandle(r.name)).getFile();
}
