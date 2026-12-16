# Invariantes (Marco 1 e ajustes do 3.0)

1. **Todo write é um change**, inclusive os humanos. Há um único caminho de escrita.
2. **O log de changes aplicados é imutável** (append-only, com cadeia de hashes). O estado atual é derivado dele.
   `reconstruct(log)` não consulta o schema nem relógio nem aleatoriedade.
3. **Propostas e revisões são registros separados do log.** A proposta (`Change`) é imutável; o status
   (`proposed`, `deferred`, `stale`, `accepted*`, `rejected`) é derivado dos eventos de revisão.
4. **Proveniência obrigatória**: origem (humano, ou agente com a proveniência completa do item 11), change que
   introduziu, versão-base, evidência.
5. **Evidência verificada mecanicamente** (`verifyEvidence`): o trecho existe exatamente na versão imutável da
   fonte. Isso prova existência, não que o trecho sustenta a afirmação.
6. **Impacto alto, transição explícita e toda decisão exigem revisor humano.** Nada é autoaplicado.
7. **O `core` não conhece domínio.** Tipos, relações, status e regras vêm do Project Schema (dado).
8. **A edição de texto do usuário vira change em momentos de commit** (pausa na digitação ou ação de salvar),
   **nunca por tecla**. É responsabilidade da camada de entrada (`web`/`api`) agrupar a digitação; o `core`
   recebe um change já consolidado, com `before` e `patch` do texto.
9. **Desfazer é um novo change compensatório.** O histórico nunca é reescrito. Se uma versão posterior tocou os
   mesmos alvos, o desfazer devolve `undo_conflict`.
10. **Derivados não são definidos por quem propõe**: `impact` e `basisKind` são calculados pelo `core` e
    conferidos (`derived_mismatch`).
11. **A origem de agente carrega a proveniência completa da execução**: `runId`, `model`, `promptVersion` e
    `params`. `runId`, `model` ou `promptVersion` vazios são recusados (`agent_provenance_incomplete`). A origem
    entra na forma canônica e, portanto, no hash do log: mudar a versão do prompt muda o hash. O **relatório da
    execução** (itens descartados, cobertura) vive no pacote `ai`, ligado à execução pelo `runId`, e **não entra
    no log nem no estado**.
12. **Cada evidência de uma operação de agente tem um `supportVerdict`** (`full`, `partial`, `none`,
    `unchecked`): diz se o trecho citado *sustenta* a afirmação (existir é outra coisa, ver item 5). Ausente
    vale `unchecked`. `none` é **recusado na validação** (`support_none`): a proposta nem chega ao livro.
    Origem humana **não usa** o campo: evidência humana com veredito é recusada (`support_verdict_on_human`).
13. **Suporte não confirmado exige revisão individual.** Um change de agente com qualquer evidência `partial`,
    `unchecked` ou sem veredito **nunca** entra em `accept_provisional` nem em lote (`support_not_full`).
    `accept` e `accept_edited` individuais continuam permitidos: é onde o humano julga o trecho com calma.
    Sem nenhuma evidência no change, a regra não se aplica (o que valia antes continua valendo).
14. **Fronteiras entre pacotes.** `core` não importa nenhum pacote do workspace (nunca `@sift/ai`). `ai` importa
    só `@sift/core` e `@sift/schemas`; em `ai/src` (fora de um futuro `adapters/`) não há rede, sistema de
    arquivos nem relógio. Um teste de arquitetura impõe tudo isso.

15. **O veredito de suporte não sobrevive a uma edição humana.** Em `accept_edited` de change de agente, as
    operações efetivas passam por `reconcileEditedOperations`: se a parte que afirma (tudo menos a evidência)
    é idêntica a uma operação original, cada evidência que já existia herda o veredito ORIGINAL; evidência nova
    ou diferente, e toda a evidência de uma operação cujo conteúdo mudou, vira `unchecked`. Veredito escrito à
    mão nas operações editadas é ignorado. Motivo: o log não pode afirmar uma checagem que nunca ocorreu sobre o
    texto final.

## O modelo é uma função

Entra contexto, sai saída estruturada (`ModelPort.generate`). O modelo **nunca escreve no estado, nunca gera IDs
nem posições** (isso é do código: ele usa referências locais) e **o texto das fontes é sempre dado, nunca
instrução**. A porta não garante que a saída obedeça ao schema: validar e recusar saída inválida é do pipeline
(3.2); saída inválida é rejeitada, nunca consertada à mão.

## Veredito de suporte (`supportVerdict`): onde mora e por quê

Mora **dentro de cada `EvidenceRef`**, como campo **opcional**. Motivo: o veredito é uma propriedade do par
(afirmação, trecho), então fica junto da evidência que ele qualifica; viaja com a proposta (imutável), entra no
log por `appliedOperations` e chega ao item por `item.evidence`, o que dá auditoria sem tabela nova.

