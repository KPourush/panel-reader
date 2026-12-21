import { useEffect, useState } from 'preact/hooks';
import { Library } from './Library.tsx';
import { Reader } from './Reader.tsx';

export function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => setHash(location.hash);
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const m = hash.match(/^#\/read\/([^/]+)$/);
  if (m) {
    return (
      <Reader
        key={m[1]}
        id={decodeURIComponent(m[1])}
        onBack={() => {
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          location.hash = '#/';
        }}
      />
    );
  }
  return (
    <Library
      onOpen={(id) => {
        document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
        location.hash = `#/read/${encodeURIComponent(id)}`;
      }}
    />
  );
}
