import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { EditHistory, countChars, countLines, fileNameFor, findAll, lineCol, lineOffset, nextMatch, replaceAll, replaceRange, selectionIsMatch, stamp, type Snap } from "../state/editorOps";

/** Funções de bloco de notas para o texto de uma página em rascunho: desfazer/refazer, localizar, substituir, ir para linha,
 *  data e hora, quebra de linha, zoom, guardar uma cópia .txt e abrir ficheiro. Nada disto toca no servidor nem no estado:
 *  só mexe no rascunho; o que conta continua a ser o texto que for capturado. */

const KEY = "sift.notepad";
const ZOOM_MIN = 70, ZOOM_MAX = 200, ZOOM_STEP = 10;
interface Prefs { wrap: boolean; zoom: number }
function loadPrefs(): Prefs {
  try {
    const r: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (r && typeof r === "object") {
      const o = r as Record<string, unknown>;
      return { wrap: typeof o.wrap === "boolean" ? o.wrap : true, zoom: typeof o.zoom === "number" && o.zoom >= ZOOM_MIN && o.zoom <= ZOOM_MAX ? Math.round(o.zoom / ZOOM_STEP) * ZOOM_STEP : 100 };
    }
  } catch { /* sem preferências */ }
  return { wrap: true, zoom: 100 };
}

type Panel = null | "find" | "replace" | "goto";

export interface NotepadOptions {
  bodyRef: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (t: string) => void;
  title: string;
  notify: (m: string) => void;
}

