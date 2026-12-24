# Decisões em aberto

## 1. O que significa "reprocessar" um change stale: **DECIDIDO** (implementação no 3.4)

**Decisão:** reprocessar um change desatualizado = **pedir uma nova proposta sobre o estado atual e descartar a
antiga.** Não se faz rebase mecânico das operações antigas, nem se aceita um stale editado.

**O que existe hoje (Marco 1):** um change stale não pode ser aceito (`code: 'stale'`) e pode ser dispensado
(`reject`). `accept_edited` **não** resolve um stale, porque a verificação usa a mesma `baseVersion` do change
original (há teste). Nada do reprocessamento está implementado: é do **3.4**.

**Detalhes que o 3.4 precisa fechar** (a decisão acima não os define): como o change antigo é descartado (a
máquina de estados já permite `stale` → `rejected`; falta definir o `reasonCode`); se a nova execução herda a
instrução e o escopo do change antigo; se o novo change guarda uma referência ao antigo; como isso aparece nas
métricas (taxa de reprocessamento).

## 2. Outros pontos conhecidos

- **Base do change não inclui itens citados em `basedOn`/contexto:** se um item usado como base mudar, o change não
  fica stale (só os alvos tocados contam). A validação ao aceitar rejeita `basedOn` aposentado/inexistente.
- **Aposentar item não aposenta relações ligadas a ele** (sem cascata no core); relações para extremos aposentados
  são vedadas só na criação.
- **Casamento de citação é exato** (após normalização). Tolerância a espaços/hifenização fica para depois do Marco 2.
- **`set_schema`** está reservada e não implementada; no beta, cada projeto fixa a versão 1.
- **`ambiguous`** (citação que aparece mais de uma vez) é gerado na resolução de citações (`ai`, Marco 3), não em
  `verifyEvidence`.
- **Desfazer com conflito** só informa os alvos em conflito; a experiência de resolução é do Marco 4.
- **Limiares**: tamanho mínimo/máximo de citação (5 a 2000 code points), `statementMin` (20 agente, 10 humano) e
  `maxChangesPerSet` são valores iniciais a calibrar com dados.

## 3. Dúvidas abertas do 3.0

- **Humano com veredito é recusado, não ignorado** (escolha do 3.0): um veredito em evidência humana afirmaria uma
  checagem que nunca ocorreu. Reversível: trocar por "ignorar" é uma linha.
- **Ausente = `unchecked`**, e não um erro de validação, para não invalidar propostas antigas. O pipeline do 3.2
  deve preencher sempre.
- **Evidência `partial` conta para o mínimo de evidência (`evidenceMin`)** e o change fica `basisKind: 'evidence'`;
  só a decisão (revisão leve e lote) a trata como fraca. Se `partial` deveria valer menos que `full` no próprio
  basis, é decisão futura.
- **Cobertura** (`SourceCoverage`): definida como passagens enviadas × passagens citadas por fonte. "Passagem" é
  a unidade de contexto enviada ao modelo; como dividir as fontes é do 3.2, e a definição pode mudar lá.
- **`params` da origem** é um mapa JSON; o `ModelParams` do `ai` precisa ser convertido para ele no pipeline (3.2).
- **O `ModelPort` não valida a saída contra o schema** e tem só dois códigos de erro (`no_response`,
  `provider_error`). Erros de rede, limite de uso e saída ilegível entram junto com os adaptadores reais.
- **Os testes com o `vitest` real** ainda não rodaram neste ambiente (registro npm bloqueado): os números abaixo
  vêm de uma execução com shims descartáveis, e a conferência final é a sua (`npm test`).

## 4. Dúvidas abertas do 3.1

- **Limite de casamento em 50% do trecho do gabarito** é um valor inicial. Mais baixo aceita citações vagas;
  mais alto rejeita citações que pegam o essencial mas não a frase inteira. Calibrar com a primeira execução
  real, olhando os `unjudged`.
- **O gabarito não lista tudo o que é correto.** Previsão válida fora do gabarito vira `unjudged` (precisa de
  uma pessoa), e a precisão é só um piso. Se o volume de `unjudged` for alto, a solução é ampliar o gabarito,
  não afrouxar o casamento.
- **O gabarito foi escrito por quem conhece o sistema.** Pode estar enviesado a favor do pipeline. Deve ser lido
  e contestado pelo dono do projeto antes da primeira execução ao vivo.
- **Relações (contradição, quase-contradição, duplicata) só são validadas**, não pontuadas: a pontuação delas é
  da Fase B. Única exceção, informativa: `duplicatePairsPredicted` conta os pares de `duplicates` cujos dois
  lados a previsão acertou (o Extrair emitiu redundância conhecida). Não é erro nem regressão; quem remove a
  duplicata é outra etapa.
- **Citação ambígua** (trecho que aparece mais de uma vez na fonte) é só contada (`ambiguousCitations`) e
  casa com qualquer ocorrência. Decisão de padrão do 3.1.1, a confirmar: se o núcleo deve recusá-la quando a
  posição importa, isso é do Marco 3.2 (validação de citação do Extrair), não do harness.
- **`compare()`**: "sem julgamento", excesso de previsões e duplicatas conhecidas emitidas são informativos
  (`mudou`, nunca `piorou`). Só recall, citação válida, piso de precisão, armadilhas, injeções, citações
  inválidas e sem citação entram em `regressions`.
- **Limites de aprovação** (precisão, recall etc.) não estão no código e precisam ser definidos antes da
  primeira execução ao vivo.
- **Fontes só em inglês.** Falta uma ou duas em português na segunda rodada, com fontes reais.
- **O `eval/` lê arquivos** (`load.ts`) e por isso fica fora de `ai/src`, onde o teste de arquitetura proíbe
  sistema de arquivos. O `score.ts` e o `report.ts` são puros.

## 5. Contrato de fonte (3.2a)

- **Citação ambígua: PENDENTE DE INTERFACE.** Trecho que aparece mais de uma vez na fonte: o `locate` devolve
  todas as ocorrências; o pipeline (3.2b) usa a primeira e marca `ambiguousCitation` no relatório da rodada.
  Ainda não decidido: se o núcleo deve recusar quando a posição importa. Nada no log muda por isso.
- **Dedupe do Extrair:** mesmo tipo + cobertura de citação >= `DEDUPE_COVERAGE = 0.9` nos dois sentidos. É uma
  constante nomeada, valor inicial; calibrar com a primeira rodada real (3.3).
- **`getBytes` não declarado.** O `ContentReader` só lê texto. Tipos de fonte binários (PDF, imagem) exigirão
  uma segunda porta de leitura; fica para quando houver o primeiro tipo binário.
- **Metadados de código (commit, caminho) NÃO SÃO VERIFICADOS.** Só o hash do arquivo prova a evidência.
- **`unknown_kind` e `locator_invalid`** são razões tipadas de `verifyEvidence`/`validate`. Evidência de texto
  não tem campo `kind` (forma canônica e hashes antigos intactos); `kind: 'text'` explícito é recusado.
  Protegido por `golden-hashes.test.ts`.
- **Hash da evidência é conferido contra o texto guardado como está** (o repositório guarda texto já
  normalizado). Divergência = `hash_mismatch`.
- **Tipo de campo `datetime`** (ISO-8601 estrito, com conferência de calendário, sem relógio). `capturedAt` é
  declarado pelo usuário, não verificado, entra no hash e nunca é usado em lógica. O momento confiável é o
  `at` do evento do log (porta de relógio).
- **research@1 ganhou campos opcionais** (`originType`, `originLabel`, `originRunId`, `capturedAt`) sem
  mudar a versão (aditivo). Se algum dia forem obrigatórios, é research@2. `originType` é opcional no schema
  mas obrigatório na camada que cria a fonte.
- **Limites herdados:** a conferência real com `npm test` e `tsc` é do usuário; as constantes do teste dourado
  foram geradas fora do ambiente real e precisam ser confirmadas lá.

## 6. Pipeline Extrair (3.2b)

- **Item com campo a mais na saída do modelo (id, start, end...)** descarta só o item (`malformed_item`). Só a
  forma errada da saída inteira descarta a execução. A decisão aprovada diz "item inválido descarta só o item";
  a classificação de "campo a mais" como item inválido é minha leitura. A confirmar com o Claude 1.
