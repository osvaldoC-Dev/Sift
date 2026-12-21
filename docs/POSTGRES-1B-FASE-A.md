# Postgres 1b: persistência real. Fase A (critérios e plano, sem código)

Estado: **proposta para revisão do Claude 1 e validação do Osvaldo. Nenhum código, nenhuma dependência instalada.**
Autor: Claude 2 (dono da base de dados). Data: 2026-12-19.

**Objetivo:** trocar o «fundo» (memória) por Postgres sem a web notar. O contrato `@sift/contract` 0.7.0 não muda; `?at=N`, `/diff`, versões de fonte, arquivar e corrigir dão exatamente os mesmos resultados. Sem `DATABASE_URL`, a API arranca em memória como hoje.

**O que verifiquei hoje (para a Fase B não ser só teoria):** neste ambiente consigo arrancar um PostgreSQL 16.15 real na porta 5433 (como utilizador não-root) e o registo npm responde. Por isso a Fase B pode correr a bateria contra um Postgres a sério, não contra um simulador. Li também `docs/PLANO-DE-INTEGRACOES.md` (colado pelo Osvaldo em 20/12): esta Fase A cumpre as regras 1 (nada de BD no core), 3 (driver só com aprovação escrita), 4 (papel: persistência real; critério de saída: bateria idêntica em memória e Postgres), 6 (texto de fontes nunca em logs/erros) e 7 (testes, mutações e secção em `OPEN-DECISIONS.md`, que escrevo na Fase B). O pgvector (linha 4) depende desta entrega e a tabela-projeção prevista não colide com o esquema. **Ponto de tensão com a regra 1: D3 põe um motor em `packages/core`.** Continua TypeScript puro, sem dependências, sem `node:*` e sem BD (só uma interface de armazenamento), mas é o Claude 1 quem decide se isso respeita a regra; se não, a alternativa é um pacote novo sem BD (`@sift/engine`), à custa de um pacote a mais.

---

## 1. O que o Postgres tem de cumprir

### 1.1 A fronteira: `Store` / `ProjectStore` (`packages/api/src/store.ts`)
Já existe e já é a única fronteira: `store-factory.ts` é o único sítio onde os testes escolhem a implementação. Métodos de `ProjectStore`:

| Grupo | Métodos | O que o Postgres guarda |
|---|---|---|
| conteúdo | `putContent`, `getContent` | texto NFC da fonte por hash (imutável) |
| fontes | `saveSource`, `getSource`, `listSources`, `sourceByHash` | registo da fonte (imutável), ordem de captura, índice único `(previousSourceId, contentHash, name)` |
| livro-razão | `state`, `entries`, `proposeChange`, `submitHuman`, `review`, `undo`, `changes`, `statusOf`, `reviewEvents` | log selado com cadeia de hashes, propostas imutáveis, eventos de revisão |
| meta | `saveMeta`/`getMeta`, `saveRun`/`getRun` | referência da proposta à execução; execuções (também as sem propostas) |
| auditoria | `appendAudit`, `audit` | cadeia de auditoria da API (a «linha do tempo» de `?at=N`) |

### 1.2 A lógica do livro-razão hoje vive num ficheiro de TESTE
`InMemoryLedger` (`core/src/testing/ledger.ts`, 262 linhas) é a «especificação executável do que o `db` fará numa transação»: `propose` (idempotência, versão-base, validação, evidência, stale), `review` (decisões, lote, editado), `submitHuman` (conflito otimista), `undo` (compensação), `commit` (versão + log selado + evento + invalidação dos pendentes). É lógica de produção, não de teste. **Reescrevê-la contra o SQL seria a maior fonte de divergência possível.**

**Proposta (decisão D3):** mover esse motor para `packages/core/src/engine.ts`, parametrizado por uma **porta de armazenamento** (interface TypeScript pura; o `core` continua sem saber de BD). `InMemoryLedger` passa a ser o motor + armazenamento em memória; o Postgres é o motor + armazenamento SQL. As regras ficam escritas uma só vez; o que se prova é que os dois armazenamentos cumprem a porta. Os 190+ testes do `core` provam que mover o motor não muda o comportamento. Alternativa rejeitada: copiar a lógica para o pacote do Postgres.

