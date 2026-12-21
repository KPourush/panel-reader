/** File-name helpers shared by the importer, the reader and the detection worker. */
const IMAGE_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp',
};

export function isPageName(path: string): boolean {
  const base = path.split('/').pop() ?? '';
  return IMAGE_RE.test(base) && !base.startsWith('.') && !path.includes('__MACOSX/');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalSort = (a: string, b: string) => collator.compare(a, b);

export function mimeOf(name: string): string {
  return MIME[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
}
