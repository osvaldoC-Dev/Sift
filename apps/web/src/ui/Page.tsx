import { useEffect, useMemo, useRef } from "react";
import { FileUp, PanelLeft, PanelRight } from "lucide-react";
import type { ProposalView } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { layoutMarkdown } from "./markdown";
import { type Range } from "./codepoints";
import { NotepadPanels, useNotepad } from "./Notepad";
import { useBlockTools } from "./BlockTools";
import { WikiLink, Backlinks } from "./WikiLink";
import { backlinksFor, latestPages, type PageRef } from "../state/wikilinks";

/** `previous`: o rascunho é uma NOVA VERSÃO desta fonte (a antiga fica intacta). */
export interface Draft { name: string; text: string; previous?: string }
interface Props {
  s: Sift;
  draft: Draft;
  onDraft: (d: Draft) => void;
  sidebarOpen: boolean;
  panelOpen: boolean;
  onToggleSidebar: () => void;
  onTogglePanel: () => void;
  onNewVersion: (sourceId: string) => void;
}

/** Contagem de palavras só para o rodapé: não faz parte de nenhuma regra. */
export const countWords = (text: string): number => text.split(/\s+/u).filter(Boolean).length;

/** Nome por omissão de uma página sem título: a primeira linha do texto. */
export function nameFor(draft: Draft): string {
  const t = draft.name.trim();
  if (t) return t;
  const first = draft.text.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
  return (first.length > 60 ? `${first.slice(0, 57)}…` : first) || "Sem título";
}

const RANK: Record<ProposalView["status"], number> = { pending: 0, accepted: 1, rejected: 2, undone: 3 };

/**
 * A página. Sem caixas nem formulários: o título e o texto SÃO a página, como num caderno. Só quando há texto aparece
 * o que é do Sift (capturar). Depois de capturada, a página fica só de leitura e as citações acendem-se no próprio texto.
 */
