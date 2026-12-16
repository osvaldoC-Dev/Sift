import { useEffect, useState } from "react";
import { Loader2, ShieldCheck, Undo2, Bot } from "lucide-react";
import type { ProposalView } from "@sift/contract";
import type { Sift } from "../state/useSift";
import { STATUS_LABEL, SUPPORT_LABEL, TYPE_LABEL, blockText } from "./labels";

/** Selo 1: a citação existe no texto? Quem confirma é o CÓDIGO (traço contínuo). Nunca se mistura com o selo 2. */
function CitationSeal({ p }: { p: ProposalView }) {
  const n = p.quote.found;
  const [cls, text] =
    n === 0 ? ["bad", "Citação não encontrada"]
    : n > 1 ? ["warn", `Citação ambígua (${n})`]
    : ["ok", "Citação existe"];
  return (
    <span className={`seal code ${cls}`} data-seal="citation" title="Confirmado por código: o Sift procurou esta frase no texto.">
      <ShieldCheck size={13} aria-hidden="true" /> {text} <i>· código</i>
    </span>
  );
}

/** Selo 2: o que o MODELO acha (opinião; traço tracejado). */
function SupportSeal({ p }: { p: ProposalView }) {
  const cls = p.support === "full" ? "ok" : p.support === "partial" ? "warn" : p.support === "none" ? "bad" : "neutral";
  return (
    <span className={`seal model ${cls}`} data-seal="support" data-support={p.support} title="Avaliação do modelo: é uma opinião, não uma prova.">
      <Bot size={13} aria-hidden="true" /> Suporte: {SUPPORT_LABEL[p.support]} <i>· modelo</i>
    </span>
  );
}

