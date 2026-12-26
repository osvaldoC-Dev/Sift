# Claude 2: registo exportável e verificável, Fase B (26/12/2026)

Base: ramo `estrutura-pastas` (`e3294ff`). Só ficheiros novos; nada em `packages/storage`, `apps/`, no contrato ou no core.
Sem dependências e sem `package.json`: o `package-lock.json` não muda.

## O que há
| Ficheiro (`packages/export/`) | O quê |
| --- | --- |
| `verificar.mjs` | o verificador, um só ficheiro, só `node:*`; corre copiado sozinho para outra pasta |
| `verificar.d.mts` | tipos para os testes e o exportador |
| `src/export.ts` | exportador (função; devolve bytes, `N:hash` e `keyId`) |
| `src/keys.ts`, `gerar-chave.ts` | chave Ed25519 cifrada, fora do repositório |
| `test/` | 4 ficheiros de teste e 2 ficheiros dourados |
| `.gitattributes` | `*.siftlog binary`, para o git no Windows não mexer nos bytes |

```
node verificar.mjs projeto.siftlog --chave <keyId|publica.pem> --cabeca N:hash
npx vite-node packages/export/gerar-chave.ts <pasta fora do repositório>
```

## Números (vitest 3.2.7 real, raiz, num clone limpo com o zip aplicado)
| | Ficheiros | Testes |
| --- | --- | --- |
| Antes | 57 | 843 |
| Depois | 60 | 903 |

`npm run typecheck` limpo. Novos: 60 testes.

## Critérios
E1 a E6 e C1 a C6 têm testes. E4 tem o limite declarado no plano: sem ponto externo o corte não se deteta.

## Mutações: 62; 61 apanhadas, 1 equivalente
Na primeira passagem sobreviveram 12 de 59. Onze eram lacunas dos testes: os testes de adulteração usavam o ficheiro
assinado, e a assinatura inválida escondia a verificação em causa; a ordem dos conteúdos só tinha um caso, já ordenado;
e faltavam casos para o UTF-8 estrito e para as duas redes do exportador. Os testes foram corrigidos (o código do
verificador não mudou) e as 59 repetidas. Juntei 3 mutações que faltavam à lista do plano.
A equivalente: se o `keyId` escrito não for o da chave, a saída já é 1 antes de ele ser usado.

