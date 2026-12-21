import { useEffect, useState } from 'preact/hooks';

export function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const f = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    addEventListener('resize', f);
    screen.orientation?.addEventListener('change', f);
    return () => {
      removeEventListener('resize', f);
      screen.orientation?.removeEventListener('change', f);
    };
  }, []);
  return vp;
}
