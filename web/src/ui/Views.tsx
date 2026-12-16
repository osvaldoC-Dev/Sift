import { useMemo, useState, type ReactNode } from "react";
import { PanelLeft, Archive, Pencil, Undo2 } from "lucide-react";
import type { StateView as StateViewData } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { splitAtQuote } from "./codepoints";
import { ACTION_LABEL, TYPE_LABEL, blockText } from "./labels";
import { normalize, sortTypes, typeKey, NO_TYPE } from "./graphModel";

function Top({ title, sidebarOpen, onToggleSidebar }: { title: string; sidebarOpen: boolean; onToggleSidebar: () => void }) {
  return (
    <header className="topbar">
      {!sidebarOpen && <button type="button" className="icon-btn" onClick={onToggleSidebar} aria-label="Mostrar a barra lateral"><PanelLeft size={17} /></button>}
      <span className="crumb">{title}</span>
    </header>
  );
}


/** As frases que sustentam um item, com um pouco de contexto à volta. Só lê. */
/** Arquivar/Corrigir de um item. O servidor diz se pode (`canArchive`/`canCorrect`); a interface só mostra o motivo. No passado não há botões. */
function ItemActions({ item, s }: { item: StateViewData["items"][number]; s: Sift }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const a = item.canArchive, c = item.canCorrect;
  if (!a || !c || (!a.ok && a.code === "historical_view")) return null;
  const why = (x: typeof a) => (x.ok ? undefined : blockText(x.code));
  const trimmed = text.trim();
  return (
    <div className="item-actions">
      {!editing ? (
        <div className="actions">
          <button type="button" className="btn" disabled={!c.ok || s.busy} title={why(c)} aria-label={`Corrigir: ${item.text}`} onClick={() => { setText(item.text); setEditing(true); }}><Pencil size={13} /> Corrigir</button>
          <button type="button" className="btn" disabled={!a.ok || s.busy} title={why(a)} aria-label={`Arquivar: ${item.text}`} onClick={() => void s.archiveItem(item.id)}><Archive size={13} /> Arquivar</button>
          {(!a.ok || !c.ok) && <span className="note" data-testid="item-blocked">{why(!a.ok ? a : c)}</span>}
        </div>
      ) : (
        <form className="correct-form" onSubmit={(e) => { e.preventDefault(); void s.correctItem(item.id, trimmed).then(() => setEditing(false)); }}>
          <label className="sr-only" htmlFor={`corr-${item.id}`}>Texto corrigido</label>
          <textarea id={`corr-${item.id}`} className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <p className="note warn">O item antigo fica guardado como substituído. O texto novo não é verificado contra a fonte.</p>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={trimmed === "" || s.busy}>Guardar correção</button>
            <button type="button" className="btn" onClick={() => setEditing(false)}>Cancelar</button>
          </div>
        </form>
      )}
    </div>
  );
}

const RETIRED_TEXT = { archived: "arquivado", superseded: "substituído" } as const;

export function EvidenceBlocks({ item, sources }: { item: StateViewData["items"][number]; sources: Sift["sources"] }) {
  return (
    <>
      {item.evidence.map((ev, k) => {
        const src = sources[ev.sourceId];
        const sp = src && ev.start !== null && ev.end !== null ? splitAtQuote(src.text, ev.start, ev.end) : null;
        return (
          <blockquote key={k} className="cite-block">
            {sp ? <><span className="ctx">{sp.before.slice(-60)}</span><mark>{sp.mark}</mark><span className="ctx">{sp.after.slice(0, 60)}</span></> : <>«{ev.quote}»</>}
            <small>{src ? src.name : "fonte desconhecida neste navegador"}</small>
          </blockquote>
        );
      })}
    </>
  );
}

interface Props { s: Sift; sidebarOpen: boolean; onToggleSidebar: () => void }