| # | Grupo | Mutação | Resultado | Apanhada por |
| --- | --- | --- | --- | --- |
| 1 | E1 | conteúdos pela ordem de referência, sem ordenar | apanhada | E1: ordem dos conteúdos com várias fontes |
| 2 | E1 | data de exportação no cabeçalho | apanhada | ficheiros dourados (bytes exatos do formato v1) |
| 3 | E1 | JSON não canónico nas entradas | apanhada | ficheiros dourados (bytes exatos do formato v1) |
| 4 | E2 | não recalcular entryHash | apanhada | E2: adulteração sem recalcular |
| 5 | E2 | ignorar prevHash | apanhada | E2: adulteração sem recalcular |
| 6 | E2 | aceitar buraco ou versão repetida | apanhada | E2: adulteração sem recalcular |
| 7 | E2 | não conferir projectId | apanhada | E2: adulteração sem recalcular |
| 8 | E2 | não conferir schema | apanhada | E2: adulteração sem recalcular |
| 9 | E2 | não conferir o hash do conteúdo | apanhada | E2: adulteração sem recalcular |
| 10 | E2 | ignorar end.contents | apanhada | E2: adulteração sem recalcular |
| 11 | E2 | ignorar end.entries | apanhada | E2: adulteração sem recalcular |
| 12 | E2 | ignorar end.headHash | apanhada | E2: adulteração sem recalcular |
| 13 | E3 | recorte por unidades UTF-16 | apanhada | ficheiros dourados (bytes exatos do formato v1) |
| 14 | E3 | só a primeira evidência | apanhada | o caso bom |
| 15 | E3 | saltar entradas depois da primeira | apanhada | ficheiros dourados (bytes exatos do formato v1) |
| 16 | E3 | fonte em falta = ok | apanhada | E3: cada citação contra o texto incluído |
| 17 | E3 | citação diferente aceite | apanhada | E3: cada citação contra o texto incluído |
| 18 | E3 | sem limites de tamanho | apanhada | E3: cada citação contra o texto incluído |
| 19 | E3 | tipo de evidência desconhecido = ok | apanhada | E3: cada citação contra o texto incluído |
| 20 | E4 | ignorar --cabeca | apanhada | um comando, noutra pasta, sem o repositório |
| 21 | E4 | comparar só a versão | apanhada | E2: adulteração sem recalcular |
| 22 | E4 | --anterior ignorado | apanhada | linha de comandos |
| 23 | E4 | --anterior sem conferir o próprio antigo | apanhada | linha de comandos |
| 24 | E4 | --anterior de outro projeto aceite | apanhada | linha de comandos |
| 25 | E4 | 0 sem ponto externo | apanhada | o caso bom |
| 26 | E5 | 0 com a chave só do próprio ficheiro | apanhada | o caso bom |
| 27 | E5 | 0 sem assinatura | apanhada | o caso bom |
| 28 | E5 | relatório sem a secção NÃO provado | apanhada | linha de comandos |
| 29 | E6 | aceitar versão 2 | apanhada | linha de comandos |
| 30 | E6 | aceitar registo desconhecido antes do end | apanhada | E6 e leitura estrita |
| 31 | E6 | aceitar campo desconhecido | apanhada | C2: a linha de assinatura |
| 32 | assinatura | não verificar | apanhada | E6 e leitura estrita |
| 33 | assinatura | assinar e verificar sem o domínio (verificador) | apanhada | ficheiros dourados (bytes exatos do formato v1) |
| 34 | assinatura | aceitar bytes depois de sig | apanhada | C2: a linha de assinatura |
| 35 | assinatura | chave esperada ignorada | apanhada | C2: a linha de assinatura |
| 36 | leitura | aceitar chave repetida ou reformatação | apanhada | E6 e leitura estrita |
| 37 | leitura | aceitar BOM | apanhada | E6 e leitura estrita |
| 38 | leitura | aceitar sem fim de linha final | apanhada | E6 e leitura estrita |
| 39 | leitura | aceitar surrogate solto | apanhada | E6 e leitura estrita |
| 40 | leitura | aceitar UTF-8 inválido | apanhada | E6 e leitura estrita |
| 41 | leitura | imprimir o texto da fonte num erro | apanhada | linha de comandos |
| 42 | C1 | dar 0 com N < M | apanhada | linha de comandos |
| 43 | C2 | confiar no keyId escrito sem o recalcular | apanhada | C2: a linha de assinatura |
| 44 | C2 | usar o keyId escrito como chave que assinou | **sobrevive (equivalente)** | — |
| 45 | C2 | aceitar base64 não canónico | apanhada | C2: a linha de assinatura |
| 46 | C3 | aceitar qualquer prevHash na versão 1 | apanhada | C3, C4, C5 |
| 47 | C4 | aceitar conteúdo não referido | apanhada | C3, C4, C5 |
| 48 | C5 | ignorar operação de tipo desconhecido | apanhada | C3, C4, C5 |
| 49 | precedência | 3 ganha a 1 | apanhada | C3, C4, C5 |
| 50 | precedência | 2 ganha a 3 | apanhada | C3, C4, C5 |
| 51 | linha de comandos | uso errado devolve 0 | apanhada | um comando, noutra pasta, sem o repositório |
| 52 | exportador | não verificar o log antes de exportar | apanhada | E6 e leitura estrita |
| 53 | exportador | não conferir o hash do conteúdo lido | apanhada | E6 e leitura estrita |
| 54 | exportador | entregar sem passar pelo verificador | apanhada | E6 e leitura estrita |
| 55 | chave | privada em claro | apanhada | chave de assinatura |
| 56 | chave | aceitar chave em claro | apanhada | chave de assinatura |
| 57 | chave | sem mínimo de palavra-passe | apanhada | chave de assinatura |
| 58 | chave | gravar dentro de um repositório | apanhada | chave de assinatura |
| 59 | chave | escrever por cima de uma chave | apanhada | chave de assinatura |
| 60 | E5 | supportVerdict apresentado como provado | apanhada | linha de comandos |
| 61 | assinatura | exportador assina sem o domínio | apanhada | o exportador recusa o próprio ficheiro (2 ficheiros de teste falham) |
| 62 | leitura | aceitar CRLF | apanhada | E6 e leitura estrita |

## Escolhas minhas, para o Claude 1 confirmar
1. Ficheiro assinado por outra chave que não a de `--chave`: **1**. Sem assinatura com `--chave`: 2.
2. Registo ou campo desconhecido: **1**; operação desconhecida: **3**; evidência desconhecida: **2**.
3. Com uma operação desconhecida, C4 (conteúdo a mais) não se aplica: não se sabe o que ela refere. A saída é 3.
4. `--anterior`: confere a integridade do antigo e o projeto, não a chave dele. Antigo vazio: 2.
5. Código 4 para uso errado ou ficheiro ilegível.
6. Campos fechados: se o core ganhar um campo numa entrada, operação ou evidência, o formato tem de passar a versão 2.

## Não provado / por fazer
- **Não há como exportar um projeto real.** `exportProject` é uma função; falta quem lhe dê o log (rota ou comando na
  API, ou o armazém Postgres). Só foi exercitada com o livro-razão em memória.
- Só Linux e Node 22.22. Windows e Git Bash não testados. `gerar-chave` foi experimentado à mão num terminal Linux
  (a palavra-passe não aparece); não tem teste automático. No Git Bash pode pedir `winpty` ou o PowerShell.
- No Windows a permissão `0600` da chave privada não tem efeito.
- O ficheiro é lido inteiro para memória (limite 200 MB); não medi ficheiros grandes.
- Evidência localizada (linhas, etc.) não se confere: a saída é 2.
- Não há revogação de chaves. O ficheiro leva o texto integral das fontes, em claro.
