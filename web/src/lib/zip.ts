/**
 * Random-access ZIP reading over a Blob/File: parse the central directory, then read one entry
 * at a time with Blob.slice. Never loads the whole archive, so multi-GB CBZs work on a phone.
 * Supports stored (0) and deflate (8) entries and ZIP64. Works in the main thread and in workers.
 */
import { inflateSync } from 'fflate';

export interface ZipEntry {
  name: string;
  method: number;
  /** compressed size */
  csize: number;
  /** uncompressed size */
  usize: number;
  /** local header offset */
  lho: number;
  encrypted: boolean;
}

export class ZipError extends Error {}

async function bytes(b: Blob, start: number, end: number): Promise<DataView> {
  const buf = await b.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

const u64 = (v: DataView, o: number) => Number(v.getBigUint64(o, true));

export async function readZipIndex(file: Blob): Promise<ZipEntry[]> {
  const size = file.size;
  const tailLen = Math.min(size, 22 + 65535 + 20);
  const tail = await bytes(file, size - tailLen, size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP file (no end-of-central-directory record).');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new ZipError('Broken ZIP64 archive.');
    const z64 = await bytes(file, u64(tail, loc + 8), u64(tail, loc + 8) + 56);
    if (z64.getUint32(0, true) !== 0x06064b50) throw new ZipError('Broken ZIP64 archive.');
    count = u64(z64, 32);
    cdSize = u64(z64, 40);
    cdOffset = u64(z64, 48);
  }
  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const utf8 = new TextDecoder('utf-8');
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new ZipError('Damaged ZIP central directory.');
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true);
    let usize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let lho = cd.getUint32(p + 42, true);
    const name = utf8.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // ZIP64 extra field: only the values that overflowed are present, in this order
    let e = p + 46 + nameLen;
    const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = cd.getUint16(e, true), len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
        if (lho === 0xffffffff) { lho = u64(cd, q); q += 8; }
      }
      e += 4 + len;
    }
    out.push({ name, method, csize, usize, lho, encrypted: (flags & 1) === 1 });
    p = eEnd + commentLen;
  }
  return out;
}

export async function readZipEntry(file: Blob, e: ZipEntry): Promise<Uint8Array> {
  if (e.encrypted) throw new ZipError(`${e.name} is password-protected.`);
  const lh = await bytes(file, e.lho, e.lho + 30);
  if (lh.getUint32(0, true) !== 0x04034b50) throw new ZipError(`Damaged ZIP entry: ${e.name}`);
  const start = e.lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const data = new Uint8Array(await file.slice(start, start + e.csize).arrayBuffer());
  if (e.method === 0) return data;
  if (e.method === 8) return inflateSync(data, { out: new Uint8Array(e.usize) });
  throw new ZipError(`${e.name} uses ZIP compression method ${e.method}, which is not supported (only stored and deflate).`);
}
