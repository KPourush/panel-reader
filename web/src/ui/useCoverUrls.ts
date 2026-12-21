import { useEffect, useMemo } from 'preact/hooks';

/** Object URLs for cover blobs, revoked when the list changes or the view unmounts. */
export function useCoverUrls(items: { key: string; blob: Blob | null }[]): Map<string, string> {
  const urls = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of items) if (it.blob) m.set(it.key, URL.createObjectURL(it.blob));
    return m;
  }, [items]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return urls;
}