export function useNotepad({ bodyRef, text, setText, title, notify }: NotepadOptions) {
  const hist = useRef(new EditHistory()).current;
  const expected = useRef(text);
  const pending = useRef<{ start: number; end: number } | null>(null);
  const [sel, setSel] = useState({ start: 0, end: 0 });
  const [prefs, setPrefs] = useState(loadPrefs);
  const [panel, setPanel] = useState<Panel>(null);
  const [q, setQ] = useState("");
  const [r, setR] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [lineIn, setLineIn] = useState("");
  const [msg, setMsg] = useState("");

  // Se o texto mudou por fora (outra página, ficheiro aberto sem passar por aqui), o histórico antigo já não vale.
  useEffect(() => { if (text !== expected.current) { hist.clear(); expected.current = text; } }, [text, hist]);
  useLayoutEffect(() => {
    const el = bodyRef.current, p = pending.current;
    if (el && p) { pending.current = null; el.focus(); el.setSelectionRange(p.start, p.end); setSel(p); }
  }, [text, bodyRef]);

  const savePrefs = (p: Prefs) => { setPrefs(p); try { window.localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* fica só nesta sessão */ } };
  const snap = useCallback((): Snap => { const el = bodyRef.current; return { text: el?.value ?? text, start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 }; }, [bodyRef, text]);

  /** Aplica um texto novo. `force`: passo próprio no histórico (para operações de uma só vez). */
  const apply = useCallback((next: string, start: number, end: number, force = true) => {
    hist.record(snap(), Date.now(), force);
    expected.current = next;
    pending.current = { start, end };
    if (next === text) { const el = bodyRef.current; pending.current = null; el?.focus(); el?.setSelectionRange(start, end); setSel({ start, end }); } else setText(next);
  }, [hist, snap, text, setText, bodyRef]);

  const restore = (s: Snap | null) => { if (!s) return; expected.current = s.text; pending.current = { start: s.start, end: s.end }; if (s.text === text) { pending.current = null; bodyRef.current?.setSelectionRange(s.start, s.end); } else setText(s.text); };
  const undo = () => restore(hist.undo(snap()));
  const redo = () => restore(hist.redo(snap()));

  const matches = useMemo(() => findAll(text, q, matchCase), [text, q, matchCase]);
  const select = (start: number, end: number) => { const el = bodyRef.current; if (!el) return; el.focus(); el.setSelectionRange(start, end); setSel({ start, end }); };
  const find = (dir: 1 | -1) => {
    const cur = bodyRef.current ? { start: bodyRef.current.selectionStart, end: bodyRef.current.selectionEnd } : sel;
    const m = nextMatch(text, q, cur, dir, matchCase);
    if (!m) { setMsg(q === "" ? "" : `Não encontrei «${q}».`); return; }
    setMsg(m.wrapped ? "Voltou ao início." : "");
    select(m.index, m.index + q.length);
  };
  const replaceOne = () => {
    const cur = bodyRef.current ? { start: bodyRef.current.selectionStart, end: bodyRef.current.selectionEnd } : sel;
    if (selectionIsMatch(text, q, cur, matchCase)) {
      const out = replaceRange(text, cur.start, cur.end, r);
      apply(out.text, out.caret, out.caret);
      setMsg("Substituída 1 ocorrência.");
    } else find(1);
  };
  const replaceEvery = () => {
    const out = replaceAll(text, q, r, matchCase);
    if (out.count === 0) { setMsg(q === "" ? "" : `Não encontrei «${q}».`); return; }
    apply(out.text, 0, 0);
    setMsg(`Substituídas ${out.count} ${out.count === 1 ? "ocorrência" : "ocorrências"}. Podes desfazer.`);
    notify(`Substituídas ${out.count} ${out.count === 1 ? "ocorrência" : "ocorrências"}.`);
  };
  const goTo = () => {
    const n = Number(lineIn);
    const off = lineOffset(text, n);
    if (off === null) { setMsg(`A linha tem de estar entre 1 e ${countLines(text)}.`); return; }
    setMsg(""); setPanel(null); select(off, off);
  };
  const insertStamp = () => { const c = snap(); const s = stamp(new Date()); apply(text.slice(0, c.start) + s + text.slice(c.end), c.start + s.length, c.start + s.length); };
  const saveCopy = (override?: string) => {
    const name = fileNameFor(title);
    const url = URL.createObjectURL(new Blob([typeof override === "string" ? override : text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    notify(`Cópia guardada no teu computador: ${name}. A página só entra no Sift quando a capturares.`);
  };
  /** Chamar ANTES de trocar o texto por outro vindo de fora (abrir ficheiro): assim dá para desfazer. */
  const beforeReplace = (next: string) => { hist.record(snap(), Date.now(), true); expected.current = next; pending.current = { start: 0, end: 0 }; };
  const zoom = (d: number) => savePrefs({ ...prefs, zoom: d === 0 ? 100 : Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, prefs.zoom + d)) });
  const open = (p: Panel) => {
    const c = bodyRef.current;
    const picked = c && c.selectionEnd > c.selectionStart && !c.value.slice(c.selectionStart, c.selectionEnd).includes("\n") ? c.value.slice(c.selectionStart, c.selectionEnd) : "";
    if (picked && p !== "goto") setQ(picked);
    setMsg(""); setPanel(p);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const hit = (fn: () => void) => { e.preventDefault(); fn(); };
    if (mod && k === "z" && !e.shiftKey) return hit(undo);
    if (mod && (k === "y" || (k === "z" && e.shiftKey))) return hit(redo);
    if (mod && k === "f") return hit(() => open("find"));
    if (mod && k === "h") return hit(() => open("replace"));
    if (mod && k === "g") return hit(() => open("goto"));
    if (mod && k === "s") return hit(() => saveCopy());
    if (mod && (k === "=" || k === "+")) return hit(() => zoom(ZOOM_STEP));
    if (mod && k === "-") return hit(() => zoom(-ZOOM_STEP));
    if (mod && k === "0") return hit(() => zoom(0));
    if (e.key === "F5") return hit(insertStamp);
    if (e.key === "F3") return hit(() => { if (q === "") open("find"); else find(e.shiftKey ? -1 : 1); });
    if (e.key === "Escape" && panel) return hit(() => setPanel(null));
  };

  const textareaProps = {
    onKeyDown,
    onSelect: (e: { currentTarget: HTMLTextAreaElement }) => setSel({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd }),
    onChange: (e: { currentTarget: HTMLTextAreaElement }) => {
      const el = e.currentTarget;
      hist.record({ text, start: sel.start, end: sel.end }, Date.now());
      expected.current = el.value;
      setSel({ start: el.selectionStart, end: el.selectionEnd });
      setText(el.value);
    },
    wrap: prefs.wrap ? "soft" : "off",
    style: { fontSize: `calc(var(--body-size, 16px) * ${prefs.zoom / 100})`, ...(prefs.wrap ? {} : { whiteSpace: "pre" as const, overflowX: "auto" as const }) },
  };

  const lc = lineCol(text, sel.start);
  return {
    textareaProps, apply, sel, prefs, panel, setPanel, q, setQ, r, setR, matchCase, setMatchCase, lineIn, setLineIn, msg, setMsg,
    matches: matches.length, canUndo: hist.canUndo, canRedo: hist.canRedo, undo, redo, find, replaceOne, replaceEvery, goTo, insertStamp, saveCopy, beforeReplace,
    toggleWrap: () => savePrefs({ ...prefs, wrap: !prefs.wrap }), zoom, open,
    status: { line: lc.line, col: lc.col, chars: countChars(text), selected: sel.end > sel.start ? countChars(text.slice(sel.start, sel.end)) : 0 },
  };
}
export type Notepad = ReturnType<typeof useNotepad>;

/** Só os painéis que aparecem quando se pede (Ctrl+F, Ctrl+H, Ctrl+G ou o menu «/»): não há barra de ferramentas fixa. */
export function NotepadPanels({ np }: { np: Notepad }) {
  const findRef = useRef<HTMLInputElement | null>(null);
  const lineRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (np.panel === "goto") lineRef.current?.focus(); else if (np.panel) { findRef.current?.focus(); findRef.current?.select(); } }, [np.panel]);
  const onPanelKey = (e: KeyboardEvent<HTMLElement>, enter: () => void) => {
    if (e.key === "Escape") { e.preventDefault(); np.setPanel(null); document.getElementById("page-body")?.focus(); }
    else if (e.key === "Enter") { e.preventDefault(); enter(); }
  };
  return (
    <div className="notepad">
      {np.panel && np.panel !== "goto" && (
        <div className="np-panel" role="search" aria-label={np.panel === "replace" ? "Localizar e substituir" : "Localizar"}>
          <input ref={findRef} className="input" aria-label="Localizar" placeholder="Localizar" value={np.q} onChange={(e) => { np.setQ(e.target.value); np.setMsg(""); }} onKeyDown={(e) => onPanelKey(e, () => np.find(e.shiftKey ? -1 : 1))} />
          <span className="np-count" aria-live="polite" data-testid="np-count">{np.q === "" ? "" : np.matches === 0 ? "sem resultados" : `${np.matches} ${np.matches === 1 ? "resultado" : "resultados"}`}</span>
          <button type="button" className="btn" disabled={np.matches === 0} onClick={() => np.find(-1)}>Anterior</button>
          <button type="button" className="btn" disabled={np.matches === 0} onClick={() => np.find(1)}>Seguinte</button>
          <label className="np-check"><input type="checkbox" checked={np.matchCase} onChange={(e) => np.setMatchCase(e.target.checked)} /> Maiúsculas</label>
          {np.panel === "replace" && (
            <>
              <input className="input" aria-label="Substituir por" placeholder="Substituir por" value={np.r} onChange={(e) => np.setR(e.target.value)} onKeyDown={(e) => onPanelKey(e, np.replaceOne)} />
              <button type="button" className="btn" disabled={np.matches === 0} onClick={np.replaceOne}>Substituir</button>
              <button type="button" className="btn" disabled={np.matches === 0} onClick={np.replaceEvery}>Substituir tudo</button>
            </>
          )}
          <button type="button" className="btn" onClick={() => np.setPanel(null)}>Fechar</button>
          {np.msg && <span className="np-msg" role="status">{np.msg}</span>}
        </div>
      )}
      {np.panel === "goto" && (
        <div className="np-panel" role="search" aria-label="Ir para a linha">
          <input ref={lineRef} className="input" type="number" min={1} aria-label="Número da linha" placeholder="Linha" value={np.lineIn} onChange={(e) => { np.setLineIn(e.target.value); np.setMsg(""); }} onKeyDown={(e) => onPanelKey(e, np.goTo)} />
          <button type="button" className="btn primary" onClick={np.goTo}>Ir</button>
          <button type="button" className="btn" onClick={() => np.setPanel(null)}>Fechar</button>
          {np.msg && <span className="np-msg" role="alert">{np.msg}</span>}
        </div>
      )}
    </div>
  );
}
