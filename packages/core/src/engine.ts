import { applyOperations } from './apply';
import { compensate } from './compensate';
import type { Clock, ContentReader, IdGenerator } from './ports';
import { verifyEvidence, type FidelityFailure } from './evidence';
import { sealEntry } from './log';
import { checkDecision, deriveStatus, reconcileEditedOperations, type DecisionIssue } from './review';
import type { ProjectSchema } from './schema';
import { staleReasons, touchedTargets, targetKey, type StaleReason } from './stale';
import { DEFAULT_SOURCE_KINDS, type SourceKinds } from './source';
import type { State } from './types';
import { analyzeChange, prepareChange, type Analysis, type Issue } from './validate';
import type {
  Change, ChangeDraft, ChangeId, ChangeStatus, Decision, LogEntry, Operation, ProjectId,
  ReviewEvent, Reviewer, Target, UserId, Version,
} from './types';

export type Outcome =
  | { ok: true; applied: true; version: Version; entry: LogEntry }
  | { ok: true; applied: false; status: ChangeStatus; change?: Change }
  | {
      ok: false;
      code:
        | 'unknown_change' | 'not_pending' | 'stale' | 'conflict' | 'invalid'
        | 'decision_not_allowed' | 'fidelity' | 'undo_conflict' | 'wrong_origin';
      issues?: Issue[];
      decisionIssues?: DecisionIssue[];
      reasons?: StaleReason[];
      failures?: FidelityFailure[];
      conflicts?: Target[];
    };

export interface ReviewInput {
  changeId: ChangeId;
  decision: Decision;
  reviewer: Reviewer;
  batch?: boolean;
  editedOperations?: Operation[];
  reason?: string;
  reasonCode?: string;
}

export interface LedgerDeps {
  schema: ProjectSchema;
  projectId: ProjectId;
  clock: Clock;
  ids: IdGenerator;
  /** Tipos de fonte aceitos. Padrão: só texto. */
  kinds?: SourceKinds;
}

/**
 * Porta de armazenamento do motor. TypeScript puro: o core não sabe se atrás há memória ou banco.
 *
 * Contrato (vale para QUALQUER implementação; a bateria de conformidade o verifica):
 *  - `transaction(fn)`: tudo o que `fn` escreve fica visível junto (commit) ou nada fica (se `fn` lançar).
 *    Implementações com banco serializam transações do mesmo projeto.
 *  - Só acrescenta: o log, os eventos de revisão e as propostas nunca mudam depois de gravados.
 *  - `openChanges` devolve, em ordem de inserção, as propostas cujo status derivado é `proposed` ou `deferred`.
 */
export interface LedgerTx {
  /** Projeção atual (a da última versão do log). */
  state(): Promise<State>;
  /** Estado na versão `version` (0 = vazio). */
  stateAt(version: Version): Promise<State>;
  entry(version: Version): Promise<LogEntry | undefined>;
  /** `entryHash` da última entrada, ou `GENESIS_HASH` se o log está vazio. */
  lastHash(): Promise<string>;
  /** Acrescenta a entrada selada e a projeção resultante (a versão da entrada é a anterior + 1). */
  appendEntry(entry: LogEntry, state: State): Promise<void>;
  getChange(id: ChangeId): Promise<Change | undefined>;
  /** Grava a proposta se ainda não existe (nunca altera uma existente). */
  putChange(change: Change): Promise<void>;
  openChanges(): Promise<Change[]>;
  reviewsOf(id: ChangeId): Promise<ReviewEvent[]>;
  appendReview(event: ReviewEvent): Promise<void>;
  getProposeIdem(key: string): Promise<CreatedProposal | undefined>;
  putProposeIdem(key: string, created: CreatedProposal): Promise<void>;
  getHumanIdem(key: string): Promise<Outcome | undefined>;
  putHumanIdem(key: string, outcome: Outcome): Promise<void>;
}

export interface LedgerStorage {
  transaction<T>(fn: (tx: LedgerTx) => Promise<T>): Promise<T>;
}

export type CreatedProposal = { ok: true; applied: false; status: ChangeStatus; change: Change };

/**
 * Motor do livro-razão: as regras de propor, revisar, submeter mudança humana e desfazer, escritas UMA vez.
 * Cada operação pública é uma transação da porta de armazenamento. Não sabe de banco, relógio real nem rede.
 */
export class LedgerEngine {
  readonly kinds: SourceKinds;

  constructor(
    readonly deps: LedgerDeps,
    private readonly storage: LedgerStorage,
    private readonly contents: ContentReader,
  ) {
    this.kinds = deps.kinds ?? DEFAULT_SOURCE_KINDS;
  }

  nextId<T extends string>(): T {
    return this.deps.ids.next() as T;
  }