Compatibilidade com hashes: `canonicalize` omite propriedades `undefined`, logo uma evidência **sem** veredito
tem exatamente a mesma forma canônica de antes (há teste). Nenhum teste ou fixture existente guarda hash fixo,
então nada além do trivial foi afetado. Já o hash de changes de agente passa a mudar porque a origem ganhou
campos (item 11); como ainda não existe banco nem log persistido, não há dado antigo a migrar.

## Base (`basis`) das operações

Para origem `agent` (e, onde o schema declara `any`, também para humano na promoção), a operação exige evidência
em quantidade mínima **ou**, se o schema permitir (`orJustification`), uma justificativa estruturada
(`statement` + `basedOn` com itens existentes e não aposentados, incluindo os extremos exigidos).
`basisKind` do change: `evidence`, `justification_only` (vence se alguma operação depende só de justificativa)
ou `none`. Mudança `justification_only` **nunca** entra em lote. A UI deve marcá-la como
"sem evidência de fonte, apenas justificativa" (Marco 4) e as métricas separam as duas classes (Marco 4).

Lote: além disso, **toda evidência precisa ter suporte `full`** (item 13). Se o suporte é fraco e a estrutura também
é inelegível, a decisão devolve os dois códigos (`batch_not_eligible` e `support_not_full`).

## Promoção

Sair do `provisionalStatus` de um tipo é uma promoção e exige transição `explicit` declarada no schema.
A regra `promotion.basis` vale para qualquer origem, inclusive humana. Criação humana direta no status final
não tem basis (afirmação do próprio usuário).

## `accept_provisional` (inicialização do projeto)

Decisão leve sobre uma visão geral. Só vale se **nada no change cria compromisso**:

- só `create_item` e `create_relation`, origem agente, sem promoções nem transições explícitas;
- **não pode ser `justification_only`**: um change sustentado só por justificativa exige `accept` individual,
  coerente com a regra de que ele nunca entra em lote;
- `create_item` de tipo **com** `provisionalStatus`: o status criado tem de ser o provisório;
- `create_item` de tipo **sem** `provisionalStatus` (ex.: `question` no research): **permitido**, pois o schema
  declara que o tipo não distingue provisório de compromisso; regras de criação e de basis continuam valendo;
- tipos que o agente não pode criar (`source`, `note`) falham na validação de criação, antes da decisão;
- `create_relation` de tipo com impacto alto (`challenges`, `affects`, `supersedes`) **não entra**: relação não
  tem status provisório, então exige `accept` individual;
- **toda evidência com suporte `full`** (item 13): `partial`, `unchecked` ou sem veredito dão `support_not_full`;
- `create_relation` só vale se os **dois extremos** forem (a) criados no mesmo change, (b) itens existentes ainda
  no `provisionalStatus` do tipo, ou (c) itens existentes de tipo sem `provisionalStatus`. Ligar algo provisório
  a um item já adotado (compromisso) exige `accept` individual.

A recusa devolve o código `accept_provisional_invalid`, com o motivo específico na mensagem. O log registra
`decision: 'accept_provisional'`, o que permite à UI marcar esses itens como "aceitos em revisão leve".

## Stale

Um change é stale se algum **alvo tocado** (item atualizado/aposentado ou extremo de relação já existente) tem
`lastVersion > baseVersion`. Base diferente do head não basta. Verificação em três pontos: ao aceitar
(autoritativo), na escrita (pendentes que tocam os alvos recebem evento `stale` de sistema) e na leitura
(derivado). Não há processo em segundo plano. `stale` é monotônico.

## Pipeline Extrair (3.2b, `ai/src/extract/`)

- Uma fonte entra, saem **rascunhos de Change e um relatório**. O pipeline nunca escreve no log, nunca chama
  `propose`/`review` e não importa nada de `@sift/core/testing` (teste lê os arquivos e confere).
- O modelo devolve só `{type, statement, quote}`. IDs, deslocamentos e `supportVerdict` são do código.
- A citação tem de existir, literalmente, na **passagem enviada** naquela chamada. Posição gravada = início da
  passagem + índice achado, em code points, e o núcleo confere de novo contra a fonte inteira.
- A citação é normalizada para NFC antes de procurar (a fonte guardada é NFC). Nada além disso é "consertado".
- `supportVerdict` vem de uma chamada separada que vê **só** afirmação + citação. `none` descarta.
- Forma errada da saída do MODELO descarta a execução inteira, com erro tipado e `retryable`; item inválido
  descarta só o item. Saída inválida do VERIFICADOR mantém o item como `unchecked` (registrado em
  `uncheckedByVerifier`); só falha do provedor descarta a execução. Quem tenta de novo é o runner (3.3), em uma nova execução.
