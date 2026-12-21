import { useEffect, useMemo, useState } from 'preact/hooks';
import { getDefaultDir, setDefaultDir, type Comic, type Dir } from '../lib/db.ts';
import { ImportError, importComic } from '../lib/importer.ts';
import { deleteComic, listComics, progressOf, type SortKey } from '../lib/library.ts';

export function Library({ onOpen }: { onOpen: (id: string) => void }) {
  const [comics, setComics] = useState<Comic[] | null>(null);
  const [sort, setSort] = useState<SortKey>((localStorage.getItem('sort') as SortKey) || 'recent');
  const [dir, setDir] = useState<Dir>('ltr');
  const [importing, setImporting] = useState<{ name: string; done: number; total: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const refresh = () => listComics(sort).then(setComics);
  useEffect(() => { refresh(); localStorage.setItem('sort', sort); }, [sort]);
  useEffect(() => { getDefaultDir().then(setDir); }, []);

  const covers = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of comics ?? []) if (c.cover) m.set(c.id, URL.createObjectURL(c.cover));
    return m;
  }, [comics]);
  useEffect(() => () => covers.forEach((u) => URL.revokeObjectURL(u)), [covers]);

  async function onFiles(files: FileList | null) {
    if (!files) return;
    const errs: string[] = [];
    for (const f of Array.from(files)) {
      setImporting({ name: f.name, done: 0, total: 0 });
      try {
        await importComic(f, (done, total) => setImporting({ name: f.name, done, total }));
      } catch (e) {
        errs.push(`${f.name}: ${e instanceof ImportError ? e.message : `import failed (${(e as Error)?.message ?? e})`}`);
      }
    }
    setImporting(null);
    setErrors(errs);
    refresh();
  }

  async function onDelete(c: Comic) {
    if (!confirm(`Delete “${c.title}” from this device?`)) return;
    await deleteComic(c.id);
    refresh();
  }

  return (
    <div class="library">
      <header class="lib-bar">
        <h1>Panel Reader</h1>
        <label class="btn primary">
          + Import
          <input
            type="file"
            accept=".cbz,.cbr,.zip,.rar,.cb7,.7z,application/zip,application/x-cbz,application/x-cbr,application/vnd.comicbook+zip,application/vnd.comicbook-rar"
            multiple
            hidden
            data-testid="import"
            onChange={(e) => { onFiles((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }}
          />
        </label>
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

      {importing && (
        <div class="notice">
          Importing {importing.name}… {importing.total > 0 ? `${importing.done}/${importing.total} pages` : ''}
        </div>
      )}
      {errors.length > 0 && (
        <div class="notice error" onClick={() => setErrors([])}>
          {errors.map((e) => <div key={e}>{e}</div>)}
          <small>Tap to dismiss</small>
        </div>
      )}

      {comics && comics.length === 0 && !importing && (
        <p class="empty">No comics yet. Tap <b>+ Import</b> to add CBZ or CBR files from your phone.</p>
      )}

      <div class="shelf">
        {(comics ?? []).map((c) => (
          <div class="card" key={c.id} data-testid="comic">
            <button class="cover" onClick={() => onOpen(c.id)} aria-label={`Open ${c.title}`}>
              {covers.get(c.id) ? <img src={covers.get(c.id)} alt="" /> : <div class="nocover">{c.title}</div>}
            </button>
            <div class="progress"><div style={{ width: `${Math.round(progressOf(c) * 100)}%` }} /></div>
            <div class="card-row">
              <span class="title">{c.title}</span>
              <button class="icon" aria-label={`Delete ${c.title}`} onClick={() => onDelete(c)}>🗑</button>
            </div>
            <small class="meta">{c.lastReadAt ? `p. ${c.page + 1}/${c.pages.length}` : `${c.pages.length} pages`}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