export function Page({ s, draft, onDraft, sidebarOpen, panelOpen, onToggleSidebar, onTogglePanel, onNewVersion }: Props) {
  const source = s.activeSourceId ? s.sources[s.activeSourceId] ?? null : null;
  const mine = useMemo(() => (source ? s.proposals.filter((p) => p.quote.sourceId === source.id) : []), [s.proposals, source]);
  const capturing = s.phase === "capturing";
  const hasText = draft.text.trim().length > 0;
  const prev = draft.previous ? s.sources[draft.previous] : undefined;
  const unchanged = prev !== undefined && draft.text === prev.text;
  const canSave = hasText && !unchanged;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const markRef = useRef<HTMLElement | null>(null);
  const np = useNotepad({ bodyRef, text: draft.text, setText: (text) => onDraft({ ...draft, text }), title: nameFor(draft), notify: s.notify });
  const pages = useMemo<PageRef[]>(() => latestPages(s.sourceOrder.flatMap((id) => { const x = s.sources[id]; return x ? [{ id: x.id, name: x.name, text: x.text, ...(x.previousSourceId ? { previousSourceId: x.previousSourceId } : {}) }] : []; })), [s.sources, s.sourceOrder]);
  const excludeIds = useMemo(() => (draft.previous ? [draft.previous] : []), [draft.previous]);
  const bt = useBlockTools({ np, bodyRef, text: draft.text, openFile: () => fileRef.current?.click(), disabled: capturing, pages, excludeIds });

  // O campo de texto cresce com o conteúdo: a página não tem barra de rolagem própria.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 220)}px`;
  }, [draft.text, source, np.prefs.zoom, np.prefs.wrap]);

  useEffect(() => { markRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, [s.selectedId]);

  const ranges: (Range & { p: ProposalView })[] = mine
    .filter((p) => p.quote.found > 0 && p.quote.start !== null && p.quote.end !== null)
    .map((p) => ({ id: p.id, start: p.quote.start as number, end: p.quote.end as number, p }));
  const lines = useMemo(() => (source ? layoutMarkdown(source.text, ranges) : []), [source, ranges.map((r) => `${r.id}:${r.start}:${r.end}`).join("|")]);

  // Ligações [[…]] e backlinks: usam os textos que a app já tem das páginas da barra lateral (últimas versões). Só leitura.
  const here = useMemo<PageRef | null>(() => (source ? { id: source.id, name: source.name, text: source.text, ...(source.previousSourceId ? { previousSourceId: source.previousSourceId } : {}) } : null), [source]);
  const backs = useMemo(() => (here ? backlinksFor(here, pages) : []), [here, pages]);
  /** Criar a página que falta só abre um rascunho com esse nome. Nada se guarda sozinho, e um rascunho por guardar nunca é substituído. */
  const createPage = (name: string) => {
    if (draft.name.trim() !== "" || draft.text.trim() !== "") { s.notify(`Tens um rascunho por guardar. Guarda-o ou apaga-o antes de criar «${name}».`); return; }
    onDraft({ name, text: "" });
    s.openDraft();
  };

  const capture = () => { if (canSave && !capturing) void s.capture(nameFor(draft), draft.text, draft.previous); };

  useEffect(() => {
    if (source) return;
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); capture(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(md|txt|markdown)$/i.test(file.name) && !file.type.startsWith("text/")) { s.notify("Só se abrem ficheiros de texto (.md ou .txt)."); return; }
    const text = await file.text();
    np.beforeReplace(text);
    onDraft({ ...draft, name: draft.name || file.name.replace(/\.[^.]+$/, ""), text });
  };

  const hasProposals = mine.length > 0;

  return (
    <main className="page" aria-label="Página">
      <header className="topbar">
        {!sidebarOpen && <button type="button" className="icon-btn" onClick={onToggleSidebar} aria-label="Mostrar a barra lateral" title="Mostrar a barra lateral"><PanelLeft size={17} /></button>}
        <span className="crumb">{source ? source.name : nameFor(draft)}</span>
        <span className="grow" />
        <span className="chip" data-testid="page-state">{source ? "Fonte capturada · só de leitura" : capturing ? "A capturar…" : hasText ? "Rascunho" : "Página em branco"}</span>
        {!source && draft.previous && <button type="button" className="btn" disabled={capturing} onClick={() => { const back = draft.previous!; onDraft({ name: "", text: "" }); s.openSource(back); }}>Cancelar</button>}
        {!source && hasText && (
          <button type="button" className="btn main" disabled={capturing || !canSave} onClick={capture} title="Ctrl+Enter">{draft.previous ? "Guardar versão" : "Guardar página"}</button>
        )}
        {source && <button type="button" className="btn" onClick={() => onNewVersion(source.id)} title="Escrever por cima do texto e guardar como versão nova">Nova versão</button>}
        {source && !hasProposals && !panelOpen && s.phase !== "extracting" && (
          <button type="button" className="btn main" disabled={s.busy} onClick={() => void s.extract()}>Propor</button>
        )}
        {source && <button type="button" className={`icon-btn${panelOpen ? " on" : ""}`} onClick={onTogglePanel} aria-pressed={panelOpen} aria-label="Propostas" title="Propostas"><PanelRight size={17} /></button>}
      </header>

      <div className="scroll">
        {source ? (
          <article className="paper">
            <h1 className="title ro">{source.name}</h1>
            <p className="meta">Texto guardado como está · hash {source.contentHash.slice(0, 12)} · para mudar o texto, guarda uma nova versão.</p>
            {source.version !== undefined && source.version > 1 && (
              <p className="meta" data-testid="version-info">Versão {source.version}{source.previousSourceId && s.sources[source.previousSourceId] ? <> · <button type="button" className="link-btn" onClick={() => s.openSource(source.previousSourceId!)}>ver a versão anterior</button></> : null}</p>
            )}
            <div className="body ro" data-testid="source-text">
              {lines.map((ln, li) => (
                <div key={li} className={`md-line md-${ln.kind}`}>
                  {ln.segments.map((seg, i) => {
                    const mdCls = seg.cls.join(" ");
                    const body = seg.link ? <WikiLink text={seg.text} link={seg.link} here={here} pages={pages} onOpen={s.openSource} onCreate={createPage} /> : seg.text;
                    if (seg.ids.length === 0) return <span key={i} className={mdCls || undefined}>{body}</span>;
                    const cover = ranges.filter((r) => seg.ids.includes(r.id)).map((r) => r.p);
                    const lead = [...cover].sort((a, b) => (a.id === s.selectedId ? -1 : b.id === s.selectedId ? 1 : RANK[a.status] - RANK[b.status]))[0]!;
                    const sel = seg.ids.includes(s.selectedId ?? "");
                    return (
                      <mark
                        key={i}
                        ref={sel ? markRef : undefined}
                        className={`cite ${lead.status}${sel ? " sel" : ""}${mdCls ? ` ${mdCls}` : ""}`}
                        data-proposal={lead.id}
                        onClick={() => s.select(lead.id)}
                      >{body}</mark>
                    );
                  })}
                </div>
              ))}
            </div>
            <Backlinks items={backs} onOpen={s.openSource} />
            {s.selectedId && (() => {
              const p = mine.find((x) => x.id === s.selectedId);
              return p && p.quote.found === 0 ? <p className="note bad">A citação desta proposta não existe na página: «{p.quote.text}»</p> : null;
            })()}
          </article>
        ) : (
          <article className="paper">
            <label className="sr-only" htmlFor="page-title">Título</label>
            <input id="page-title" className="title" value={draft.name} onChange={(e) => onDraft({ ...draft, name: e.target.value })} placeholder="Sem título" disabled={capturing || draft.previous !== undefined} autoComplete="off" />
            {draft.previous
              ? <p className="meta" data-testid="version-note">Nova versão de «{prev?.name ?? draft.name}»{prev?.version ? ` (a versão ${prev.version})` : ""}. A versão anterior fica intacta, com as suas propostas e citações.{unchanged ? " Ainda não mudaste nada." : ""}</p>
              : <p className="meta">Dica: escreve «Pasta/Nome» no título para pôr a página numa pasta.</p>}
            <label className="sr-only" htmlFor="page-body">Texto da página</label>
            <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/*" hidden aria-label="Ficheiro para abrir" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
            <NotepadPanels np={np} />
            <div className="editor" {...bt.wrapperProps}>
            <textarea
              id="page-body"
              ref={bodyRef}
              className="body"
              value={draft.text}
              {...np.textareaProps}
              onKeyDown={(e) => { if (!bt.onKeyDown(e)) np.textareaProps.onKeyDown(e); }}
              aria-controls={bt.slashOpen ? "blk-listbox" : undefined}
              aria-activedescendant={bt.activeId}
              placeholder="Escreve ou cola o texto aqui."
              disabled={capturing}
              autoFocus
            />
            {bt.overlay}
            </div>
            {!hasText && (
              <div className="hints">
                <span className="hint-label">Começar com</span>
                <button type="button" className="hint" onClick={() => fileRef.current?.click()}><FileUp size={14} /> Abrir um ficheiro .md ou .txt</button>
              </div>
            )}
            {s.captureError && <div role="alert" className="alert"><strong>Não foi possível guardar a página.</strong> {s.captureError}</div>}
          </article>
        )}
      </div>

      <footer className="foot">
        {!source && <span data-testid="np-pos">Ln {np.status.line}, Col {np.status.col}</span>}
        {!source && np.status.selected > 0 && <span data-testid="np-sel">{np.status.selected} selecionados</span>}
        <span>{countWords(source ? source.text : draft.text)} palavras</span>
        {!source && <span data-testid="np-chars">{np.status.chars} carateres</span>}
        {!source && <button type="button" className="foot-btn" onClick={np.toggleWrap} aria-pressed={np.prefs.wrap}>Quebra de linha: {np.prefs.wrap ? "sim" : "não"}</button>}
        {!source && np.prefs.zoom !== 100 && <button type="button" className="foot-btn" onClick={() => np.zoom(0)} title="Repor o tamanho (Ctrl+0)">{np.prefs.zoom}%</button>}
        {source && <span>{mine.length} {mine.length === 1 ? "proposta" : "propostas"} nesta página</span>}
      </footer>
    </main>
  );
}