Porta (esboço; tudo dentro de UMA transação do chamador):
`head()`, `lastEntryHash()`, `entries(upToVersion?)`, `appendEntry(entry)`, `getChange(id)`, `putChange(change)`, `openChanges()`, `reviewsOf(changeId)`, `appendReview(event)`, `idempotency.get/put(scope, key)`, `contents: ContentReader`.

### 1.3 Invariantes (`docs/INVARIANTS.md`): quem as garante
| Invariante | Garante a BD | Continua no código |
|---|---|---|
| 1 único caminho de escrita | via `ProjectStore` + lock (ver §3) | validação (`prepareChange`, `analyzeChange`) |
| 2 log imutável, append-only, encadeado | triggers: sem UPDATE/DELETE/TRUNCATE; `PK (projeto, versão)`; trigger de inserção exige `versão = anterior+1` e `prev_hash = entry_hash anterior` | **cálculo** do hash (`sealEntry`), `verifyChain` |
| 3 propostas imutáveis; status derivado dos eventos | `changes` e `review_events` só de acrescentar | `deriveStatus`; coluna-projeção `status` mantida na mesma transação (D4) |
| 4, 10–13, 15 proveniência, derivados, supportVerdict | nada (são regras de domínio) | `validate`/`review` (sem alteração) |
| 5 evidência existe na fonte imutável | `contents` imutável; `contents.hash` não se altera | `verifyEvidence`; a API confere `putContent(texto) == contentHash` |
| 9 desfazer = novo change | log só acrescenta | `compensate` |
| 14 fronteiras de pacotes | — | teste de arquitetura (alargado: só `api/src/pg/` importa o driver) |
| API: fontes imutáveis; ordem de captura; índice único de versões | sim (trigger + índice parcial único + identity) | lógica de versões da captura |
| API: auditoria encadeada, `coreVersion` aponta para entrada real | `FK (projeto, core_version) → log_entries` | `auditHash` (cálculo) |
| ids únicos (`item_exists`/`relation_exists`) | — (não há tabela de itens, ver 2.3) | `validate` contra o estado |

### 1.4 Semânticas finas da memória que o Postgres tem de reproduzir (o que a bateria vai vigiar)
- `listSources`: ordem do PRIMEIRO `saveSource` de cada id. `sourceByHash`: a MAIS RECENTE com esse hash.
- `saveSource` de um id já existente: **hoje a memória sobrescreve em silêncio.** O pedido diz «fontes nunca se alteram». Proposta (D5): regravar um registo idêntico é no-op; diferente → erro `immutable_violation`; ajusto a memória e o teste de `store.test.ts` na Fase B (a API nunca regrava, por isso nada visível muda).
- `proposeChange` com a mesma `idempotencyKey` devolve a proposta já criada (também após reiniciar); `submitHuman` guarda o resultado (inclui recusas) por chave.
- Todas as cópias devolvidas são isoladas (mudar o retorno não muda o armazém).
- **Timestamps como TEXTO ISO, nunca `timestamptz`:** `appliedAt`/`at` entram nos hashes; `timestamptz` reescreve `…:00Z` como `…:00.000Z` e partia a cadeia ao recarregar.
- Ordem de leitura que a API já assume e fica documentada: **primeiro `audit()`, depois `entries()`** (o log nunca fica atrás da auditoria que o referencia).

---

## 2. Esquema proposto