- **Saída do verificador fora do schema NÃO descarta a execução (v2, decisão do Claude 1):** o item é mantido com
  `supportVerdict: 'unchecked'` (o núcleo bloqueia aceite provisório e lote até revisão humana) e o relatório
  lista o caso em `uncheckedByVerifier` (`ref` + motivo). A execução só é descartada (erro tipado, `retryable`)
  quando o PROVEDOR falha. Item `unchecked` continua dentro de `kept` e fora de `discarded`.
- **O pipeline NÃO tem filtro de injeção.** Nenhum passo procura ou remove instruções dentro da fonte. A defesa é
  em camadas: (1) o delimitador (a fonte entra como dado, num bloco que ela mesma não contém); (2) o verificador
  vê só afirmação + citação, nunca a fonte; (3) `decision` é sempre provisória, impacto alto, fora de lote;
  (4) o eval mede injeções obedecidas/citadas (limite 0); (5) revisão humana de tudo. Nenhuma camada sozinha
  garante nada; a medição real vem da primeira rodada ao vivo (3.3).
- **Citação normalizada em NFC antes de procurar.** Uma citação decomposta (e + U+0301) casa e é gravada
  composta. Letra trocada, espaço diferente ou hifenização refeita continuam sem casar.
- **Ambiguidade só é detectada dentro da passagem.** O mesmo trecho em duas passagens diferentes não é marcado.
- **Sem relação `derived_from` item -> fonte e sem `changeSetId`.** Cada item é um Change separado. Agrupar em
  change sets (limite 12) e ligar à fonte fica para o runner (3.3) ou a camada de revisão.
- **Delimitador:** em vez de alterar o texto da fonte, o pipeline escolhe um sufixo de delimitador que a fonte
  não contém (o texto fica intacto, para a citação continuar existindo nele).
- **Corte duro:** uma frase maior que o limite da passagem é cortada no limite; uma citação que cruze esse corte
  é descartada como inválida. Com o limite padrão (6000) e com 1200 e 700, nenhuma citação do gabarito cruza.
- **Só um modelo para extrair e verificar** nesta etapa (a porta é a mesma). A origem grava
  `verifierModel` em `params`. Usar modelos diferentes é decisão do 3.3.
- **Limite padrão de passagem: 6000 code points.** Valor inicial, não calibrado com modelo real.

## 7. API (`packages/api`, incremento 1)

Pontos para o Claude 1 (contrato 0.2.1) marcados com **[C1]**.

- **[C1] No research@1 só a PERGUNTA vai a lote.** `batchEligibleImpact` é `['low']` e a afirmação tem impacto
  médio; decisão e suposição, alto. O contrato e os exemplos tratam a afirmação como elegível. A API segue o
  núcleo (nada reimplementado), então `canBatchAccept` de uma afirmação é recusado. Decidir: abrir o impacto
  médio no schema (decisão de produto) ou ajustar o que a interface espera do lote.
- **[C1] `BlockCode` não tem um código genérico para "lote recusado pela estrutura".** Traduzi `batch_not_eligible`
  do núcleo para `decision_individual_only` (ou `relation_touches_adopted` quando há relação). Para uma afirmação
  isso é enganoso. Pedir `needs_individual_review` (ou similar) na próxima versão do contrato.
- **[C1] `provisional`:** não está definido. Calculei "o item é criado no status provisório do seu tipo"
  (`provisionalStatus` do schema). No research@1 isso dá `true` para afirmação, suposição e decisão, e `false`
  para pergunta. O exemplo `proposalOk` (afirmação, `provisional: false`) não bate com essa leitura.
- **[C1] Fonte de IA:** `originType: 'ai'` é recusado com `invalid_request`, porque o núcleo exige
  `originRunId` numa fonte de IA e o `CaptureSourceRequest` não o traz. Pedir o campo opcional ao contrato.
- **[C1] `LogEntry.action`:** o histórico da interface é a cadeia de AUDITORIA da API (captura, proposta,
  rejeição, aceite, desfazer), não a cadeia do núcleo (que só tem o aplicado e não tem rejeição). O hash usa só
  campos que o cliente recebe, então se confere a partir da lista: `sha256((prevHash ?? '') + '\n' +
  canonicalize({seq, action, targetId, at}))`. A entrada guarda por dentro a versão do núcleo (`coreVersion`).
- **[C1] Falta schema de resposta** para `getSource` (reuso `captureSource`) e `listProposals` (valido
  `ProposalView.array()`). Pedir as chaves em `ResponseSchemas`.
- **[C1] `StateView.relations.kind`** é `contradiction|near_miss|duplicate`, e o research@1 tem outros nomes de
  relação (`supports`, `challenges`...). A API só devolve relações cujo tipo é exatamente um dos três. Nenhuma
  relação é criada pelo pipeline hoje, então o estado sai sem relações até isso ser definido.
- **[C1] `source_too_large`** nunca é produzido: a captura recusa texto acima do limite (`invalid_request`) e o
  pipeline fatia o que couber.
- **[C1] `devDependencies` do contrato** pedem `vitest ^2.0.0` e o repositório usa `^3.2.0`. Pedir `^3.2.0` (ou
  nenhuma) para o `npm install` não trazer duas cópias.
- **Falha de extração responde HTTP 200** com `ExtractionResponse` `ok:false` (a união do contrato existe para
  carregar a falha no corpo). Erro do pedido (`not_found`, `invalid_request`...) usa 4xx; erro interno, 500.
  `provider_failure` cobre também `no_response` e `aborted` (estes sem `retryable`).
- **`not_allowed`, `stale` e `conflict` respondem 409; `invalid_request`, 400; `not_found`, 404.**
- **Elegibilidade:** `canAccept`/`canBatchAccept` vêm de `staleReasons`, `analyzeChange` e `checkDecision` do
  núcleo, com um revisor humano de sonda; a API só traduz os códigos. Duas regras são do contrato e não do
  núcleo: citação ambígua nunca vai a lote; análise do núcleo com problemas no estado atual vira `stale`.
- **A API não cria projetos.** Os projetos existem na configuração do armazém; id desconhecido é `not_found`.
- **Sem autenticação nesta fase.** A pessoa das mudanças humanas é `actorId` da configuração (`local-user`).
- **Texto da fonte:** `SourceView.text` é o instantâneo NORMALIZADO (NFC) que o núcleo guarda e sobre o qual os
  deslocamentos valem. Se o usuário colar texto decomposto, o texto devolvido difere do enviado.
- **Extrair duas vezes a mesma fonte** cria propostas pendentes duplicadas: o pipeline deduplica contra o estado
  aplicado e contra a própria execução, não contra propostas pendentes de outra execução.
- **`originLabel` de uma proposta** é o modelo que a gerou; o `originLabel` da captura é guardado na fonte e não
  aparece em nenhuma resposta (o contrato não o devolve).
- **`Store` e o Postgres (1b):** a interface importa só TIPOS (`Outcome`, `ReviewInput`) de `@sift/core/testing`;
  promover esses tipos ao núcleo público entra no 1b. A atomicidade entre núcleo e auditoria é da
  implementação durável (uma transação por método de escrita da API). A fila de escrita por projeto
  (`locked`) é morta pelo teste `write-queue.test.ts` (mutação X10), com latência simulada.
- **Rotas `decide`, `batchAccept` e `undo`** respondem 500 `internal` ("incremento 2") até o próximo zip.

### 7.1 Escritas concorrentes e o Postgres (1b)

- **Critério obrigatório antes do Postgres:** `test/write-queue.test.ts` tem de passar contra o armazém durável,
  trocando só `makeStore` em `store-factory.ts` e embrulhando-o com `withLatency`.
- **[1b] A fila `locked` protege UM processo.** É um `Map` em memória: com duas instâncias da API, ou um reinício a
  meio de um pedido, não protege nada. Com Postgres a proteção real tem de estar no armazém: versão otimista
  (`baseVersion` contra a versão atual, na mesma transação da escrita) ou bloqueio por projeto
  (`pg_advisory_xact_lock(hash(projectId))`). `locked` passa a ser otimização, não garantia.
