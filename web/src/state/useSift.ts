/**
 * Estado da aplicação. Guarda o que o servidor devolveu e dispara as ações; NÃO decide nada:
 * depois de cada ação volta a pedir ao servidor a lista de propostas, o histórico e o estado.
 * A única coisa guardada no navegador é a lista de páginas abertas (só ids, por conveniência): se faltar, nada se perde.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { DecisionRequest, LogEntry, ProposalView, SourceView, StateView } from "@sift/contract";
import { ApiClientError, type SiftClient } from "../api/client";
import { EXTRACTION_HINT, blockText } from "../ui/labels";

export type Phase = "idle" | "capturing" | "extracting";
export type Connection = "connecting" | "online" | "offline";
export interface ExtractFailure { message: string; retryable: boolean }
export interface RunStats { discarded: number; ambiguousCitations: number; uncheckedCount: number; verifierDegraded: boolean; modelId: string }

export function describeError(e: unknown): string {
  if (e instanceof ApiClientError) {
    const extra = e.issues && e.issues.length ? ` Detalhe: ${e.issues.join("; ")}` : "";
    return `${e.message}${extra}`;
  }
  return e instanceof Error ? `Erro inesperado: ${e.message}` : "Erro inesperado.";
}

const KEY = "sift.pages";
function loadIds(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}
function saveIds(ids: string[]): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* sem armazenamento: não faz mal */ }
}

export interface SiftOptions { /** Depois de decidir, abrir a seguinte por rever (por omissão, sim). */ autoAdvance?: boolean }

