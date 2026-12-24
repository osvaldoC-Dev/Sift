import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Bold, CircleHelp, Gavel, Layers, Pin, Clock, Code, Copy, Download, FileUp, GripVertical, Hash, Heading1, Heading2, Heading3, Info, Italic, Link2, List, ListChecks, ListOrdered, Minus, Plus, Quote, Replace, Search, Trash2, Type } from "lucide-react";
import { ACTION_ITEMS, BLOCKS, applyBlock, applyMark, isBlockId, deleteLine, duplicateLine, filterItems, moveLine, moveLineToGap, plusBelow, slashContext, splitBlock, toggleWrap, wrapLink, type BlockEdit, type BlockKind, type MenuItem, type Wrap } from "../state/blocks";
import { applyLinkChoice, linkContext, linkOptions, type PageRef } from "../state/wikilinks";
import { MAX_BLOCK_LINES, measure, type Geo } from "../state/blockGeometry";
import { stamp } from "../state/editorOps";
import type { Notepad } from "./Notepad";

/**
 * Como no Notion: ao passar o rato por um bloco aparece «+» (abre o menu de blocos por baixo) e «⋮⋮» (clicar abre o menu do bloco;
 * arrastar muda-o de sítio); escrever «/» abre o menu de blocos com filtro; ao selecionar texto aparece uma barra para negrito,
 * itálico, código e ligação. Tudo isto só escreve Markdown no mesmo texto, por isso nada muda no que o Sift guarda e verifica.
 */

const ICON: Record<string, ReactNode> = {
  text: <Type size={16} />, h1: <Heading1 size={16} />, h2: <Heading2 size={16} />, h3: <Heading3 size={16} />, bullet: <List size={16} />, number: <ListOrdered size={16} />,
  todo: <ListChecks size={16} />, quote: <Quote size={16} />, callout: <Info size={16} />, divider: <Minus size={16} />, code: <Code size={16} />,
  "mark:afirmacao": <Pin size={16} />, "mark:premissa": <Layers size={16} />, "mark:pergunta": <CircleHelp size={16} />, "mark:decisao": <Gavel size={16} />,
  date: <Clock size={16} />, find: <Search size={16} />, replace: <Replace size={16} />, goto: <Hash size={16} />, open: <FileUp size={16} />, save: <Download size={16} />,
};

interface Props { np: Notepad; bodyRef: React.RefObject<HTMLTextAreaElement | null>; text: string; openFile: () => void; disabled: boolean; /** páginas (versões mais recentes) para o menu «[[» */ pages?: readonly PageRef[]; /** ids que não se oferecem (a página que se está a versionar) */ excludeIds?: readonly string[] }

