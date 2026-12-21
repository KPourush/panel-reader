import { useEffect, useState } from 'preact/hooks';
import { Library } from './Library.tsx';
import { Reader } from './Reader.tsx';
import { SeriesView } from './SeriesView.tsx';

const go = (h: string) => { location.hash = h; };

function openComic(id: string) {
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  go(`#/read/${encodeURIComponent(id)}`);
}

export function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => setHash(location.hash);
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);

  const read = hash.match(/^#\/read\/([^/]+)$/);
  if (read) {
    const id = decodeURIComponent(read[1]);
    return (
      <Reader
        key={id}
        id={id}
        onBack={(seriesId) => {
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          go(seriesId ? `#/series/${encodeURIComponent(seriesId)}` : '#/');
        }}
        onOpenComic={(next) => go(`#/read/${encodeURIComponent(next)}`)}
      />
    );
  }
  const series = hash.match(/^#\/series\/([^/]+)$/);
  if (series) {
    return <SeriesView id={decodeURIComponent(series[1])} onBack={() => go('#/')} onOpenComic={openComic} />;
  }
  return <Library onOpenComic={openComic} onOpenSeries={(id) => go(`#/series/${encodeURIComponent(id)}`)} />;
}
