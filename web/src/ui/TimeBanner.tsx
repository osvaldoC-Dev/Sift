import { useEffect, useRef, useState } from "react";
import type { LogEntry } from "@sift/contract";
import type { TimeTravel } from "../state/timeTravel";
import { ACTION_LABEL, TYPE_LABEL } from "./labels";

const REASON: Record<string, string> = { archived: "arquivado", superseded: "substituído", undone: "desfeito" };

/** Linha do tempo: um ponto por entrada do histórico (0 = antes de tudo). Cheio = mudou o estado; vazio = não mudou. Clicar salta para lá. */
function Timeline({ tt, log, seq }: { tt: TimeTravel; log: readonly LogEntry[]; seq: number }) {
  const head = log.length;
  const to = tt.diffTo;
  return (
    <ol className="tl" aria-label="Linha do tempo do histórico">
      {Array.from({ length: head + 1 }, (_, n) => {
        const e = n > 0 ? log[n - 1] : undefined;
        const changes = n === 0 || e?.changesState !== false;
        const cls = ["tl-n", n === seq ? "now" : n < seq ? "past" : "later", changes ? "chg" : "nochg", to !== null && n > seq && n <= to ? "range" : ""].join(" ");
        const label = n === 0 ? "antes de tudo" : `entrada ${n}: ${ACTION_LABEL[e!.action]}${changes ? "" : " (sem mudança no estado)"}`;
        return (
          <li key={n} className={cls}>
            <button type="button" aria-label={n === 0 ? "Ir para antes de tudo" : `Ir para a entrada ${n}`} aria-current={n === seq ? "step" : undefined} title={label} disabled={tt.loading} onClick={() => void tt.go(n)}><i /></button>
          </li>
        );
      })}
    </ol>
  );
}