export function useBlockTools({ np, bodyRef, text, openFile, disabled, pages = [], excludeIds = [] }: Props) {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [tick, setTick] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ line: number } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [focused, setFocused] = useState(false);
  const [drag, setDrag] = useState<{ from: number; gap: number } | null>(null);
  const [points, setPoints] = useState<{ slash?: { left: number; top: number }; sel?: { left: number; top: number } }>({});
  const grip = useRef<{ y: number; line: number; moved: boolean } | null>(null);
  const lineCount = useMemo(() => text.split("\n").length, [text]);
  const enabled = !disabled && lineCount <= MAX_BLOCK_LINES;

  const slash = useMemo(() => (np.sel.start === np.sel.end ? slashContext(text, np.sel.start) : null), [text, np.sel.start, np.sel.end]);
  const lk = useMemo(() => (np.sel.start === np.sel.end ? linkContext(text, np.sel.start) : null), [text, np.sel.start, np.sel.end]);
  const lkItems = useMemo<MenuItem[]>(() => (lk ? linkOptions(lk.query, pages, excludeIds).map((o) => ({ id: `pg:${o.id}`, label: o.name, hint: o.folder ?? undefined, keywords: o.insert, group: "Páginas" as const })) : []), [lk, pages, excludeIds]);
  const lkInsert = useMemo(() => new Map((lk ? linkOptions(lk.query, pages, excludeIds) : []).map((o) => [`pg:${o.id}`, o.insert])), [lk, pages, excludeIds]);
  const slashKey = lk ? `l:${lk.start}` : slash ? `${slash.line}:${slash.start}` : null;
  const slashOpen = enabled && (lk !== null || slash !== null) && dismissed !== slashKey;
  const items = useMemo(() => (lk ? lkItems : slash ? filterItems(slash.query) : []), [lk, lkItems, slash]);
  const hasSel = np.sel.end > np.sel.start;

  // o foco pode ter sido posto antes de os eventos de foco chegarem (por exemplo ao abrir a página): confirma quando a seleção muda
  useEffect(() => { setFocused(document.activeElement === bodyRef.current); }, [np.sel.start, np.sel.end, bodyRef]);
  useEffect(() => { if (slashKey === null) setDismissed(null); }, [slashKey]);
  useEffect(() => { setIdx(0); }, [slash?.query, lk?.query, slashKey]);

  // medidas das linhas: só quando muda o texto, o tamanho ou a largura
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !enabled) { setGeo(null); return; }
    setGeo(measure(el, text, []));
  }, [text, enabled, np.prefs.zoom, np.prefs.wrap, tick, bodyRef]);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; setTick((t) => t + 1); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [bodyRef]);
  // pontos (menu «/» e barra de seleção): só quando são precisos
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || !enabled || (!slashOpen && !hasSel)) { setPoints((p) => (p.slash || p.sel ? {} : p)); return; }
    const offs = [lk ? lk.start : slash ? slash.start : 0, np.sel.start];
    const g = measure(el, text, offs);
    setPoints({ slash: slashOpen ? g.points[0] : undefined, sel: hasSel ? g.points[1] : undefined });
  }, [text, slashOpen, hasSel, slash, lk, np.sel.start, enabled, np.prefs.zoom, np.prefs.wrap, tick, bodyRef]);

  const lineAt = (caret: number) => text.slice(0, caret).split("\n").length - 1;
  const put = (e: BlockEdit | null) => { if (e) np.apply(e.text, e.start, e.end); };

  const pick = (it: MenuItem) => {
    if (lk) {
      const insert = lkInsert.get(it.id);
      if (insert === undefined) return;
      const r = applyLinkChoice(text, lk, np.sel.start, insert);
      np.apply(r.text, r.caret, r.caret);
      return;
    }
    if (!slash) return;
    const cut = { start: slash.start, end: slash.start + 1 + slash.query.length };
    const without = text.slice(0, cut.start) + text.slice(cut.end);
    if (it.id.startsWith("mark:")) { put(applyMark(text, slash.line, it.id, cut)); return; }
    if (isBlockId(it.id)) { put(applyBlock(text, slash.line, it.id as BlockKind, cut)); return; }
    if (it.id === "date") { const s = stamp(new Date()); np.apply(without.slice(0, cut.start) + s + without.slice(cut.start), cut.start + s.length, cut.start + s.length); return; }
    np.apply(without, cut.start, cut.start);
    if (it.id === "find" || it.id === "replace" || it.id === "goto") np.open(it.id);
    else if (it.id === "open") openFile();
    else if (it.id === "save") np.saveCopy(without);
  };

  /** Devolve true se a tecla foi tratada aqui. */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (slashOpen && items.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => (i + 1) % items.length); return true; }
      if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => (i - 1 + items.length) % items.length); return true; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); const it = items[Math.min(idx, items.length - 1)]; if (it) pick(it); return true; }
    }
    if (slashOpen && e.key === "Escape") { e.preventDefault(); setDismissed(slashKey); return true; }
    if (menu && e.key === "Escape") { e.preventDefault(); setMenu(null); return true; }
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const el = bodyRef.current;
    const sel = { start: el?.selectionStart ?? np.sel.start, end: el?.selectionEnd ?? np.sel.end };
    const wrap = (m: Wrap) => { e.preventDefault(); put(toggleWrap(text, sel.start, sel.end, m)); return true; };
    if (mod && !e.shiftKey && !e.altKey && k === "b") return wrap("**");
    if (mod && !e.shiftKey && !e.altKey && k === "i") return wrap("*");
    if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const i = lineAt(sel.start);
      put(moveLine(text, i, i + (e.key === "ArrowUp" ? -1 : 1)));
      return true;
    }
    if (mod && e.shiftKey && k === "d") { e.preventDefault(); put(duplicateLine(text, lineAt(sel.start))); return true; }
    if (mod && e.shiftKey && k === "k") { e.preventDefault(); put(deleteLine(text, lineAt(sel.start))); return true; }
    return false;
  };

  // ── rato: que bloco está por baixo ──
  const lineUnder = (clientY: number): number | null => {
    const el = bodyRef.current;
    if (!el || !geo) return null;
    const y = clientY - el.getBoundingClientRect().top;
    for (let i = 0; i < geo.tops.length; i++) if (y >= geo.tops[i]! && y < geo.tops[i]! + geo.heights[i]!) return i;
    return null;
  };
  const gapAt = (clientY: number): number => {
    const el = bodyRef.current;
    if (!el || !geo) return 0;
    const y = clientY - el.getBoundingClientRect().top;
    const n = geo.tops.length;
    let best = 0, dist = Infinity;
    for (let b = 0; b <= n; b++) {
      const pos = b < n ? geo.tops[b]! : geo.tops[n - 1]! + geo.heights[n - 1]!;
      if (Math.abs(y - pos) < dist) { dist = Math.abs(y - pos); best = b; }
    }
    return best;
  };
  const wrapperProps = {
    onMouseMove: (e: React.MouseEvent) => { if (!enabled || drag || menu) return; const l = lineUnder(e.clientY); setHover((h) => (h === l ? h : l)); },
    onMouseLeave: () => { if (!menu && !drag) setHover(null); },
    onFocusCapture: (e: React.FocusEvent) => { if (e.target === bodyRef.current) setFocused(true); },
    onBlurCapture: (e: React.FocusEvent) => { if (e.target === bodyRef.current) setFocused(false); },
  };

  const onGripDown = (e: React.PointerEvent, line: number) => {
    e.preventDefault();
    grip.current = { y: e.clientY, line, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onGripMove = (e: React.PointerEvent) => {
    const g = grip.current;
    if (!g) return;
    if (!g.moved && Math.abs(e.clientY - g.y) > 4) g.moved = true;
    if (g.moved) setDrag({ from: g.line, gap: gapAt(e.clientY) });
  };
  const onGripUp = (e: React.PointerEvent) => {
    const g = grip.current;
    grip.current = null;
    if (!g) return;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (g.moved) { const gap = gapAt(e.clientY); setDrag(null); put(moveLineToGap(text, g.line, gap)); }
    else setMenu({ line: g.line });
  };

  const closeMenu = () => { setMenu(null); bodyRef.current?.focus(); };
  const blockMenuItems = (line: number) => {
    const ls = text.split("\n");
    const cur = splitBlock(ls[line] ?? "")?.kind ?? null;
    const lock = cur === null; // linha de cerca de código
    return { cur, lock, last: ls.length - 1 };
  };

  const top0 = (i: number) => (geo?.tops[i] ?? 0);
  const lh = geo?.lh ?? 28;

  const overlay = enabled && (
    <>
      {geo && hover !== null && hover < geo.tops.length && (
        <div className="blk-handles" style={{ top: top0(hover) + Math.max(0, (lh - 24) / 2) }}>
          <button type="button" className="blk-btn" aria-label="Adicionar um bloco abaixo" title="Clica para adicionar um bloco abaixo" onMouseDown={(e) => e.preventDefault()} onClick={() => put(plusBelow(text, hover))}><Plus size={16} /></button>
          <button type="button" className="blk-btn blk-grip" aria-label="Menu do bloco (arrasta para mudar de sítio)" title="Arrasta para mudar de sítio · clica para abrir o menu" aria-haspopup="menu" onPointerDown={(e) => onGripDown(e, hover)} onPointerMove={onGripMove} onPointerUp={onGripUp}><GripVertical size={16} /></button>
        </div>
      )}
      {geo && drag && (
        <div className="blk-drop" aria-hidden="true" style={{ top: (drag.gap < geo.tops.length ? geo.tops[drag.gap]! : geo.tops[geo.tops.length - 1]! + geo.heights[geo.heights.length - 1]!) - 1 }} />
      )}
      {geo && menu && menu.line < geo.tops.length && (() => {
        const { cur, lock, last } = blockMenuItems(menu.line);
        const act = (e: BlockEdit | null) => { setMenu(null); put(e); };
        return (
          <BlockMenu top={top0(menu.line) + lh + 4} onClose={closeMenu} label="Menu do bloco">
            <div className="blk-group">Transformar em</div>
            {BLOCKS.map((b) => (
              <button key={b.kind} type="button" role="menuitem" className="blk-item" disabled={lock} aria-current={cur === b.kind ? "true" : undefined} onClick={() => act(applyBlock(text, menu.line, b.kind))}>
                <span className="blk-ico">{ICON[b.kind]}</span><span className="blk-label">{b.label}</span>{cur === b.kind && <span className="blk-hint">atual</span>}
              </button>
            ))}
            <div className="blk-sep" />
            <button type="button" role="menuitem" className="blk-item" onClick={() => act(duplicateLine(text, menu.line))}><span className="blk-ico"><Copy size={16} /></span><span className="blk-label">Duplicar</span></button>
            <button type="button" role="menuitem" className="blk-item" disabled={menu.line === 0} onClick={() => act(moveLine(text, menu.line, menu.line - 1))}><span className="blk-ico"><ArrowUp size={16} /></span><span className="blk-label">Mover para cima</span><span className="blk-hint">Alt+↑</span></button>
            <button type="button" role="menuitem" className="blk-item" disabled={menu.line === last} onClick={() => act(moveLine(text, menu.line, menu.line + 1))}><span className="blk-ico"><ArrowDown size={16} /></span><span className="blk-label">Mover para baixo</span><span className="blk-hint">Alt+↓</span></button>
            <button type="button" role="menuitem" className="blk-item danger" onClick={() => act(deleteLine(text, menu.line))}><span className="blk-ico"><Trash2 size={16} /></span><span className="blk-label">Apagar</span><span className="blk-hint">Ctrl+Shift+K</span></button>
          </BlockMenu>
        );
      })()}
      {geo && slashOpen && (lk || slash) && points.slash && (
        <SlashMenu items={items} idx={Math.min(idx, Math.max(0, items.length - 1))} setIdx={setIdx} onPick={pick} onClose={() => setDismissed(slashKey)}
          label={lk ? "Páginas" : "Blocos e ações"} empty={lk ? "Sem páginas com esse nome" : "Sem resultados"}
          top={points.slash.top + lh + 4} left={Math.max(0, points.slash.left)} />
      )}
      {geo && hasSel && focused && !slashOpen && !drag && points.sel && (
        <div className="blk-bubble" role="toolbar" aria-label="Formatar o texto selecionado" style={{ top: Math.max(0, points.sel.top - 40), left: Math.max(0, points.sel.left) }} onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="blk-btn" aria-label="Negrito" title="Negrito (Ctrl+B)" onClick={() => put(toggleWrap(text, np.sel.start, np.sel.end, "**"))}><Bold size={15} /></button>
          <button type="button" className="blk-btn" aria-label="Itálico" title="Itálico (Ctrl+I)" onClick={() => put(toggleWrap(text, np.sel.start, np.sel.end, "*"))}><Italic size={15} /></button>
          <button type="button" className="blk-btn" aria-label="Código" title="Código" onClick={() => put(toggleWrap(text, np.sel.start, np.sel.end, "`"))}><Code size={15} /></button>
          <button type="button" className="blk-btn" aria-label="Ligação" title="Ligação" onClick={() => put(wrapLink(text, np.sel.start, np.sel.end))}><Link2 size={15} /></button>
        </div>
      )}
    </>
  );

  return { onKeyDown, wrapperProps, overlay, slashOpen, activeId: slashOpen && items.length > 0 ? `blk-opt-${Math.min(idx, items.length - 1)}` : undefined };
}

function BlockMenu({ top, onClose, label, children }: { top: number; onClose: () => void; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const bs = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
  };
  return <div ref={ref} className="blk-menu" role="menu" aria-label={label} style={{ top, left: 0 }} onKeyDown={onKey}>{children}<div className="blk-foot"><span>Fechar menu</span><kbd>esc</kbd></div></div>;
}

function SlashMenu({ items, idx, setIdx, onPick, onClose, top, left, label, empty }: { label: string; empty: string; items: MenuItem[]; idx: number; setIdx: (i: number) => void; onPick: (i: MenuItem) => void; onClose: () => void; top: number; left: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [idx]);
  let last = "";
  return (
    <div className="blk-menu" ref={ref} style={{ top, left }} onMouseDown={(e) => e.preventDefault()}>
      <div role="listbox" aria-label={label} id="blk-listbox">
        {items.length === 0 && <div className="blk-empty" role="status">{empty}</div>}
        {items.map((it, i) => {
          const head = it.group !== last ? it.group : null;
          last = it.group;
          return (
            <div key={it.id}>
              {head && <div className="blk-group">{head}</div>}
              <div id={`blk-opt-${i}`} role="option" aria-selected={i === idx} className="blk-item" onMouseEnter={() => setIdx(i)} onClick={() => onPick(it)}>
                <span className="blk-ico">{ICON[it.id]}</span><span className="blk-label">{it.label}</span>{it.hint && <span className="blk-hint">{it.hint}</span>}
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" className="blk-foot" onClick={onClose}><span>Fechar menu</span><kbd>esc</kbd></button>
    </div>
  );
}
void ACTION_ITEMS;