### 2.1 Tabelas (todas com `project_id`; nenhuma consulta sem ele)
```
projects        (id PK, schema_key, schema_version, schema_sha256, created_at text)
contents        (project_id, hash, text NOT NULL, PK(project_id, hash))                      IMUTÁVEL
sources         (project_id, id, seq identity, name, content_hash, origin_type, origin_label,
                 origin_run_id, captured_at text, created_at text, version int, previous_source_id,
                 PK(project_id, id), FK (project_id, content_hash) -> contents,
                 UNIQUE (project_id, previous_source_id, content_hash, name) WHERE previous_source_id IS NOT NULL)   IMUTÁVEL
log_entries     (project_id, version int, change_id, entry jsonb, entry_hash, prev_hash,
                 PK(project_id, version), UNIQUE(project_id, change_id))                     APPEND-ONLY + trigger de cadeia
changes         (project_id, id, seq identity, change jsonb, status text,  PK(project_id, id)) proposta IMUTÁVEL; só `status` (projeção) muda
review_events   (project_id, seq identity, id, change_id, decision, reviewer jsonb, at text,
                 applied_version, batch, edited_operations jsonb, reason, reason_code)       APPEND-ONLY
proposal_meta   (project_id, change_id PK, run_id, source_id, ref, verifier_failed)          regravável (upsert)
runs            (project_id, run_id PK, source_id, proposals int)
audit_entries   (project_id, seq int, action, target_id, at text, prev_hash, hash, core_version int NULL,
                 PK(project_id, seq), FK (project_id, core_version) -> log_entries DEFERRABLE) APPEND-ONLY
idempotency     (project_id, scope text, key text, outcome jsonb, PK(project_id, scope, key)) APPEND-ONLY
schema_migrations (version, name, checksum, applied_at)
```
- **Imutabilidade a dois níveis:** (a) triggers `BEFORE UPDATE OR DELETE` (e `TRUNCATE`) que levantam erro nas tabelas imutáveis; (b) um papel da aplicação sem `UPDATE/DELETE` nelas (D7). Os dois são testados.
- **Cadeia no servidor:** trigger de inserção em `log_entries` e `audit_entries` confere `versão/seq = anterior+1` e `prev_hash = hash anterior` (génese para a primeira). O hash em si é calculado no código (um único algoritmo; o SQL não o repete). `verifyChain`/`verifyAuditChain` correm ao reabrir um projeto e nos testes.
- **JSON:** `jsonb` para consulta, com teste obrigatório «gravar → recarregar → `verifyChain` ok» (apanha números, escapes e chaves). Se alguma vez falhar, passa a `text` canónico + colunas extraídas.
- **Texto das fontes:** só em `contents.text`. Nunca em colunas de log, mensagens ou nomes de índice.

### 2.2 Estado: sem tabelas de itens/relações
O log é a fonte de verdade; o estado é `reconstruct(log)`, como hoje. Cache em processo por projeto `{versão, estado}`, estendido de forma incremental com as entradas novas (`applyOperations`, a mesma função). A cache nunca precisa de invalidação: o log só cresce; vários processos continuam corretos porque cada um compara com `max(version)`. Prova: propriedade «estado da cache = `reconstruct(log)`» em históricos aleatórios, incluindo escritas por OUTRO processo. Sem snapshots no 1b (D11): medimos primeiro.
O pgvector, mais tarde, acrescenta uma tabela-projeção `(project_id, item_id, version, embedding)`; não colide com nada acima.

### 2.3 Migrações e como se desfazem
- Ficheiros SQL numerados `packages/api/migrations/NNNN_nome.up.sql` e `.down.sql`; runner próprio pequeno (~100 linhas, **sem dependência**), que regista o checksum de cada ficheiro aplicado e **recusa** se um já aplicado mudou.
- Cada migração corre numa transação com `pg_advisory_xact_lock` (dois arranques ao mesmo tempo não se pisam).
- **Para a frente é o caminho normal.** `.down.sql` existe para desenvolvimento e testes: o runner só o executa com `--allow-down` explícito e **recusa** se houver linhas, a não ser com `--destroy-data`. Em produção, desfazer = restaurar cópia de segurança, não `down`.
- `ensureProject(id, schema)` (só chamado em `start.ts` quando há `DATABASE_URL`): cria o projeto se faltar; se já existe e `schema_key/version/sha256` diferem → recusa arrancar (o log aponta para esse schema).
- Testes: up→down→up dá o mesmo esquema; checksum alterado recusa; `down` com dados recusa; dois runners em paralelo.

