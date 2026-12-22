import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { quadBounds } from '../detect/geometry.ts';
import { assignText, layoutPanel, type Rect } from '../detect/layout.ts';
import type { Quad } from '../detect/types.ts';
import { get, getDefaultDir, getTextSize, setTextSize, TEXT_SIZES, updateComic, type Comic, type Dir, type TextSize } from '../lib/db.ts';
import { nextVolume } from '../lib/library.ts';
import { pageBlob } from '../lib/pages.ts';
import { getPanels, prefetch, type PagePanels } from '../lib/panels.ts';
import { Editor } from './Editor.tsx';
import { useViewport } from './useViewport.ts';

interface View {
  page: number;
  panel: number;
  /** Step within the panel; -1 = the last one. */
  stop: number;
  url: string;
  W: number;
  H: number;
  panels: PagePanels;
}

const LONG_PRESS_MS = 550;
const DOUBLE_TAP_MS = 280;
/** Space around enlarged lettering. */
const GAP_PX = 8;

function loadImage(url: string): Promise<{ W: number; H: number }> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve({ W: im.naturalWidth, H: im.naturalHeight });
    im.onerror = () => reject(new Error('This page image could not be decoded.'));
    im.src = url;
  });
}

const PAGE = { x0: 0, y0: 0, x1: 1, y1: 1 };

const place = (r: Rect) => ({ left: `${r.x0}px`, top: `${r.y0}px`, width: `${r.x1 - r.x0}px`, height: `${r.y1 - r.y0}px` });

function kindLabel(p: PagePanels): string {
  if (p.source === 'override') return `${p.quads.length} panels (edited)`;
  if (p.source === 'failed') return `Detection failed: ${p.error}. Showing the full page.`;
  if (p.kind === 'no-gutter') return 'No clear gutter found: whole page is one panel.';
  if (p.kind === 'splash') return 'Splash page: one panel.';
  if (p.kind === 'empty') return 'No panels found: whole page is one panel.';
  return `${p.quads.length} panels detected`;
}