export function useSift(client: SiftClient, options: SiftOptions = {}) {
  const advance = useRef(options.autoAdvance !== false);
  advance.current = options.autoAdvance !== false;
  const [connection, setConnection] = useState<Connection>("connecting");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [sources, setSources] = useState<Record<string, SourceView>>({});
  const [sourceOrder, setSourceOrder] = useState<string[]>([]);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null); // null = página nova (ainda por capturar)
  const [proposals, setProposals] = useState<ProposalView[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [state, setState] = useState<StateView | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [extractFailure, setExtractFailure] = useState<ExtractFailure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [stats, setStats] = useState<RunStats | null>(null);
  const started = useRef(false);

  const resync = useCallback(async (prefer?: string | null): Promise<ProposalView[]> => {
    const [ps, lg, st] = await Promise.all([client.listProposals(), client.getLog(), client.getState()]);
    setProposals(ps);
    setLog(lg);
    setState(st);
    setBatchIds((cur) => cur.filter((id) => ps.some((p) => p.id === id && p.canBatchAccept.ok)));
    setSelectedId((cur) => {
      const want = prefer ?? cur;
      if (want && ps.some((p) => p.id === want)) return want;
      return (ps.find((p) => p.status === "pending") ?? null)?.id ?? null;
    });
    return ps;
  }, [client]);

  /** Arranque: liga ao servidor e reabre as páginas que este navegador já conhecia. Sem servidor, diz-se. */
  const connect = useCallback(async () => {
    setConnection("connecting");
    setConnectionError(null);
    try {
      await resync(null);
    } catch (e) {
      setConnection("offline");
      setConnectionError(describeError(e));
      return;
    }
    // Este navegador lembra-se das páginas que já abriu. Na primeira vez (nada guardado), traz as do servidor.
    let firstRun = false;
    try { firstRun = window.localStorage.getItem(KEY) === null; } catch { /* sem armazenamento */ }
    let ids = loadIds();
    if (firstRun) {
      try { ids = (await client.listSources()).map((x) => x.id); } catch { /* servidor antigo, sem a rota: fica vazio */ }
    }
    const found: SourceView[] = [];
    for (const id of ids) {
      try { found.push(await client.getSource(id)); } catch { /* a página já não existe no servidor: some da lista */ }
    }
    setSources(Object.fromEntries(found.map((s) => [s.id, s])));
    setSourceOrder(found.map((s) => s.id));
    saveIds(found.map((s) => s.id));
    setConnection("online");
  }, [client, resync]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void connect();
  }, [connect]);

  const capture = useCallback(async (name: string, text: string, previousSourceId?: string): Promise<boolean> => {
    setPhase("capturing");
    setCaptureError(null);
    setExtractFailure(null);
    setError(null);
    setInfo(null);
    try {
      const source = await client.captureSource(previousSourceId ? { name, text, previousSourceId } : { name, text });
      setSources((cur) => ({ ...cur, [source.id]: source }));
      setSourceOrder((cur) => {
        const next = cur.includes(source.id) ? cur : [...cur, source.id];
        saveIds(next);
        return next;
      });
      setActiveSourceId(source.id);
      setSelectedId(null);
      await resync(null);
      return true;
    } catch (e) {
      setCaptureError(describeError(e));
      return false;
    } finally {
      setPhase("idle");
    }
  }, [client, resync]);

  /** Pede ao servidor as propostas da página aberta. Uma falha NUNCA vira «lista vazia»: fica um erro tipado visível. */
  const extract = useCallback(async () => {
    if (!activeSourceId) return;
    setPhase("extracting");
    setExtractFailure(null);
    setError(null);
    setInfo(null);
    try {
      const res = await client.startExtraction(activeSourceId);
      if (!res.ok) {
        setExtractFailure({ message: `${EXTRACTION_HINT[res.error.code] ?? "A extração falhou."} ${res.error.message}`.trim(), retryable: res.error.retryable });
        return;
      }
      setStats({ discarded: res.discarded, ambiguousCitations: res.ambiguousCitations, uncheckedCount: res.uncheckedCount, verifierDegraded: res.verifierDegraded, modelId: res.modelId });
      await resync(res.proposals.find((p) => p.status === "pending")?.id ?? null);
    } catch (e) {
      setExtractFailure({ message: describeError(e), retryable: false });
    } finally {
      setPhase("idle");
    }
  }, [client, activeSourceId, resync]);

  /** Corre uma ação do servidor: bloqueia cliques repetidos, mostra qualquer erro e volta a sincronizar. */
  const act = useCallback(async (fn: () => Promise<string | null | undefined>) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const message = await fn();
      if (message) setInfo(message);
    } catch (e) {
      setError(describeError(e));
      try { await resync(); } catch { /* o erro original já está visível */ }
    } finally {
      setBusy(false);
    }
  }, [resync]);

  const decide = useCallback((id: string, req: DecisionRequest) => act(async () => {
    await client.decide(id, req);
    const ps = await resync(id);
    const order = ps.map((p) => p.id);
    const k = order.indexOf(id);
    const next = [...order.slice(k + 1), ...order.slice(0, Math.max(k, 0))].find((x) => ps.find((p) => p.id === x)?.status === "pending");
    if (next && advance.current) setSelectedId(next); // avança para a seguinte por rever (se a pessoa quiser)
    return null;
  }), [act, client, resync]);

  const acceptBatch = useCallback(() => act(async () => {
    if (batchIds.length === 0) return "Seleciona primeiro as propostas do lote.";
    const res = await client.batchAccept(batchIds);
    await resync();
    const refused = res.refused.length ? ` O servidor recusou ${res.refused.length}: ${res.refused.map((r) => blockText(r.code)).join(" ")}` : "";
    return `${res.accepted.length} aceites em lote.${refused}`;
  }), [act, client, batchIds, resync]);

  const undo = useCallback(() => act(async () => {
    const res = await client.undo();
    await resync(res.proposal?.id ?? null);
    return "Desfeito: foi acrescentada uma entrada nova ao histórico.";
  }), [act, client, resync]);

  const archiveItem = useCallback((id: string) => act(async () => {
    await client.archiveItem(id);
    await resync();
    return "Arquivado: o item saiu do estado e ficou guardado. Podes desfazer.";
  }), [act, client, resync]);

  const correctItem = useCallback((id: string, text: string) => act(async () => {
    await client.correctItem(id, text);
    await resync();
    return "Corrigido: foi criado um item novo e o antigo ficou substituído. O texto novo não foi verificado contra a fonte.";
  }), [act, client, resync]);

  /** Abrir uma proposta mostra, ao centro, a página a que ela pertence. */
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    const p = id ? proposals.find((x) => x.id === id) : undefined;
    if (p && sources[p.quote.sourceId]) setActiveSourceId(p.quote.sourceId);
  }, [proposals, sources]);
  const toggleBatch = useCallback((id: string) => setBatchIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])), []);
  const selectAllBatch = useCallback(() => setBatchIds(proposals.filter((p) => p.canBatchAccept.ok).map((p) => p.id)), [proposals]);
  const clearBatch = useCallback(() => setBatchIds([]), []);
  const openDraft = useCallback(() => { setActiveSourceId(null); setSelectedId(null); setCaptureError(null); setExtractFailure(null); }, []);
  const openSource = useCallback((id: string) => { setActiveSourceId(id); setSelectedId(null); setExtractFailure(null); }, []);
  /** Traz de volta as páginas que o servidor tem e este navegador não mostra. Devolve quantas voltaram. */
  const recoverPages = useCallback(async (): Promise<number> => {
    let list: Awaited<ReturnType<typeof client.listSources>>;
    try { list = await client.listSources(); } catch (e) { setError(describeError(e)); return 0; }
    const known = new Set(Object.keys(sources));
    const back: SourceView[] = [];
    for (const x of list) {
      if (known.has(x.id)) continue;
      try { back.push(await client.getSource(x.id)); } catch { /* desapareceu entretanto */ }
    }
    if (back.length === 0) return 0;
    const all = { ...sources, ...Object.fromEntries(back.map((b) => [b.id, b])) };
    const order = list.map((x) => x.id).filter((id) => id in all);
    setSources(all);
    setSourceOrder(order);
    saveIds(order);
    return back.length;
  }, [client, sources]);

  /** Só esquece a lista de páginas DESTE navegador; o servidor não é tocado. */
  const forgetPages = useCallback(() => {
    saveIds([]);
    setSources({});
    setSourceOrder([]);
    setActiveSourceId(null);
    setSelectedId(null);
  }, []);
  const notify = useCallback((message: string) => setInfo(message), []);
  const dismissError = useCallback(() => setError(null), []);
  const dismissInfo = useCallback(() => setInfo(null), []);

  const canUndo = state?.canUndo === true;

  return {
    connection, connectionError, connect,
    sources, sourceOrder, activeSourceId, proposals, log, state, phase, captureError, extractFailure, error, info, busy,
    selectedId, batchIds, stats, canUndo,
    capture, extract, decide, acceptBatch, undo, archiveItem, correctItem, select, toggleBatch, selectAllBatch, clearBatch, openDraft, openSource, forgetPages, recoverPages, notify, dismissError, dismissInfo,
  };
}
export type Sift = ReturnType<typeof useSift>;