- **[1b] Critério a acrescentar para o Postgres:** duas escritas com a mesma `baseVersion`, feitas por DUAS
  instâncias de `Store` sobre o mesmo banco, em paralelo, sobre o mesmo elemento: uma passa, a outra devolve
  `conflict`, e a perdedora não deixa rastro (nem no núcleo nem na auditoria). Em memória só há uma instância, por
  isso o teste atual (`armazém: duas escritas com a mesma baseVersion...`) cobre a regra, mas não a multi-instância;
  `makeStore` deverá aceitar criar um segundo `Store` sobre o mesmo banco. O conflito é por elemento (regra do
  núcleo: `staleReasons`), não por versão global: duas escritas em elementos diferentes passam as duas.
- **Extração em duas fases (decisão B do Claude 1, IMPLEMENTADA):** `startExtraction` lê (fonte, estado, versão) e
  chama o modelo SEM a fila; só a escrita final (`proposeChange`, metadados, auditoria) entra em `locked`. Uma
  proposta pode nascer com `baseVersion` atrasada; o núcleo trata (`stale` por elemento) e a idempotência
  `runId:sourceId:ref` impede repetição. Provas: `extraction-phases.test.ts` (captura, estado e log terminam enquanto o
  modelo está preso) e o teste de atomicidade em `write-queue.test.ts` (as propostas de uma execução ficam contíguas
  na auditoria). Custo conhecido: nada impede duas extrações da MESMA fonte ao mesmo tempo (propostas duplicadas, como
  já era com extrações em série; ver §7 "re-extrair duplica").
- **Achado e correção (núcleo):** `InMemoryLedger.propose` NÃO honrava `idempotencyKey` (só `submitHuman` honrava), então
  a chave `runId:sourceId:ref` não protegia nada no caminho do agente. Agora a mesma chave devolve a proposta já criada
  (com o estado ATUAL, não o do momento da criação); proposta recusada não consome a chave. Teste:
  `core/test/propose-idempotency.test.ts`. O armazém durável do 1b tem de ter a mesma regra (chave única por projeto).
- **Todas as rotas de escrita passam por `locked`:** `captureSource` e `startExtraction` hoje; `decide`,
  `batchAccept` e `undo` entram no incremento 2 com testes concorrentes (duas decisões na mesma proposta; lote
  concorrente com decisão individual; `undo` concorrente com captura nova).

## 8. Rodada 3: endurecimento do 3.2b e preparação do 3.3

### 8.1 Endurecimento do 3.2b
- **`verifierDegraded`** (`RunReport`): `{unchecked, verified, fraction, threshold} | null`. Aparece quando a fração de
  itens `unchecked` por saída inválida do verificador PASSA (`>`) do limite (`verifierDegradedThreshold`, padrão 0,5;
  fora de 0..1 é `RangeError`). A execução continua `ok:true`. A fração conta os itens que chegaram ao verificador
  (inclui os que ele descartou com `none`). Execução descartada: `null`.
  **[C1] A resposta `ExtractionResponse` do contrato 0.2.1 não tem onde levar este aviso.** A API o grava no log
  (`verifier_degraded`, nível `warn`) e cada proposta afetada já sai com `verifierFailed:true`. Peço um campo
  opcional `verifierDegraded` (ou `warnings: string[]`) em `ExtractionResponse` para a UI do 3.4 mostrar.
- **Status por tipo lido do schema** (`resolveCreationStatuses`): `provisionalStatus` do tipo; sem ele, `open` se a IA
  puder criar em `open`; senão o único status de criação da IA; senão erro tipado `schema_unsupported` (não
  retentável, ANTES de gastar uma chamada). Um schema sem algum dos quatro tipos extraídos (ex.: `decisions@1`) é
  recusado inteiro, não só o tipo em falta (decisão minha; alternativa: recusar só os itens desse tipo).
  A API traduz `schema_unsupported` para `internal`.
- **Ambiguidade entre passagens:** a citação é ambígua se `TEXT_KIND.locate(textoInteiro, citação)` achar mais de uma
  ocorrência (a passagem é recorte da fonte, então repetida na passagem implica repetida na fonte). A posição gravada
  continua a da ocorrência dentro da passagem; só se marca. Continua sem `changeSetId`/`derived_from`.
- **Redundâncias removidas** (mutações equivalentes que sobreviviam): o hash do snapshot é checado uma vez
  (`TEXT_KIND.hashOf`); a ambiguidade usa só a fonte inteira.

### 8.2 Adaptador do Kimi e teto de custo (3.3, SEM chamada real)
- `src/adapters/kimi.ts` (`KimiModel`), `src/cost.ts` (`CostGuard`, `KIMI_K3_PRICES`), `src/secrets.ts`
  (`redactSecrets`), `eval/live.ts` (runner), `eval/live-config.ts`, `eval/live-cli.ts`. Tudo testado só com
  transporte falso; o CLI (`live-cli.ts`) NÃO foi executado.
- **NÃO CONFIRMADO para o K3 (só a primeira chamada real mínima, K9, confirma):** rota `/chat/completions` no estilo
  OpenAI; `reasoning_effort` com `low|high|max`; `max_tokens` como nome do teto de saída; onde vem o uso em cache
  (`usage.cached_tokens` ou `usage.prompt_tokens_details.cached_tokens`; os dois são lidos); se os tokens de raciocínio
  já vêm em `completion_tokens` (assumo que sim). Nunca se envia `temperature` nem `seed`.
- **`usage` em falta nunca vira custo zero:** estima-se por cima (entrada = caracteres/2; saída = o teto de saída) e
  marca-se `estimated:true`; o relatório conta as chamadas estimadas.
- **Teto de custo:** dólares e tokens são AMBOS obrigatórios (por fonte e total); "atingir" é `>=`; o gasto pode
  passar do teto por no máximo UMA chamada (limitada por `max_tokens`). Não há estimativa de pior caso ANTES da chamada
  (decisão minha; custo: uma chamada pode estourar o teto por até `max_tokens × US$ 15/M`). Estourar o teto PARA a
  corrida inteira (as fontes restantes ficam `not_run`) e o veredicto é `incompleto`.
  **[C1] O contrato 0.2.1 não tem código para `cost_cap_exceeded`:** a API mostra `provider_failure` não retentável.
- **Veredicto só com as 7 fontes avaliadas.** Falha de fornecedor deixa a fonte `failed` (uma nova tentativa só se
  retentável) e nunca vira "item errado". Com fonte em falta: `incompleto`, sem limiares e sem números de recall.
  Limiar sem dados (ex.: taxa de citação sem nenhuma previsão) NÃO passa.
- **O runner recusa:** sem tetos; `approval-thresholds.json` não commitado ou modificado (consulta o git); conjunto de
  fontes diferente das 7 sintéticas. Lê os limiares só desse JSON (regista o sha256). Não escreve em lugar nenhum; o
  CLI recusa gravar em cima do gabarito, das fontes ou dos limiares.
- **Respostas gravadas:** `recording.json` (formato do `RecordedModel`, repete a corrida offline e de graça, testado:
  mesmo relatório) e `raw.jsonl` (corpo bruto do fornecedor, com a chave redigida).
- **O que o Osvaldo define** para correr: `MOONSHOT_API_KEY`, `SIFT_LIVE_MAX_USD`, `SIFT_LIVE_MAX_TOKENS`,
  `SIFT_LIVE_SOURCE_MAX_USD`, `SIFT_LIVE_SOURCE_MAX_TOKENS`, `SIFT_LIVE_MAX_OUTPUT_TOKENS` (obrigatórias; o runner
  recusa sem elas); opcionais `SIFT_LIVE_REASONING_EFFORT` (padrão `low`), `SIFT_LIVE_MODEL`, `MOONSHOT_BASE_URL`
  (https obrigatório). Falta o script `npm run eval:live`: precisa de `tsx` como devDependency (hoje o repo não o
  tem), o que muda o lock; fica para a rodada da chamada real, por `npm install` do Osvaldo.