---

## 3. Transações e concorrência
- **A fila de escrita (`ProjectLock`) continua a ser a primeira linha** e a única via de escrita dentro de um processo: nada muda no comportamento visível.
- **Segunda linha (nova), para vários processos:** cada escrita é UMA transação que começa por `pg_advisory_xact_lock(hashtextextended('sift:'||project_id, 0))`. Duas escritas em simultâneo, em processos diferentes: a segunda espera, relê o `head` e aplica as MESMAS verificações (stale/conflito) que a fila dá hoje. `PK (project_id, version)` é a rede de segurança se alguém falhar o lock.
- `SET LOCAL lock_timeout = '5s'`; se estoura → resposta `conflict` 409 («tente de novo») com mensagem constante (D12).
- **Atomicidade núcleo + auditoria (decisão D4b):** hoje a API faz `submitHuman` e depois `appendAudit` (dois métodos). Com BD, uma falha entre os dois deixaria uma mudança de estado SEM entrada de auditoria, e a auditoria é o eixo de `?at=N`. Proposta: métodos compostos no `ProjectStore` (`submitHumanAudited`, `reviewAudited`, `undoAudited`, `captureAudited`) que gravam núcleo + auditoria na mesma transação; a memória faz o mesmo em sequência. É interface interna (o contrato HTTP não muda).
- Leituras de várias tabelas: uma transação `REPEATABLE READ READ ONLY` por método.
- Rollback total em qualquer erro; nunca `COMMIT` parcial. O estado em cache só avança DEPOIS do `COMMIT`.
- **Erros e logs (texto das fontes é dado):** consultas sempre parametrizadas; nenhum erro do `pg` é reencaminhado (o `detail` de uma violação única inclui valores!): mapeia-se para mensagens constantes; nunca se regista `params`. O servidor Postgres também escreve `DETAIL` com valores: recomendo `log_error_verbosity = terse` e `log_statement = none` (D10; é configuração do operador, não do código).
- Falha de ligação → `internal` («erro interno»), sem endereço nem credenciais.

---

## 4. Dependência nova: o driver (NÃO instalada; precisa de aprovação escrita)

Verificado hoje no registo npm (`npm view`):

| | **`pg` (node-postgres)** | `postgres` (porsager) |
|---|---|---|
| versão actual | **8.23.1** (modificada 2026-09-30) | 4.3.0 (modificada 2026-12-08) |
| licença | **MIT** | Unlicense |
| dependências diretas | 6 (`pg-pool`, `pg-protocol`, `pg-types`, `pgpass`, `pg-connection-string`, `pg-cloudflare`) | 0 |
| tipos TypeScript | `@types/pg` 8.23.1 (MIT), só devDependency | incluídos |
| Node | ≥ 16 | ≥ 18 |

**Recomendação: `pg@8.23.1`, versão EXATA (`--save-exact`), `@types/pg@8.23.1` em devDependencies, instalação com `npm ci` pelo lockfile.** Porquê: é o padrão, usado pelas bibliotecas de pgvector, dá-me um cliente explícito por transação (preciso de `BEGIN` + advisory lock + várias instruções no mesmo cliente) e tem o comportamento mais previsível. Custo honesto: mais pacotes transitivos (superfície de cadeia de abastecimento) do que o `postgres`, que tem zero. Se o Osvaldo preferir o mínimo de dependências, `postgres@4.3.0` serve igualmente e a escolha só muda uma pasta. Sem ORM, sem ferramenta de migrações, sem mais nada.
Fica FORA da lista de dependências do `api` até haver aprovação por escrito; sem ela, a Fase B nem começa. Atualizações do driver: só com PR próprio.

---

