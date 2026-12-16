import { useCallback, useEffect, useRef, useState } from "react";
import { PlugZap, X } from "lucide-react";
import type { SiftClient } from "../api/client";
import { useSift } from "../state/useSift";
import { Page, type Draft } from "./Page";
import { Proposals } from "./Proposals";
import { Sidebar, type View } from "./Sidebar";
import { HistoryView, StateView } from "./Views";
import { OverviewView, ReviewView } from "./Overview";
import { GraphView } from "./Graph";
import { TimeBanner } from "./TimeBanner";
import { useTimeTravel } from "../state/timeTravel";
import { importFiles } from "../state/importFiles";
import { useAcceptList } from "../plugins/importers";
import { Palette } from "./Palette";
import { Settings, type PageId } from "./Settings";
import { usePins } from "../state/pins";
import { useSettings } from "../state/settings";
import { useTabs } from "../state/tabs";
import { Tabs } from "./Tabs";

const DRAFT_KEY = "sift.draft";
function loadDraft(): Draft {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null");
    if (v && typeof v === "object" && typeof (v as Draft).name === "string" && typeof (v as Draft).text === "string") return v as Draft;
  } catch { /* sem rascunho guardado */ }
  return { name: "", text: "" };
}

export function App({ client, apiUrl, project = "local" }: { client: SiftClient; apiUrl: string; project?: string }) {
  const accept = useAcceptList();
  const cfg = useSettings();
  const s = useSift(client, { autoAdvance: cfg.settings.autoAdvance });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [view, setView] = useState<View>("page");
  const [sidebarOpen, setSidebarOpen] = useState(() => !(typeof window !== "undefined" && window.matchMedia?.("(max-width: 720px)").matches));
  const isNarrow = () => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 720px)").matches;
  const [panelOpen, setPanelOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<PageId>("prefs");
  const pins = usePins();
  const pageRefs = s.sourceOrder.flatMap((id) => { const x = s.sources[id]; return x ? [x] : []; });
  const tabsApi = useTabs(pageRefs, s.activeSourceId);

  const openSettings = useCallback((page?: PageId) => { if (page) setSettingsPage(page); setSettingsOpen(true); }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  /** Ir para uma vista fecha as Definições (também quando se chega lá pela pesquisa). */
  const tt = useTimeTravel(client, s.log);
  const picker = useRef<HTMLInputElement | null>(null);
  const pickFiles = useCallback(() => picker.current?.click(), []);
  const { leave: leavePast } = tt;
  // O passado só existe no Estado e no Grafo; trocar para outra vista volta ao presente.
  const goView = useCallback((v: View) => { setSettingsOpen(false); if (v !== "state" && v !== "graph") leavePast(); setView(v); }, [leavePast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((v) => !v); }
      else if (e.key === ",") { e.preventDefault(); setSettingsOpen((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Esc sai do passado (a não ser que haja uma janela ou a paleta abertas, que usam o Esc para fechar).
  useEffect(() => {
    if (tt.seq === null || settingsOpen || paletteOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key === "Escape" && !e.defaultPrevented && !(el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))) leavePast();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [tt.seq, settingsOpen, paletteOpen, leavePast]);

  // O rascunho por capturar sobrevive a recarregar a página; depois de capturado, deixa de existir.
  useEffect(() => { try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* ok */ } }, [draft]);
  const capture = s.capture;
  const wrapped = { ...s, capture: async (name: string, text: string, previousSourceId?: string) => { const ok = await capture(name, text, previousSourceId); if (ok) setDraft({ name: "", text: "" }); return ok; } };

  if (s.connection === "offline") {
    return (
      <div className="offline" role="alert">
        <PlugZap size={28} aria-hidden="true" />
        <h1>Não encontro a API do Sift</h1>
        <p>A interface precisa de uma API a correr em <code>{apiUrl}</code>. Nada é guardado nem inventado sem ela.</p>
        <p className="muted">{s.connectionError}</p>
        <pre>{`SIFT_ALLOWED_ORIGIN=http://localhost:5173 npm run start -w @sift/api`}</pre>
        <button type="button" className="btn primary" onClick={() => void s.connect()}>Tentar outra vez</button>
      </div>
    );
  }

  const showPanel = !settingsOpen && view === "page" && s.activeSourceId !== null && panelOpen;

  return (
    <div className={`app${sidebarOpen ? "" : " no-sidebar"}${showPanel ? " with-panel" : ""}`}>
      {sidebarOpen && <div className="sb-backdrop" data-testid="sb-backdrop" onClick={() => setSidebarOpen(false)} />}
      {sidebarOpen && <Sidebar s={s} view={view} onView={(v) => { goView(v); if (isNarrow()) setSidebarOpen(false); }} onCollapse={() => setSidebarOpen(false)} onSearch={() => { setPaletteOpen(true); if (isNarrow()) setSidebarOpen(false); }} onSettings={(pg) => { openSettings(pg); if (isNarrow()) setSidebarOpen(false); }} onImport={() => { pickFiles(); if (isNarrow()) setSidebarOpen(false); }} project={project} settings={cfg.settings} pins={pins} />}
      <div className="stage">
        {s.error && (
          <div role="alert" className="alert banner">
            <span>{s.error}</span>
            <button type="button" className="icon-btn" onClick={s.dismissError} aria-label="Fechar o aviso"><X size={15} /></button>
          </div>
        )}
        {!settingsOpen && view === "page" && (tabsApi.tabs.length > 0 || draft.text.trim() !== "") && (
          <Tabs tabs={tabsApi.tabs.map((id) => ({ id, name: s.sources[id]?.name ?? id }))} active={s.activeSourceId} draftName={draft.name}
            onOpen={s.openSource} onClose={tabsApi.close} onDraft={s.openDraft} />
        )}
        {!settingsOpen && view === "page" && (
          <Page s={wrapped} draft={draft} onDraft={setDraft} sidebarOpen={sidebarOpen} panelOpen={panelOpen}
            onToggleSidebar={() => setSidebarOpen(true)} onTogglePanel={() => setPanelOpen((v) => !v)}
            onNewVersion={(id) => { const src = s.sources[id]; if (!src) return; setDraft({ name: src.name, text: src.text, previous: id }); s.openDraft(); }} />
        )}
        {!settingsOpen && view === "overview" && <OverviewView s={s} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(true)} onOpenPage={(id) => { s.openSource(id); goView("page"); }} />}
        {!settingsOpen && view === "review" && <ReviewView s={s} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(true)} onOpen={(p) => { s.select(p.id); goView("page"); }} />}
        {!settingsOpen && view === "graph" && <GraphView s={tt.view ? { ...s, state: tt.view } : s} banner={<TimeBanner tt={tt} log={s.log} />} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(true)} onOpenSource={(id) => { s.openSource(id); goView("page"); }} />}
        {!settingsOpen && view === "state" && <StateView s={tt.view ? { ...s, state: tt.view } : s} banner={<TimeBanner tt={tt} log={s.log} />} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(true)} />}
        {!settingsOpen && view === "history" && <HistoryView s={s} onTravel={(n) => { void tt.go(n).then(() => undefined); goView("state"); }} sidebarOpen={sidebarOpen} onToggleSidebar={() => setSidebarOpen(true)} />}
      </div>
      {showPanel && <Proposals s={s} showKeys={cfg.settings.keyHints} />}
      {settingsOpen && <Settings s={s} cfg={cfg} apiUrl={apiUrl} project={project} page={settingsPage} onPage={setSettingsPage} onClose={closeSettings} onImported={() => goView("page")} />}
      <input ref={picker} type="file" multiple accept={accept} className="sr-only" aria-label="Seletor de ficheiros para importar" tabIndex={-1} data-testid="quick-import"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void importFiles(s, files).then((n) => { if (n > 0) goView("page"); }); }} />
      <Palette s={s} open={paletteOpen} onClose={() => setPaletteOpen(false)} onView={goView} onSettings={openSettings} onImport={pickFiles} />
      {s.info && <div className="toast" role="status" onClick={s.dismissInfo}>{s.info}</div>}
    </div>
  );
}