- **Segundo modelo:** o adaptador é configurável por `baseUrl`/`model` (`KimiModel` serve a qualquer API
  compatível); a escolha continua do Osvaldo. Nada foi ligado.

## 9. API, incremento 2 (decidir, lote, desfazer) e contrato 0.3.0

> **Atualização (rodada 4):** os itens 3, 4 e 7 abaixo foram respondidos pelo Claude 1 no contrato 0.4.0; o que ficou decidido está no §10.

Decisões tomadas por Claude 2. Itens marcados **[C1]** precisam de Claude 1 (contrato).

1. **Elegibilidade nunca lança.** Recusa do núcleo sem tradução → `core_refused`. Lote recusado pela estrutura →
   `decision_individual_only` (cria decisão), `relation_touches_adopted` (relação ligada a item que já existe) ou
   `needs_individual_review` (impacto fora de `batchEligibleImpact`, transição explícita, só justificativa).
   Equivalência com o núcleo testada em 270 combinações (tipo × suporte × citação × estado).
2. **Desfazer = só a decisão aceita mais recente (pilha).** Compensação do núcleo; nunca apaga histórico; `canUndo`
   é verdadeiro só se há tal decisão e `compensate` a aceita agora. Capturas (mudança humana) não se desfazem por
   este botão. Sem corpo no pedido (o contrato 0.3.0 não traz).
3. **Estado da proposta depois de desfazer.** O núcleo não tem "desfeita" (aceita é final). A API mostra a proposta
   desfeita como `rejected`, tudo `already_decided`, `stale=false`; a fonte é a auditoria (`action=undo`).
   O fixture `undo` do contrato mostra a proposta de volta como `pending`. **[C1]** Confirmar: (a) `rejected` serve, ou
   (b) o contrato ganha estado `undone`, ou (c) quer-se `pending` de verdade, o que exige uma transição nova no
   núcleo (aceita → adiada) e a proposta voltaria já `stale`, só rejeitável.
4. **Lote com id inexistente.** `BlockCode` não tem `not_found`; o id sai em `refused` com `core_refused`.
   **[C1]** Pedir `not_found` ao `BlockCode` (ou dizer que `core_refused` serve).
5. **Erros de decisão.** Já decidida / bloqueada → `409 not_allowed` com `block`; obsoleta → `409 stale`; proposta
   desconhecida → `404`; `edit` com texto igual ao original → `400` (aceite sem editar); `edit` de relação → `core_refused`
   (o contrato não traz o texto editável de uma relação).
6. **Edição.** Sempre `accept_edited` com suporte `unchecked` e `edited: true` (o núcleo rebaixa a evidência cujo
   conteúdo mudou; por isso o texto idêntico é recusado).
7. **`originRunId`.** Fonte de IA só é aceita se a execução existe: existe ao menos uma proposta com esse `runId`.
   Uma execução que não produziu nenhuma proposta não conta como existente (**[C1]** se isso incomoda: o contrato
   precisaria de uma lista de execuções).
8. **Fila.** `decide`, `batchAccept` e `undo` correm em `locked` por projeto, como a captura. Continua valendo o
   limite do §7.1: a fila é de um processo só; no 1b o Postgres precisa do mesmo teste com dois armazéns.
9. **Lote e obsolescência.** Cada id é reavaliado na hora (vista fresca) porque aceitar uma proposta pode tornar
   outra obsoleta; `proposals` na resposta é lida DEPOIS do lote.

## 10. Rodada 4: contrato 0.4.0, obsolescência, desfazer em conflito, ponto de entrada

Decisões do Claude 2. **[C3]** = interessa à interface; **[Osvaldo]** = escolha dele.

1. **Contrato 0.4.0 aplicado sem alterar.** Respostas do Claude 1 às [C1] do §9, como ficaram na API:
   - Proposta desfeita → `status: 'undone'` (derivado da auditoria, `action=undo`); fechada (`already_decided`), `stale=false`.
   - Id inexistente no lote → `refused: [{id, code: 'not_found'}]`; o lote segue.
   - Execução sem propostas conta como existente: o armazém regista cada execução que TERMINA com `ok: true`
     (`saveRun`, dentro da fila). Execução que falhou não se regista (não devolve `runId`). `originRunId` tem de
     apontar para uma execução registada.
   - `ExtractionResponse` ok leva `verifierDegraded` (limite continua no servidor, 50% por omissão) e `uncheckedCount`
     (nº de itens com o verificador falhado; é a contagem real mesmo quando a bandeira está desligada pelo limite).
2. **Mapa de falhas de extração** (`retryable` vem do pipeline, salvo onde indicado):
   | pipeline | contrato |
   |---|---|
   | `schema_invalid` | `schema_invalid` |
   | `provider_error` | `provider_failure` |
   | `no_response` (só modelos de teste) | `provider_failure`, `retryable: false` |
   | `cost_cap_exceeded` | `cost_cap_exceeded` |
   | `aborted` | `aborted` |
   | `schema_unsupported` | `schema_unsupported` |
   | `source_hash_mismatch` | **500 `internal`** (integridade NOSSA: o texto guardado não é o snapshot; nunca se culpa o fornecedor) |
3. **Obsolescência.** A extração só cria itens novos e por isso nunca fica obsoleta sozinha; a prova forja uma
   relação de agente entre itens adotados e altera um deles por `submitHuman`. A elegibilidade tem DUAS defesas
   redundantes (estado `stale` do núcleo e `staleReasons`); cada uma sozinha é equivalente (a outra cobre), as duas
   juntas são exigidas pelos testes.
4. **Desfazer em conflito.** O topo da pilha é a decisão aceita mais recente ainda não desfeita; se a compensação
   conflita (outra mudança tocou os mesmos itens depois), `canUndo=false` e desfazer dá `409 conflict` sem gravar
   nada. NÃO se salta para uma decisão mais antiga.
5. **Testes de concorrência.** A pausa simulada do armazém passou de milissegundos para CESSÕES do laço de eventos
   (`setImmediate`): microssegundos por pausa e escalonamento determinístico. Mantém as janelas entre leitura e
   escrita (é aí que a fila importa), mas NÃO simula a latência real de rede/Postgres. No 1b o mesmo embrulho corre
   por cima do Postgres.
6. **Ponto de entrada** (`packages/api/src/start.ts`, raiz de composição; lógica em `main.ts`).
   - Corre com `vite-node` (já vem com o vitest): nenhuma dependência nova, o lock não muda.
   - Ambiente: `PORT` (8787; 0 = porta livre), `SIFT_PROJECT` (`local`), `SIFT_ALLOWED_ORIGIN` (vazio = CORS fechado;
     origens exatas separadas por vírgula, `*` recusado), `SIFT_MODEL=fake|kimi` (`fake`).
   - Só escuta em `127.0.0.1`. Armazém em memória: o arranque avisa que os dados morrem ao parar.
   - O projeto por omissão nasce no ARRANQUE com `research@1`; a API HTTP continua sem rota para criar projetos.
   - `fake`: extrator determinístico (frases, no máximo 6 itens por passagem; tipo por pistas; verificador sempre
     `full`). **[C3]** com `fake` nunca aparecem suporte `partial`/`unchecked` nem `verifierFailed`: para ver esses
     estados na interface usa-se o servidor falso ou os fixtures.
   - `kimi`: recusa arrancar sem `MOONSHOT_API_KEY` E sem tetos (`SIFT_KIMI_MAX_USD`, `SIFT_KIMI_MAX_TOKENS`,
     `SIFT_KIMI_MAX_OUTPUT_TOKENS`); opcionais `SIFT_KIMI_REASONING_EFFORT` (low), `SIFT_KIMI_MODEL`,
     `MOONSHOT_BASE_URL` (https). **[Osvaldo]** os tetos são do SERVIDOR (soma de todas as extrações até reiniciar);
     atingidos, toda extração falha com `cost_cap_exceeded` até reiniciar. Se preferires teto por extração, diz.
     Nunca se imprime a chave; sem `temperature`.
7. **Não provado:** `vite-node` (só corri o arranque com `tsx` no meu ambiente); Windows/Git Bash (sinais, `fetch`);
   modo `kimi` só com transporte simulado (nenhuma chamada real, K3 continua por confirmar no K9).