  private async statusIn(tx: LedgerTx, changeId: ChangeId): Promise<ChangeStatus> {
    return deriveStatus(await tx.reviewsOf(changeId));
  }
  private async pushEvent(tx: LedgerTx, e: Omit<ReviewEvent, 'id' | 'at'>): Promise<void> {
    await tx.appendReview({ ...e, id: this.deps.ids.next(), at: this.deps.clock.now() });
  }
  private markStale(tx: LedgerTx, changeId: ChangeId): Promise<void> {
    return this.pushEvent(tx, { changeId, decision: 'stale', reviewer: { kind: 'system' } });
  }

  /** Status derivado dos eventos de revisão (leitura; abre a sua própria transação). */
  statusOf(changeId: ChangeId): Promise<ChangeStatus> {
    return this.storage.transaction((tx) => this.statusIn(tx, changeId));
  }

  /** Proposta de agente: validada contra o snapshot da versão-base e com evidência verificada. */
  propose(draft: ChangeDraft): Promise<Outcome> {
    return this.storage.transaction((tx) => this.proposeIn(tx, draft));
  }
  review(input: ReviewInput): Promise<Outcome> {
    return this.storage.transaction((tx) => this.reviewIn(tx, input));
  }
  /** Mudança humana: mesmo caminho de escrita; aceita na hora, com conflito otimista (D3). */
  submitHuman(draft: ChangeDraft): Promise<Outcome> {
    return this.storage.transaction((tx) => this.submitHumanIn(tx, draft));
  }
  undo(version: Version, actor: UserId): Promise<Outcome> {
    return this.storage.transaction((tx) => this.undoIn(tx, version, actor));
  }

  private async proposeIn(tx: LedgerTx, draft: ChangeDraft): Promise<Outcome> {
    if (draft.origin.kind !== 'agent') return { ok: false, code: 'wrong_origin' };
    // Idempotência: a MESMA chave (ex.: `runId:sourceId:ref`) devolve a proposta já criada, nunca uma segunda.
    // Só proposta criada entra aqui: o que foi recusado não criou nada, então repetir não duplica.
    if (draft.idempotencyKey !== undefined) {
      const prev = await tx.getProposeIdem(draft.idempotencyKey);
      if (prev !== undefined) return { ...prev, status: await this.statusIn(tx, prev.change.id) };
    }
    const current = await tx.state();
    if (!Number.isInteger(draft.baseVersion) || draft.baseVersion < 0 || draft.baseVersion > current.version) {
      return { ok: false, code: 'invalid', issues: [{ code: 'base_version_invalid', message: 'baseVersion inválida' }] };
    }
    const base = await tx.stateAt(draft.baseVersion);
    const prep = prepareChange(this.deps.schema, base, draft, this.kinds);
    if (prep.issues.length > 0) return { ok: false, code: 'invalid', issues: prep.issues };
    const failures = await verifyEvidence(prep.change.operations, this.contents, undefined, this.kinds);
    if (failures.length > 0) return { ok: false, code: 'fidelity', failures };
    await tx.putChange(prep.change);
    if (staleReasons(prep.change, current).length > 0) await this.markStale(tx, prep.change.id);
    const created = {
      ok: true as const, applied: false as const, status: await this.statusIn(tx, prep.change.id), change: prep.change,
    };
    if (draft.idempotencyKey !== undefined) await tx.putProposeIdem(draft.idempotencyKey, created);
    return created;
  }

  private async reviewIn(tx: LedgerTx, input: ReviewInput): Promise<Outcome> {
    const change = await tx.getChange(input.changeId);
    if (!change) return { ok: false, code: 'unknown_change' };
    const status = await this.statusIn(tx, change.id);
    if (status === 'stale' && input.decision !== 'reject') {
      return { ok: false, code: 'stale', reasons: staleReasons(change, await tx.state()) };
    }
    if (status !== 'proposed' && status !== 'deferred' && status !== 'stale') {
      return { ok: false, code: 'not_pending' };
    }
    if (input.reviewer.kind !== 'human') {
      return {
        ok: false, code: 'decision_not_allowed',
        decisionIssues: [{ code: 'reviewer_must_be_human', message: 'a decisão exige revisor humano' }],
      };
    }
    if (input.decision === 'reject' || input.decision === 'defer') {
      await this.pushEvent(tx, {
        changeId: change.id, decision: input.decision, reviewer: input.reviewer,
        reason: input.reason, reasonCode: input.reasonCode,
      });
      return { ok: true, applied: false, status: await this.statusIn(tx, change.id) };
    }
    const edited = input.decision === 'accept_edited';
    if (edited !== (input.editedOperations !== undefined)) {
      return {
        ok: false, code: 'decision_not_allowed',
        decisionIssues: [{
          code: edited ? 'edited_operations_required' : 'unexpected_edited_operations',
          message: 'operações editadas inconsistentes com a decisão',
        }],
      };
    }
    const ops = edited
      ? reconcileEditedOperations(change.origin, change.operations, input.editedOperations!)
      : change.operations;
    return this.applyAccepted(tx, change, ops, input.decision, input.reviewer, input.batch ?? false, edited);
  }

