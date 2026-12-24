import type { BlockCode, ItemType, LogEntry, ProposalView, Support } from "@sift/contract";

export const TYPE_LABEL: Record<ItemType, string> = {
  claim: "Afirmação",
  assumption: "Premissa",
  question: "Pergunta",
  decision: "Decisão",
  relation: "Relação",
};

export const SUPPORT_LABEL: Record<Support, string> = {
  full: "total",
  partial: "parcial",
  none: "nenhum",
  unchecked: "não verificado",
};

/** O servidor devolve um código; é aqui que se traduz para texto. Um `Record<BlockCode, …>` obriga a cobrir TODOS. */
export const BLOCK_TEXT: Record<BlockCode, string> = {
  already_decided: "Já foi decidida.",
  citation_not_found: "A citação não existe na fonte. Só pode ser rejeitada.",
  citation_ambiguous: "Citação ambígua: só se aceita uma a uma.",
  support_not_full: "O suporte não é total: só se aceita uma a uma.",
  support_none: "O modelo avalia que o trecho não sustenta a afirmação. Não pode ser aceite.",
  decision_individual_only: "Decisões só se aceitam uma a uma.",
  relation_touches_adopted: "Relações que tocam em itens já adotados só se aceitam uma a uma.",
  stale: "Desatualizada: o estado mudou desde que foi proposta. Tem de ser revista antes de aceitar.",
  needs_individual_review: "Esta proposta só se aceita individualmente, depois de a rever.",
  not_found: "Esta proposta já não existe.",
  core_refused: "O núcleo do Sift recusou esta ação.",
  already_archived: "Este item já está arquivado.",
  no_change: "O texto é igual ao atual.",
  historical_view: "Estás a ver o passado: só leitura.",
};

/** Nunca parte o ecrã: um código que o contrato venha a acrescentar aparece à vista em vez de falhar. */
export function blockText(code: string): string {
  return (BLOCK_TEXT as Record<string, string>)[code] ?? `Ação não permitida (${code}).`;
}

export const ACTION_LABEL: Record<LogEntry["action"], string> = {
  accept: "aceitou",
  accept_batch: "aceitou em lote",
  accept_edited: "editou e aceitou",
  reject: "rejeitou",
  undo: "desfez",
  capture_source: "guardou a fonte",
  propose: "recebeu proposta",
  archive_item: "arquivou um item",
  correct_item: "corrigiu um item",
};

export const STATUS_LABEL: Record<ProposalView["status"], string> = {
  pending: "por rever",
  accepted: "aceite",
  rejected: "rejeitada",
  undone: "desfeita",
};

/** Mensagens das falhas tipadas de extração: o servidor diz o código, aqui diz-se o que fazer. */
export const EXTRACTION_HINT: Record<string, string> = {
  provider_failure: "O modelo não respondeu como devia.",
  schema_invalid: "O modelo respondeu num formato que o Sift não aceita.",
  source_too_large: "A fonte é demasiado grande para uma só extração.",
  schema_unsupported: "O projeto não suporta algum dos tipos que o Sift extrai.",
  cost_cap_exceeded: "O teto de custo do servidor foi atingido. Nada foi guardado.",
  aborted: "A extração foi cancelada. Nada foi guardado.",
};