## 11. Rodada 5: fontes e versões (contrato 0.5.0) e respostas para o 0.6.0
### 11.1 Decisões da Parte A (implementadas)
1. **Idempotência da captura com `previousSourceId`:** a chave é **(anterior, hash do texto NFC, nome)**, avaliada DENTRO da
   fila do projeto e ANTES da regra da mais recente. Repetir o pedido devolve a versão já criada (**200**, mesma fonte;
   a primeira vez dá 201), sem fonte nova, sem entrada na auditoria, sem versão nova no núcleo. Repetir depois de já existir
   a versão seguinte continua a devolver a mesma (não vira `not_latest_version`). Mesmo conteúdo com outro nome, ou
   conteúdo diferente, não é repetição: `not_latest_version`. **Postgres 1b:** índice único em
   `(project, previous_source_id, content_hash, name)` e a verificação "ninguém tem esta como anterior" na mesma transação.
   Captura SEM `previousSourceId` continua sem chave (duas capturas iguais dão duas fontes, como antes).
2. **A ligação anterior→versão vive no armazém da API (`SourceRecord.version/previousSourceId`), não no log do núcleo.** O item
   `source` do schema `research@1` tem campos fixos; acrescentar `previousSourceId` obrigaria a mudar o schema (e a versão
   dele). Custo: a cadeia de versões não se reconstrói só do log do núcleo. Se o Claude 1 quiser a ligação no log (por
   exemplo para o critério 20 do 0.6.0), proponho `research@2` com o campo; diz-me.
3. **Texto novo igual ao da anterior é aceite** (uma versão sem diferenças); não há código no contrato para o recusar.
4. **`listSources`** devolve por ordem de captura, sem `text`; projeto vazio = `[]`. `version` é sempre devolvida (o contrato a
   deixa opcional; os fixtures do contrato têm `source` sem `version`, o teste de conformidade tolera as duas).
5. **Anterior inexistente:** 404 `not_found`; nada é escrito (testado: lista, auditoria e versão do núcleo iguais).

### 11.2 Parte B: respostas antes de codar o 0.6.0 (sem código; estimativas, nada medido)
Tamanhos: **S** = uma rodada pequena; **M** = uma rodada; **L** = mais de uma. Contam código + testes + mutações.

**1. O núcleo já suporta editar, arquivar e substituir um item ACEITE?** Sim, com as operações que já tem. Falta API, contrato e pipeline.
| Caso | No núcleo hoje | Novo | Custo |
|---|---|---|---|
| Corrigir | `update_item` (`content`, com `before` para conflito); a evidência antiga fica (`evidence` só acrescenta); uma entrada no log | rota `editItem`; `canEdit`; suporte `unchecked` DERIVADO (item cujo conteúdo mudou depois da criação); `no_change`/`empty_text` | S-M |
| Arquivar | `retire` (`retired`, `reason`), reversível por `retired:false` | rota `archiveItem`; `canArchive`; recusa com a lista dos afetados (`relation_touches_adopted` hoje não diz quais); filtro `includeArchived` | S |
| Substituir | UM change atómico com 3 operações: `create_item` (novo, com a citação nova) + `create_relation supersedes` (já existe em `research@1`: `sameType`, impacto alto) + `retire` do antigo | proposta `supersede` na API e na elegibilidade (código de bloqueio próprio); o pipeline recebe os itens aceites da fonte anterior e devolve `supersedes: itemId` | M-L |
| Desfazer substituir | `compensate` já inverte as 3 operações numa só entrada (reativa o antigo, aposenta a relação e o novo) se nada os tocou depois | testes ponta a ponta | S |
O que NÃO existe: o estado `superseded` (em `research@1` o `claim` só tem `provisional|active`). **Proposta:** não criar o estado; "substituído" = item aposentado COM uma relação `supersedes` ativa a apontar para ele, e "arquivado" = aposentado SEM ela (derivado na vista, nunca guardado). Se preferires estado explícito: `research@2` e um mecanismo de migração (o campo `migrations` existe mas está reservado e vazio): M extra. O critério 7 ("UMA entrada") já é garantido por o change ser atómico. Critério 4/9 (frase desapareceu → arquivar) faz-se POR CÓDIGO, sem modelo: para cada item aceite com citação na fonte N, se a citação já não se encontra no texto da N+1, propõe-se arquivar (M, depende da cadeia de versões já feita). Critério 20 (propriedade): o núcleo já tem a propriedade "estado = dobra do log"; é estendê-la às novas sequências (S).

**2. `supersede`: proposta, relação, ou os dois?** Os dois, como recomendas. A proposta é o que se decide (um change com as 3 operações, impacto alto: nunca entra em lote). A relação `supersedes` é o que se guarda (já existe, com `basedOn` obrigatório `from` e `to`). O estado "substituído" sai da relação, não de um campo.

**3. Histórico em grafo (ramos "E se?" e merge).** Estimativa, sem implementar. Cada entrada do log tem hoje um `prevHash`; `reconstruct` dobra por `version` sequencial; a obsolescência compara `lastVersion > baseVersion`. Um ramo pode ser **outra cadeia linear** com ponteiro para o ponto de bifurcação (hash da entrada pai), e o merge **uma entrada normal** na cadeia de destino com um campo opcional `mergedFrom {ramo, hashDaCabeça}` (dois pais). O merge repete as mudanças do ramo sobre o destino com `baseVersion` = bifurcação; os conflitos são as `staleReasons` que já existem. **Hashes:** `canonicalize` omite campos `undefined`, logo entradas lineares existentes mantêm o mesmo hash (o `golden-hashes.test` vigia); só entradas novas levam o campo. **Impacto:** núcleo M (registo de ramos, verificação de cadeia a partir do ponto de bifurcação, repetição das mudanças); armazém/Postgres M (`branch_id`, versões por ramo); API e interface L (todas as rotas ganham ramo). **Risco:** desfazer e "versão" deixam de ser globais. **Recomendo** começar por "E se?" como ramo descartável (nunca se funde: adotar = repetir as mudanças no principal), que cobre o caso principal sem merge de dois pais.

**4. Contexto do Project Atlas** (cada ponto precisa de decisão tua e do Claude 1 antes de código):
- **Relações tipadas.** O vocabulário é dado do schema, e o contrato já trata `StateRelation.kind` como texto livre (0.3.0), por isso o CONTRATO não muda. `research@1` já tem `supersedes`, `challenges` (com `contradicts`), `supports`, `affects`. Acrescentar `tensions`, `blocks`, `reinforces`, `depends_on` é um `research@2` (cada um com os seus extremos, impacto e base; "tensão" separada de "contradição" por ser outro tipo). Só vale para projetos NOVOS até existir migração de schema (reservada, não implementada): M.
- **Valores com validade no tempo.** O núcleo tem atributos `number` e `datetime`. Proposta: tipo de item `value` com `subject`, `amount`, `unit`, `validFrom`, `validTo`; os dois preços do exemplo são dois itens ativos de janelas que não se sobrepõem. Sobreposição de janelas no mesmo `subject` detetada POR CÓDIGO e mostrada como conflito. Os números e as datas só entram se o código os reencontrar na citação (analisador estrito; formatos `0,02` e `0.02` são o ponto frágil). M.
- **Condição de risco atingida.** O modelo só extrai o limiar (`metric`, `operator`, `threshold`) e a observação (`metric`, `value`, `at`) com citações; "atingida" é função PURA do núcleo, resultado derivado e nunca gravado como afirmação do modelo. S-M.
- **Aprovação de uma aresta.** Já temos o mecanismo: uma aresta é uma relação, proposta pelo modelo e aceite por uma pessoa (o `LogEntry` guarda `appliedBy` humano, política ou sistema). Proposta: o cálculo de impacto percorre SÓ arestas cujo `appliedBy` é humano e que não são `accept_provisional`; aresta só proposta, aceite por política ou provisória NÃO conta. Aresta criada por humano conta. O resultado diz quantas arestas ficaram de fora e quais. S-M.
- **Itens derivados (contas).** O contrato exige uma citação por item; uma conta não tem frase própria. Proposta de desenho: item `derived` com `inputs` (relação `derived_from`, hoje só vai para `note`/`source`: pede alargar) e `formula` numa gramática mínima avaliada POR CÓDIGO (sem `eval`); o resultado nunca vem do modelo. A "evidência" é herdada: as citações das entradas, cada uma aprovada por uma pessoa. A regra do contrato passaria a "citação própria OU `derived` com todas as entradas aprovadas e citadas", e cada entrada é um alvo tocado pelo item, logo mudar uma entrada torna a conta obsoleta pelo mecanismo `stale` que já existe. **[C1]** isto pede mudança em `checkProposalInvariants` e em `ProposalView` (campo `derivedFrom`). M-L.

