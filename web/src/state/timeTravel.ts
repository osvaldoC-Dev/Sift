/** Voltar no tempo (só leitura). O servidor reconstrói o estado e o diff; aqui só se pede, valida e guarda para mostrar.
 *  Nada deste módulo escreve; o passado não persiste (recarregar volta ao presente). */
import { useCallback, useRef, useState } from "react";
import type { LogEntry, StateDiff, StateView } from "@sift/contract";
import type { SiftClient } from "../api/client";
import { ApiClientError } from "../api/client";

export interface TimeTravel {
  /** Entrada do log depois da qual se está a ver o estado; null = presente. */
  seq: number | null;
  view: StateView | null;
  loading: boolean;
  /** O servidor não sabe voltar no tempo (ignorou `?at=` ou não tem a rota). */
  unsupported: boolean;
  error: string | null;
  diff: StateDiff | null;
  diffTo: number | null;
  go: (seq: number) => Promise<void>;
  leave: () => void;
  /** Anda de entrada em entrada; com `onlyChanges` salta as que não mudaram o estado. */
  step: (dir: -1 | 1, onlyChanges: boolean) => void;
  compare: (to: number) => Promise<void>;
  dismissUnsupported: () => void;
}

/** Próxima entrada a ver andando `dir` desde `from`, dentro de [0, head]. `changesState === false` é «sem mudança». */
export function nextSeq(log: readonly LogEntry[], from: number, dir: -1 | 1, onlyChanges: boolean): number {
  const head = log.length;
  let n = from + dir;
  while (n > 0 && n < head && onlyChanges && log[n - 1]?.changesState === false) n += dir;
  return Math.min(head, Math.max(0, n));
}

export function useTimeTravel(client: SiftClient, log: readonly LogEntry[]): TimeTravel {
  const [seq, setSeq] = useState<number | null>(null);
  const [view, setView] = useState<StateView | null>(null);
  const [loading, setLoading] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<StateDiff | null>(null);
  const [diffTo, setDiffTo] = useState<number | null>(null);
  const token = useRef(0); // só vale a resposta do último pedido

  const leave = useCallback(() => { token.current++; setSeq(null); setView(null); setDiff(null); setDiffTo(null); setError(null); setLoading(false); }, []);

  const go = useCallback(async (to: number) => {
    const mine = ++token.current;
    setLoading(true); setError(null); setDiff(null); setDiffTo(null);
    try {
      const v = await client.getStateAt(to);
      if (mine !== token.current) return;
      // Servidor antigo: ignora `?at=` e devolve o estado ATUAL. Nunca se mostra isso como passado.
      if (v.asOf === undefined || v.asOf.seq !== to) { setUnsupported(true); setSeq(null); setView(null); return; }
      setSeq(to); setView(v);
    } catch (e) {
      if (mine !== token.current) return;
      setError(e instanceof ApiClientError ? e.message : "Não consegui carregar esse momento.");
      if (e instanceof ApiClientError && e.status === 404 && to === 0) setUnsupported(true);
    } finally { if (mine === token.current) setLoading(false); }
  }, [client]);

  const step = useCallback((dir: -1 | 1, onlyChanges: boolean) => {
    if (seq === null) return;
    void go(nextSeq(log, seq, dir, onlyChanges));
  }, [seq, log, go]);

  const compare = useCallback(async (to: number) => {
    if (seq === null) return;
    if (to <= seq) { setDiff(null); setDiffTo(null); return; }
    setDiffTo(to);
    try { const d = await client.getDiff(seq, to); setDiff(d); }
    catch (e) { setDiff(null); setError(e instanceof ApiClientError ? e.message : "Não consegui comparar."); }
  }, [client, seq]);

  return { seq, view, loading, unsupported, error, diff, diffTo, go, leave, step, compare, dismissUnsupported: () => setUnsupported(false) };
}
