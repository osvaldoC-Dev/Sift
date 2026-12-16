# Changelog do @sift/contract
## 0.7.0 (compatível com 0.6.0) — voltar no tempo, só leitura
- `GET .../state?at=N` (`StateAtQuery`): o estado DEPOIS da entrada N do log (`at=0` = antes de tudo). `StateView.asOf {seq, hash, at}` só aparece em estado passado; aí `canUndo=false` e todo `can*` vem bloqueado com `BlockCode` `historical_view`. `at` > cabeça do log → 404 `not_found`; `at` inválido → 400 `invalid_request`.
- `GET .../diff?from=A&to=B` (`DiffQuery`, A < B; `ResponseSchemas.diff` = `StateDiff`): itens e relações que entraram/saíram (`removed.reason`: archived | superseded | undone) e as entradas do log em (A, B]. A = B ou A > B → 400.
- `LogEntry.changesState` (opcional; a API devolve-o sempre): a entrada mudou o estado aceite?
- Nada disto escreve: nenhuma rota nova altera o log.
## 0.6.0 (compatível com 0.5.0: campos opcionais, rotas e códigos novos) — arquivar e corrigir
- Rotas `archiveItem` (`POST .../items/:itemId/archive`, corpo `{}`) e `correctItem` (`POST .../items/:itemId/correction`, corpo `{text}`); resposta `ItemChangeResponse` (`ResponseSchemas.itemChange`): `itemId`, `newItemId|null`, `retiredRelationIds`, `log`.
- Erros: 404 `not_found` (item inexistente); 409 `not_allowed` com `block` = `already_archived` | `no_change` (+ os existentes); 400 `invalid_request` (texto vazio/longo). Item inexistente nunca é «já arquivado».
- `StateItem.canArchive/canCorrect` (opcionais no esquema; a API devolve-os sempre). `StateView.retired` opcional (`RetiredItem`: arquivados/substituídos, com `supersededBy`). «Arquivado/substituído» são derivados, sem estado novo.
- `LogEntry.action`: `archive_item`, `correct_item` (UMA entrada por ação).
- `BlockCode`: `already_archived`, `no_change`. `package.json` alinhado com `CONTRACT_VERSION` (estava 0.2.1).
- Não inclui: `supersede` proposto pela extração (vem com research@2), ramos, itens derivados.
## 0.5.0 (compatível com 0.4.0: só campos opcionais e uma rota nova)
- Nova rota `listSources` (`GET /projects/:projectId/sources`) com `ResponseSchemas.sources` = `SourceSummary[]` (sem texto).
- `SourceView` e `SourceSummary`: `version` (inteiro ≥ 1) e `previousSourceId` opcionais.
- `CaptureSourceRequest.previousSourceId` opcional: captura como versão nova de uma fonte; a anterior fica intacta.
- `ApiError.code`: novo `not_latest_version` (só a versão mais recente da cadeia pode ter versão nova).
- Não inclui ainda editar/arquivar/substituir itens aceites nem relações tipadas: vêm no 0.6.0, depois de o Claude 2 responder às perguntas da rodada 5.
## 0.4.0
- ProposalStatus: `undone` (aceite e depois desfeita). BlockCode: `not_found` (id de lote inexistente).
- ExtractionError.code: `schema_unsupported`, `cost_cap_exceeded`, `aborted`.
- ExtractionResponse (ok): `verifierDegraded`, `uncheckedCount`.

## 0.3.0 (alterações de forma; pré-1.0)
- BlockCode: `needs_individual_review`, `core_refused` (lote recusado pela estrutura do núcleo; a API nunca lança por isto).
- CaptureSourceRequest: `originRunId` (obrigatório se originType=ai, proibido se human).
- StateItem: `evidence[]` (sourceId, quote, start, end). StateRelation.kind passa a string livre (vem do schema do projeto). StateView: `canUndo`.
- BatchAcceptResponse: `proposals` (propostas atualizadas).
- ResponseSchemas: `getSource`, `proposals`.
- Quote.start/end: pontos de código Unicode sobre o texto NORMALIZADO (NFC) devolvido em SourceView.text.
- Fixtures: `provisional` coerente; propostas de lote são perguntas (research@1: só impacto baixo vai a lote).
- devDependency vitest `^3.2.0`.

## 0.2.1 (7/11/2026)
- `zod` alinhado com o repo: `^3.25.0` (o repo resolve 3.25.76). Sem alterações de código.
## 0.2.0 (7/11/2026)
- Novo: `checkProposalInvariants`, `fixtures.ts` (exemplos de referência), `ResponseSchemas`, `CONTRACT_VERSION`. 43 testes, mutações das invariantes apanhadas.
## 0.1.1
- `ProposalView.verifierFailed` (obrigatório).
## 0.1.0
- Primeira versão.
Política: 0.x pode mudar com CHANGELOG. 1.0.0 quando API e interface o tiverem integrado uma vez. Depois: campo opcional novo = minor; quebra = major com OK do Osvaldo.