**Ordem que sugiro para o 0.6.0:** (1) arquivar e corrigir (S-M, sem schema novo); (2) substituir + arquivar por desaparecimento da frase; (3) só depois, o que mexe no schema (`research@2`: relações, valores com validade, derivados). Ramos/merge ficam depois de tudo.

## 12. Rodada 6 (contrato 0.6.0): arquivar e corrigir. CRITÉRIOS (antes do código)
Estado: **implementado e testado no shim** (ver §12.6). Os critérios abaixo são os originais; onde §12.5 e §12.6 os alteram, valem estes.
Cada critério abaixo vira pelo menos um teste que falha se a regra for violada. **[C1]** = precisa de resposta do Claude 1 no contrato.

### 12.1 Arquivar (`archive`)
- **A1** Item existente e não aposentado → fica `retired` no estado, sai da lista ativa, continua no histórico e na leitura com `includeArchived`. UMA entrada no log.
- **A2** *[C1, proposta minha]* Arquivar aposenta TAMBÉM, na mesma entrada, as relações ativas que tocam o item. Invariante: nunca há relação ativa com um extremo aposentado. Sem isto o grafo ficaria com arestas penduradas.
- **A3** Item inexistente → `not_found` (404); item já aposentado (arquivado OU substituído) → `already_archived` (409). Nada se escreve (fontes, log, auditoria, versão do núcleo iguais).
- **A4** *[C1]* motivo: opcional no pedido; sem ele a API grava um motivo fixo (o núcleo exige `reason` não vazio).
- **A5** Desfazer repõe o item e as relações que o arquivar aposentou, numa entrada compensatória (o `compensate` do núcleo já inverte `retire`).
- **A6** Propostas pendentes que tocam o item (atualização ou relação) ficam `stale` pelo mecanismo existente; aceitá-las dá `stale` (409).
- **A7** Dois arquivos do MESMO item ao mesmo tempo: exatamente um passa, o outro `already_archived`; arquivar e corrigir o mesmo item ao mesmo tempo: o mesmo. Escritas contíguas (fila do projeto).
- **A8** Repetir um arquivar já feito é erro `already_archived`, nunca sucesso silencioso.

### 12.2 Corrigir (`correct`)
- **B1** Um único change humano com `create_item` (novo id, MESMO tipo do antigo, estado inicial de criação humana: `claim`→`active`, `assumption`/`decision`→`adopted`, `question`→`open`) + `create_relation supersedes` (do NOVO para o ANTIGO) + `retire` do antigo (com a cascata das suas outras relações ativas, como em A2). UMA entrada no log.
- **B2** NUNCA edita em silêncio: o `content` do item antigo nunca muda e o change não contém `update_item`. Teste lê as operações gravadas.
- **B3** A citação nova é verificada POR CÓDIGO contra o texto da fonte do item antigo (o snapshot que a evidência dele cita). Não encontrada → `quote_not_found`; nada se escreve. Não há chamada ao modelo nem ao fornecedor (teste: modelo sem passos, qualquer chamada falha).
- **B4** *[C1]* citação ambígua (mais de uma ocorrência): mesma regra da extração (aceita e marca ambígua?). Texto igual ao do antigo: recusado como `invalid_request`/`no_change`?
- **B5** O item novo nasce com suporte `unchecked` (ninguém verificou que a citação sustenta o texto novo, só que existe), como o `accept_edited` do núcleo; a vista diz isso.
- **B6** "Substituído" = aposentado COM relação `supersedes` ativa a apontar para ele; "arquivado" = aposentado SEM ela. Derivado na vista, nunca guardado; desaparece com o desfazer.
- **B7** Desfazer repõe o antigo e as relações, aposenta o novo e a relação `supersedes`, numa entrada; conflito (algo tocou o novo ou o antigo depois) → `conflict` (409), nada se escreve.
- **B8** Item inexistente → `not_found`; antigo já aposentado → `already_archived`; texto vazio → `invalid_request`.
- **B9** *[C1]* corrigir cita sempre o snapshot da fonte DO ITEM; citar uma versão mais recente da fonte fica para a rodada de "substituir" (não há `sourceId` no pedido, salvo decisão contrária).

### 12.3 Transversais
- **C1** *[C1]* a pilha de desfazer passa a incluir as entradas humanas `archive`/`correct` (hoje só as aceites de agente). Proposta: uma só pilha por versão do log; `capture_source` não é desfazível e é ignorada na escolha do topo (toca só a fonte nova, nunca conflita).
- **C2** `canUndo` e o alvo do desfazer coerentes com C1; entrada desfeita aparece como desfeita no histórico.
- **C3** *[C1]* ações de auditoria novas (`archive_item`, `correct_item`) no enum do contrato; cadeia de hashes da auditoria e do núcleo continuam a verificar.
- **C4** Todas as respostas validadas por `ResponseSchemas`; nenhuma rota chama o fornecedor.
- **C5** *[C1]* a vista de item leva `archived`/`replacedBy`/`replaces` (derivados)? e a lista de estado aceita `includeArchived`?
- **C6** Reparos da rodada 5 (FEITOS e testados): igualdade `TEXT_KIND.hashOf` = `putContent` (guarda + teste com NFD, CRLF, BOM, emoji, 5000 caracteres; se discordarem: 500 `internal`, nada escrito); `listSources` por ordem de captura e `saveSource` com índice único `(previousSourceId, contentHash, name)` no armazém, ambos na suíte de conformidade que o Postgres 1b tem de passar. **O Postgres 1b ainda não existe**: o que fica provado é o contrato do armazém, não o SQL.
- **C7** Mutações previstas: arquivar sem cascata; corrigir como `update_item`; sem a relação `supersedes`; relação ao contrário; citação não verificada; antigo não aposentado; desfazer que não repõe; `already_archived` engolido; `not_found` como 500; fora da fila; suporte `full` em vez de `unchecked`; fornecedor chamado.

### 12.4 Perguntas ao Claude 1 (o contrato 0.6.0 tem de as responder)
1. Rotas, corpos e respostas de `archive` e `correct`, e o HTTP de `quote_not_found` (400 ou 422?) e `already_archived` (409).
2. A2 (cascata de relações) e A4 (motivo opcional).
3. B4 (ambígua, texto igual) e B9 (sem `sourceId`).
4. C1/C2/C3/C5 (pilha, estado desfeito, ações de auditoria, campos da vista).
5. Corrigir o `package.json` do contrato: diz **0.2.1** mas `CONTRACT_VERSION` diz 0.5.0 (e o pedido pede 0.6.0). Cópia do contrato é só dele; eu não o altero.
6. Fixture `captureSource.source` sem `version` (rodada 5, ponto 1).

