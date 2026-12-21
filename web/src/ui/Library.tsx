import { useEffect, useMemo, useState } from 'preact/hooks';
import { getDefaultDir, setDefaultDir, type Dir } from '../lib/db.ts';
import { importFiles, type ImportResult } from '../lib/importer.ts';
import { deleteComic, deleteSeries, loadShelf, type ShelfItem, type SortKey } from '../lib/library.ts';
import { useCoverUrls } from './useCoverUrls.ts';

export function ImportButtons({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function run(list: FileList | null) {
    if (!list || list.length === 0) return;
    setResult(null);
    setStatus('Starting…');
    const r = await importFiles(Array.from(list), setStatus);
    setStatus(null);
    setResult(r);
    onDone();
  }
  const pick = (e: Event) => { const el = e.target as HTMLInputElement; run(el.files); el.value = ''; };

  return (
    <>
      <div class="import-row">
        <label class="btn primary">
          + Folder
          <input type="file" hidden multiple data-testid="import-folder" {...{ webkitdirectory: true }} onChange={pick} />
        </label>
        <label class="btn">
          + Files
          <input type="file" hidden multiple data-testid="import"
            accept=".cbz,.cbr,.zip,.rar,.cb7,.7z,application/zip,application/x-cbz,application/x-cbr,application/vnd.comicbook+zip,application/vnd.comicbook-rar"
            onChange={pick} />
        </label>
      </div>
      {status && <div class="notice" data-testid="import-status">Importing {status}</div>}
      {result && (result.errors.length > 0 || result.skipped.length > 0 || result.imported > 0) && (
        <div class={`notice ${result.errors.length ? 'error' : ''}`} onClick={() => setResult(null)} data-testid="import-result">
          <div>Imported {result.imported}{result.skipped.length ? `, skipped ${result.skipped.length} already in the library` : ''}.</div>
          {result.errors.map((e) => <div key={e}>{e}</div>)}
          <small>Tap to dismiss</small>
        </div>
      )}
    </>
  );
}

export function Library({ onOpenComic, onOpenSeries }: { onOpenComic: (id: string) => void; onOpenSeries: (id: string) => void }) {
  const [items, setItems] = useState<ShelfItem[] | null>(null);
  const [sort, setSort] = useState<SortKey>((localStorage.getItem('sort') as SortKey) || 'recent');
  const [dir, setDir] = useState<Dir>('ltr');

  const refresh = () => loadShelf(sort).then(setItems);
  useEffect(() => { refresh(); localStorage.setItem('sort', sort); }, [sort]);
  useEffect(() => { getDefaultDir().then(setDir); }, []);

  const coverList = useMemo(() => (items ?? []).map((i) =>
    i.kind === 'series' ? { key: i.series.id, blob: i.series.cover ?? i.volumes[0]?.cover ?? null } : { key: i.comic.id, blob: i.comic.cover }), [items]);
  const covers = useCoverUrls(coverList);

  async function onDelete(i: ShelfItem) {
    const name = i.kind === 'series' ? `${i.series.title}” and its ${i.volumes.length} volume(s)` : `${i.comic.title}”`;
    if (!confirm(`Delete “${name} from this device?`)) return;
    if (i.kind === 'series') await deleteSeries(i.series.id);
    else await deleteComic(i.comic.id);
    refresh();
  }

  return (
    <div class="library">
      <header class="lib-bar">
        <h1>Panel Reader</h1>
        <ImportButtons onDone={refresh} />
      </header>
      <div class="lib-tools">
        <div class="seg" role="group" aria-label="Sort">
          <button class={sort === 'recent' ? 'on' : ''} onClick={() => setSort('recent')}>Recent</button>
          <button class={sort === 'title' ? 'on' : ''} onClick={() => setSort('title')}>Title</button>
        </div>
        <div class="seg" role="group" aria-label="Default reading direction">
          <button class={dir === 'ltr' ? 'on' : ''} onClick={() => { setDir('ltr'); setDefaultDir('ltr'); }}>Western ▶</button>
          <button class={dir === 'rtl' ? 'on' : ''} onClick={() => { setDir('rtl'); setDefaultDir('rtl'); }}>◀ Manga</button>
        </div>
      </div>

      {items && items.length === 0 && (
        <p class="empty">
          No comics yet.<br />Tap <b>+ Folder</b> and pick your comics folder (Mihon local-source layout:
          one folder per series with <code>cover.jpg</code>, <code>details.json</code> and the CBZ/CBR volumes),
          or <b>+ Files</b> for single comics.
        </p>
      )}

      <div class="shelf">
        {(items ?? []).map((i) => {
          const key = i.kind === 'series' ? i.series.id : i.comic.id;
          const title = i.kind === 'series' ? i.series.title : i.comic.title;
          const sub = i.kind === 'series'
            ? (i.current && i.current.lastReadAt ? `${i.current.title} · p. ${i.current.page + 1}` : `${i.volumes.length} vol.`)
            : i.comic.lastReadAt ? `p. ${i.comic.page + 1}/${i.comic.pages.length}` : `${i.comic.pages.length} page${i.comic.pages.length === 1 ? '' : 's'}`;
          return (
            <div class="card" key={key} data-testid={i.kind === 'series' ? 'series' : 'comic'}>
              <button class="cover" aria-label={`Open ${title}`}
                onClick={() => (i.kind === 'series' ? onOpenSeries(i.series.id) : onOpenComic(i.comic.id))}>
                {covers.get(key) ? <img src={covers.get(key)} alt="" /> : <div class="nocover">{title}</div>}
                {i.kind === 'series' && <span class="badge">{i.volumes.length}</span>}
              </button>
              <div class="progress"><div style={{ width: `${Math.round(i.progress * 100)}%` }} /></div>
              <div class="card-row">
                <span class="title">{title}</span>
                <button class="icon" aria-label={`Delete ${title}`} onClick={() => onDelete(i)}>🗑</button>
              </div>
              <small class="meta">{sub}</small>
            </div>
          );
        })}
      </div>
    </div>
  );
}