/** Faixa do modo passado: diz SEMPRE onde estás, que é só leitura, e deixa andar, comparar e voltar. Só mostra o que o servidor devolveu. */
export function TimeBanner({ tt, log }: { tt: TimeTravel; log: readonly LogEntry[] }) {
  const ref = useRef<HTMLElement | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const active = tt.seq !== null;
  useEffect(() => { if (active) ref.current?.focus(); }, [active]);
  if (tt.unsupported) return <p role="alert" className="alert warn" data-testid="time-unsupported">Este servidor ainda não guarda o passado. O estado que vês é o atual. <button type="button" className="link-btn" onClick={tt.dismissUnsupported}>Fechar</button></p>;
  if (tt.seq === null || tt.view === null) {
    if (tt.loading) return <p role="status" className="tt-sub" data-testid="time-loading">A carregar o passado…</p>;
    if (tt.error) return <p role="alert" className="alert" data-testid="time-error">{tt.error}</p>;
    return null;
  }

  const head = log.length;
  const seq = tt.seq;
  const entry = seq > 0 ? log[seq - 1] : undefined;
  const asOf = tt.view.asOf;
  // «Verificado» = o hash que o servidor deu para este momento é o da entrada que o cliente já tem. Comparação de ids; nada se calcula.
  const verified = asOf?.hash != null && entry !== undefined && entry.hash === asOf.hash;
  const labels = new Map<string, string>();
  for (const i of tt.view.items) labels.set(i.id, i.text);
  if (tt.diff) { for (const i of tt.diff.items.added) labels.set(i.id, i.text); for (const r of tt.diff.items.removed) labels.set(r.item.id, r.item.text); }
  const name = (id: string) => labels.get(id) ?? id;
  const later = Array.from({ length: Math.max(0, head - seq) }, (_, k) => seq + 1 + k);

  return (
    <section ref={ref} tabIndex={-1} role="status" aria-label="Estás a ver o passado" className="tt-banner" data-testid="time-banner">
      <div className="tt-top">
        <span className="tt-chip">Passado · só leitura</span>
        <button type="button" className="btn primary" onClick={tt.leave}>Voltar ao presente</button>
      </div>
      <Timeline tt={tt} log={log} seq={seq} />
      <p className="tt-line">
        Estás a ver o estado {seq === 0 ? "antes de tudo" : <>de <time dateTime={entry?.at}>{entry ? new Date(entry.at).toLocaleString("pt-PT") : ""}</time>, depois de «{entry ? ACTION_LABEL[entry.action] : ""}» (entrada {seq} de {head})</>}. <strong>Só leitura.</strong>
      </p>
      {entry?.changesState === false && <p className="tt-sub" data-testid="time-nochange">Esta entrada não mudou o estado.</p>}
      <p className="tt-sub mono" data-testid="time-hash">
        {seq === 0 ? "Sem entradas antes deste ponto." : <>Hash {asOf?.hash?.slice(0, 10) ?? "—"} · {verified ? <span data-testid="time-verified">verificado no histórico</span> : <span className="warn" data-testid="time-unverified">não confere com o histórico</span>}</>}
      </p>
      <div className="tt-controls">
        <button type="button" className="btn" disabled={seq === 0 || tt.loading} onClick={() => tt.step(-1, onlyChanges)}>‹ Antes</button>
        <button type="button" className="btn" disabled={seq >= head || tt.loading} onClick={() => tt.step(1, onlyChanges)}>Depois ›</button>
        <label className="g-opt"><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> Só mudanças</label>
        <label className="g-opt">Comparar com
          <select aria-label="Comparar com" value={tt.diffTo ?? ""} disabled={later.length === 0} onChange={(e) => void tt.compare(Number(e.target.value))}>
            <option value="" disabled>Escolher…</option>
            {later.map((n) => <option key={n} value={n}>{n === head ? `Agora (entrada ${n})` : `Entrada ${n}: ${ACTION_LABEL[log[n - 1]!.action]}`}</option>)}
          </select>
        </label>
      </div>
      {tt.error && <p role="alert" className="alert" data-testid="time-error">{tt.error}</p>}
      {tt.diff && (
        <div className="tt-diff" data-testid="time-diff">
          <h2 className="sub">O que mudou, da entrada {tt.diff.from} à {tt.diff.to}</h2>
          <p className="meta" data-testid="time-diff-count">
            Entraram {tt.diff.items.added.length} · saíram {tt.diff.items.removed.length} · relações: entraram {tt.diff.relations.added.length}, saíram {tt.diff.relations.removed.length} · {tt.diff.entries.length} {tt.diff.entries.length === 1 ? "entrada" : "entradas"} no histórico.
          </p>
          {tt.diff.items.added.length + tt.diff.items.removed.length + tt.diff.relations.added.length + tt.diff.relations.removed.length === 0 && <p className="empty">O estado ficou igual.</p>}
          <ul className="state-list">
            {tt.diff.items.added.map((i) => <li key={`a${i.id}`} className="state-item"><span className="tag add">novo</span><span className="tag">{TYPE_LABEL[i.type] ?? i.type}</span><p className="x">{i.text}</p></li>)}
            {tt.diff.items.removed.map((r) => (
              <li key={`r${r.item.id}`} className="state-item"><span className="tag del">saiu · {REASON[r.reason]}</span><span className="tag">{TYPE_LABEL[r.item.type] ?? r.item.type}</span>
                <p className="x">{r.item.text}{r.reason === "superseded" && r.supersededBy ? <> <span className="muted">→ substituído por «{name(r.supersededBy)}»</span></> : null}</p></li>
            ))}
            {tt.diff.relations.added.map((r) => <li key={`ra${r.id}`} className="state-item"><span className="tag">relação nova · {r.kind}</span><p className="x">{name(r.from)} <span className="muted">→</span> {name(r.to)}</p></li>)}
            {tt.diff.relations.removed.map((r) => <li key={`rr${r.id}`} className="state-item"><span className="tag">relação saiu · {r.kind}</span><p className="x">{name(r.from)} <span className="muted">→</span> {name(r.to)}</p></li>)}
          </ul>
        </div>
      )}
    </section>
  );
}