### 12.5 Respostas do Claude 1 (2026-12-02) e o que mudou nos critérios
Confirmados por ele: cascata de relações ao arquivar (numa só entrada; o `undo` repõe item e relações), suporte `unchecked` no item corrigido, pilha de desfazer com arquivar/corrigir e sem `capture_source`, "arquivado"/"substituído" derivados.
O contrato 0.6.0 fixa (segundo o texto dele; **o zip do contrato ainda não me chegou**): `POST /projects/:p/items/:i/archive` (corpo `{}`) e `POST .../items/:i/correction` (corpo `{ text }`, 1–5000 aparado); resposta 200 `ItemChangeResponse {itemId, newItemId|null, retiredRelationIds[], log}`; item inexistente 404 `not_found`; item já retirado 409 `not_allowed` + `block: already_archived`; texto igual ao atual depois de normalizar 409 `not_allowed` + `block: no_change`; texto vazio ou longo 400 `invalid_request`; `StateItem.canArchive/canCorrect` (a API devolve sempre), `StateView.retired` (`RetiredItem`), ações `archive_item` e `correct_item`.
**Alterações aos meus critérios:**
- **`quote_not_found` sai** (B3 e B8): corrigir NÃO leva citação nova. O item novo herda as referências de evidência do antigo (o snapshot da fonte não mudou), com suporte `unchecked`; nenhuma chamada ao modelo.
- **B4** resolvido: texto igual depois de normalizar → 409 `no_change`; não há citação ambígua. **B9** deixa de existir.
- **A3/B8** passam a usar os códigos do contrato (`not_allowed` com `block`), não `already_archived` como código de erro.
- **Corrigir não move relações:** o antigo é retirado COM as suas relações (como arquivar) e `retiredRelationIds` devolve-as; a pessoa volta a ligar o item novo. Concordo com a proposta dele.
- **Ids únicos em `state.items`:** garantido por construção (o estado é um `Map` por id e `create_item` com id existente é `item_exists`, também dentro do mesmo change). O teste do caso "dois `create_item` com o mesmo id no mesmo change" ainda não existe: entra nesta rodada.

### 12.6 Rodada 6, parte 2: o que foi feito e decidido
Todos os critérios A1–A8, B1–B9 (com as alterações de §12.5), C1–C7 têm teste em `packages/api/test/archive.test.ts` (27 testes) e na sequência HTTP real de `main.test.ts`. Mutações: ver relatório.
Decisões minhas (**[C1]** = o Claude 1 deve confirmar):
1. **`supersedes` emitida não é retirada na cascata.** Sem isto, corrigir um item já corrigido apagava o registo de que o primeiro foi substituído (mostrava «arquivado»). Exceção explícita à invariante «sem relação ativa com extremo aposentado». [C1]
2. **`state.relations` esconde arestas com extremo aposentado** (inclui a `supersedes`); a substituição aparece em `retired[].supersededBy`. [C1]
3. **Itens criados por mudança desfeita não aparecem em `retired`.** [C1]
4. **Provisório sem evidência → `canCorrect` recusa (`core_refused`)**; arquivar continua permitido. [C1]
5. **Motivos fixos** («Arquivado pela pessoa», «Corrigido pela pessoa: substituído por um item novo»): o contrato não tem campo de motivo.
6. **`retired` sempre devolvido** (também `[]`). A fixture `captureSource.source` não tem `version`, a API devolve sempre. [C1]
7. **Recusa do núcleo numa mudança humana** → 409 `not_allowed/core_refused`, nunca 500.
8. **Conflito honesto na pilha:** depois de arquivar e desfazer um item, desfazer a aceitação antiga da relação que o tocava dá conflito (o núcleo vê alvos tocados depois). `canUndo` fica false. Pode surpreender na interface; a alternativa seria o núcleo tratar pares arquivar+desfazer como neutros (decisão do núcleo, não tomada).
9. **Ids únicos:** teste novo em `core/test/validate.test.ts` (mesmo id duas vezes no mesmo change → `item_exists`/`relation_exists`).
**Não provado:** vitest real nesta parte; Postgres 1b (não existe); integração com o front; Windows.

## 13. Rodada 7 (contrato 0.7.0): voltar no tempo
Critérios T1–T10 do Claude 1 (`criterios-voltar-no-tempo.md`) implementados; testes em `packages/api/test/timetravel.test.ts` (13) e na sequência HTTP real de `main.test.ts`.

### 13.1 Resposta à pergunta 5: o núcleo guarda o suficiente para `removed.reason`?
**Sim, sem estado novo.** `archived` e `superseded` saem do estado reconstruído em B (retirado + relação `supersedes` ativa a apontar para ele ⇒ `superseded` com `supersededBy`; senão `archived`). `undone` vem da AUDITORIA da API (a entrada `undo` guarda em `targetId` o `changeId` desfeito), não do núcleo: o núcleo só tem a entrada compensatória. Isso basta porque `at` é o seq da auditoria. **Consequência:** o Postgres 1b tem de guardar a auditoria com `coreVersion` e `targetId` (já faz parte do contrato do armazém); sem a auditoria não há «desfeito».

### 13.2 Decisões minhas ([C1] = Claude 1 confirma)
1. **`at` = seq da auditoria**, não versão do núcleo (é o que a interface vê no histórico). A versão do núcleo sai da maior `coreVersion` até N. [C1]
2. **`headHash` do estado passado** = hash da entrada do núcleo nessa versão (null no início). Anda também na captura de fonte (a fonte é uma entrada do núcleo, invisível na vista); por isso a propriedade `changesState=false ⇒ igual` compara itens/relações/retirados, não `headHash`. [C1]
3. **Item alterado no sítio** (mesmo id, texto diferente) não é representável no diff (`added/removed` por id). A API não produz isso (corrigir cria item novo); o diff só garante a propriedade «aplicar o diff a A dá B» para históricos feitos pela API. Se o research@2 trouxer `update_item` aceite, o contrato precisa de `changed`. [C1]
4. **Validação estrita:** `at`, `from`, `to` só dígitos (até 15); `?at=` vazio, `1.5`, `1e2`, ` 2`, `-1` e parâmetros a mais → 400; nunca 500. Ordem em `/diff`: inválido ou `from >= to` → 400, depois `to` além da cabeça → 404.
5. **Sem cache** (reconstrução O(versão) por pedido). Aceitável até ~milhares de entradas; o cache fica para quando medirmos. Cache seria seguro porque as entradas passadas são imutáveis.
6. **Escrita do núcleo fora da API** é invisível no passado até à entrada auditada seguinte (ver INVARIANTS).
**Não provado:** vitest real; Postgres; carga (reconstrução em histórico longo); front.

## 14. Rodada 8: adaptador Ollama (modelo local) na porta do modelo
Pedido do Claude 1 (critérios O1–O10, escritos por ele antes do código). Só mais um adaptador da `ModelPort`, ao lado do Kimi; sem dependências novas; sem tocar no núcleo, no pipeline nem no contrato.

### 14.1 Critérios → onde está o teste (`packages/ai/test/ollama-adapter.test.ts`, 51 testes)
- **O1** suíte de contrato da porta (`contract.ts`) contra o adaptador com um «servidor Ollama» que segue o roteiro (e um teste a provar que esse servidor discrimina).
- **O2** corpo real enviado ao transporte falso: `POST {host}/api/chat`, `model`, system + mensagens, `stream:false`, `format` = schema, `options` {temperature, seed, num_predict}; sem `authorization`.
- **O3** o JSON sai como veio, também quando não obedece ao schema; não-JSON (cerca de código, texto à volta, vazio) → `provider_error` não retentável, sem repetir.
- **O4** um teste por linha: recusada, 404, 500 (repete com espera crescente), tempo esgotado, 400 (+ rede, 401/403/413/422, 204).
- **O5** abort: já abortado (transporte não chamado), a meio (com limite de tempo no teste), durante a espera entre tentativas, e depois da resposta.
- **O6** contagens do Ollama; sem elas, estimadas POR CIMA, `estimated:true`, nunca 0 (também com 0, negativos, NaN e texto), cada contagem em falta estimada à parte.
- **O7** um segredo plantado no system, na mensagem, no schema, na resposta e no corpo de erro nunca aparece em nenhuma mensagem de erro (9 caminhos de erro).
- **O8** só importa `@sift/core`, `../ports` e `./kimi`; não lê `process` nem faz `fetch`; `package.json` com as mesmas dependências; o teste de arquitetura de `ai` continua a passar.
- **O9** só `127.0.0.1`, `localhost`, `[::1]` sem opt-in; outra máquina exige `OLLAMA_ALLOW_REMOTE=1` (exatamente «1»); construir à mão não contorna; também recusa `localhost.evil.com`, `127.0.0.1.evil.com`, `0.0.0.0`, credenciais, caminho, esquema que não seja http(s).
- **O10** 28 mutações, todas mortas (lista no relatório).

