import { useEffect, useMemo, useState } from 'preact/hooks';
import { getDefaultDir, setDefaultDir, type Dir } from '../lib/db.ts';
import { importFiles, type ImportResult } from '../lib/importer.ts';
import { canLinkFolder, folderAccess, pickFolder, reconnect, scanFolder, type Access } from '../lib/linked.ts';
import { deleteComic, deleteSeries, loadShelf, type ShelfItem, type SortKey } from '../lib/library.ts';
import { useCoverUrls } from './useCoverUrls.ts';

export function ImportButtons({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [folder, setFolder] = useState<{ access: Access; name?: string }>({ access: 'none' });
  const linkable = canLinkFolder();
  const refreshAccess = () => folderAccess().then(setFolder);
  useEffect(() => { refreshAccess(); }, []);

  async function run(job: () => Promise<ImportResult>) {
    setResult(null);
    setStatus('Starting…');
    try {
      setResult(await job());
    } catch (e) {
      setResult({ imported: 0, skipped: [], errors: [(e as Error)?.message ?? String(e)] });
    }
    setStatus(null);
    refreshAccess();
    onDone();
  }
  const pick = (e: Event) => {
    const el = e.target as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = '';
    if (files.length) run(() => importFiles(files, setStatus));
  };
  async function link() {
    const h = await pickFolder();
    if (h) run(() => scanFolder(setStatus));
  }
  async function reconnectFolder() {
    if (await reconnect()) { await refreshAccess(); onDone(); }
  }

  return (
    <>
      <div class="import-row">
        {linkable && folder.access === 'none' && <button class="btn primary" onClick={link}>Link folder</button>}
        {linkable && folder.access === 'prompt' && <button class="btn primary" onClick={reconnectFolder}>Reconnect folder</button>}
        {linkable && folder.access === 'granted' && <button class="btn" onClick={() => run(() => scanFolder(setStatus))}>Rescan</button>}
        {!linkable && (
          <label class="btn primary">
            + Folder
            <input type="file" hidden multiple data-testid="import-folder" {...{ webkitdirectory: true }} onChange={pick} />
          </label>
        )}
        <label class="btn">
          + Files
          <input type="file" hidden multiple data-testid="import"
            accept=".cbz,.cbr,.zip,.rar,.cb7,.7z,application/zip,application/x-cbz,application/x-cbr,application/vnd.comicbook+zip,application/vnd.comicbook-rar"
            onChange={pick} />
        </label>
      </div>
      {linkable && folder.access !== 'none' && (
        <div class="folder-line" data-testid="folder">
          📁 {folder.name}{folder.access === 'prompt' ? ' · tap Reconnect folder to read it again' : ' · read in place, nothing copied'}
          {folder.access === 'granted' && <button class="link" onClick={link}>change</button>}
        </div>
      )}
      {status && <div class="notice" data-testid="import-status">{status}</div>}
      {result && (result.errors.length > 0 || result.skipped.length > 0 || result.imported > 0) && (
        <div class={`notice ${result.errors.length ? 'error' : ''}`} onClick={() => setResult(null)} data-testid="import-result">
          <div>Added {result.imported}{result.skipped.length ? `, ${result.skipped.length} already in the library` : ''}.</div>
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
    const linked = i.kind === 'series' ? i.volumes.some((v) => v.linked) : !!i.comic.linked;
    const msg = linked ? `Remove “${name} from the library? Your files stay on the phone; Rescan adds them back.` : `Delete “${name} from this device?`;
    if (!confirm(msg)) return;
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
          No comics yet.<br />Tap <b>{canLinkFolder() ? 'Link folder' : '+ Folder'}</b> and pick your comics folder
          (Mihon local-source layout: one folder per series with <code>cover.jpg</code>, <code>details.json</code> and
          the CBZ volumes), or <b>+ Files</b> for single comics.
          {canLinkFolder() && <><br />A linked folder is read in place: nothing is uploaded or copied.</>}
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