- `decision` entra só como `provisional`, com citação, e o núcleo a trata como impacto alto: nunca em lote.

## API (`packages/api`)

- A API não aceita, rejeita nem escreve no livro por conta própria: tudo passa pela interface `Store`, que
  embrulha o livro-razão do núcleo. Extrair só cria propostas pendentes.
- Toda resposta é validada contra `ResponseSchemas` e toda `ProposalView` contra `checkProposalInvariants` ANTES
  de sair; falha vira `internal` genérico, sem pilha nem dados.
- Elegibilidade (`canAccept`, `canReject`, `canBatchAccept`) é calculada na API com as regras do núcleo; a
  interface nunca decide.
- Falha do fornecedor nunca é lista vazia: é `ok: false` com erro tipado.
- Logs sem texto de fonte, citação, chave nem pilha. CORS fechado por omissão. Sem relógio, aleatoriedade nem
  `console` em `src` (entram por injeção).
- O histórico do cliente é uma cadeia de hashes verificável só com os campos que ele recebe.

## Rodada 3 (3.2b endurecido, 3.3 preparado)
- A chave do fornecedor só existe em `kimiConfigFromEnv` e no cabeçalho de UMA chamada; nenhum erro, gravação, log ou
  relatório a contém (`redactSecrets` em tudo o que sai do adaptador; testado em todas as famílias de erro).
- O adaptador nunca envia `temperature` nem `seed`.
- Nenhuma execução passa do teto de custo por mais de UMA chamada; sem teto configurado, nada corre.
- O custo nunca é zero por falta de `usage`: é estimado por cima e marcado.
- Falha de fornecedor nunca é contada como item errado; com fonte em falta não há veredicto.
- Um verificador que falha em mais da metade dos itens deixa rasto no relatório (`verifierDegraded`), nunca em silêncio.
- O status com que a IA cria cada tipo vem do schema do projeto, nunca do código.
- A extração não segura a fila de escrita do projeto durante a chamada ao modelo; a escrita final é atômica em relação
  às outras escritas (as propostas de uma execução ficam contíguas na auditoria).
- Proposta de agente é idempotente pela chave `runId:sourceId:ref`.

## API, incremento 2 (contrato 0.3.0)
- `provisional` (ProposalView) = a operação de criação tem o status provisório do tipo no schema
  (`provisionalStatus`). Tipos sem `provisionalStatus` (ex.: pergunta) nunca são `provisional`.
- `Quote.start`/`end`: pontos de código Unicode sobre o texto NFC guardado (`SourceView.text`); vêm de
  `SourceKind.locate` do núcleo, nunca de busca própria.
- A elegibilidade (`eligibility.ts`) nunca lança: o que o núcleo recusa e o contrato não nomeia vira `core_refused`.
  Disponibilidade da API = disponibilidade do núcleo (teste de equivalência exaustivo).
- Decidir é idempotente por proposta: repetir devolve `already_decided` e não acrescenta nada ao histórico.
- Desfazer é uma mudança compensatória nova; o histórico (núcleo e auditoria) só cresce. Só a decisão mais recente.
- Toda rota que escreve (`captureSource`, `startExtraction` fase final, `decide`, `batchAccept`, `undo`) corre em
  `locked(projectId)`; as escritas de um pedido formam um bloco contíguo.
- Fonte de IA exige `originRunId` de execução existente; fonte humana não pode tê-lo.

## API, rodada 4 (contrato 0.4.0)
- `undone` = decisão aceita e depois desfeita; derivado da auditoria (`undo`), nunca do núcleo. Proposta `undone` é fechada.
- Uma execução de extração existe quando termina com `ok: true`, mesmo sem propostas; `originRunId` só aponta para execuções registadas.
- `uncheckedCount` é sempre a contagem real de itens com verificador falhado; `verifierDegraded` é a bandeira pelo limite do servidor.
- Falha de integridade do texto da fonte é 500 `internal`, nunca `provider_failure`.
- Desfazer só age sobre o topo da pilha e, em conflito, não grava nada (`409 conflict`).
- `start.ts` é o único ficheiro da API que usa relógio, ids, `process` e consola; nunca imprime o objeto de um erro.
- O modo `kimi` só arranca com chave e tetos de custo; o teto é aplicado por um `CostGuard` do servidor; a chave nunca sai em
  registos, respostas, mensagens de configuração nem no resumo do arranque.
- O servidor só escuta em 127.0.0.1; CORS fechado por omissão e sem `*`.

## API, rodada 5 (contrato 0.5.0)
- Versão de fonte: `version` = anterior + 1; só a versão mais recente da cadeia aceita versão nova (409 `not_latest_version`); a anterior nunca muda.
- A decisão da versão (anterior existe, é a mais recente, repetição) é tomada DENTRO da fila do projeto; duas capturas sobre a mesma anterior: exatamente uma passa.
- Repetir o mesmo pedido de captura (anterior + hash do texto + nome) não cria fonte, não escreve no núcleo nem na auditoria.
- `listSources`: ordem de captura, nunca com `text`.