## 5. Como se prova que Postgres e memória se comportam igual (diferença zero)
1. **A suíte inteira da API corre contra os dois.** `store-factory.ts` escolhe a implementação por `SIFT_TEST_DATABASE_URL` (porta 5433). Cada `makeStore` cria um esquema `test_<aleatório>` próprio (migrações aplicadas, apagado no fim): testes isolados e paralelos. Sem a variável, corre só a memória (CI local sem BD continua verde).
2. **Teste diferencial.** Os mesmos 30+ roteiros aleatórios deterministas (reuso o passeio aleatório do `timetravel.test.ts`: capturar, versões, propor, aceitar, lote, rejeitar, arquivar, corrigir, desfazer) correm contra memória e Postgres, com relógio e ids injetados. Depois de CADA passo comparam-se, byte a byte: resposta HTTP (estado + corpo), `/state`, `/state?at=N` para todo o N, `/diff` para todos os pares, `/log`, e um despejo do armazém (`entries`, `changes`, `reviewEvents`, `audit`, `listSources`, metas, runs). **Critério: diferença = 0.** Qualquer divergência é um defeito, nunca «tolerância».
3. **Só-Postgres (a memória não pode):** reabrir sobre a mesma BD recupera tudo e `verifyChain`/`verifyAuditChain` dão ok; idempotência após reiniciar; rollback por falha injetada a meio; dois `Store` (dois «processos») a escrever ao mesmo tempo → exatamente um aplica, o outro vê stale/conflito; cache de um processo vê a escrita do outro; UPDATE/DELETE com o papel da aplicação falham; inserção direta de linha mal encadeada é recusada; isolamento entre projetos; segredo plantado em violação única nunca aparece em erros nem logs.
4. O número de testes e a lista do que a bateria diferencial NÃO cobre vão no relatório da Fase B.

---

## 6. Mutações previstas (cada uma tem de ser apanhada; relato as que sobrevivam)
| # | Mutação | O que a apanha |
|---|---|---|
| 1 | não gravar/ler `previous_source_id` | teste de versões de fonte + diferencial |
| 2 | remover o índice único das versões | teste do índice único |
| 3 | `saveSource` com `ON CONFLICT DO UPDATE` (fonte alterável) | teste de imutabilidade |
| 4 | remover o trigger de `contents` / permitir UPDATE do texto | idem |
| 5 | remover o trigger append-only de `log_entries`, `audit_entries`, `changes`, `review_events` | teste de UPDATE/DELETE (quatro, um por tabela) |
| 6 | remover o trigger de cadeia (versão/prev_hash) | inserção direta mal encadeada |
| 7 | transação sem rollback (commit parcial depois de erro) | falha injetada entre log e evento |
| 8 | núcleo e auditoria em transações separadas | falha injetada entre os dois |
| 9 | sem `advisory lock` | dois `Store` a escrever em simultâneo |
| 10 | sem `PK(project_id, version)` + sem lock | idem (a rede de segurança) |
| 11 | `?at=N` com off-by-one no Postgres (`LIMIT N+1`, `version <= N` vs `< N`) | diferencial por N + propriedade T1 |
| 12 | estado «à data N» lido a partir da cache atual | diferencial depois de escritas |
| 13 | `listSources` ordenada por id; `sourceByHash` a primeira em vez da última | testes de ordem + diferencial |
| 14 | `timestamptz` em vez de texto | reabrir → `verifyChain` falha |
| 15 | `jsonb` a perder um valor (p. ex. número/escape) | gravar→recarregar→`verifyChain` |
| 16 | coluna `status` desalinhada de `deriveStatus` (esquecer o evento `stale`) | propriedade `status = deriveStatus(eventos)` |
| 17 | idempotência não persistida | proposta repetida depois de reabrir |
| 18 | consulta sem `project_id` | isolamento entre dois projetos |
| 19 | cache que não avança com escrita de outro processo | dois `Store` |
| 20 | reencaminhar `err.detail` do driver | segredo plantado em violação única |
| 21 | `lock_timeout` não mapeado (500) | teste de timeout com lock segurado |
| 22 | runner de migrações sem checksum / `down` sem guarda / `up` não repetível | testes de migrações |
| 23 | `ensureProject` aceita schema diferente | teste de arranque |
| 24 | gate: sem `DATABASE_URL` arranca em Postgres (ligado por omissão) | teste de arranque sem variável |

