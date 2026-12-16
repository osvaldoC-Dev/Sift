import {
  TEXT_KIND, compensate, normalizeText, reconstruct, resolveKind,
  type Change, type ChangeDraft, type ChangeId, type Clock, type IdGenerator, type Operation, type ProjectId, type UserId,
} from '@sift/core';
import { extractFromSource, sourceCreationOp, type ExtractError, type ModelParams, type ModelPort } from '@sift/ai';
import {
  ArchiveItemRequest, BatchAcceptRequest, DiffQuery, StateAtQuery, type StateDiff, CaptureSourceRequest, CorrectItemRequest, ItemChangeResponse, CaptureSourceResponse, DecisionRequest, ExtractionResponse, ProposalView,
  ResponseSchemas, Routes, StartExtractionRequest,
  StateView, type BlockCode, type LogEntry as LogEntryView, type RetiredItem, StateItem, type SourceSummary, type SourceView,
} from '@sift/contract';
import {
  HttpError, ResponseInvalid, compileRoutes, fail, makeEmitter, matchRoute, parseBody,
  type ApiRequest, type ApiResponse,
} from './http';
import type { AuditEntry, ProjectStore, ReviewInput, SourceRecord, Store } from './store';
import type { Item as CoreItem, LogEntry as CoreEntry, State as CoreState } from '@sift/core';
import { effectiveOperations, listProposalViews, loadProposalView, undoneIds } from './views';

type StateItemView = typeof StateItem._output;

/** Evento de log SEM conteúdo: rota, estado, códigos. Nunca texto de fonte, citação, chave nem pilha. */
export interface LogEvent {
  level: 'info' | 'warn' | 'error';
  event: string;
  route?: string;
  status?: number;
  code?: string;
  projectId?: string;
  runId?: string;
  detail?: string;
}

export interface ApiDeps {
  store: Store;
  model: ModelPort;
  clock: Clock;
  ids: IdGenerator;
  /** Quem é "a pessoa" nas mudanças humanas (captura). Sem autenticação nesta fase. */
  actorId?: string;
  /** Origens permitidas por CORS. Vazio (padrão) = fechado. */
  corsOrigins?: readonly string[];
  logger?: (e: LogEvent) => void;
  extractionParams?: ModelParams;
  maxChunkChars?: number;
  /** Fração de itens `unchecked` por falha do verificador que dispara o aviso `verifier_degraded` (padrão 0,5). */
  verifierDegradedThreshold?: number;
}

export interface Api {
  handle(req: ApiRequest): Promise<ApiResponse>;
}

const ROUTES = compileRoutes();

type Ctx = { req: ApiRequest; params: Record<string, string>; ps: ProjectStore };
type Handler = (ctx: Ctx) => Promise<ApiResponse>;

type ExtractionErrorCode = 'provider_failure' | 'schema_invalid' | 'schema_unsupported' | 'cost_cap_exceeded' | 'aborted';
const ERROR_MESSAGES: Record<ExtractionErrorCode, string> = {
  provider_failure: 'O modelo não respondeu. Tente de novo.',
  schema_invalid: 'O modelo devolveu uma resposta fora do formato esperado.',
  schema_unsupported: 'O esquema do projeto não permite extrair este tipo de conteúdo.',
  cost_cap_exceeded: 'O teto de custo desta extração foi atingido.',
  aborted: 'A extração foi cancelada.',
};

/** Erro do pipeline -> erro tipado do contrato. `source_hash_mismatch` é falha de integridade nossa, não do fornecedor. */
function extractionError(e: ExtractError): { code: ExtractionErrorCode; retryable: boolean } {
  switch (e.code) {
    case 'schema_invalid': return { code: 'schema_invalid', retryable: e.retryable };
    case 'provider_error': return { code: 'provider_failure', retryable: e.retryable };
    case 'no_response': return { code: 'provider_failure', retryable: false }; // só em modelos de teste
    case 'aborted': return { code: 'aborted', retryable: e.retryable };
    case 'cost_cap_exceeded': return { code: 'cost_cap_exceeded', retryable: e.retryable };
    case 'schema_unsupported': return { code: 'schema_unsupported', retryable: e.retryable };
    // Falha de integridade NOSSA (o texto entregue não é o snapshot): nunca se devolve como erro do fornecedor.
    case 'source_hash_mismatch': throw fail('internal', 'erro interno');
  }
}

