import { useRef, useState } from 'preact/hooks';
import { mergeQuads } from '../detect/geometry.ts';
import type { Pt, Quad } from '../detect/types.ts';
import type { Comic } from '../lib/db.ts';
import { resetOverride, saveOverride } from '../lib/panels.ts';
import { useViewport } from './useViewport.ts';

type Tool = 'select' | 'merge' | 'order';

interface Props {
  comic: Comic;
  page: number;
  url: string;
  W: number;
  H: number;
  quads: Quad[];
  source: string;
  rtl: boolean;
  onDone: () => void;
}

const TOP = 44;
const BOTTOM = 64;
const PAD = 16;

const clone = (qs: Quad[]): Quad[] => qs.map((q) => q.map((p) => [p[0], p[1]]) as Quad);
const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function Editor({ comic, page, url, W, H, quads: initial, source, onDone }: Props) {
  const vp = useViewport();
  const [quads, setQuads] = useState<Quad[]>(() => clone(initial));
  const [sel, setSel] = useState<number | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [seq, setSeq] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ i: number; k: number } | null>(null);

  // fit the page between the hint bar and the toolbar
  const aw = vp.w - 2 * PAD, ah = vp.h - TOP - BOTTOM - 2 * PAD;
  const s = Math.min(aw / W, ah / H);
  const ox = (vp.w - W * s) / 2, oy = TOP + PAD + (ah - H * s) / 2;
  const toS = (p: Pt): Pt => [ox + p[0] * W * s, oy + p[1] * H * s];
  const fromS = (x: number, y: number): Pt => [clamp((x - ox) / (W * s)), clamp((y - oy) / (H * s))];

  function tapPanel(i: number) {
    if (tool === 'select') setSel(i === sel ? null : i);
    else if (tool === 'merge') {
      if (sel === null) { setSel(i); return; }
      if (i === sel) return;
      const a = Math.min(sel, i), b = Math.max(sel, i);
      const merged = mergeQuads([quads[a], quads[b]]);
      const next = quads.filter((_, k) => k !== b);
      next[a] = merged;
      setQuads(next);
      setSel(a);
      setTool('select');
    } else if (tool === 'order') {
      if (seq.includes(i)) return;
      const nseq = [...seq, i];
      if (nseq.length === quads.length) {
        setQuads(nseq.map((k) => quads[k]));
        setSeq([]);
        setTool('select');
        setSel(null);
      } else setSeq(nseq);
    }
  }

  function add() {
    const q: Quad = [[0.3, 0.375], [0.7, 0.375], [0.7, 0.625], [0.3, 0.625]];
    const at = sel === null ? quads.length : sel + 1;
    const next = quads.slice();
    next.splice(at, 0, q);
    setQuads(next);
    setSel(at);
    setTool('select');
  }
  function remove() {
    if (sel === null) return;
    setQuads(quads.filter((_, k) => k !== sel));
    setSel(null);
  }
  async function save() {
    setBusy(true);
    if (quads.length === 0) await resetOverride(comic.id, page);
    else await saveOverride(comic.id, page, quads);
    onDone();
  }
  async function reset() {
    setBusy(true);
    await resetOverride(comic.id, page);
    onDone();
  }

  function onMove(e: PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = fromS(e.clientX, e.clientY);
    setQuads((qs) => {
      const next = qs.slice();
      const q = next[d.i].slice() as Quad;
      q[d.k] = p;
      next[d.i] = q;
      return next;
    });
  }

  const hint =
    tool === 'merge' ? (sel === null ? 'Merge: tap the first panel' : 'Merge: tap the panel to merge with')
    : tool === 'order' ? `Order: tap panels in reading order (${seq.length}/${quads.length})`
    : sel !== null ? `Panel ${sel + 1} selected · drag its corners` : 'Tap a panel to select · drag corners to adjust';

  return (
    <div class="editor" data-testid="editor" data-quads={JSON.stringify(quads)}>
      <div class="ed-hint">{hint}{source === 'override' ? ' · saved fixes' : ''}</div>
      <img class="ed-img" src={url} alt="" draggable={false}
        style={{ left: `${ox}px`, top: `${oy}px`, width: `${W * s}px`, height: `${H * s}px` }} />
      <svg class="ed-svg" width={vp.w} height={vp.h}
        onPointerMove={onMove}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onPointerDown={(e) => { if (e.target === e.currentTarget && tool === 'select') setSel(null); }}
      >
        {quads.map((q, i) => {
          const pts = q.map(toS);
          const c = pts.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[1] / 4], [0, 0]);
          const label = tool === 'order' ? (seq.includes(i) ? String(seq.indexOf(i) + 1) : '?') : String(i + 1);
          const cls = `${i === sel ? 'sel' : ''} ${tool === 'order' && seq.includes(i) ? 'done' : ''}`;
          return (
            <g key={i} class={`quad ${cls}`} data-testid={`quad-${i}`}>
              <polygon points={pts.map((p) => p.join(',')).join(' ')} onPointerUp={() => { if (!drag.current) tapPanel(i); }} />
              <circle class="num" cx={c[0]} cy={c[1]} r={16} onPointerUp={() => { if (!drag.current) tapPanel(i); }} />
              <text x={c[0]} y={c[1]} dy="0.35em" text-anchor="middle">{label}</text>
            </g>
          );
        })}
        {tool === 'select' && quads.map((q, i) => q.map((p, k) => {
          const [x, y] = toS(p);
          return (
            <g key={`${i}-${k}`} class={`handle ${i === sel ? 'sel' : ''}`}>
              <circle cx={x} cy={y} r={7} />
              <circle class="hit" cx={x} cy={y} r={22} data-testid={`handle-${i}-${k}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  // capture on the svg so the drag keeps going wherever the finger goes
                  (e.currentTarget as SVGElement).ownerSVGElement?.setPointerCapture(e.pointerId);
                  drag.current = { i, k };
                  setSel(i);
                }} />
            </g>
          );
        }))}
      </svg>
      <div class="ed-bar">
        <button onClick={add} disabled={busy}>＋<span>Add</span></button>
        <button onClick={remove} disabled={busy || sel === null}>✕<span>Delete</span></button>
        <button class={tool === 'merge' ? 'on' : ''} disabled={busy || quads.length < 2}
          onClick={() => { setTool(tool === 'merge' ? 'select' : 'merge'); setSeq([]); }}>⧉<span>Merge</span></button>
        <button class={tool === 'order' ? 'on' : ''} disabled={busy || quads.length < 2}
          onClick={() => { setTool(tool === 'order' ? 'select' : 'order'); setSeq([]); setSel(null); }}>#<span>Order</span></button>
        <button onClick={reset} disabled={busy}>↺<span>Reset page</span></button>
        <button onClick={onDone} disabled={busy}>⨯<span>Cancel</span></button>
        <button class="primary" onClick={save} disabled={busy}>✓<span>Save</span></button>
      </div>
    </div>
  );
}
