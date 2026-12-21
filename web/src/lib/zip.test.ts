import { deflateSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readZipEntry, readZipIndex } from './zip.ts';

const enc = new TextEncoder();

/** Hand-built ZIP with every size/offset in ZIP64 extra fields and a ZIP64 end record. */
function zip64(files: { name: string; data: Uint8Array; deflate: boolean }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  for (const f of files) {
    const body = f.deflate ? deflateSync(f.data) : f.data;
    const name = enc.encode(f.name);
    const lh = new DataView(new ArrayBuffer(30 + name.length + 20));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 45, true); lh.setUint16(8, f.deflate ? 8 : 0, true);
    lh.setUint32(18, 0xffffffff, true); lh.setUint32(22, 0xffffffff, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 20, true);
    new Uint8Array(lh.buffer).set(name, 30);
    lh.setUint16(30 + name.length, 1, true); lh.setUint16(32 + name.length, 16, true);
    lh.setBigUint64(34 + name.length, BigInt(f.data.length), true); lh.setBigUint64(42 + name.length, BigInt(body.length), true);
    const ch = new DataView(new ArrayBuffer(46 + name.length + 28));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(6, 45, true); ch.setUint16(10, f.deflate ? 8 : 0, true);
    ch.setUint32(20, 0xffffffff, true); ch.setUint32(24, 0xffffffff, true);
    ch.setUint16(28, name.length, true); ch.setUint16(30, 28, true); ch.setUint32(42, 0xffffffff, true);
    new Uint8Array(ch.buffer).set(name, 46);
    const x = 46 + name.length;
    ch.setUint16(x, 1, true); ch.setUint16(x + 2, 24, true);
    ch.setBigUint64(x + 4, BigInt(f.data.length), true); ch.setBigUint64(x + 12, BigInt(body.length), true); ch.setBigUint64(x + 20, BigInt(off), true);
    parts.push(new Uint8Array(lh.buffer), body);
    central.push(new Uint8Array(ch.buffer));
    off += lh.byteLength + body.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(56 + 20 + 22));
  end.setUint32(0, 0x06064b50, true); end.setBigUint64(4, 44n, true);
  end.setBigUint64(24, BigInt(files.length), true); end.setBigUint64(32, BigInt(files.length), true);
  end.setBigUint64(40, BigInt(cdSize), true); end.setBigUint64(48, BigInt(off), true);
  end.setUint32(56, 0x07064b50, true); end.setBigUint64(64, BigInt(off + cdSize), true); end.setUint32(72, 1, true);
  end.setUint32(76, 0x06054b50, true);
  end.setUint16(84, 0xffff, true); end.setUint16(86, 0xffff, true); end.setUint32(88, 0xffffffff, true); end.setUint32(92, 0xffffffff, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

const payload = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * seed) % 251);

describe('zip reader', () => {
  it('reads stored and deflated entries from a plain zip', async () => {
    const z = zipSync({ 'a/p1.jpg': [payload(5000, 7), { level: 0 }], 'a/p2.jpg': [payload(9000, 3), { level: 6 }] });
    const blob = new Blob([z as BlobPart]);
    const idx = await readZipIndex(blob);
    expect(idx.map((e) => [e.name, e.method])).toEqual([['a/p1.jpg', 0], ['a/p2.jpg', 8]]);
    expect(await readZipEntry(blob, idx[1])).toEqual(payload(9000, 3));
    expect(await readZipEntry(blob, idx[0])).toEqual(payload(5000, 7));
  });

  it('reads ZIP64 archives', async () => {
    const blob = new Blob([zip64([
      { name: 'Vol/p1.jpg', data: payload(70000, 5), deflate: true },
      { name: 'Vol/p2.jpg', data: payload(1234, 9), deflate: false },
    ]) as BlobPart]);
    const idx = await readZipIndex(blob);
    expect(idx.map((e) => [e.name, e.usize])).toEqual([['Vol/p1.jpg', 70000], ['Vol/p2.jpg', 1234]]);
    expect(await readZipEntry(blob, idx[0])).toEqual(payload(70000, 5));
    expect(await readZipEntry(blob, idx[1])).toEqual(payload(1234, 9));
  });

  it('says plainly when a file is not a zip', async () => {
    await expect(readZipIndex(new Blob([enc.encode('Rar!\x1a\x07\x00 not a zip')]))).rejects.toThrow(/Not a ZIP/);
  });
});