  private async submitHumanIn(tx: LedgerTx, draft: ChangeDraft): Promise<Outcome> {
    if (draft.origin.kind !== 'human') return { ok: false, code: 'wrong_origin' };
    if (draft.idempotencyKey !== undefined) {
      const prev = await tx.getHumanIdem(draft.idempotencyKey);
      if (prev) return prev;
    }
    const current = await tx.state();
    const prep = prepareChange(this.deps.schema, current, draft, this.kinds);
    let outcome: Outcome;
    const stale = staleReasons(prep.change, current);
    if (stale.length > 0) {
      outcome = { ok: false, code: 'conflict', reasons: stale };
    } else if (prep.issues.length > 0) {
      outcome = { ok: false, code: 'invalid', issues: prep.issues };
    } else {
      const failures = await verifyEvidence(prep.change.operations, this.contents, undefined, this.kinds);
      if (failures.length > 0) {
        outcome = { ok: false, code: 'fidelity', failures };
      } else {
        const reviewer: Reviewer = { kind: 'human', id: draft.origin.actorId };
        outcome = await this.commit(tx, prep.change, prep.analysis, prep.change.operations, 'accept', reviewer, false);
      }
    }
    if (draft.idempotencyKey !== undefined) await tx.putHumanIdem(draft.idempotencyKey, outcome);
    return outcome;
  }

  private async undoIn(tx: LedgerTx, version: Version, actor: UserId): Promise<Outcome> {
    const entry = await tx.entry(version);
    if (!entry) return { ok: false, code: 'unknown_change' };
    const res = compensate(entry, await tx.state(), {
      changeId: this.nextId<ChangeId>(),
      projectId: this.deps.projectId,
      schemaRef: { key: this.deps.schema.key, version: this.deps.schema.version },
      actor,
      now: this.deps.clock.now(),
    });
    if (!res.ok) return { ok: false, code: 'undo_conflict', conflicts: res.conflicts };
    return this.submitHumanIn(tx, res.draft);
  }

  private async applyAccepted(
    tx: LedgerTx, change: Change, ops: Operation[], decision: Decision, reviewer: Reviewer, batch: boolean, edited: boolean,
  ): Promise<Outcome> {
    const effective: Change = { ...change, operations: ops };
    const current = await tx.state();
    const stale = staleReasons(effective, current);
    if (stale.length > 0) {
      if ((await this.statusIn(tx, change.id)) !== 'stale') await this.markStale(tx, change.id);
      return { ok: false, code: 'stale', reasons: stale };
    }
    const analysis: Analysis = analyzeChange(this.deps.schema, current, effective);
    if (analysis.issues.length > 0) return { ok: false, code: 'invalid', issues: analysis.issues };
    const di = checkDecision(this.deps.schema, {
      decision, reviewer, batch, edited, change, analysis, effectiveOperations: ops, state: current,
    });
    if (di.length > 0) return { ok: false, code: 'decision_not_allowed', decisionIssues: di };
    if (edited) {
      const failures = await verifyEvidence(ops, this.contents, undefined, this.kinds);
      if (failures.length > 0) return { ok: false, code: 'fidelity', failures };
    }
    return this.commit(tx, change, analysis, ops, decision, reviewer, batch);
  }

  /** O equivalente da transação "aceitar": versão nova + review + log + projeção + invalidação. */
  private async commit(
    tx: LedgerTx, change: Change, analysis: Analysis, ops: Operation[], decision: Decision, reviewer: Reviewer, batch: boolean,
  ): Promise<Outcome> {
    const current = await tx.state();
    const version = current.version + 1;
    const { state, touched } = applyOperations(current, ops, {
      version, changeId: change.id, origin: change.origin,
    });
    const prevHash = await tx.lastHash();
    const entry = sealEntry(prevHash, {
      projectId: this.deps.projectId,
      version,
      changeId: change.id,
      origin: change.origin,
      appliedOperations: ops,
      schemaRef: change.schemaRef,
      appliedBy: reviewer,
      appliedAt: this.deps.clock.now(),
      baseVersion: change.baseVersion,
      decision,
      appliedBasisKind: analysis.basisKind,
    });
    await tx.appendEntry(entry, state);
    await tx.putChange(change);
    await this.pushEvent(tx, {
      changeId: change.id, decision, reviewer, appliedVersion: version, batch,
      editedOperations: decision === 'accept_edited' ? ops : undefined,
    });
    // Invalidação na escrita: pendentes cujos alvos foram tocados viram stale (origem sistema).
    const touchedKeys = new Set(touched.map(targetKey));
    for (const other of await tx.openChanges()) {
      if (other.id === change.id) continue;
      if (touchedTargets(other.operations).some((t) => touchedKeys.has(targetKey(t)))) await this.markStale(tx, other.id);
    }
    return { ok: true, applied: true, version, entry };
  }
}
