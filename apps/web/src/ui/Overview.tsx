import { PanelLeft } from "lucide-react";
import type { ProposalView } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { ACTION_LABEL, TYPE_LABEL } from "./labels";

interface Props { s: Sift; sidebarOpen: boolean; onToggleSidebar: () => void }

function Top({ title, sidebarOpen, onToggleSidebar }: { title: string } & Omit<Props, "s">) {
  return (
    <header className="topbar">
      {!sidebarOpen && <button type="button" className="icon-btn" onClick={onToggleSidebar} aria-label="Mostrar a barra lateral"><PanelLeft size={17} /></button>}
      <span className="crumb">{title}</span>
    </header>
  );
}

/** Visão geral: só números e listas que o servidor devolveu. Nada é estimado nem inventado. */
export function OverviewView({ s, sidebarOpen, onToggleSidebar, onOpenPage }: Props & { onOpenPage: (id: string) => void }) {
  const waiting = s.proposals.filter((p) => p.status === "pending");
  const perPage = s.sourceOrder.map((id) => ({ id, name: s.sources[id]?.name ?? id, n: waiting.filter((p) => p.quote.sourceId === id).length })).filter((r) => r.n > 0);
  const questions = (s.state?.items ?? []).filter((i) => i.type === "question");
  const recent = [...s.log].reverse().slice(0, 5);
  const stat = (id: string, label: string, n: number) => (
    <div className="stat" data-testid={id}><div className="stat-n">{n}</div><div className="stat-l">{label}</div></div>
  );
  return (
    <main className="page" aria-label="Visão geral">
      <Top title="Visão geral" sidebarOpen={sidebarOpen} onToggleSidebar={onToggleSidebar} />
      <div className="scroll">
        <article className="paper">
          <h1 className="title ro">Visão geral</h1>
          <p className="meta">O que há no projeto agora, só com o que o servidor devolveu.</p>
          <div className="stats">
            {stat("ov-pages", "Páginas", s.sourceOrder.length)}
            {stat("ov-pending", "Por rever", waiting.length)}
            {stat("ov-state", "No estado", s.state?.items.length ?? 0)}
            {stat("ov-log", "No histórico", s.log.length)}
          </div>

          <h2 className="sub">Páginas com propostas por rever</h2>
          {perPage.length === 0 ? <p className="empty" data-testid="ov-nothing">Nada por rever.</p> : (
            <ul className="ov-list" data-testid="ov-pages-list">
              {perPage.map((r) => (<li key={r.id}><button type="button" className="ov-row" onClick={() => onOpenPage(r.id)}><span className="sb-name">{r.name}</span><span className="badge">{r.n}</span></button></li>))}
            </ul>
          )}

          <h2 className="sub">Perguntas no estado</h2>
          {questions.length === 0 ? <p className="empty">Nenhuma pergunta aceite ainda.</p> : (
            <ul className="ov-list" data-testid="ov-questions">{questions.map((q) => (<li key={q.id} className="ov-text"><span className="tag">{TYPE_LABEL[q.type]}</span> {q.text}</li>))}</ul>
          )}

          <h2 className="sub">Últimas decisões</h2>
          {recent.length === 0 ? <p className="empty">Ainda sem entradas.</p> : (
            <ol className="log" data-testid="ov-recent">
              {recent.map((e) => (
                <li key={e.seq}>
                  <span className="seq">#{e.seq}</span>
                  <span>{ACTION_LABEL[e.action]}</span>
                  <span className="mono muted">{e.targetId.slice(0, 8)}</span>
                  <span className="mono muted hash">{e.hash.slice(0, 10)}</span>
                  <time className="muted" dateTime={e.at}>{new Date(e.at).toLocaleString("pt-PT")}</time>
                </li>
              ))}
            </ol>
          )}
        </article>
      </div>
    </main>
  );
}

/** Rever: a fila de tudo o que espera uma decisão, em todas as páginas. Abrir uma proposta leva à frase na página. */
export function ReviewView({ s, sidebarOpen, onToggleSidebar, onOpen }: Props & { onOpen: (p: ProposalView) => void }) {
  const waiting = s.proposals.filter((p) => p.status === "pending");
  const groups = s.sourceOrder.map((id) => ({ id, name: s.sources[id]?.name ?? id, items: waiting.filter((p) => p.quote.sourceId === id) })).filter((g) => g.items.length > 0);
  return (
    <main className="page" aria-label="Rever">
      <Top title="Rever" sidebarOpen={sidebarOpen} onToggleSidebar={onToggleSidebar} />
      <div className="scroll">
        <article className="paper">
          <h1 className="title ro">Rever</h1>
          <p className="meta" data-testid="review-count">{waiting.length === 0 ? "Nada à espera de decisão." : `${waiting.length} ${waiting.length === 1 ? "proposta à espera" : "propostas à espera"} de uma decisão tua.`}</p>
          {groups.map((g) => (
            <section key={g.id} aria-label={g.name}>
              <h2 className="sub">{g.name}</h2>
              <ul className="ov-list">
                {g.items.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="ov-row ov-prop" onClick={() => onOpen(p)}>
                      <span className="tag">{TYPE_LABEL[p.type]}</span>
                      <span className="sb-name">{p.text}</span>
                      {p.provisional && <span className="pill warn">provisória</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