export function createApi(deps: ApiDeps): Api {
  const actorId = (deps.actorId ?? 'local-user') as UserId;
  const log = (e: LogEvent): void => deps.logger?.(e);
  const emitter = makeEmitter((detail) => log({ level: 'error', event: 'response_invalid', detail }));

  // Escritas de um projeto em fila: dois pedidos nunca intercalam passos de leitura-e-escrita.
  const tails = new Map<string, Promise<unknown>>();
  const locked = <T>(projectId: string, fn: () => Promise<T>): Promise<T> => {
    const run = (tails.get(projectId) ?? Promise.resolve()).then(fn, fn);
    tails.set(projectId, run.catch(() => undefined));
    return run;
  };

  const sourceView = async (ps: ProjectStore, rec: SourceRecord): Promise<SourceView> => {
    const text = await ps.getContent(rec.contentHash);
    if (text === undefined) throw fail('internal', 'erro interno');
    return {
      ...sourceSummary(rec), text,
    };
  };
  /** Linha da lista de fontes: nunca leva o texto. */
  const sourceSummary = (rec: SourceRecord): SourceSummary => ({
    id: rec.id, name: rec.name, contentHash: rec.contentHash,
    ...(rec.capturedAt !== undefined ? { capturedAt: rec.capturedAt } : {}),
    version: rec.version,
    ...(rec.previousSourceId !== undefined ? { previousSourceId: rec.previousSourceId } : {}),
  });

  const captureSource: Handler = async ({ req, params, ps }) => {
    const body = parseBody<typeof CaptureSourceRequest._output>(CaptureSourceRequest, readBody(req));
    if (body.originType === 'ai') {
      // O contrato (schema) já exige originRunId para IA e o proíbe para humano. Aqui se confere que a execução EXISTE.
      const known = (await ps.getRun(body.originRunId!)) !== undefined;
      if (!known) throw fail('invalid_request', 'pedido inválido: originRunId desconhecido');
    }
    const text = normalizeText(body.text);
    if (text.trim() === '') throw fail('invalid_request', 'pedido inválido: text: vazio');
    return locked(params.projectId!, async () => {
      // Tudo o que decide a versão é lido DENTRO da fila: duas capturas sobre a mesma fonte nunca decidem em paralelo.
      const all = await ps.listSources();
      const contentHash = TEXT_KIND.hashOf(text);
      let version = 1;
      if (body.previousSourceId !== undefined) {
        const prev = all.find((s) => s.id === body.previousSourceId);
        if (prev === undefined) throw fail('not_found', 'fonte anterior não encontrada');
        // Idempotência: o mesmo pedido (anterior + conteúdo + nome) devolve a versão que já criou, sem acrescentar nada.
        const again = all.find((s) => s.previousSourceId === prev.id && s.contentHash === contentHash && s.name === body.name);
        if (again !== undefined) return emitter.emit(CaptureSourceResponse, { source: await sourceView(ps, again) }, [], 200);
        // Só a versão MAIS RECENTE da cadeia (a que nenhuma outra tem como anterior) aceita versão nova.
        if (all.some((s) => s.previousSourceId === prev.id)) {
          throw fail('not_latest_version', 'só a versão mais recente desta fonte pode ter uma versão nova');
        }
        version = prev.version + 1;
      }
      // O armazém tem de guardar o texto sob EXATAMENTE o hash que a fonte vai citar; se discordarem, nada se escreve.
      if ((await ps.putContent(text)) !== contentHash) throw fail('internal', 'erro interno');
      const id = deps.ids.next();
      const draft: ChangeDraft = {
        id: deps.ids.next() as ChangeId, projectId: ps.projectId, baseVersion: (await ps.state()).version,
        schemaRef: { key: ps.schema.key, version: ps.schema.version },
        origin: { kind: 'human', actorId },
        rationale: 'Captura de fonte',
        operations: [sourceCreationOp({
          id, label: body.name, contentHash, originType: body.originType,
          ...(body.originRunId !== undefined ? { originRunId: body.originRunId } : {}),
          ...(body.originLabel !== undefined ? { originLabel: body.originLabel } : {}),
          ...(body.capturedAt !== undefined ? { capturedAt: body.capturedAt } : {}),
        })],
        createdAt: deps.clock.now(),
      };
      const out = await ps.submitHuman(draft);
      if (!out.ok) {
        if (out.code === 'invalid') {
          throw fail('invalid_request', `pedido inválido: ${(out.issues ?? []).map((x) => x.code).join(', ')}`);
        }
        if (out.code === 'conflict') throw fail('conflict', 'o projeto mudou durante a captura; tente de novo');
        throw fail('internal', 'erro interno');
      }
      if (!out.applied) throw fail('internal', 'erro interno'); // mudança humana é aplicada na hora
      const rec: SourceRecord = {
        id, name: body.name, contentHash, originType: body.originType,
        ...(body.originRunId !== undefined ? { originRunId: body.originRunId } : {}),
        ...(body.originLabel !== undefined ? { originLabel: body.originLabel } : {}),
        ...(body.capturedAt !== undefined ? { capturedAt: body.capturedAt } : {}),
        createdAt: deps.clock.now(),
        version,
        ...(body.previousSourceId !== undefined ? { previousSourceId: body.previousSourceId } : {}),
      };
      await ps.saveSource(rec);
      await ps.appendAudit({ action: 'capture_source', targetId: id, coreVersion: out.version });
      return emitter.emit(CaptureSourceResponse, { source: await sourceView(ps, rec) }, [], 201);
    });
  };

  const listSources: Handler = async ({ ps }) => {
    const all = await ps.listSources();
    return emitter.emit(ResponseSchemas.sources, all.map(sourceSummary), []);
  };

  const getSource: Handler = async ({ params, ps }) => {
    const rec = await ps.getSource(params.sourceId!);
    if (rec === undefined) throw fail('not_found', 'fonte não encontrada');
    return emitter.emit(ResponseSchemas.getSource, { source: await sourceView(ps, rec) }, []);
  };

  /**
   * Extração em DUAS FASES (decisão B do OPEN-DECISIONS §7.1): ler e chamar o modelo SEM travar o projeto
   * (pode levar minutos com um modelo real); travar só para propor as mudanças. As mudanças partem do
   * `baseVersion` lido na fase 1; se o projeto mudou nesse meio tempo, o núcleo as trata como obsoletas (`stale`)
   * e a proposta nasce `stale`, nunca perde nada. A idempotência `runId:sourceId:ref` protege contra repetição.
   */
  const startExtraction: Handler = async ({ req, params, ps }) => {
    const body = parseBody<{ sourceId: string }>(StartExtractionRequest, readBody(req));
    // Fase 1 (sem fila): só leitura.
    const src = await ps.getSource(body.sourceId);
    if (src === undefined) throw fail('not_found', 'fonte não encontrada');
    const text = await ps.getContent(src.contentHash);
    if (text === undefined) throw fail('internal', 'erro interno');
    const runId = deps.ids.next();
    const state = await ps.state();
    // Fase 2 (sem fila): o modelo.
    const result = await extractFromSource(
      { model: deps.model, schema: ps.schema, ids: deps.ids, clock: deps.clock },
      {
        runId: runId as never, projectId: ps.projectId, baseVersion: state.version,
        schemaRef: { key: ps.schema.key, version: ps.schema.version }, state,
        source: { id: src.id, label: src.name, contentHash: src.contentHash, text },
        ...(deps.extractionParams !== undefined ? { params: deps.extractionParams } : {}),
        ...(deps.maxChunkChars !== undefined ? { maxChunkChars: deps.maxChunkChars } : {}),
        ...(deps.verifierDegradedThreshold !== undefined ? { verifierDegradedThreshold: deps.verifierDegradedThreshold } : {}),
      },
    );
    if (!result.ok) {
      const mapped = extractionError(result.error);
      log({ level: 'error', event: 'extraction_failed', projectId: ps.projectId, runId, code: result.error.code });
      return emitter.emit(ExtractionResponse, {
        ok: false, error: { code: mapped.code, retryable: mapped.retryable, message: ERROR_MESSAGES[mapped.code] },
      }, []);
    }
    const unchecked = new Set(result.report.uncheckedByVerifier.map((u) => u.ref));
    const verifierDegraded = result.report.verifierDegraded !== null;
    if (verifierDegraded) {
      // Nunca em silêncio: vai na resposta (`verifierDegraded`, contrato 0.4.0), no log e em `verifierFailed` por proposta.
      log({ level: 'warn', event: 'verifier_degraded', projectId: ps.projectId, runId, detail: JSON.stringify(result.report.verifierDegraded) });
    }
    const modelId = result.report.model;
    if (modelId === '') throw fail('internal', 'erro interno');
    // Fase 3 (na fila): só a escrita final.
    return locked(params.projectId!, async () => {
      const prefix = `${runId}:${src.id}:`;
      const created: Change[] = [];
      for (const change of result.changes) {
        const out = await ps.proposeChange(change);
        if (!out.ok) {
          log({ level: 'error', event: 'ledger_refused_pipeline_change', projectId: ps.projectId, runId, code: out.code });
          throw fail('internal', 'erro interno');
        }
        const key = change.idempotencyKey ?? '';
        const ref = key.startsWith(prefix) ? key.slice(prefix.length) : key;
        await ps.saveMeta(change.id, { runId, sourceId: src.id, ref, verifierFailed: unchecked.has(ref) });
        await ps.appendAudit({ action: 'propose', targetId: change.id });
        created.push(change);
      }
      const proposals: ProposalView[] = [];
      for (const change of created) proposals.push(await loadProposalView(ps, change));
      // A execução existe mesmo com 0 propostas (é a que `originRunId` de uma fonte de IA aponta).
      await ps.saveRun({ runId, sourceId: src.id, proposals: created.length });
      return emitter.emit(ExtractionResponse, {
        ok: true, runId, proposals, discarded: result.report.discarded.length,
        ambiguousCitations: result.report.ambiguousCitations.length,
        verifierDegraded, uncheckedCount: result.report.uncheckedByVerifier.length, modelId,
      }, proposals);
    });
  };

  const listProposals: Handler = async ({ req, ps }) => {
    const raw = req.query?.status;
    let filter: ProposalView['status'] | undefined;
    if (raw !== undefined) {
      const parsed = ProposalView.shape.status.safeParse(raw);
      if (!parsed.success) throw fail('invalid_request', 'pedido inválido: status');
      filter = parsed.data;
    }
    const views = await listProposalViews(ps, filter);
    return emitter.emit(ResponseSchemas.proposals, views, views);
  };

  /** Decisão mais recente que ainda se pode desfazer (pilha: só a do topo) e se o núcleo deixa compensá-la agora. */
  const undoTarget = async (ps: ProjectStore): Promise<{ entry: CoreEntry; ok: boolean } | undefined> => {
    const [state, entries, gone, trail] = await Promise.all([ps.state(), ps.entries(), undoneIds(ps), ps.audit()]);
    // Entradas humanas desfazíveis: as que a auditoria regista como arquivar/corrigir (pela versão do núcleo).
    // `capture_source` e as compensações (origem humana) ficam de fora e não bloqueiam o topo da pilha.
    const humanUndoable = new Set<number>();
    for (const a of trail) {
      if ((a.action === 'archive_item' || a.action === 'correct_item') && a.coreVersion !== undefined) humanUndoable.add(a.coreVersion);
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (gone.has(entry.changeId)) continue;
      if (entry.origin.kind !== 'agent' && !humanUndoable.has(entry.version)) continue;
      const probe = compensate(entry, state, {
        changeId: 'undo-probe' as ChangeId, projectId: ps.projectId as ProjectId,
        schemaRef: { key: ps.schema.key, version: ps.schema.version }, actor: actorId, now: deps.clock.now(),
      });
      return { entry, ok: probe.ok };
    }
    return undefined;
  };

  const isViewItem = (it: CoreItem): boolean => !(it.type === 'relation') && (ProposalView.shape.type.options as readonly string[]).includes(it.type);

  /** Vista de um item (ativo ou retirado). `canArchive/canCorrect` vêm do servidor; a interface nunca os calcula. */
  const itemView = async (ps: ProjectStore, it: CoreItem, past = false): Promise<StateItemView> => {
    const sourceIds: string[] = [];
    const evidence: { sourceId: string; quote: string; start: number | null; end: number | null }[] = [];
    for (const ev of it.evidence) {
      const s = await ps.sourceByHash(ev.contentHash);
      if (s === undefined) continue;
      if (!sourceIds.includes(s.id)) sourceIds.push(s.id);
      if (ev.quote === undefined || ev.quote === '') continue;
      const kind = resolveKind(ev, new Map([[TEXT_KIND.kind, TEXT_KIND]]));
      const text = await ps.getContent(ev.contentHash);
      const first = kind !== undefined && text !== undefined
        ? (kind.locate(text, ev.quote)[0] as { start: number; end: number } | undefined) : undefined;
      evidence.push({ sourceId: s.id, quote: ev.quote, start: first ? first.start : null, end: first ? first.end : null });
    }
    const gate = past
      ? { canArchive: no('historical_view'), canCorrect: no('historical_view') } // o passado é só leitura
      : it.retired
      ? { canArchive: no('already_archived'), canCorrect: no('already_archived') }
      : { canArchive: { ok: true } as const, canCorrect: correctGate(ps, it) };
    return { id: it.id, type: it.type as StateItemView['type'], text: it.content ?? '', sourceIds, evidence, ...gate };
  };
  const no = (code: BlockCode) => ({ ok: false, code } as const);

  /** Corrigir cria um item NOVO feito por humano: o tipo tem de permitir criação humana e o esquema ter `supersedes`. */
  const correctGate = (ps: ProjectStore, it: CoreItem): { ok: true } | { ok: false; code: BlockCode } => {
    const def = Object.hasOwn(ps.schema.itemTypes, it.type) ? ps.schema.itemTypes[it.type] : undefined;
    if (def === undefined || def.body !== 'inline' || def.creation.human.length === 0) return no('core_refused');
    if (!Object.hasOwn(ps.schema.relationTypes, 'supersedes')) return no('core_refused');
    // A regra de promoção vale para humanos: um provisório sem evidência de fonte não vira compromisso por correção.
    if (def.provisionalStatus !== undefined && it.status === def.provisionalStatus && it.evidence.length === 0) return no('core_refused');
    return { ok: true };
  };

  /**
   * Vista de um estado do núcleo (atual ou reconstruído). `gone` = mudanças desfeitas ATÉ esse momento: os itens que elas
   * criaram não aparecem. `past` bloqueia as ações (`historical_view`). Só lê: nunca escreve.
   */
  const viewOf = async (ps: ProjectStore, state: CoreState, entries: readonly CoreEntry[], gone: ReadonlySet<string>, past: boolean) => {
    const items: StateItemView[] = [];
    const retired: RetiredItem[] = [];
    const neverWas = new Set<string>();
    for (const e of entries) if (gone.has(e.changeId)) for (const o of e.appliedOperations) if (o.op === 'create_item') neverWas.add(o.itemId);
    for (const it of state.items.values()) {
      if (!isViewItem(it)) continue;
      if (it.retired && neverWas.has(it.id)) continue;
      if (!it.retired) { items.push(await itemView(ps, it, past)); continue; }
      // Derivado: substituído = retirado + `supersedes` ATIVA a apontar para ele; senão, arquivado.
      const by = [...state.relations.values()].find((r) => !r.retired && r.type === 'supersedes' && r.to === it.id);
      const view = await itemView(ps, it, past);
      retired.push(by === undefined ? { item: view, reason: 'archived' } : { item: view, reason: 'superseded', supersededBy: by.from });
    }
    // `kind` é livre no contrato 0.3.0: os nomes vêm do schema do projeto.
    const relations = [...state.relations.values()]
      // Só arestas entre nós ATIVOS: um item retirado não é nó do grafo (a ligação `supersedes` aparece em `retired[].supersededBy`).
      .filter((r) => !r.retired && state.items.get(r.from)?.retired !== true && state.items.get(r.to)?.retired !== true)
      .map((r) => ({ id: r.id, kind: r.type, from: r.from, to: r.to }));
    return { items, relations, retired };
  };

  const undoneUpTo = (trail: readonly AuditEntry[]): Set<string> =>
    new Set(trail.filter((a) => a.action === 'undo').map((a) => a.targetId));

  /**
   * Estado DEPOIS da entrada `at` do log da API (0 = antes de tudo): o núcleo repetido até à maior versão que as
   * entradas 1..at registaram. Parte só do log (nunca do estado atual) e não escreve nada. `trail` e `all` são
   * instantâneos tirados antes; as entradas do núcleo nunca mudam, por isso o resultado é sempre coerente.
   */
  const viewAtSeq = async (ps: ProjectStore, trail: readonly AuditEntry[], all: readonly CoreEntry[], at: number) => {
    const upto = trail.slice(0, at);
    let version = 0;
    for (const a of upto) if (a.coreVersion !== undefined && a.coreVersion > version) version = a.coreVersion;
    const entries = all.slice(0, version);
    const state = reconstruct(entries, { verify: false });
    const v = await viewOf(ps, state, entries, undoneUpTo(upto), true);
    const last = upto[at - 1];
    return {
      ...v,
      headHash: version > 0 ? entries[version - 1]!.entryHash : null,
      asOf: { seq: at, hash: last === undefined ? null : last.hash, at: last === undefined ? null : last.at },
    };
  };

  const getState: Handler = async ({ req, ps }) => {
    if (req.query !== undefined && Object.hasOwn(req.query, 'at')) {
      const raw = req.query.at!;
      const q = /^\d{1,15}$/.test(raw) ? StateAtQuery.safeParse(req.query) : undefined;
      if (q === undefined || !q.success) throw fail('invalid_request', 'pedido inválido: at');
      const at = q.data.at;
      const trail = await ps.audit();
      if (at > trail.length) throw fail('not_found', 'momento não encontrado');
      const v = await viewAtSeq(ps, trail, await ps.entries(), at);
      return emitter.emit(StateView, { ...v, canUndo: false }, []);
    }
    const state = await ps.state();
    const entries = await ps.entries();
    const v = await viewOf(ps, state, entries, await undoneIds(ps), false);
    const headHash = entries.length > 0 ? entries[entries.length - 1]!.entryHash : null;
    const target = await undoTarget(ps);
    return emitter.emit(StateView, { ...v, headHash, canUndo: target?.ok === true }, []);
  };

  const getDiff: Handler = async ({ req, ps }) => {
    const q = req.query ?? {};
    const num = (k: string) => (Object.hasOwn(q, k) && /^\d{1,15}$/.test(q[k]!) ? q[k] : undefined);
    const parsed = num('from') !== undefined && num('to') !== undefined ? DiffQuery.safeParse(q) : undefined;
    if (parsed === undefined || !parsed.success) throw fail('invalid_request', 'pedido inválido: from e to');
    const { from, to } = parsed.data;
    if (from >= to) throw fail('invalid_request', 'pedido inválido: from tem de ser menor que to');
    const trail = await ps.audit();
    if (to > trail.length) throw fail('not_found', 'momento não encontrado');
    const all = await ps.entries();
    const a = await viewAtSeq(ps, trail, all, from);
    const b = await viewAtSeq(ps, trail, all, to);
    const ids = (xs: readonly { id: string }[]) => new Set(xs.map((x) => x.id));
    const inA = ids(a.items), inB = ids(b.items);
    const retiredB = new Map(b.retired.map((r) => [r.item.id, r]));
    const added = b.items.filter((i) => !inA.has(i.id));
    const removed = a.items.filter((i) => !inB.has(i.id)).map((item) => {
      const r = retiredB.get(item.id);
      // Fora do estado B e nem sequer em `retired`: a mudança que o criou foi desfeita.
      if (r === undefined) return { item, reason: 'undone' as const };
      return r.reason === 'superseded' && r.supersededBy !== undefined
        ? { item, reason: 'superseded' as const, supersededBy: r.supersededBy }
        : { item, reason: 'archived' as const };
    });
    const key = (r: { id: string; kind: string; from: string; to: string }) => `${r.id}|${r.kind}|${r.from}|${r.to}`;
    const relA = new Set(a.relations.map(key)), relB = new Set(b.relations.map(key));
    const body: StateDiff = {
      from, to,
      items: { added, removed },
      relations: { added: b.relations.filter((r) => !relA.has(key(r))), removed: a.relations.filter((r) => !relB.has(key(r))) },
      entries: trail.slice(from, to).map(toView),
    };
    return emitter.emit(ResponseSchemas.diff, body, []);
  };

  const RETIRE_REASON = 'Arquivado pela pessoa';
  const CORRECT_REASON = 'Corrigido pela pessoa: substituído por um item novo';

  /** Item visível (tipo do contrato, não relação) ou `not_found`; já retirado → `not_allowed/already_archived`. Dentro de `locked`. */
  const liveItem = async (ps: ProjectStore, id: string): Promise<{ state: CoreState; item: CoreItem }> => {
    const state = await ps.state();
    const item = Object.hasOwn(Object.fromEntries(state.items), id) ? state.items.get(id as never) : undefined;
    if (item === undefined || !isViewItem(item)) throw fail('not_found', 'item não encontrado');
    if (item.retired) throw fail('not_allowed', 'o item já está retirado', 'already_archived');
    return { state, item };
  };
  const activeRelationsOf = (state: CoreState, itemId: string) =>
    // `supersedes` que o item EMITE (substitui um antigo) fica: é o registo de que o antigo foi substituído.
    [...state.relations.values()].filter((r) => !r.retired && (r.from === itemId || r.to === itemId) && !(r.type === 'supersedes' && r.from === itemId));

  type HumanChange = { operations: Operation[]; rationale: string };
  /** Grava UMA mudança humana (uma entrada no núcleo) e regista a ação na auditoria. Só dentro de `locked`. */
  const applyHuman = async (ps: ProjectStore, state: CoreState, c: HumanChange, action: 'archive_item' | 'correct_item', targetId: string) => {
    const draft: ChangeDraft = {
      id: deps.ids.next() as ChangeId, projectId: ps.projectId, baseVersion: state.version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version },
      origin: { kind: 'human', actorId },
      rationale: c.rationale, operations: c.operations, createdAt: deps.clock.now(),
    };
    const out = await ps.submitHuman(draft);
    if (!out.ok) {
      if (out.code === 'conflict') throw fail('conflict', 'o projeto mudou; tente de novo');
      // O núcleo recusou por uma regra que o contrato não nomeia: nunca um erro 500 por isto.
      throw fail('not_allowed', 'ação não permitida', 'core_refused');
    }
    if (!out.applied) throw fail('internal', 'erro interno'); // mudança humana é aplicada na hora
    return ps.appendAudit({ action, targetId, coreVersion: out.version });
  };

  const readOptionalBody = (req: ApiRequest): unknown =>
    req.body === undefined && (req.rawBody === undefined || req.rawBody === '') ? {} : readBody(req);

  const archiveItem: Handler = async ({ req, params, ps }) => {
    parseBody<typeof ArchiveItemRequest._output>(ArchiveItemRequest, readOptionalBody(req));
    return locked(params.projectId!, async () => {
      const { state, item } = await liveItem(ps, params.itemId!);
      const rels = activeRelationsOf(state, item.id);
      const operations: Operation[] = [
        ...rels.map((r): Operation => ({ op: 'retire', target: { kind: 'relation', id: r.id }, retired: true, reason: RETIRE_REASON, evidence: [] })),
        { op: 'retire', target: { kind: 'item', id: item.id }, retired: true, reason: RETIRE_REASON, evidence: [] },
      ];
      const entry = await applyHuman(ps, state, { operations, rationale: RETIRE_REASON }, 'archive_item', item.id);
      return emitter.emit(ItemChangeResponse, {
        itemId: item.id, newItemId: null, retiredRelationIds: rels.map((r) => r.id), log: toView(entry),
      }, []);
    });
  };

  const correctItem: Handler = async ({ req, params, ps }) => {
    const body = parseBody<typeof CorrectItemRequest._output>(CorrectItemRequest, readBody(req));
    return locked(params.projectId!, async () => {
      const { state, item } = await liveItem(ps, params.itemId!);
      const text = normalizeText(body.text).trim();
      if (text === '') throw fail('invalid_request', 'pedido inválido: text: vazio');
      if (text === normalizeText(item.content ?? '').trim()) throw fail('not_allowed', 'o texto é igual ao atual', 'no_change');
      const gate = correctGate(ps, item);
      if (!gate.ok) throw fail('not_allowed', 'ação não permitida', gate.code);
      const def = ps.schema.itemTypes[item.type]!;
      const newId = deps.ids.next();
      const rels = activeRelationsOf(state, item.id);
      const operations: Operation[] = [
        {
          op: 'create_item', itemId: newId as never, type: item.type, status: def.creation.human[0]!, content: text,
          attributes: item.attributes,
          // A evidência original continua ligada. O veredito de suporte só existe em origem de agente: aqui fica ausente
          // (= `unchecked`); o texto novo não foi verificado contra a fonte e a vista nunca o apresenta como verificado.
          evidence: item.evidence.map(({ supportVerdict: _v, ...ev }) => ev),
        },
        { op: 'create_relation', relationId: deps.ids.next() as never, type: 'supersedes', from: newId as never, to: item.id, attributes: {}, evidence: [] },
        ...rels.map((r): Operation => ({ op: 'retire', target: { kind: 'relation', id: r.id }, retired: true, reason: CORRECT_REASON, evidence: [] })),
        { op: 'retire', target: { kind: 'item', id: item.id }, retired: true, reason: CORRECT_REASON, evidence: [] },
      ];
      const entry = await applyHuman(ps, state, { operations, rationale: CORRECT_REASON }, 'correct_item', item.id);
      return emitter.emit(ItemChangeResponse, {
        itemId: item.id, newItemId: newId, retiredRelationIds: rels.map((r) => r.id), log: toView(entry),
      }, []);
    });
  };

  const agentChange = async (ps: ProjectStore, id: string): Promise<Change | undefined> =>
    (await ps.changes()).find((c) => c.id === id && c.origin.kind === 'agent');

  /** Código do núcleo -> código do contrato. Nada aqui lança. */
  const refusal = (a: { ok: false; code: BlockCode }): HttpError =>
    a.code === 'stale' ? fail('stale', 'a proposta ficou desatualizada') : fail('not_allowed', 'ação não permitida', a.code);

  type Applied = { ok: true; entry: AuditEntry } | { ok: false; code: BlockCode };
  /** Aplica UMA decisão humana no núcleo e a regista na auditoria. Chamar só dentro de `locked`. */
  const applyReview = async (
    ps: ProjectStore, change: Change, how: 'accept' | 'reject' | { edit: string }, batch: boolean,
  ): Promise<Applied> => {
    const reviewer = { kind: 'human', id: actorId } as const;
    let input: ReviewInput;
    if (how === 'reject') input = { changeId: change.id, decision: 'reject', reviewer };
    else if (how === 'accept') input = { changeId: change.id, decision: 'accept', reviewer, batch };
    else {
      const ops = effectiveOperations(change, await ps.reviewEvents(change.id));
      const first = ops[0];
      if (first === undefined || first.op !== 'create_item') return { ok: false, code: 'core_refused' };
      const edited: Operation[] = [{ ...first, content: how.edit }, ...ops.slice(1)];
      input = { changeId: change.id, decision: 'accept_edited', reviewer, editedOperations: edited };
    }
    const out = await ps.review(input);
    if (!out.ok) {
      const code: BlockCode = out.code === 'stale' ? 'stale' : out.code === 'not_pending' ? 'already_decided' : 'core_refused';
      return { ok: false, code };
    }
    const action = how === 'reject' ? 'reject' : typeof how === 'object' ? 'accept_edited' : batch ? 'accept_batch' : 'accept';
    const entry = await ps.appendAudit({
      action, targetId: change.id, ...(out.applied ? { coreVersion: out.version } : {}),
    });
    return { ok: true, entry };
  };

  const decide: Handler = async ({ req, params, ps }) => {
    const body = parseBody<typeof DecisionRequest._output>(DecisionRequest, readBody(req));
    return locked(params.projectId!, async () => {
      const change = await agentChange(ps, params.proposalId!);
      if (change === undefined) throw fail('not_found', 'proposta não encontrada');
      const before = await loadProposalView(ps, change);
      const gate = body.kind === 'reject' ? before.canReject : before.canAccept;
      if (!gate.ok) throw refusal(gate);
      if (body.kind === 'edit') {
        const current = effectiveOperations(change, await ps.reviewEvents(change.id))[0];
        if (current?.op === 'create_item' && (current.content ?? '') === body.text) {
          throw fail('invalid_request', 'pedido inválido: o texto é igual ao original; aceite sem editar');
        }
      }
      const done = await applyReview(ps, change, body.kind === 'edit' ? { edit: body.text } : body.kind, false);
      if (!done.ok) throw refusal(done);
      const proposal = await loadProposalView(ps, change);
      return emitter.emit(ResponseSchemas.decision, { proposal, log: toView(done.entry) }, [proposal]);
    });
  };

  const batchAccept: Handler = async ({ req, params, ps }) => {
    const body = parseBody<typeof BatchAcceptRequest._output>(BatchAcceptRequest, readBody(req));
    const ids = [...new Set(body.ids)];
    return locked(params.projectId!, async () => {
      const accepted: string[] = [];
      const refused: { id: string; code: BlockCode }[] = [];
      const log: LogEntryView[] = [];
      const seen: Change[] = [];
      for (const id of ids) {
        const change = await agentChange(ps, id);
        // Id inexistente: recusa só esse id (`not_found`, contrato 0.4.0); o lote segue.
        if (change === undefined) { refused.push({ id, code: 'not_found' }); continue; }
        seen.push(change);
        const view = await loadProposalView(ps, change); // fresco: aceitar uma pode ter tornado outra obsoleta
        if (!view.canBatchAccept.ok) { refused.push({ id, code: view.canBatchAccept.code }); continue; }
        const done = await applyReview(ps, change, 'accept', true);
        if (!done.ok) { refused.push({ id, code: done.code }); continue; }
        accepted.push(id);
        log.push(toView(done.entry));
      }
      const proposals: ProposalView[] = [];
      const gone = await undoneIds(ps);
      for (const c of seen) proposals.push(await loadProposalView(ps, c, gone));
      return emitter.emit(ResponseSchemas.batchAccept, { accepted, refused, proposals, log }, proposals);
    });
  };

  const undo: Handler = async ({ params, ps }) => {
    return locked(params.projectId!, async () => {
      const target = await undoTarget(ps);
      if (target === undefined) throw fail('not_allowed', 'nada a desfazer');
      if (!target.ok) throw fail('conflict', 'a decisão mais recente já foi seguida de mudanças nos mesmos itens');
      const out = await ps.undo(target.entry.version, actorId);
      if (!out.ok) {
        if (out.code === 'undo_conflict' || out.code === 'conflict') throw fail('conflict', 'não foi possível desfazer: o projeto mudou');
        throw fail('internal', 'erro interno');
      }
      if (!out.applied) throw fail('internal', 'erro interno');
      const entry = await ps.appendAudit({ action: 'undo', targetId: target.entry.changeId, coreVersion: out.version });
      const change = await agentChange(ps, target.entry.changeId);
      const proposal = change === undefined ? null : await loadProposalView(ps, change);
      return emitter.emit(ResponseSchemas.undo, { proposal, log: toView(entry) }, proposal === null ? [] : [proposal]);
    });
  };

  const getLog: Handler = async ({ ps }) => {
    const trail = await ps.audit();
    const view: LogEntryView[] = trail.map(toView);
    return emitter.emit(ResponseSchemas.log, view, []);
  };

  /** Uma entrada por rota do contrato. O tipo `Record<keyof Routes, ...>` faz o compilador exigir todas, e só elas. */
  const handlers: Record<keyof typeof Routes, Handler> = {
    captureSource, listSources, getSource, startExtraction, listProposals, getState, diffState: getDiff, getLog,
    decide, batchAccept, undo, archiveItem, correctItem,
  };

  const allowedOrigin = (req: ApiRequest): string | undefined => {
    const origin = req.headers?.origin;
    if (origin === undefined || deps.corsOrigins === undefined) return undefined;
    return deps.corsOrigins.includes(origin) ? origin : undefined;
  };
  const withCors = (req: ApiRequest, res: ApiResponse): ApiResponse => {
    const origin = allowedOrigin(req);
    if (origin !== undefined) res.headers = { ...res.headers, 'access-control-allow-origin': origin, vary: 'Origin' };
    return res;
  };

  return {
    async handle(req) {
      const done = (res: ApiResponse, route?: string, code?: string): ApiResponse => {
        log({ level: 'info', event: 'request', route: route ?? 'unknown', status: res.status, ...(code ? { code } : {}) });
        return withCors(req, res);
      };
      try {
        if (req.method === 'OPTIONS') {
          const origin = allowedOrigin(req);
          if (origin === undefined) throw fail('not_found', 'rota não encontrada');
          return done({
            status: 204,
            headers: {
              'access-control-allow-origin': origin, vary: 'Origin',
              'access-control-allow-methods': 'GET, POST, OPTIONS',
              'access-control-allow-headers': 'content-type',
            },
            body: null,
          }, 'preflight');
        }
        const hit = matchRoute(ROUTES, req.method, req.path);
        if (hit === undefined) throw fail('not_found', 'rota não encontrada');
        const ps = await deps.store.project(hit.params.projectId!);
        if (ps === undefined) throw fail('not_found', 'projeto não encontrado');
        const res = await handlers[hit.route.key]({ req, params: hit.params, ps });
        return done(res, hit.route.key);
      } catch (e) {
        if (e instanceof HttpError) return done(emitter.error(e), undefined, e.code);
        if (e instanceof ResponseInvalid) return done(emitter.error(fail('internal', 'erro interno')), undefined, 'internal');
        // Qualquer outra coisa: erro interno SEM pilha e sem mensagem original (pode conter texto de fonte).
        log({ level: 'error', event: 'unhandled', detail: e instanceof Error ? e.name : 'unknown' });
        return done(emitter.error(fail('internal', 'erro interno')), undefined, 'internal');
      }
    },
  };
}

function readBody(req: ApiRequest): unknown {
  if (req.body !== undefined) return req.body;
  if (req.rawBody === undefined || req.rawBody === '') throw fail('invalid_request', 'pedido inválido: corpo ausente');
  try {
    return JSON.parse(req.rawBody) as unknown;
  } catch {
    throw fail('invalid_request', 'pedido inválido: JSON malformado');
  }
}

/** Ações que, quando aplicadas no núcleo, mudam o estado aceite. Capturar, propor e rejeitar nunca mudam. */
const STATE_CHANGING = new Set<string>(['accept', 'accept_batch', 'accept_edited', 'undo', 'archive_item', 'correct_item']);

const toView = (e: AuditEntry): LogEntryView => ({
  seq: e.seq, action: e.action, targetId: e.targetId, prevHash: e.prevHash, hash: e.hash, at: e.at,
  changesState: STATE_CHANGING.has(e.action) && e.coreVersion !== undefined,
});