export function Reader({ id, onBack, onOpenComic }: { id: string; onBack: (seriesId: string | null) => void; onOpenComic: (id: string) => void }) {
  const vp = useViewport();
  const [comic, setComic] = useState<Comic | null>(null);
  const [defaultDir, setDefault] = useState<Dir>('ltr');
  const [view, setView] = useState<View | null>(null);
  const [fullPage, setFullPage] = useState(false);
  const [textSize, setSize] = useState<TextSize>('normal');
  const [anim, setAnim] = useState(false);
  const [chrome, setChrome] = useState(false);
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef(new Map<number, string>());
  const loadSeq = useRef(0);
  const endArmed = useRef(false);

  const rtl = (comic?.dir ?? defaultDir) === 'rtl';

  useEffect(() => {
    (async () => {
      const c = await get<Comic>('comics', id);
      if (!c) { setError('This comic is no longer in the library.'); return; }
      setDefault(await getDefaultDir());
      setSize(await getTextSize());
      setFullPage(c.fullPage);
      setComic(c);
    })();
    return () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current.clear(); };
  }, [id]);

  async function pageUrl(c: Comic, p: number): Promise<string> {
    let u = urls.current.get(p);
    if (!u) {
      u = URL.createObjectURL(await pageBlob(c, c.pages[p]));
      urls.current.set(p, u);
    }
    return u;
  }

  async function loadPage(c: Comic, p: number, panel: number, r = rtl) {
    const seq = ++loadSeq.current;
    try {
      const url = await pageUrl(c, p);
      const [{ W, H }, panels] = await Promise.all([loadImage(url), getPanels(c, p, r)]);
      if (seq !== loadSeq.current) return;
      const n = panels.quads.length;
      const pi = panel < 0 ? n - 1 : Math.min(panel, n - 1);
      setAnim(false);
      setView({ page: p, panel: pi, stop: panel < 0 ? -1 : 0, url, W, H, panels });
      requestAnimationFrame(() => requestAnimationFrame(() => setAnim(true)));
      // keep neighbours, drop the rest
      for (const [k, u] of urls.current) if (Math.abs(k - p) > 1) { URL.revokeObjectURL(u); urls.current.delete(k); }
      prefetch(c, [p + 1, p + 2, p - 1]);
      if (p + 1 < c.pages.length) pageUrl(c, p + 1).then(loadImage).catch(() => {});
    } catch (e) {
      setError(`Page ${p + 1}: ${(e as Error).message ?? e}`);
    }
  }

  // initial load and direction changes
  useEffect(() => {
    if (!comic) return;
    const page = Math.min(view?.page ?? comic.page, comic.pages.length - 1);
    const panel = view ? 0 : comic.panel;
    loadPage(comic, page, panel);
  }, [comic?.id, rtl]);

  // save progress on every move (IndexedDB writes are cheap)
  useEffect(() => {
    if (!comic || !view) return;
    updateComic(comic.id, { page: view.page, panel: view.panel, fullPage, lastReadAt: Date.now() });
  }, [comic?.id, view?.page, view?.panel, fullPage]);

  // How the current panel is shown: one or more stops, with its lettering enlarged where it would be too small.
  const texts = useMemo(() => (view ? assignText(view.panels.quads, view.panels.text) : []), [view?.panels]);
  const stops = useMemo(() => {
    const q = view?.panels.quads[view.panel];
    const screen = { w: vp.w, h: vp.h, letter: TEXT_SIZES[textSize], gap: GAP_PX };
    return view && q ? layoutPanel(quadBounds(q), texts[view.panel] ?? [], view.W, view.H, screen, rtl) : [];
  }, [view?.panels, view?.panel, view?.W, view?.H, vp.w, vp.h, textSize, rtl]);
  const at = !view || view.stop < 0 ? stops.length - 1 : Math.min(view.stop, stops.length - 1);

  /** Past the last panel of the volume: first tap says so, second tap opens the next volume. */
  async function atEnd(c: Comic) {
    const nv = await nextVolume(c);
    if (!nv) { flash('Last page'); return; }
    if (endArmed.current) onOpenComic(nv.id);
    else { endArmed.current = true; flash(`End of ${c.title} · tap again for ${nv.title}`, 3000); }
  }

  function flash(msg: string, ms = 1500) {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
  }

  function next() {
    if (!comic || !view) return;
    const atLast = view.page === comic.pages.length - 1 && (fullPage || (view.panel >= view.panels.quads.length - 1 && at >= stops.length - 1));
    if (!atLast) endArmed.current = false;
    if (!fullPage && at < stops.length - 1) { setView({ ...view, stop: at + 1 }); return; }
    if (!fullPage && view.panel < view.panels.quads.length - 1) { setView({ ...view, panel: view.panel + 1, stop: 0 }); return; }
    if (view.page < comic.pages.length - 1) loadPage(comic, view.page + 1, 0);
    else atEnd(comic);
  }
  function prev() {
    if (!comic || !view) return;
    endArmed.current = false;
    if (!fullPage && at > 0) { setView({ ...view, stop: at - 1 }); return; }
    if (!fullPage && view.panel > 0) { setView({ ...view, panel: view.panel - 1, stop: -1 }); return; }
    if (view.page > 0) loadPage(comic, view.page - 1, fullPage ? 0 : -1);
    else flash('First page');
  }
  async function setDir(d: Dir) {
    if (!comic) return;
    const c = await updateComic(comic.id, { dir: d });
    if (c) setComic(c);
  }

  // --- gestures ---
  const actions = useRef({ next, prev, toggle: () => {}, edit: () => {}, chrome: () => {} });
  actions.current = {
    next,
    prev,
    toggle: () => setFullPage((f) => !f),
    edit: () => { setChrome(false); setEditing(true); },
    chrome: () => setChrome((c) => !c),
  };
  const g = useRef({ x: 0, y: 0, moved: false, long: false, timer: 0, lastT: 0, lastX: 0, lastY: 0, single: 0 });

  function onDown(e: PointerEvent) {
    if (!e.isPrimary) return;
    const s = g.current;
    s.x = e.clientX; s.y = e.clientY; s.moved = false; s.long = false;
    clearTimeout(s.timer);
    s.timer = window.setTimeout(() => { s.long = true; clearTimeout(s.single); actions.current.edit(); }, LONG_PRESS_MS);
  }
  function onMove(e: PointerEvent) {
    const s = g.current;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) { s.moved = true; clearTimeout(s.timer); }
  }
  function onUp(e: PointerEvent) {
    if (!e.isPrimary) return;
    const s = g.current;
    clearTimeout(s.timer);
    if (s.long || s.moved) return;
    const now = performance.now();
    if (now - s.lastT < DOUBLE_TAP_MS && Math.hypot(e.clientX - s.lastX, e.clientY - s.lastY) < 40) {
      clearTimeout(s.single);
      s.lastT = 0;
      actions.current.toggle();
      return;
    }
    s.lastT = now; s.lastX = e.clientX; s.lastY = e.clientY;
    const x = e.clientX / window.innerWidth;
    clearTimeout(s.single);
    s.single = window.setTimeout(() => {
      const a = actions.current;
      if (x < 0.33) (rtl ? a.next : a.prev)();
      else if (x > 0.67) (rtl ? a.prev : a.next)();
      else a.chrome();
    }, DOUBLE_TAP_MS);
  }

  // keyboard (desktop testing)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (editing) return;
      if (e.key === 'ArrowRight') (rtl ? actions.current.prev : actions.current.next)();
      else if (e.key === 'ArrowLeft') (rtl ? actions.current.next : actions.current.prev)();
      else if (e.key === ' ') actions.current.next();
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [editing, rtl]);

  if (error) {
    return (
      <div class="reader-msg">
        <p>{error}</p>
        <button class="btn" onClick={() => onBack(comic?.seriesId ?? null)}>Back</button>
      </div>
    );
  }
  if (!comic || !view) return <div class="reader-msg"><p>Loading…</p></div>;

  if (editing) {
    return (
      <Editor
        comic={comic}
        page={view.page}
        url={view.url}
        W={view.W}
        H={view.H}
        quads={view.panels.quads}
        source={view.panels.source}
        rtl={rtl}
        onDone={() => { setEditing(false); loadPage(comic, view.page, view.panel); }}
      />
    );
  }

  const q: Quad | undefined = view.panels.quads[view.panel];
  const stop = fullPage || !stops[at]
    ? { view: PAGE, scale: Math.min(vp.w / view.W, vp.h / view.H), cx: vp.w / 2, cy: vp.h / 2, text: [], box: null }
    : stops[at];
  const s = stop.scale;
  const tx = stop.cx - (s * (stop.view.x0 + stop.view.x1) * view.W) / 2, ty = stop.cy - (s * (stop.view.y0 + stop.view.y1) * view.H) / 2;
  const qpath = q ? `M${q.map((p) => `${p[0]},${p[1]}`).join('L')}Z` : '';

  return (
    <div
      class="reader"
      data-testid="reader"
      data-page={view.page}
      data-panel={view.panel}
      data-panels={view.panels.quads.length}
      data-stop={at}
      data-stops={stops.length}
      data-enlarged={stop.text.length}
      data-mode={fullPage ? 'page' : 'panel'}
      data-source={view.panels.source}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => clearTimeout(g.current.timer)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        key={view.page}
        class={`stage ${anim ? 'anim' : ''}`}
        style={{ width: `${view.W}px`, height: `${view.H}px`, transform: `translate(${tx}px, ${ty}px) scale(${s})` }}
      >
        <img src={view.url} width={view.W} height={view.H} alt={`Page ${view.page + 1}`} draggable={false} />
        <svg class={`dim ${fullPage ? 'off' : ''}`} viewBox="0 0 1 1" preserveAspectRatio="none">
          <path d={`M-2,-2H3V3H-2Z${qpath}`} fill-rule="evenodd" />
        </svg>
      </div>

      {stop.box && (
        <div key={`${view.page}/${view.panel}`} class="textbox" style={place(stop.box)}>
          {stop.text.map(({ from, to }) => {
            const k = (to.x1 - to.x0) / ((from.x1 - from.x0) * view.W);
            return (
              <div key={`${from.x0},${from.y0}`} class="crop" style={place({ x0: to.x0 - stop.box!.x0, y0: to.y0 - stop.box!.y0, x1: to.x1 - stop.box!.x0, y1: to.y1 - stop.box!.y0 })}>
                <img src={view.url} alt="" draggable={false} style={{ width: `${view.W * k}px`, height: `${view.H * k}px`, left: `${-from.x0 * view.W * k}px`, top: `${-from.y0 * view.H * k}px` }} />
              </div>
            );
          })}
        </div>
      )}

      {toast && <div class="toast">{toast}</div>}

      {chrome && (
        <div class="chrome" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          <div class="chrome-top">
            <button class="icon" onClick={() => onBack(comic.seriesId)} aria-label="Back">←</button>
            <span class="ctitle">{comic.title}</span>
            <button class="icon" aria-label="Fullscreen" onClick={() => {
              if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
              else document.documentElement.requestFullscreen?.().catch(() => {});
            }}>⛶</button>
          </div>
          <div class="chrome-bottom">
            <div class="crow">
              <span>Page {view.page + 1}/{comic.pages.length}{fullPage ? '' : ` · panel ${view.panel + 1}/${view.panels.quads.length}`}</span>
              <span class="kind">{kindLabel(view.panels)}</span>
            </div>
            <input
              type="range"
              min={1}
              max={comic.pages.length}
              value={view.page + 1}
              onChange={(e) => loadPage(comic, Number((e.target as HTMLInputElement).value) - 1, 0)}
              style={{ direction: rtl ? 'rtl' : 'ltr' }}
            />
            <div class="crow">
              <div class="seg">
                <button class={!rtl ? 'on' : ''} onClick={() => setDir('ltr')}>Western ▶</button>
                <button class={rtl ? 'on' : ''} onClick={() => setDir('rtl')}>◀ Manga</button>
              </div>
              <button class="btn" onClick={() => setFullPage((f) => !f)}>{fullPage ? 'Panels' : 'Full page'}</button>
              <button class="btn" onClick={() => actions.current.edit()}>Edit</button>
              <button class="btn" onClick={() => {
                const sizes = Object.keys(TEXT_SIZES) as TextSize[], t = sizes[(sizes.indexOf(textSize) + 1) % sizes.length];
                setSize(t);
                setTextSize(t);
              }}>Enlarge text: {textSize}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
