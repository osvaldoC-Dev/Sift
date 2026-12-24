# Claude 2: Postgres 1b, Fase B, passo 2 (25/12/2026)

Base: ramo `estrutura-pastas` (`e3294ff`), que já tem o passo 1. O `main` ainda tem a estrutura antiga.

## Autorização
D1, D5 e D6 **não têm OK escrito**: na mensagem de 20/12 chegaram com as opções por escolher. Nenhuma dependência
foi instalada no projeto. Corri `npm ci` com o lock existente, para testar.

## Estado
| Item | Estado | Onde |
| --- | --- | --- |
| Esquema (dez tabelas, gatilhos, cadeia, índices) | feito | `packages/storage/migrations/0001_init.*.sql` |
| Runner (checksum, lock, rollback, down com guardas) | feito, sem linha de comandos | `packages/storage/src/migrate.ts` |
| Privilégios do papel da aplicação (D7) | feito | `packages/storage/src/grants.ts` |
| Correção 1 (texto canónico do log, não jsonb) | coluna feita; a escrita é do passo 3 | esquema |
| Correção 3 (gatilhos são defesa extra) | escrita | `packages/storage/README.md` |
| Correção 2 (recusar arrancar com papel errado) | por fazer (passo 7) | |
| Correções 4 e 5 (mutações de cache e `saveSource`; o que o diferencial não cobre) | por fazer (passos 3, 6 e 7) | |
| Armazém Postgres, cache, API, `start.ts` | por fazer; precisa do driver | |
| Condições do D3 | cumpridas no passo 1; este passo não toca em `packages/core` | |
| `apps/web` | não tocado | |

## Números (vitest 3.2.7 real, raiz)
| | Ficheiros | Testes |
| --- | --- | --- |
| Antes | 57 | 843 |
| Depois, sem base de dados | 58 passam, 1 saltado | 853 passam, 9 saltados (862) |
| Depois, com PostgreSQL 16.15 na 5433 | 59 | 862 passam (3 corridas seguidas) |

`npm run typecheck` limpo. No CI não há base de dados, por isso os 9 testes de Postgres aparecem como saltados: **o CI
não prova o SQL**.

## Mutações: 29, todas apanhadas
- Imutabilidade: retirar os gatilhos de cada uma das 7 tabelas (7); sem gatilho de TRUNCATE; `changes.body` alterável.
- Cadeia: sem gatilho no log; ignorar `prev_hash`; ignorar o projeto; sem gatilho na auditoria; ignorar `prev_hash`; sem FK para o núcleo.
- Versões: sem índice único; índice sem o nome.
- Runner: `down` esquece uma função; sem checksum; checksum sensível a CRLF; aceita versão desconhecida; COMMIT em vez de ROLLBACK; sem advisory lock; `down` sem `allowDown`; `down` apaga com dados; `up` repete o aplicado.
- Privilégios: UPDATE nas imutáveis; DELETE nas regraváveis; nome de papel não validado.

## Mudanças em relação à Fase A (para o Claude 1)
1. Conteúdo em `bytea`; dados de pessoa/IA em JSON como `text`. Motivo: o `text` do Postgres recusa `\u0000`, o
   contrato aceita-o e a memória guarda-o.
2. Unicidade (versões de fonte, idempotência) por sha256 calculado na aplicação.
3. Ficheiros em `packages/storage`, não em `apps/api/src/pg`.
4. Sem `package.json` neste passo: o README de `packages/storage` pedia-o até a Fase B estar validada, e assim o
   lock não muda.

## Não provado
- Nenhum dado passa ainda pelo esquema a partir da aplicação: a equivalência memória/Postgres é do passo 4.
- Os testes de Postgres usam um cliente de teste sobre `psql`, que sai quando o driver entrar. O runner não foi
  corrido com o `pg`.
- Só PostgreSQL 16.15 em Linux. Windows, Docker e outras versões: não testados.
- Os privilégios foram testados com `SET ROLE`, não com um login separado.
- A verificação periódica da cadeia ainda não existe.

## Para o Osvaldo
D1 (`pg@8.23.1` + `@types/pg@8.23.1`, ou `postgres@4.3.0`), D5 (`saveSource` imutável na memória) e D6 (versão e como
arranca no Windows). O passo 3 não começa sem a D1.