/** O que foi adotado por uma pessoa, com a frase que o prova. Só lê. */
export function StateView({ s, sidebarOpen, onToggleSidebar, banner }: Props & { banner?: ReactNode }) {
  const items = s.state?.items ?? [];
  const relations = s.state?.relations ?? [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const [types, setTypes] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const allTypes = useMemo(() => sortTypes(items.map(typeKey)), [items]);
  const q = normalize(query) ?? "";
  const shown = items.filter((i) => (types.length === 0 || types.includes(typeKey(i))) && (q === "" || (normalize(i.text) ?? "").includes(q)));
  const shownIds = new Set(shown.map((i) => i.id));
  const shownRels = relations.filter((r) => shownIds.has(r.from) && shownIds.has(r.to));
  const filtering = types.length > 0 || q !== "";
  const typeName = (t: string) => (t === NO_TYPE ? NO_TYPE : TYPE_LABEL[t as keyof typeof TYPE_LABEL] ?? t);
  return (
    <main className="page" aria-label="Estado">
      <Top title="Estado do projeto" sidebarOpen={sidebarOpen} onToggleSidebar={onToggleSidebar} />
      {banner}
      <div className="scroll">
        <article className="paper">
          <h1 className="title ro">Estado</h1>
          <p className="meta">Só entra aqui o que uma pessoa aceitou. Cada item mostra a frase que o sustenta.</p>
          {items.length === 0 ? (
            <p className="empty" data-testid="state-empty">Ainda não aceitaste nada. Abre uma página, extrai propostas e aceita as que fizerem sentido.</p>
          ) : (
            <>
              <div className="g-controls" data-testid="state-controls">
                <fieldset className="g-fs"><legend>Tipos</legend>
                  {allTypes.map((t) => (
                    <label key={t} className="g-opt"><input type="checkbox" checked={types.includes(t)} onChange={() => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))} /> {typeName(t)}</label>
                  ))}
                </fieldset>
                <label className="g-search"><span className="sr-only">Procurar nos itens do estado</span>
                  <input type="search" className="input" placeholder="Procurar nos itens" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
                {filtering && <button type="button" className="btn" onClick={() => { setTypes([]); setQuery(""); }}>Limpar filtros</button>}
              </div>
              <p className="meta" role="status" data-testid="state-count">A mostrar {shown.length} de {items.length} {items.length === 1 ? "item" : "itens"}.</p>
              {shown.length === 0 ? (
                <p className="empty" data-testid="state-noresults">Nenhum item corresponde.</p>
              ) : (
                <ul className="state-list" data-testid="state-list">
                  {shown.map((it) => (
                    <li key={it.id} className="state-item">
                      <span className="tag">{typeName(typeKey(it))}</span>
                      <p className="x">{it.text}</p>
                      <EvidenceBlocks item={it} sources={s.sources} />
                      <ItemActions item={it} s={s} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {s.state?.canUndo && !s.state.asOf && (
            <p className="actions"><button type="button" className="btn" disabled={s.busy} onClick={() => void s.undo()} data-testid="state-undo"><Undo2 size={13} /> Desfazer a última mudança</button></p>
          )}
          {(s.state?.retired?.length ?? 0) > 0 && (
            <details className="retired" data-testid="retired">
              <summary>Arquivados e substituídos ({s.state!.retired!.length})</summary>
              <ul className="state-list">
                {s.state!.retired!.map((r) => (
                  <li key={r.item.id} className="state-item">
                    <span className="tag">{RETIRED_TEXT[r.reason]}</span>
                    <p className="x">{r.item.text}{r.reason === "superseded" && r.supersededBy ? <> <span className="muted">→ agora: «{items.find((i) => i.id === r.supersededBy)?.text ?? r.supersededBy}»</span></> : null}</p>
                  </li>
                ))}
              </ul>
              <p className="meta">Para voltar atrás, desfaz a última mudança.</p>
            </details>
          )}
          {relations.length > 0 && (
            <>
              <h2 className="sub">Relações</h2>
              {filtering && relations.length > shownRels.length && <p className="meta" data-testid="state-rel-hidden">{relations.length - shownRels.length} de {relations.length} relações não se mostram porque um dos itens está filtrado.</p>}
              <ul className="state-list">
                {shownRels.map((r) => (
                  <li key={r.id} className="state-item">
                    <span className="tag">{r.kind}</span>
                    <p className="x">{byId.get(r.from)?.text ?? r.from} <span className="muted">→</span> {byId.get(r.to)?.text ?? r.to}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {s.state?.headHash && <p className="meta mono">Cabeça do histórico: {s.state.headHash.slice(0, 16)}…</p>}
        </article>
      </div>
    </main>
  );
}

/** Tudo o que aconteceu, em cadeia: cada entrada inclui o hash da anterior. Só lê. */
export function HistoryView({ s, sidebarOpen, onToggleSidebar, onTravel }: Props & { onTravel?: (seq: number) => void }) {
  const rows = [...s.log].reverse();
  return (
    <main className="page" aria-label="Histórico">
      <Top title="Histórico" sidebarOpen={sidebarOpen} onToggleSidebar={onToggleSidebar} />
      <div className="scroll">
        <article className="paper">
          <h1 className="title ro">Histórico</h1>
          <p className="meta">Só se acrescenta: cada entrada inclui o hash da anterior. Desfazer cria uma entrada nova; nada se apaga.</p>
          {rows.length === 0 ? <p className="empty">Ainda sem entradas.</p> : (
            <ol className="log" data-testid="log">
              {rows.map((e) => (
                <li key={e.seq}>
                  <span className="seq">#{e.seq}</span>
                  <span>{ACTION_LABEL[e.action]}</span>
                  <span className="mono muted">{e.targetId.slice(0, 8)}</span>
                  <span className="mono muted hash">{e.hash.slice(0, 10)}</span>
                  <time className="muted" dateTime={e.at}>{new Date(e.at).toLocaleString("pt-PT")}</time>
                  {e.changesState === false && <span className="pill" title="Esta entrada não mudou o estado">sem mudança no estado</span>}
                  {onTravel && <button type="button" className="link-btn" aria-label={`Ver o estado depois da entrada ${e.seq}`} onClick={() => onTravel(e.seq)}>Ver o estado</button>}
                </li>
              ))}
              {onTravel && <li><span className="seq">#0</span><span>antes de tudo</span><button type="button" className="link-btn" aria-label="Ver o estado antes de tudo" onClick={() => onTravel(0)}>Ver o estado</button></li>}
            </ol>
          )}
        </article>
      </div>
    </main>
  );
}
