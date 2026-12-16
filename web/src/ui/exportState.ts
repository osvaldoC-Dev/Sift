import { CONTRACT_VERSION, type LogEntry, type ProposalView, type SourceView, type StateView } from "@sift/contract";

export interface ExportInput {
  project: string;
  state: StateView | null;
  log: LogEntry[];
  proposals: ProposalView[];
  sources: SourceView[];
  now: string; // ISO; quem chama decide (mantém esta função pura)
}

/**
 * Tudo o que o servidor devolveu, tal como veio: estado, histórico em cadeia, propostas e os textos das páginas.
 * Não recalcula nada (nem hashes, nem verificações): quem recebe o ficheiro pode confirmar a cadeia por si.
 */
export function buildExport(i: ExportInput) {
  return {
    format: "sift-export" as const,
    contractVersion: CONTRACT_VERSION,
    exportedAt: i.now,
    project: i.project,
    state: i.state,
    log: i.log,
    proposals: i.proposals,
    sources: i.sources.map((s) => ({ id: s.id, name: s.name, contentHash: s.contentHash, text: s.text })),
  };
}

export function download(filename: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
