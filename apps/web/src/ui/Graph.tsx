import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PanelLeft } from "lucide-react";
import type { ItemType } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { TYPE_LABEL } from "./labels";
import { EvidenceBlocks } from "./Views";
import { analyse, project, typeKey, sortTypes, DEFAULT_CONFIG, GRAPH_LIMIT, NO_TYPE, type Config, type NotShownCause, type View } from "./graphModel";

export { GRAPH_LIMIT };

const GLYPH: Record<string, string> = { claim: "A", assumption: "P", question: "?", decision: "D", relation: "R" };
const typeLabel = (t: string) => (t === NO_TYPE ? NO_TYPE : TYPE_LABEL[t as ItemType] ?? t);
const CAUSE: Record<NotShownCause, string> = { filter: "filtro ou pesquisa", neighborhood: "vizinhança", limit: "limite de 200" };

interface Props { s: Sift; sidebarOpen: boolean; onToggleSidebar: () => void; onOpenSource: (sourceId: string) => void; banner?: ReactNode }

/** Grafo do estado (G1–G24). Só lê o `StateView`. A seleção, a vista, os filtros e o foco são estado de interação, à parte do cálculo. */
export function GraphView({ s, sidebarOpen, onToggleSidebar, onOpenSource, banner }: Props) {
  const items = s.state?.items ?? [];
  const relations = s.state?.relations ?? [];
  const [cfg, setCfg] = useState<Config>(DEFAULT_CONFIG);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const backTo = useRef<string | null>(null);

  const structure = useMemo(() => analyse(items, relations), [items, relations]);
  const m = useMemo(() => project(structure, cfg), [structure, cfg]);
  const c = m.counts;
  const selected = selectedId ? structure.byId.get(selectedId) : undefined;
  const label = (id: string) => structure.byId.get(id)?.text ?? id;
  const allTypes = useMemo(() => sortTypes(structure.valid.map(typeKey)), [structure]);
  const filtering = cfg.types.length > 0 || cfg.query.trim() !== "";
  const inFocus = m.focusId !== null;
  const rank = useMemo(() => new Map(structure.valid.map((i, k) => [i.id, k])), [structure]);

  useEffect(() => { if (inFocus) exitRef.current?.focus(); }, [inFocus]);
  useEffect(() => {
    if (!inFocus && backTo.current) {
      document.querySelector<HTMLElement>(`[data-list-node="${CSS.escape(backTo.current)}"]`)?.focus();
      backTo.current = null;
    }
  }, [inFocus]);

  const set = (p: Partial<Config>) => setCfg((cur) => ({ ...cur, ...p }));
  const toggleType = (t: string) => set({ types: cfg.types.includes(t) ? cfg.types.filter((x) => x !== t) : [...cfg.types, t] });
  const enterFocus = (id: string) => set({ focusId: id });
  const leaveFocus = () => { backTo.current = cfg.focusId; set({ focusId: null }); };

  const around = selected ? structure.rels.filter((x) => x.status === "ok" && (x.rel.from === selected.id || x.rel.to === selected.id)).map((x) => x.rel) : [];
  const shownAround = selected ? m.edges.filter((e) => e.from === selected.id || e.to === selected.id) : [];
  const drawnAround = shownAround.reduce((n, e) => n + e.count, 0);
  const outCount = (id: string) => structure.rels.filter((x) => x.status === "ok" && x.rel.from === id).length;
  const inCount = (id: string) => structure.rels.filter((x) => x.status === "ok" && x.rel.to === id).length;
  const selReason = selected ? m.reasonOf(selected.id) : "shown";
  const pad = 40;

  return (
    <main className="page" aria-label="Grafo">
      <header className="topbar">
        {!sidebarOpen && <button type="button" className="icon-btn" onClick={onToggleSidebar} aria-label="Mostrar a barra lateral"><PanelLeft size={17} /></button>}
        <span className="crumb">Grafo</span>
      </header>
      {banner}
      <div className="scroll">
        <article className="paper wide">
          <h1 className="title ro">Grafo</h1>
          <p className="meta">Tudo o que está no estado e como se liga. Só lê: não decide nada.</p>

          {items.length === 0 ? (
            <p className="empty" data-testid="graph-empty">Ainda não aceitaste nada. Abre uma página, extrai propostas e aceita as que fizerem sentido.</p>
          ) : (
            <>
              <p className="meta" data-testid="graph-count">{items.length} {items.length === 1 ? "item" : "itens"} e {relations.length} {relations.length === 1 ? "relação" : "relações"}.</p>

              {inFocus ? (
                <div className="alert warn g-focus" data-testid="graph-focus">
                  <span>Vizinhança de «{label(m.focusId!)}»: só o item e os que se ligam diretamente a ele.{filtering ? " Filtros e pesquisa estão em pausa." : ""}</span>
                  <button type="button" className="btn" ref={exitRef} onClick={leaveFocus}>Sair da vizinhança</button>
                </div>
              ) : (
                <div className="g-controls" data-testid="graph-controls">
                  <fieldset className="g-fs"><legend>Vista</legend>
                    {([["circle", "Círculo"], ["type", "Por tipo"]] as [View, string][]).map(([k, t]) => (
                      <label key={k} className="g-opt"><input type="radio" name="graph-view" checked={cfg.view === k} onChange={() => set({ view: k })} /> {t}</label>
                    ))}
                  </fieldset>
                  <fieldset className="g-fs"><legend>Tipos</legend>
                    {allTypes.map((t) => (
                      <label key={t} className="g-opt"><input type="checkbox" checked={cfg.types.includes(t)} onChange={() => toggleType(t)} /> {typeLabel(t)}</label>
                    ))}
                  </fieldset>
                  <label className="g-search"><span className="sr-only">Procurar nos itens</span>
                    <input type="search" className="input" placeholder="Procurar nos itens" value={cfg.query} onChange={(e) => set({ query: e.target.value })} />
                  </label>
                  {filtering && <button type="button" className="btn" onClick={() => set({ types: [], query: "" })}>Limpar filtros</button>}
                </div>
              )}
              {inFocus && (
                <fieldset className="g-fs"><legend>Vista</legend>
                  {([["circle", "Círculo"], ["type", "Por tipo"]] as [View, string][]).map(([k, t]) => (
                    <label key={k} className="g-opt"><input type="radio" name="graph-view" checked={cfg.view === k} onChange={() => set({ view: k })} /> {t}</label>
                  ))}
                </fieldset>
              )}

              {m.focusLost && <p className="alert warn" data-testid="graph-focus-lost">O item que estavas a ver já não está no estado.</p>}
              <p className="meta" role="status" data-testid="graph-status">
                Mostrados {c.shown} · ocultos por filtro ou vizinhança {c.hidden} · fora do limite {c.outsideLimit} · anomalias {c.anomalous}. Relações: {c.relShown} mostradas, {c.relNotShown} não mostradas, {c.relDangling} sem item, {c.relAmbiguous} ambíguas.
              </p>
              {c.outsideLimit > 0 && !inFocus && <p className="alert warn" data-testid="graph-cut">Estão desenhados os {c.shown} itens mais recentes de {m.candidates.length}. Os outros {c.outsideLimit} estão na lista abaixo.</p>}
              {c.outsideLimit > 0 && inFocus && <p className="alert warn" data-testid="graph-cut">Estão desenhados o item e {c.shown - 1} vizinhos; {c.outsideLimit} vizinhos ficaram fora do limite de {GRAPH_LIMIT}. Estão na lista abaixo.</p>}
              {c.shown === 0 && c.hidden > 0 && <p className="empty" data-testid="graph-noresults">Nenhum item corresponde. <button type="button" className="btn" onClick={() => set({ types: [], query: "" })}>Limpar filtros</button></p>}

              {c.shown > 0 && (
                <div className="g-scroll">
                  <svg className="graph" style={cfg.view === "type" ? { width: m.size.w, maxWidth: "none", maxHeight: "none" } : { maxWidth: Math.max(380, m.size.w * 1.3) }} viewBox={`0 0 ${m.size.w} ${m.size.h}`} aria-hidden="true" data-testid="graph-svg" data-view={cfg.view}>
                    <defs><marker id="g-arrow" viewBox="0 0 10 10" refX="26" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" className="g-arrow" /></marker></defs>
                    {cfg.view === "type" && m.columns.map((t) => {
                      const col = m.nodes.filter((n) => typeKey(n) === t);
                      const p = m.pos.get(col[0]!.id)!;
                      const top = Math.min(...col.map((n) => m.pos.get(n.id)!.y));
                      return <text key={t} className="g-col" x={p.x} y={top - 28} textAnchor="middle" data-col={t}>{typeLabel(t)}</text>;
                    })}
                    {m.edges.map((e) => {
                      const a = m.pos.get(e.from)!, b = m.pos.get(e.to)!;
                      const on = selected !== undefined && (e.from === selected.id || e.to === selected.id);
                      const cls = `g-edge${on ? " on" : ""}`;
                      if (e.self) return <g key={e.key} data-edge={e.relationIds[0]} data-count={e.count}><path className={cls} fill="none" d={`M ${a.x - 8} ${a.y - 15} a 14 14 0 1 1 16 0`}><title>{e.kind}</title></path>{e.count > 1 && <text className="g-x" x={a.x} y={a.y - 36} textAnchor="middle">×{e.count}</text>}</g>;
                      return (
                        <g key={e.key} data-edge={e.relationIds[0]} data-count={e.count}>
                          <line className={cls} x1={a.x} y1={a.y} x2={b.x} y2={b.y} markerEnd="url(#g-arrow)"><title>{e.kind}</title></line>
                          {e.count > 1 && <text className="g-x" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} textAnchor="middle">×{e.count}</text>}
                        </g>
                      );
                    })}
                    {m.nodes.map((it) => {
                      const p = m.pos.get(it.id)!;
                      return (
                        <g key={it.id} data-node={it.id} data-type={typeKey(it)} className={`g-node t-${typeKey(it)}${selectedId === it.id ? " sel" : ""}`} transform={`translate(${p.x} ${p.y})`} onClick={() => setSelectedId(it.id)}>
                          <circle r={16} />
                          <text textAnchor="middle" dy="0.35em">{GLYPH[typeKey(it)] ?? "·"}</text>
                          <title>{`${typeLabel(typeKey(it))}: ${it.text}`}</title>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}

              <p className="sr-only" aria-live="polite">{selected ? `Selecionado: ${selected.text} (${typeLabel(typeKey(selected))})` : ""}</p>
              {selected && (
                <section className="g-panel" aria-label="Item escolhido" data-testid="graph-panel">
                  <span className="tag">{typeLabel(typeKey(selected))}</span>
                  {selReason !== "shown" && <span className="pill warn" data-testid="graph-sel-hidden">fora de vista ({selReason === "limit" ? "limite de 200" : inFocus ? "vizinhança" : "filtro ou pesquisa"})</span>}
                  <p className="x">{selected.text}</p>
                  <EvidenceBlocks item={selected} sources={s.sources} />
                  <div className="g-open">
                    {[...new Set(selected.evidence.map((e) => e.sourceId))].map((sid) => (
                      s.sources[sid]
                        ? <button key={sid} type="button" className="btn" onClick={() => onOpenSource(sid)}>Abrir «{s.sources[sid]!.name}» na página</button>
                        : <span key={sid} className="muted">A fonte não está carregada neste navegador.</span>
                    ))}
                    {!inFocus && <button type="button" className="btn" onClick={() => enterFocus(selected.id)}>Ver só a vizinhança</button>}
                  </div>
                  {around.length === 0 && <p className="muted" data-testid="graph-isolated">Sem relações.</p>}
                  {around.length > 0 && drawnAround < around.length && <p className="muted" data-testid="graph-around-hidden">{around.length - drawnAround} de {around.length} relações não estão mostradas.</p>}
                  {around.length > 0 && (
                    <ul className="state-list" aria-label="Relações deste item">
                      {around.map((r) => (
                        <li key={r.id} className="state-item"><span className="tag">{r.kind}</span><p className="x">{r.from === r.to ? "↺ aponta para si" : `${r.from === selected.id ? "→" : "←"} ${label(r.from === selected.id ? r.to : r.from)}`}</p></li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              <h2 className="sub">Itens</h2>
              <ul className="ov-list" aria-label="Itens do grafo" data-testid="graph-items">
                {[...m.candidates].reverse().map((it) => (
                  <li key={it.id}>
                    <button type="button" className="ov-row" data-list-node={it.id} aria-pressed={selectedId === it.id} aria-describedby={`gd-${rank.get(it.id)}`} onClick={() => setSelectedId(it.id)}>
                      <span className="tag">{typeLabel(typeKey(it))}</span><span className="sb-name">{it.text}</span>{m.reasonOf(it.id) === "limit" && <span className="pill">fora do desenho</span>}
                    </button>
                    <span id={`gd-${rank.get(it.id)}`} className="sr-only">{`${typeLabel(typeKey(it))}, ${outCount(it.id)} relações a sair, ${inCount(it.id)} a entrar`}</span>
                  </li>
                ))}
              </ul>

              <h2 className="sub">Relações</h2>
              {relations.length === 0 ? <p className="empty">Nenhuma relação aceite ainda.</p> : (
                <ul className="state-list" aria-label="Relações" data-testid="graph-relations">
                  {structure.rels.filter((x) => x.status === "ok").map(({ rel: r }) => (<li key={r.id} className="state-item"><span className="tag">{r.kind}</span><p className="x">{r.from === r.to ? `${label(r.from)} ↺ aponta para si` : <>{label(r.from)} <span className="muted">→</span> {label(r.to)}</>}</p></li>))}
                </ul>
              )}
              {m.notShown.length > 0 && (
                <>
                  <h2 className="sub">Relações não mostradas</h2>
                  <p className="meta">Estas relações existem, mas um dos itens está fora de vista ({(["filter", "neighborhood", "limit"] as NotShownCause[]).filter((k) => c.relNotShownBy[k] > 0).map((k) => `${CAUSE[k]}: ${c.relNotShownBy[k]}`).join("; ")}).</p>
                  <ul className="state-list" data-testid="graph-notshown">
                    {m.notShown.map(({ rel: r, cause }) => (<li key={r.id} className="state-item"><span className="tag">{r.kind}</span><p className="x">{label(r.from)} <span className="muted">→</span> {label(r.to)} <span className="pill">{CAUSE[cause]}</span></p></li>))}
                  </ul>
                </>
              )}
              {m.dangling.length > 0 && (
                <>
                  <h2 className="sub">Relações sem item</h2>
                  <p className="meta">O servidor devolveu relações que apontam para itens que não existem. Não se desenham.</p>
                  <ul className="state-list" data-testid="graph-dangling">
                    {m.dangling.map((r) => (<li key={r.id} className="state-item"><span className="tag">{r.kind}</span><p className="x mono">{r.from} → {r.to}</p></li>))}
                  </ul>
                </>
              )}
              {m.ambiguous.length > 0 && (
                <>
                  <h2 className="sub">Relações ambíguas</h2>
                  <p className="meta">Apontam para um id que aparece em mais de um item. Não se sabe a que item se referem, por isso não se desenham.</p>
                  <ul className="state-list" data-testid="graph-ambiguous">
                    {m.ambiguous.map((r) => (<li key={r.id} className="state-item"><span className="tag">{r.kind}</span><p className="x mono">{r.from} → {r.to}</p></li>))}
                  </ul>
                </>
              )}
              {structure.anomalies.length > 0 && (
                <>
                  <h2 className="sub">Anomalias</h2>
                  <p className="meta">Itens com id em falta ou repetido. Não são nós do grafo; ficam aqui, pela posição que ocupam no estado.</p>
                  <ul className="state-list" data-testid="graph-anomalies">
                    {structure.anomalies.map((a) => (<li key={a.index} className="state-item"><span className="tag">posição {a.index + 1}</span><p className="x">{a.reason === "invalid_id" ? "id em falta" : "id repetido"}{a.text ? `: ${a.text}` : ""}</p></li>))}
                  </ul>
                </>
              )}
            </>
          )}
        </article>
      </div>
    </main>
  );
}
