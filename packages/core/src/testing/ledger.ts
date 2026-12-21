import type { ContentReader } from '../ports';
import { reconstruct } from '../reconstruct';
import { GENESIS_HASH } from '../log';
import { deriveStatus } from '../review';
import { emptyState } from '../state';
import type { SourceKinds } from '../source';
import {
  LedgerEngine, type CreatedProposal, type LedgerDeps, type LedgerStorage, type LedgerTx, type Outcome, type ReviewInput,
} from '../engine';
import type {
  Change, ChangeDraft, ChangeId, ChangeStatus, LogEntry, ReviewEvent, State, UserId, Version,
} from '../types';
import { InMemoryContents } from './contents';

// As regras vivem em `../engine` (uma só cópia). Reexportado aqui para quem importa de `@sift/core/testing`.
export type { Outcome, ReviewInput, LedgerDeps } from '../engine';

/**
 * Livro-razão em memória: o motor (`LedgerEngine`) sobre armazenamento em memória. Serve para testar as
 * invariantes do core sem banco e é a referência de comportamento que o Postgres tem de igualar.
 * A interface pública não mudou: `log`, `changes`, `reviews`, `state`, `statusOf`/`stateAt` síncronos.
 */
export class InMemoryLedger implements ContentReader, LedgerStorage {
  readonly deps: LedgerDeps;
  readonly kinds: SourceKinds;
  readonly contents = new InMemoryContents();
  readonly log: LogEntry[] = [];
  readonly changes = new Map<ChangeId, Change>();
  readonly reviews: ReviewEvent[] = [];
  state: State = emptyState();
  private readonly idem = new Map<string, Outcome>();
  private readonly proposeIdem = new Map<string, CreatedProposal>();
  private readonly engine: LedgerEngine;

  constructor(deps: LedgerDeps) {
    this.deps = deps;
    this.engine = new LedgerEngine(deps, this, this.contents);
    this.kinds = this.engine.kinds;
  }

  get(hash: string): Promise<string | undefined> {
    return this.contents.get(hash);
  }
  nextId<T extends string>(): T {
    return this.engine.nextId<T>();
  }
  get head(): Version {
    return this.state.version;
  }
  statusOf(changeId: ChangeId): ChangeStatus {
    return deriveStatus(this.reviews.filter((r) => r.changeId === changeId));
  }
  stateAt(version: Version): State {
    return reconstruct(this.log.slice(0, version));
  }

  propose(draft: ChangeDraft): Promise<Outcome> {
    return this.engine.propose(draft);
  }
  review(input: ReviewInput): Promise<Outcome> {
    return this.engine.review(input);
  }
  submitHuman(draft: ChangeDraft): Promise<Outcome> {
    return this.engine.submitHuman(draft);
  }
  undo(version: Version, actor: UserId): Promise<Outcome> {
    return this.engine.undo(version, actor);
  }

  /** Porta de armazenamento: em memória não há rollback; o motor só escreve depois de validar tudo. */
  transaction<T>(fn: (tx: LedgerTx) => Promise<T>): Promise<T> {
    return fn(this.tx);
  }

  private readonly tx: LedgerTx = {
    state: async () => this.state,
    stateAt: async (version) => this.stateAt(version),
    entry: async (version) => this.log[version - 1],
    lastHash: async () => (this.log.length > 0 ? this.log[this.log.length - 1]!.entryHash : GENESIS_HASH),
    appendEntry: async (entry, state) => {
      this.log.push(entry);
      this.state = state;
    },
    getChange: async (id) => this.changes.get(id),
    putChange: async (change) => {
      if (!this.changes.has(change.id)) this.changes.set(change.id, change);
    },
    openChanges: async () =>
      [...this.changes.values()].filter((c) => {
        const st = this.statusOf(c.id);
        return st === 'proposed' || st === 'deferred';
      }),
    reviewsOf: async (id) => this.reviews.filter((r) => r.changeId === id),
    appendReview: async (event) => {
      this.reviews.push(event);
    },
    getProposeIdem: async (key) => this.proposeIdem.get(key),
    putProposeIdem: async (key, created) => {
      this.proposeIdem.set(key, created);
    },
    getHumanIdem: async (key) => this.idem.get(key),
    putHumanIdem: async (key, outcome) => {
      this.idem.set(key, outcome);
    },
  };
}
