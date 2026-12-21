import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Comic, Series } from '../lib/db.ts';
import { continueVolume, deleteComic, deleteSeries, loadSeries, progressOf, STATUS } from '../lib/library.ts';
import { useCoverUrls } from './useCoverUrls.ts';
import { folderAccess, reconnect } from '../lib/linked.ts';

function FolderReconnect({ onDone }: { onDone: () => void }) {
  const [need, setNeed] = useState(false);
  useEffect(() => { folderAccess().then((f) => setNeed(f.access === 'prompt')); }, []);
  if (!need) return null;
  return (
    <button class="btn primary wide" onClick={async () => { if (await reconnect()) { setNeed(false); onDone(); } }}>
      Reconnect folder to read
    </button>
  );
}

export function SeriesView({ id, onBack, onOpenComic }: { id: string; onBack: () => void; onOpenComic: (id: string) => void }) {
  const [data, setData] = useState<{ series: Series; volumes: Comic[] } | null | undefined>(undefined);
  const [more, setMore] = useState(false);
  const refresh = () => loadSeries(id).then(setData);
  useEffect(() => { refresh(); }, [id]);

  const coverList = useMemo(() => (data ? [{ key: 'series', blob: data.series.cover }, ...data.volumes.map((v) => ({ key: v.id, blob: v.cover }))] : []), [data]);
  const covers = useCoverUrls(coverList);

  if (data === undefined) return <div class="library" />;
  if (data === null) {
    return (
      <div class="library">
        <p class="empty">This series is no longer in the library.</p>
        <button class="btn" onClick={onBack}>Back</button>
      </div>
    );
  }
  const { series: s, volumes } = data;
  const next = continueVolume(volumes);

  return (
    <div class="library series-view">
      <header class="lib-bar">
        <button class="icon" onClick={onBack} aria-label="Back">←</button>
        <h1 class="series-title">{s.title}</h1>
      </header>
      <div class="series-head">
        {covers.get('series') && <img class="series-cover" src={covers.get('series')} alt="" />}
        <div class="series-meta">
          {s.author && <div>{s.author}{s.artist && s.artist !== s.author ? ` · art: ${s.artist}` : ''}</div>}
          {s.status && STATUS[s.status] && <div class="dim">{STATUS[s.status]}</div>}
          {s.genre && s.genre.length > 0 && <div class="dim">{s.genre.join(' · ')}</div>}
          {next && (
            <button class="btn primary" onClick={() => onOpenComic(next.id)}>
              {next.lastReadAt ? `Continue ${next.title}` : `Start ${next.title}`}
            </button>
          )}
        </div>
      </div>
      {s.description && (
        <p class={`desc ${more ? 'open' : ''}`} onClick={() => setMore(!more)}>{s.description}</p>
      )}
      <FolderReconnect onDone={refresh} />
      <ul class="volumes">
        {volumes.map((v) => (
          <li key={v.id} data-testid="volume">
            <button class="vol" onClick={() => onOpenComic(v.id)} aria-label={`Open ${v.title}`}>
              {covers.get(v.id) ? <img src={covers.get(v.id)} alt="" /> : <div class="vthumb" />}
              <div class="vinfo">
                <div>{v.title}</div>
                <small class="dim">{v.lastReadAt ? `page ${v.page + 1} of ${v.pages.length}` : `${v.pages.length} page${v.pages.length === 1 ? '' : 's'}`}</small>
                <div class="progress"><div style={{ width: `${Math.round(progressOf(v) * 100)}%` }} /></div>
              </div>
            </button>
            <button class="icon" aria-label={`Delete ${v.title}`} onClick={async () => {
              if (!confirm(v.linked ? `Remove “${v.title}” from the library? The file stays on the phone.` : `Delete “${v.title}” from this device?`)) return;
              await deleteComic(v.id);
              refresh();
            }}>🗑</button>
          </li>
        ))}
      </ul>
      <button class="btn danger" onClick={async () => {
        if (!confirm(`Remove “${s.title}” and its ${volumes.length} volume(s) from the library?${volumes.some((v) => v.linked) ? ' Files in your linked folder stay on the phone.' : ''}`)) return;
        await deleteSeries(s.id);
        onBack();
      }}>Delete series</button>
    </div>
  );
}