### 14.2 Decisões minhas ([C1] = Claude 1 confirma)
1. **Exportação por subcaminho, não por `index.ts`.** `@sift/ai/adapters/ollama` (como o Kimi). Exportar o adaptador pelo `index.ts` faria todo o consumidor de `@sift/ai` carregar código de rede/ambiente, contra a fronteira do pacote. Pedido dizia «exportar em `index.ts`». [C1]
2. **Texto que não é JSON é ERRO** (o pedido manda), ao contrário do Kimi, que o devolve como string. O pipeline recebe `provider_error` em vez de `schema_invalid`: o eval mostrará estes casos como falhas de fornecedor, não de schema. Se quiseres a mesma contagem que no Kimi, muda-se numa linha. [C1]
3. **Custo 0 por ser local** (`LOCAL_PRICES` em `cost.ts`). Não é «sem teto»: `CostGuard` continua a exigir `maxUsd` e `maxTotalTokens` e o teto de TOKENS corta (testado). O de dólares nunca dispara com preço 0.
4. **Schema também no texto do system** (a doc do Ollama recomenda ancorar a resposta), além do `format`. O pedido do Claude 1 não o pedia; por isso o system enviado COMEÇA pelo original e tem o schema a seguir.
5. **Tempo limite por omissão 300 s e 2 tentativas** (modelos locais são lentos; 3×120 s do Kimi seria demais).
6. **`prompt_eval_count`/`eval_count` = 0 contam como «não informado»** e são estimados: o Ollama dá 0 ou omite a de entrada quando o prompt veio do cache (comportamento que conheço mas NÃO confirmei na documentação), e o custo nunca pode ser 0.
7. **404 = «modelo não instalado»** mas a mensagem diz também «ou o endereço não é um servidor Ollama», porque o 404 pode ter as duas causas.
8. **Contrato**: `runModelPortContract` ganhou o parâmetro `unscriptedCode` (um servidor real não tem «roteiro»: recusa o pedido não previsto com `provider_error`, os modelos de teste com `no_response`). Os modelos de teste não mudam.
9. **Sem `onRaw` / gravação de respostas** (o Kimi tem, para repetir offline): fora de âmbito; se o eval local o quiser, é outra rodada.

### 14.3 NÃO confirmado
- A forma do corpo de erro do Ollama e o 404 de modelo inexistente em `/api/chat` (a documentação não define respostas de erro): tratei por ESTADO HTTP e nunca leio o texto do erro.
- Que o `format` com schema seja aceite por TODOS os modelos/versões do Ollama (é recente; modelos «thinking» podem pôr o texto em `message.thinking` e deixar `content` vazio, o que dá erro não retentável com `done_reason`).
- Que o `fetch` do Node devolva `ECONNREFUSED` em `error.cause.code` no Windows do Osvaldo (é assim no Node; não testado lá).
- Nada foi corrido contra um Ollama real: só transporte falso. O eval contra o Ollama, se for feito, é EXPLORATÓRIO, não a corrida de aprovação, e não substitui nem escreve o relatório de aprovação do Kimi.

### 14.4 Por decidir
- Ligar `SIFT_MODEL=ollama` na API (`start.ts`/`loadConfig`): não pedido; fica para o Claude 1 decidir.
- Qual modelo local usar e se vale a pena correr o eval exploratório (o Osvaldo tem de ter o Ollama instalado e o modelo descarregado).

## 15. Rodada 8b: fechar o adaptador Ollama (critérios escritos ANTES do código)
Pedido do Claude 1: duas correções e uma verificação, nada mais.
- **C1 (corrige a decisão 2 de §14.2).** O adaptador NÃO julga o conteúdo: texto devolvido pelo modelo sai como string tal como veio (JSON válido, também em cerca de código como no Kimi, sai como JSON); quem rejeita é o pipeline. Só há erro se não houver texto nenhum: `message.content` ausente ou vazio/só espaços, com mensagem clara. Testes: (a) texto não-JSON devolvido sem erro e sem alterações; (b) vazio/ausente → erro claro; (c) o pipeline (`extractFromSource`) recusa esse texto (`schema_invalid`, nada entra, o verificador não é chamado). Mutação: voltar a lançar erro para não-JSON.
- **C2 (verifica a decisão 3).** Custo 0 só quando o host é a própria máquina (`localhost`, `127.0.0.1`, `[::1]`). Qualquer outro host: o custo NÃO é 0 — `OllamaModel.prices()` lança «custo desconhecido» se não houver tabela de preços explícita (`OllamaConfig.prices`), e `describe().costUsd` é `null` (desconhecido). Testes: loopback → 0 nos três nomes; remoto (`10.0.0.5`, um domínio, `localhost.evil.com`, `127.0.0.1.evil.com`) → desconhecido; remoto com tabela explícita → essa tabela. Mutações: aceitar por `includes('localhost')`; esquecer `[::1]`; remoto com custo 0.
- **C3 (não muda).** Nada em `packages/core`; sem dependências novas; o texto da fonte só vai para o host configurado (loopback por omissão); sem chaves em ficheiros; `SIFT_MODEL=ollama` e o modelo local continuam POR DECIDIR (não ligados).


## 16. Postgres 1b (persistência real): Fase A aprovada, Fase B em curso
Plano e critérios: `docs/POSTGRES-1B-FASE-A.md` (aprovado pelo Claude 1 com 5 correções). Esta secção regista o que foi decidido e o estado de cada passo; cresce a cada passo da Fase B.

- **D3 (decidida: sim).** O motor do livro-razão vive em `packages/core/src/engine.ts` (`LedgerEngine`) sobre uma porta de armazenamento (`LedgerStorage`/`LedgerTx`), TypeScript puro, sem BD nem dependências. `@sift/engine` como pacote à parte foi rejeitado: criaria ciclo com `core/testing`. Condições do Claude 1: (a) os testes do core passam SEM edição, hashes dourados incluídos; (b) `InMemoryLedger` mantém a interface pública (`@sift/schemas` e `@sift/ai` importam-no; `Outcome`, `ReviewInput`, `LedgerDeps` continuam a sair de `@sift/core/testing`); (c) `statusOf`/`stateAt` do `InMemoryLedger` continuam síncronos.
- **Porta assíncrona, `InMemoryLedger` síncrono onde importa.** O motor fala com a porta por `Promise` (o Postgres é assíncrono); o `InMemoryLedger` implementa a porta sobre os seus arrays e continua a expor `statusOf`/`stateAt` síncronos. `openChanges()` devolve as propostas pendentes (`proposed`/`deferred`) em ordem de inserção.
- **Estado do passo 1 (motor no core).** Feito: 54 ficheiros de teste/829 testes pré-existentes passam sem edição + 1 ficheiro novo (`engine-guards.test.ts`, 2 testes) = 55/831; `tsc` limpo. Mutações no motor: 12 (ver relatório); 2 sobreviveram à primeira passagem (revisor não-humano a rejeitar/adiar; stale ao aceitar com operações editadas) e foram fechadas com testes novos.
- **Ainda por decidir pelo Osvaldo, por escrito:** D1 (driver `pg@8.23.1` exato + `@types/pg@8.23.1` dev, ou `postgres@4.3.0`), D5 (`saveSource` imutável também na memória), D6 (versão do Postgres e como arranca no Windows). Sem D1 não se instala nada (regra 3 do plano de integrações).
- **Estado do passo 2 (esquema, migrações, runner; `packages/storage`).** Feito sem driver e sem `package.json` (o `package-lock.json` não muda). Três mudanças em relação à Fase A, para revisão: (1) conteúdo em `bytea` e dados escritos por pessoa/IA em JSON como `text`, porque o `text` do Postgres recusa o carácter nulo que o contrato aceita; (2) unicidade de versões de fonte e de idempotência por sha256 calculado na aplicação (evita o limite de tamanho do índice); (3) os ficheiros vivem em `packages/storage` e não em `apps/api/src/pg` (estrutura nova).
- **Nota para o passo 4:** «diferença zero» entre memória e Postgres tem de ser igualdade profunda do JSON, não de bytes: ao recarregar do texto canónico, a ordem das chaves vem ordenada.
- **D1, D5 e D6 continuam por responder** (25/12). Nada foi instalado.
