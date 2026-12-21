/** Page images live in the Origin Private File System: comics/<id>/<file>. */

async function comicsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('comics', { create: true });
}

export async function comicDir(id: string, create = false): Promise<FileSystemDirectoryHandle> {
  return (await comicsDir()).getDirectoryHandle(id, { create });
}

export async function writePage(dir: FileSystemDirectoryHandle, name: string, data: Blob | Uint8Array): Promise<void> {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(data as FileSystemWriteChunkType);
  await w.close();
}

export async function readPage(id: string, name: string): Promise<File> {
  const dir = await comicDir(id);
  return (await dir.getFileHandle(name)).getFile();
}

export async function deleteComicFiles(id: string): Promise<void> {
  try {
    await (await comicsDir()).removeEntry(id, { recursive: true });
  } catch {
    /* already gone */
  }
}