export function Proposals({ s, showKeys = true }: { s: Sift; showKeys?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const { selectedId, busy } = s;
  // Ordem de leitura: a das frases na página (as sem posição, no fim). A mesma ordem em que se lê o texto.
  const proposals = s.proposals
    .filter((p) => p.quote.sourceId === s.activeSourceId)
    .sort((a, b) => (a.quote.found > 0 && a.quote.start !== null ? a.quote.start : Infinity) - (b.quote.found > 0 && b.quote.start !== null ? b.quote.start : Infinity));
  const [filter, setFilter] = useState<"pending" | "decided" | "all">("pending");
  const sel = proposals.find((p) => p.id === selectedId) ?? null;
  const extracting = s.phase === "extracting";

  useEffect(() => { setEditing(false); }, [selectedId]);

  const pending = proposals.filter((p) => p.status === "pending").length;
  const decided = proposals.length - pending;
  const effective = filter === "pending" && pending === 0 ? "all" : filter; // sem nada por rever, mostra tudo
  const shown = effective === "all" ? proposals : proposals.filter((p) => (effective === "pending" ? p.status === "pending" : p.status !== "pending"));
  const eligible = proposals.filter((p) => p.canBatchAccept.ok);
  const attention = pending - eligible.length; // só contagens: quem pode ir em lote vem do servidor
  const startEdit = () => { if (sel) { setDraft(sel.text); setEditing(true); } };
  const doAccept = () => { if (!sel) return; sel.canAccept.ok ? void s.decide(sel.id, { kind: "accept" }) : s.notify(blockText(sel.canAccept.code)); };
  const doReject = () => { if (!sel) return; sel.canReject.ok ? void s.decide(sel.id, { kind: "reject" }) : s.notify(blockText(sel.canReject.code)); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t ? t.closest("textarea, input") !== null : false;
      if (e.key === "Escape") { if (editing) setEditing(false); else if (!typing) s.select(null); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || busy) return;
      const ids = shown.map((p) => p.id);
      const move = (d: number) => { const id = ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(selectedId ?? "") + d))]; if (id) s.select(id); };
      if (e.key === "j") move(1);
      else if (e.key === "k") move(-1);
      else if (e.key === "a") doAccept();
      else if (e.key === "r") doReject();
      else if (e.key === "u") { if (s.canUndo) void s.undo(); else s.notify("Não há nada para desfazer."); }
      else if (e.key === "e" && sel) { if (sel.canAccept.ok) { e.preventDefault(); startEdit(); } else s.notify(blockText(sel.canAccept.code)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <aside className="panel" aria-label="Propostas">
      <header className="panel-head">
        <h2>Propostas</h2>
        <span className="count" data-testid="pending-count">{pending} por rever</span>
        <span className="grow" />
        <button type="button" className="icon-btn" disabled={!s.canUndo || busy} onClick={() => void s.undo()} aria-label="Desfazer" title="Desfazer a última decisão"><Undo2 size={16} /></button>
      </header>

      <div className="panel-body">
        {s.stats?.verifierDegraded && proposals.length > 0 && (
          <div role="alert" className="alert warn" data-testid="degraded">
            <strong>O verificador falhou em {s.stats.uncheckedCount} itens.</strong> Ficaram «não verificados»: reveja-os com mais cuidado.
          </div>
        )}

        {extracting && <p role="status" aria-busy="true" className="working"><Loader2 size={15} className="spin" /> A ler a página e a procurar as frases que sustentam cada proposta…</p>}

        {s.extractFailure && !extracting && (
          <div role="alert" className="alert">
            <strong>A extração falhou.</strong> {s.extractFailure.message}
            {s.extractFailure.retryable && <div className="actions"><button type="button" className="btn" onClick={() => void s.extract()}>Tentar de novo</button></div>}
          </div>
        )}

        {proposals.length === 0 && !extracting && !s.extractFailure && (
          <div className="cta">
            <p><strong>O Sift ainda não leu esta página.</strong></p>
            <p className="muted">Vai propor afirmações, premissas, perguntas e decisões, cada uma com a frase exata que a sustenta. Nada entra no estado sem a tua aprovação.</p>
            <button type="button" className="btn main" disabled={!s.activeSourceId || busy} onClick={() => void s.extract()}>Propor</button>
          </div>
        )}

        {eligible.length > 0 && (
          <div className="batchbar">
            <label className="chk"><input type="checkbox" checked={s.batchIds.length === eligible.length} onChange={() => (s.batchIds.length === eligible.length ? s.clearBatch() : s.selectAllBatch())} /> Todas as que se podem aceitar em lote ({eligible.length})</label>
            <button type="button" className="btn" disabled={s.batchIds.length === 0 || busy} onClick={() => void s.acceptBatch()}>Aceitar ({s.batchIds.length})</button>
          </div>
        )}

        {proposals.length > 0 && (
          <>
            <div className="filters" role="tablist" aria-label="Filtrar propostas">
              {([["pending", `Por rever (${pending})`], ["decided", `Decididas (${decided})`], ["all", `Todas (${proposals.length})`]] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={effective === k} className={`fchip${effective === k ? " on" : ""}`} onClick={() => setFilter(k)}>{label}</button>
              ))}
            </div>
            {pending > 0 && attention > 0 && (
              <p className="note" data-testid="attention">
                {eligible.length === 0
                  ? "Nenhuma pode aceitar-se em lote: revê uma a uma."
                  : `${attention} ${attention === 1 ? "precisa" : "precisam"} de atenção individual; as outras ${eligible.length === 1 ? "pode" : "podem"} aceitar-se em lote.`}
              </p>
            )}
          </>
        )}

        <ul className="cards">
          {shown.map((p) => {
            const open = p.id === selectedId;
            return (
              <li key={p.id} data-proposal={p.id} className={`pcard ${p.status}${open ? " open" : ""}`}>
                <div className="pcard-top">
                  {p.canBatchAccept.ok && (
                    <input type="checkbox" className="pick" aria-label="Incluir no lote" checked={s.batchIds.includes(p.id)} onChange={() => s.toggleBatch(p.id)} />
                  )}
                  <button type="button" className="pcard-main" aria-expanded={open} aria-current={open} onClick={() => s.select(open ? null : p.id)}>
                    <span className="t">
                      <span className="tag">{TYPE_LABEL[p.type]}</span>
                      <span className={`pill ${p.status}`}>{STATUS_LABEL[p.status]}{p.status === "accepted" && p.edited ? " · editada" : ""}</span>
                      {p.provisional && p.status === "pending" && <span className="pill warn">provisória</span>}
                      {p.stale && <span className="pill warn">desatualizada</span>}
                    </span>
                    <span className="x">{p.text}</span>
                  </button>
                </div>
                <div className="seals"><CitationSeal p={p} /><SupportSeal p={p} /></div>

                {open && (
                  <div className="pcard-body">
                    {p.quote.found > 1 && <p className="note warn" role="note">Foi destacada a primeira ocorrência na página. Confirma que é a certa.</p>}
                    {p.verifierFailed && <p className="note warn">O verificador falhou neste item: não há avaliação do modelo.</p>}
                    {p.edited && <p className="note warn">Texto editado por ti: o suporte volta a «não verificado».</p>}
                    {!p.verifierFailed && !p.edited && p.support === "unchecked" && <p className="note warn">Ninguém avaliou ainda se a frase sustenta a afirmação.</p>}
                    {p.stale && <p className="note bad" role="alert">{blockText("stale")}</p>}

                    {p.status === "pending" && (editing ? (
                      <>
                        <label htmlFor="edit-text" className="note">Texto editado (o suporte passa a «não verificado»)</label>
                        <textarea id="edit-text" value={draft} onChange={(e) => setDraft(e.target.value)} />
                        <div className="actions">
                          <button type="button" className="btn primary" disabled={busy} onClick={() => {
                            if (!draft.trim()) { s.notify("O texto não pode ficar vazio."); return; }
                            void s.decide(p.id, { kind: "edit", text: draft });
                          }}>Guardar e aceitar</button>
                          <button type="button" className="btn" onClick={() => setEditing(false)}>Cancelar</button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="actions">
                          <button type="button" className="btn primary" disabled={busy || !p.canAccept.ok} onClick={doAccept}>Aceitar</button>
                          <button type="button" className="btn" disabled={busy || !p.canAccept.ok} onClick={startEdit}>Editar e aceitar</button>
                          <button type="button" className="btn danger" disabled={busy || !p.canReject.ok} onClick={doReject}>Rejeitar</button>
                        </div>
                        {p.canAccept.ok
                          ? <p className="note" data-testid="reason">{p.canBatchAccept.ok ? "Pode aceitar-se em lote." : blockText(p.canBatchAccept.code)}</p>
                          : <p className="note bad" data-testid="reason">{blockText(p.canAccept.code)}</p>}
                      </>
                    ))}
                    {p.status !== "pending" && <p className="note" data-testid="reason">{p.status === "undone" ? "Esta proposta foi aceite e depois desfeita. O histórico guarda as duas coisas." : `Já está ${STATUS_LABEL[p.status]}.`}</p>}
                    {showKeys && <p className="keys"><kbd>j</kbd> <kbd>k</kbd> percorrer · <kbd>a</kbd> aceitar · <kbd>e</kbd> editar · <kbd>r</kbd> rejeitar · <kbd>u</kbd> desfazer · <kbd>Esc</kbd> fechar</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