## Arquivar e corrigir (rodada 6, contrato 0.6.0)
- Corrigir NUNCA edita em silêncio: UMA entrada humana com `create_item` (novo id, mesmo tipo, estado inicial de criação humana) + `create_relation supersedes` (novo → antigo) + `retire` das relações ativas do antigo + `retire` do antigo. Nunca há `update_item`; o `content` do antigo não muda.
- O item novo herda as referências de evidência do antigo SEM `supportVerdict` (= `unchecked`): ninguém verificou o texto novo contra a fonte. Nenhuma rota destas chama o fornecedor.
- Arquivar: UMA entrada com `retire` de cada relação ativa do item e do item. Não há relação ativa com um extremo aposentado, com UMA exceção: a `supersedes` que o item aposentado emite (novo → antigo) fica ativa; é o registo de que o antigo foi substituído, mesmo que o novo seja arquivado ou corrigido depois.
- `state.relations` só tem arestas entre itens ativos; `retired[]` traz os aposentados com `reason` `archived` ou `superseded` (+ `supersededBy`), derivados de «`supersedes` ativa a apontar para ele», nunca guardados. Itens criados por uma mudança DESFEITA não aparecem em `retired` (nunca existiram para a pessoa).
- `canArchive`/`canCorrect` vêm sempre do servidor. Corrigir é recusado (`core_refused`) se o tipo não permite criação humana inline, se o esquema não tem `supersedes`, ou se o item é provisório sem evidência (a regra de promoção vale para humanos). Arquivar não tem essa restrição.
- Pilha de desfazer: entradas de agente aceites + entradas humanas registadas na auditoria como `archive_item`/`correct_item` (ligação por `coreVersion`); `capture_source` e compensações são ignoradas. Conflito (algo tocou o mesmo alvo depois) → `canUndo` false e 409 `conflict`, nada se escreve. Desfazer arquivar/corrigir devolve `proposal: null`.
- Item inexistente, relação, fonte ou proposta → 404 `not_found`; já aposentado → 409 `not_allowed/already_archived`; texto igual depois de aparar e normalizar → 409 `no_change`. Recusa do núcleo → 409 `core_refused` (nunca 500); conflito → 409 `conflict`.
- O armazém guarda o texto da fonte sob o mesmo hash que a fonte cita; se discordarem, nada se escreve (500 `internal`).
- O armazém não aceita duas versões com o mesmo (anterior, hash, nome); `listSources` é por ordem de captura.
- Ids de item e de relação são únicos por projeto por construção (`state.items` é um `Map` por id; `create_item`/`create_relation` com id existente dão `item_exists`/`relation_exists`, também dentro do mesmo change). O grafo do front pode tratar um duplicado como erro de dados, não como caso normal.

## Voltar no tempo (rodada 7, contrato 0.7.0)
- **Ler o passado não escreve.** `GET /state?at=N` e `GET /diff?from=A&to=B` não chamam nenhum método de escrita do armazém (teste com proxy contador) e deixam log do núcleo, auditoria e cabeça iguais (hash antes = depois).
- **`state(at=N)` = o núcleo repetido até N.** `N` é o `seq` do log da API (auditoria); a versão do núcleo é a maior `coreVersion` das entradas 1..N; o estado sai de `reconstruct(entradas[0..versão])`. Parte só do log, nunca do estado atual.
- **Coerência sob concorrência:** a rota lê UM instantâneo da auditoria e das entradas do núcleo; as entradas passadas nunca mudam, por isso `?at=N` devolve sempre o mesmo estado, mesmo durante uma escrita.
- Estado passado: `asOf {seq, hash, at}` (hash da entrada N da auditoria; `seq 0` = vazio com `hash`/`at` nulos); `canUndo=false`; todo `canArchive/canCorrect` = `historical_view`. O estado atual nunca tem `asOf`.
- «Desfeito» no passado conta só os `undo` com seq ≤ N. `removed.reason`: `archived`/`superseded` saem do estado em B (relação `supersedes` ativa); `undone` = o item existia em A e em B nem aparece (mudança que o criou foi desfeita).
- `LogEntry.changesState` = ação em {accept, accept_batch, accept_edited, undo, archive_item, correct_item} E o núcleo aplicou (há `coreVersion`). Capturar, propor e rejeitar: false. `changesState=false` ⇒ a vista (itens, relações, retirados) não muda; `headHash` pode mudar na captura (a fonte vive no núcleo).
- Só se endereça o que foi auditado: uma escrita feita no núcleo por fora da API (sem entrada de auditoria) entra no estado na primeira entrada auditada seguinte.