---

## 7. Fora de âmbito (Fase B não toca)
Contrato, interface web, `packages/core` além da extração do motor (D3), pgvector, tabela de itens, snapshots, ligar `SIFT_MODEL=ollama`, qualquer chave ou palavra-passe em ficheiros (a ligação é por `DATABASE_URL`/`SIFT_TEST_DATABASE_URL`; migrações com `SIFT_MIGRATE_DATABASE_URL` opcional).

## 8. Perguntas que precisam de decisão (com a minha recomendação)
| # | Pergunta | Recomendação |
|---|---|---|
| **D1** | Aprovas por escrito o driver `pg@8.23.1` exato + `@types/pg@8.23.1` (dev)? (alternativa: `postgres@4.3.0`) | **Sim, `pg`.** Sem isto a Fase B não começa. |
| D2 | Onde mora o código: `packages/api/src/pg/` (+ `packages/api/migrations/`) ou um pacote novo? | **Dentro do `api`**: só esse diretório importa o driver (teste de arquitetura). Evita dependência circular com `ProjectStore`. |
| D3 | Extrair o motor do livro-razão de `core/src/testing/ledger.ts` para `core/src/engine.ts` sobre uma porta de armazenamento (sem BD no core)? | **Sim.** É a única forma de uma só cópia das regras. Toca no `core` (só mover + interface); o Claude 1 e o Osvaldo têm de o aceitar. |
| D4 | Coluna-projeção `changes.status` mantida na transação (para o `commit` achar pendentes sem reler tudo)? D4b: métodos compostos núcleo+auditoria? | **Sim aos dois**, com as propriedades de teste da §5/§6. |
| D5 | `saveSource` imutável também na memória (regravar diferente = erro)? | **Sim** (a API nunca regrava; só muda um teste interno). |
| D6 | Versão do Postgres e como corre o de teste na 5433 (Docker? instalado?)? Eu uso 16.15 aqui. | **PostgreSQL 16**; imagem `pgvector/pgvector:pg16` já serve para quando vier o pgvector. Diz-me como o arrancas no Windows. |
| D7 | Dois papéis (dono das migrações e aplicação sem UPDATE/DELETE nas tabelas imutáveis)? | **Sim**; em desenvolvimento um papel só é aceite se `SIFT_MIGRATE_DATABASE_URL` faltar (o teste de imutabilidade usa os dois). |
| D8 | Runner de migrações próprio, sem dependência? | **Sim.** |
| D9 | `ensureProject` no arranque (cria se faltar, recusa schema diferente), só com `DATABASE_URL`? | **Sim.** |
| D10 | Configuração do servidor `log_error_verbosity=terse`, `log_statement=none` (o log do Postgres pode ter valores)? | **Sim**, como nota de operação no README da BD. |
| D11 | Snapshots de estado no 1b? | **Não**; só a cache incremental. Reavaliar com medições (histórico longo). |
| D12 | `lock_timeout` (5 s) → resposta `conflict` 409? | **Sim**; o contrato já tem `conflict`. |

## 9. Plano da Fase B (só depois do «validado»)
1. D3 (motor no core, testes do core verdes sem alterar comportamento) → 2. esquema + migrações + runner (testes de migrações) → 3. `PgProjectStore` + cache + métodos compostos → 4. `store-factory` por variável + suíte inteira contra os dois → 5. diferencial + só-Postgres → 6. mutações da §6 → 7. `start.ts` com `DATABASE_URL` opcional → relatório (contagens reais de `npm test` com e sem BD, mutações, o que não foi provado).
