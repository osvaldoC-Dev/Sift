import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import { CornerDownLeft, FileText, History, ListChecks, Plus, Search, Settings as Gear, Sparkles } from "lucide-react";
import type { Sift } from "../state/useSift";
import type { View } from "./Sidebar";
import type { PageId } from "./Settings";

interface Entry { id: string; group: string; label: string; hint?: string; icon: ReactElement; run: () => void }
const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface Props { s: Sift; open: boolean; onClose: () => void; onView: (v: View) => void; onSettings: (page?: PageId) => void; onImport: () => void }

/** Procurar e saltar (Ctrl+K). Só navega por coisas que já estão carregadas: não pede nada ao modelo. */
export function Palette({ s, open, onClose, onView, onSettings, onImport }: Props) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { if (open) { setQ(""); setIdx(0); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);

  const all = useMemo<Entry[]>(() => {
    const go = (fn: () => void) => () => { fn(); onClose(); };
    const out: Entry[] = [
      { id: "new", group: "Ações", label: "Nova página", icon: <Plus size={15} />, run: go(() => { s.openDraft(); onView("page"); }) },
      { id: "overview", group: "Ações", label: "Ir para a Visão geral", icon: <ListChecks size={15} />, run: go(() => onView("overview")) },
      { id: "review", group: "Ações", label: "Ir para Rever", icon: <Sparkles size={15} />, run: go(() => onView("review")) },
      { id: "graph", group: "Ações", label: "Ir para o Grafo", icon: <ListChecks size={15} />, run: go(() => onView("graph")) },
      { id: "state", group: "Ações", label: "Ir para o Estado", icon: <ListChecks size={15} />, run: go(() => onView("state")) },
      { id: "history", group: "Ações", label: "Ir para o Histórico", icon: <History size={15} />, run: go(() => onView("history")) },
      { id: "settings", group: "Ações", label: "Abrir as Definições", icon: <Gear size={15} />, run: go(() => onSettings()) },
      { id: "plugins", group: "Ações", label: "Ver os plugins", icon: <Sparkles size={15} />, run: go(() => onSettings("plugins")) },
      { id: "upgrade", group: "Ações", label: "Ver os planos", icon: <Sparkles size={15} />, run: go(() => onSettings("upgrade")) },
      { id: "import", group: "Ações", label: "Importar ficheiros", icon: <Plus size={15} />, run: go(onImport) },
      { id: "export", group: "Ações", label: "Exportar o projeto", icon: <ListChecks size={15} />, run: go(() => onSettings("export")) },
    ];
    for (const id of s.sourceOrder) out.push({ id: `page:${id}`, group: "Páginas", label: s.sources[id]?.name ?? id, icon: <FileText size={15} />, run: go(() => { s.openSource(id); onView("page"); }) });
    for (const p of s.proposals) {
      if (p.status !== "pending") continue;
      out.push({ id: `p:${p.id}`, group: "Propostas por rever", label: p.text, icon: <Sparkles size={15} />, run: go(() => { onView("page"); s.select(p.id); }) });
    }
    for (const it of s.state?.items ?? []) out.push({ id: `i:${it.id}`, group: "No estado", label: it.text, icon: <ListChecks size={15} />, run: go(() => onView("state")) });
    return out;
  }, [s, onClose, onView, onSettings, onImport]);

  const shown = useMemo(() => {
    const n = norm(q.trim());
    const list = n ? all.filter((e) => norm(e.label).includes(n)) : all.filter((e) => (e.group === "Ações" && e.id !== "import" && e.id !== "export" && e.id !== "upgrade") || e.group === "Páginas");
    return list.slice(0, 40);
  }, [all, q]);

  useEffect(() => { setIdx(0); }, [q]);
  if (!open) return null;

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); shown[idx]?.run(); }
  };

  let lastGroup = "";
  return (
    <div className="palette-back" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Procurar" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="palette-input">
          <Search size={16} aria-hidden="true" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Procurar páginas, propostas, itens do estado…" aria-label="Procurar" aria-controls="palette-list" aria-activedescendant={shown[idx] ? `pal-${shown[idx].id}` : undefined} autoComplete="off" />
        </div>
        <ul id="palette-list" className="palette-list" role="listbox">
          {shown.length === 0 && <li className="palette-empty">Nada encontrado.</li>}
          {shown.map((e, i) => {
            const head = e.group !== lastGroup ? e.group : null;
            lastGroup = e.group;
            return (
              <li key={e.id} role="presentation">
                {head && <div className="palette-group">{head}</div>}
                <button type="button" id={`pal-${e.id}`} role="option" aria-selected={i === idx} className={`palette-item${i === idx ? " on" : ""}`} onMouseEnter={() => setIdx(i)} onClick={e.run}>
                  {e.icon}<span className="palette-label">{e.label}</span>{i === idx && <CornerDownLeft size={13} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="palette-foot"><kbd>↑</kbd><kbd>↓</kbd> mover · <kbd>Enter</kbd> abrir · <kbd>Esc</kbd> fechar</div>
      </div>
    </div>
  );
}
