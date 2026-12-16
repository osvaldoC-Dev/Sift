import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpCircle, ChevronDown, ChevronRight, ChevronsUpDown, ClipboardCheck, Folder, FolderOpen, FileDown, FileText, FileUp, Gauge, History, Keyboard, LayoutDashboard, ListChecks, Network, PanelLeftClose, Pin, PinOff, Plug, Plus, Puzzle, Search, Settings as Gear } from "lucide-react";
import type { Sift } from "../state/useSift";
import type { Settings } from "../state/settings";
import type { PinsApi } from "../state/pins";
import { buildTree, pageIds, type TreeNode } from "../state/tree";
import { useFolders } from "../state/folders";
import type { PageId } from "./Settings";

export type View = "overview" | "page" | "state" | "history" | "review" | "graph";

interface Props {
  s: Sift; view: View; onView: (v: View) => void; onCollapse: () => void; onSearch: () => void;
  onSettings: (page?: PageId) => void; onImport: () => void; project: string; settings: Settings; pins: PinsApi;
}

/** Barra lateral: pesquisa, páginas (fixadas e restantes), estado, histórico e o chip da conta. Só mostra o que existe. */
export function Sidebar({ s, view, onView, onCollapse, onSearch, onSettings, onImport, project, settings, pins }: Props) {
  const [pagesOpen, setPagesOpen] = useState(true);
  const [menu, setMenu] = useState(false);
  const chip = useRef<HTMLDivElement | null>(null);
  const folders = useFolders();
  const pendingOf = (id: string) => s.proposals.filter((p) => p.quote.sourceId === id && p.status === "pending").length;
  const adopted = s.state?.items.length ?? 0;
  const waiting = s.proposals.filter((p) => p.status === "pending");
  const item = (on: boolean) => `sb-item${on ? " on" : ""}`;
  const name = settings.name.trim() || "Local";

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => { if (chip.current && !chip.current.contains(e.target as Node)) setMenu(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setMenu(false); } };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [menu]);

  const pinned = settings.showPinned ? pins.pins.filter((id) => s.sourceOrder.includes(id)) : [];
  const others = s.sourceOrder.filter((id) => !pinned.includes(id));

  const row = (id: string, isPinned: boolean, leaf?: string, depth = 0) => {
    const on = view === "page" && s.activeSourceId === id;
    const n = settings.showCounts ? pendingOf(id) : 0;
    const full = s.sources[id]?.name ?? id;
    const label = leaf ?? full;
    return (
      <li key={id} className="sb-row" style={depth > 0 ? { paddingLeft: depth * 14 } : undefined}>
        <button type="button" className={item(on)} aria-current={on ? "page" : undefined} onClick={() => { s.openSource(id); onView("page"); }}>
          <FileText size={15} />
          <span className="sb-name">{label}</span>
          {(s.sources[id]?.version ?? 1) > 1 && <span className="count" title={`Versão ${s.sources[id]?.version}`}>v{s.sources[id]?.version}</span>}
          {n > 0 && <span className="badge" title={`${n} por rever`}>{n}</span>}
        </button>
        <button type="button" className="sb-pin" onClick={() => pins.toggle(id)} aria-label={`${isPinned ? "Desafixar" : "Fixar"} a página ${full}`} title={isPinned ? "Desafixar" : "Fixar"}>
          {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
      </li>
    );
  };

  const tree = buildTree(others.map((id) => ({ id, name: s.sources[id]?.name ?? id })));
  const renderNodes = (nodes: TreeNode[], depth: number): ReactNode[] => nodes.map((n) => {
    if (n.kind === "page") return row(n.id, false, n.label, depth);
    const open = !folders.closed.includes(n.path);
    const pending = settings.showCounts ? pageIds(n).reduce((a, id) => a + pendingOf(id), 0) : 0;
    return (
      <li key={`f:${n.path}`} className="sb-folder">
        <button type="button" className="sb-item" style={depth > 0 ? { paddingLeft: 8 + depth * 14 } : undefined} aria-expanded={open} aria-label={`Pasta ${n.name}`} onClick={() => folders.toggle(n.path)}>
          {open ? <FolderOpen size={15} /> : <Folder size={15} />}
          <span className="sb-name">{n.name}</span>
          {pending > 0 && <span className="badge" title={`${pending} por rever`}>{pending}</span>}
        </button>
        {open && <ul className="sb-list" aria-label={`Páginas em ${n.name}`}>{renderNodes(n.children, depth + 1)}</ul>}
      </li>
    );
  });

  return (
    <nav className="sidebar" aria-label="Navegação">
      <div className="sb-head">
        <div className="sb-brand">
          <span className="wordmark">Sift</span>
          <span className="sb-project" title={`Projeto: ${project}`}>{project}</span>
        </div>
        <button type="button" className="icon-btn" onClick={onCollapse} aria-label="Esconder a barra lateral" title="Esconder a barra lateral"><PanelLeftClose size={17} /></button>
      </div>

      <button type="button" className="sb-search" onClick={onSearch} aria-label="Procurar" title="Ctrl + K">
        <Search size={15} /><span className="sb-name">Procurar</span><kbd>Ctrl K</kbd>
      </button>
      <div className="sb-newrow">
        <button type="button" className="sb-new" onClick={() => { s.openDraft(); onView("page"); }}>
          <Plus size={16} /> Nova página
        </button>
        <button type="button" className="icon-btn" onClick={onImport} aria-label="Importar ficheiros" title="Importar ficheiros"><FileUp size={16} /></button>
      </div>

      <div className="sb-label">Espaço de trabalho</div>
      <ul className="sb-list">
        <li>
          <button type="button" className={item(view === "overview")} aria-current={view === "overview" ? "page" : undefined} onClick={() => onView("overview")}>
            <LayoutDashboard size={15} /><span className="sb-name">Visão geral</span>
          </button>
        </li>
      </ul>

      {pinned.length > 0 && (
        <>
          <div className="sb-label">Fixadas</div>
          <ul className="sb-list" aria-label="Páginas fixadas">{pinned.map((id) => row(id, true))}</ul>
        </>
      )}

      <button type="button" className="sb-label sb-toggle" aria-expanded={pagesOpen} onClick={() => setPagesOpen((v) => !v)}>
        {pagesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Páginas
      </button>
      {pagesOpen && (
        <ul className="sb-list" aria-label="Páginas">
          {s.sourceOrder.length === 0 && <li className="sb-empty">Ainda não há páginas.</li>}
          {renderNodes(tree, 0)}
        </ul>
      )}

      <div className="sb-label">Conhecimento</div>
      <ul className="sb-list">
        <li>
          <button type="button" className={item(view === "graph")} aria-current={view === "graph" ? "page" : undefined} onClick={() => onView("graph")}>
            <Network size={15} /><span className="sb-name">Grafo</span>
          </button>
        </li>
        <li>
          <button type="button" className={item(view === "state")} aria-current={view === "state" ? "page" : undefined} onClick={() => onView("state")}>
            <ListChecks size={15} /><span className="sb-name">Estado</span>{settings.showCounts && adopted > 0 && <span className="count">{adopted}</span>}
          </button>
        </li>
        <li>
          <button type="button" className={item(view === "history")} aria-current={view === "history" ? "page" : undefined} onClick={() => onView("history")}>
            <History size={15} /><span className="sb-name">Histórico</span>{settings.showCounts && s.log.length > 0 && <span className="count">{s.log.length}</span>}
          </button>
        </li>
      </ul>

      <div className="sb-label">Fluxo</div>
      <ul className="sb-list">
        <li>
          <button type="button" className={item(view === "review")} aria-current={view === "review" ? "page" : undefined} onClick={() => onView("review")}>
            <ClipboardCheck size={15} /><span className="sb-name">Rever</span>{settings.showCounts && waiting.length > 0 && <span className="badge" title={`${waiting.length} por rever`}>{waiting.length}</span>}
          </button>
        </li>
      </ul>

      <ul className="sb-list sb-plugins">
        <li>
          <button type="button" className="sb-item" onClick={() => onSettings("plugins")}>
            <Puzzle size={15} /><span className="sb-name">Plugins</span>
          </button>
        </li>
      </ul>

      <div className="sb-foot" ref={chip}>
        <span className="sb-status" role="status"><span className={`dot ${s.connection}`} aria-hidden="true" />{s.connection === "online" ? "API ligada" : s.connection === "connecting" ? "A ligar…" : "Sem API"}</span>
        {menu && (
          <div className="sb-menu" role="menu" aria-label="Conta">
            <div className="sb-menu-head">{name} · sem plano</div>
            <button type="button" role="menuitem" className="sb-menu-item" onClick={() => { setMenu(false); onSettings(); }}><Gear size={15} /><span>Definições</span><kbd>Ctrl ,</kbd></button>
            <button type="button" role="menuitem" className="sb-menu-item" onClick={() => { setMenu(false); onSettings("integrations"); }}><Plug size={15} /><span>Integrações</span></button>
            <button type="button" role="menuitem" className="sb-menu-item" onClick={() => { setMenu(false); onSettings("keys"); }}><Keyboard size={15} /><span>Atalhos de teclado</span></button>
            <button type="button" role="menuitem" className="sb-menu-item" onClick={() => { setMenu(false); onSettings("plan"); }}><Gauge size={15} /><span>Plano e uso</span></button>
            <button type="button" role="menuitem" className="sb-menu-item upgrade" onClick={() => { setMenu(false); onSettings("upgrade"); }}><ArrowUpCircle size={15} /><span>Fazer upgrade</span></button>
            <div className="sb-menu-sep" />
            <button type="button" role="menuitem" className="sb-menu-item" onClick={() => { setMenu(false); onSettings("export"); }}><FileDown size={15} /><span>Exportar dados</span></button>
          </div>
        )}
        <button type="button" className="sb-chip" aria-haspopup="menu" aria-expanded={menu} aria-label="Menu da conta" onClick={() => setMenu((v) => !v)}>
          <span className="avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <span className="sb-chip-text"><span className="sb-chip-name">{name}</span><span className="sb-chip-plan">Sem plano</span></span>
          <ChevronsUpDown size={14} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
