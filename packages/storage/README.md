# @sift/storage

Armazenamento do Sift. Em construção (Postgres 1b, Fase B, Claude 2). Plano: `docs/POSTGRES-1B-FASE-A.md`.

**Feito (passo 2):** esquema (`migrations/`), runner de migrações (`src/migrate.ts`) e privilégios do papel da
aplicação (`src/grants.ts`). **Por fazer:** o armazém Postgres, a ligação à API e o `start.ts`.
Ainda sem `package.json` e sem driver: nada disto é usado pela API, que continua só em memória.

## O que protege os dados (e o que não protege)

- A **garantia** é a cadeia de hashes (log do núcleo e auditoria), verificada ao abrir um projeto e periodicamente
  (a verificação entra com o armazém, passo 3).
- Os gatilhos (`immutable_violation`, `chain_violation`) e os privilégios são **defesa extra**. O dono da base pode
  desligá-los; quem altera dados assim é apanhado pela cadeia, não pelos gatilhos.
- A aplicação deve ligar com um papel próprio, sem ser dono das tabelas (`grantAppRole`). Recusar arrancar com o
  papel errado é do passo 7.
- O registo do próprio servidor pode incluir valores de linhas: usar `log_error_verbosity = terse` e
  `log_statement = none`.

## Formato

Texto de fonte em `bytea` (UTF-8). O resto do que a pessoa ou a IA escreveu vai em JSON guardado como `text`:
`jsonb` reordena chaves, e `text` puro recusa o carácter nulo. O corpo de uma entrada do log é o texto canónico que
o hash cobre. Datas são texto ISO.

## Migrações

`NNNN_nome.up.sql` + `.down.sql`. Uma migração aplicada nunca se edita (o checksum é recusado); cria-se a seguinte.
`down` é só para desenvolvimento: exige `allowDown`, e `destroyData` se houver linhas. Em produção, desfazer é
restaurar uma cópia de segurança.

## Testes

`npm test` corre os testes sem base de dados. Os de `schema.pg.test.ts` só correm com um Postgres real:

```bash
SIFT_TEST_DATABASE_URL=postgres://utilizador:senha@127.0.0.1:5433/base npm test
```

Precisam de `psql` no PATH (enquanto não há driver) e de um utilizador com `CREATE ROLE`. Cada teste cria e apaga o
seu esquema. A variável não se escreve em ficheiro.
