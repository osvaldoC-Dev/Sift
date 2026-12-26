# Registo exportável e verificável: Fase A (plano, sem código)

Autor: Claude 2, 25/12/2026. **Aprovado pelo Claude 1 com 6 correções (C1 a C6), já incluídas.** Código só depois das decisões do Osvaldo (§9). Base lida: ramo `estrutura-pastas` (`e3294ff`). Destino no repo: `docs/planos/`.

**Decidido pelo Osvaldo (25/12):** R1 a R8 conforme a recomendação; R4: o `N:hash` vai por e-mail ao destinatário. **Várias falhas: ganha 1, depois 3, depois 2** (exceção: formato ou versão desconhecidos dão 3 sem ler o resto). Código 4: não foi possível verificar (uso errado, ficheiro ilegível).

## 0. O essencial primeiro
- **Uma cadeia de hashes sem segredo não protege contra quem exporta.** Quem tem os dados pode mudar a entrada 3 e recalcular todas as seguintes. Só apanha quem alterar sem recalcular.
- **A assinatura prova quem assinou e que o ficheiro não mudou depois.** Não prova que quem assinou disse a verdade.
- **Contra o próprio exportador só serve um ponto de confiança guardado fora dele** (ver E4). Sem ele, o verificador tem de o dizer.
- **Hoje só o que foi aplicado está protegido por hash com o conteúdo.** A auditoria da API cobre só `seq, action, targetId, at`: não cobre o texto das propostas rejeitadas, os motivos, nem a ligação ao núcleo (`coreVersion`).

## 1. Formato `sift-export` versão 1
Um ficheiro, `.siftlog`: uma linha por registo, cada linha em JSON canónico (o mesmo `canonicalize` do core), UTF-8 sem BOM, fim de linha `\n`.

```
{"format":"sift-export","formatVersion":1,"projectId":…,"schema":{"key":…,"version":…}}
{"t":"content","hash":…,"text":…}          uma por conteúdo, ordenadas por hash
{"t":"entry", …LogEntry completa…}         por versão: 1, 2, 3 … N
{"t":"end","contents":C,"entries":N,"headHash":…}
{"t":"sig","alg":"ed25519","keyId":…,"publicKey":…,"signature":…}
```

- **Sem data de exportação**, sem nome de máquina, nada que mude entre duas exportações do mesmo estado (E1).
- **C4. Só entram conteúdos que o log refere:** `contentHash` de `create_item`, de `before`/`patch` em `update_item` e de cada evidência de qualquer operação. Um conteúdo a mais é recusado (saída 1); um referido que falte também. A ligação fonte → hash (nome, origem) vem só das operações do log: não há tabela de fontes à parte, por isso a ligação entre versões de fonte (`previousSourceId`, que não está no log) não é exportada.
- **Sem estado nem vistas:** derivam do log; guardá-los criaria duas versões da verdade.
- **Leitura estrita:** cada linha tem de ser byte a byte igual ao canónico do que se lê (apanha chaves repetidas e reformatação); tipo ou campo desconhecido, UTF-8 inválido, surrogate solto ou bytes depois da assinatura são recusados; há limite de tamanho, porque o ficheiro pode ser hostil.

## 2. Critérios
| | Como se cumpre | Limite |
|---|---|---|
| **E1** mesmos bytes | ordem fixa, JSON canónico, Ed25519 é determinística (confirmei em Node 22) | com a mesma chave; outra chave muda a última linha |
| **E2** adulteração | versões 1..N sem buracos; **C3:** o `prevHash` da versão 1 é exatamente o inicial do core (`GENESIS_HASH`, 64 zeros); `prevHash` e `entryHash` recalculados; `projectId` igual em todas; conteúdo: `sha256(text) = hash`; `end` confere contagens e cabeça | quem recalcula a cadeia passa o E2; ver assinatura e E4 |
| **E3** citações | para **cada** evidência de **todas** as entradas (incluindo desfeitas): a fonte está no ficheiro, offsets em code points, `quote` igual ao recorte, limites 5 a 2000 | tipo de evidência que o verificador não conhece = «não verificado», saída 2; **C5:** tipo de **operação** fora de `create_item`, `update_item`, `create_relation`, `retire` = saída 3, nunca 0 |
| **E4** corte | ver §3 | impossível só com o ficheiro |
| **E5** provado / não provado | ver §4 | |
| **E6** versão | o verificador lê a primeira linha e recusa `format` ou `formatVersion` desconhecidos antes de ler o resto | formato novo = verificador novo |

## 3. E4: corte das últimas entradas
**Não é possível detetar só com o ficheiro.** Um log cortado na versão N-3, com `end` e assinatura refeitos pelo exportador, é um ficheiro válido.

**Proposta, sem servidor e sem dependências:**
1. O verificador aceita `--cabeca N:hash` (um ponto que o destinatário guardou ou viu publicado) e `--anterior ficheiro.siftlog`. Exige que o ficheiro contenha exatamente essa entrada: apanha corte **e** reescrita **até N**.

**C1.** Um ponto N antigo não confirma o que vem depois. Com a cabeça do ficheiro em M: N = M e chave esperada → saída 0; N < M → saída 2, «confirmado até N de M»; N > M ou hash diferente em N → saída 1. Com `--anterior`, o ficheiro antigo é verificado primeiro e N é a sua cabeça; com vários pontos, todos têm de bater e conta o maior.
2. O Sift mostra `N:hash` ao exportar, para o dono o publicar onde não o controle sozinho: e-mail ao destinatário na altura, ou um commit num repositório público.

Continua por cobrir: cortar entradas posteriores ao último ponto guardado (o resultado é 2 ou parece a cabeça antiga), e mostrar históricos diferentes a pessoas diferentes que nunca os comparam. Um carimbo temporal de terceiro (RFC 3161) reduziria isto, mas pede rede e verificação ASN.1 que o Node não traz: fora da v1.

## 4. E5: o que o verificador escreve
**Provado (com as condições indicadas):**
- o ficheiro é coerente: cadeia, contagens, conteúdos;
- cada citação existe, palavra por palavra, no texto de fonte **incluído**;
- com `--chave`: foi assinado por essa chave;
- com `--cabeca`: o histórico até N é o mesmo que se viu antes.

**Não provado:**
- que a afirmação seja verdadeira, ou que o trecho a sustente (`supportVerdict` é opinião do modelo);
- que a fonte seja autêntica ou completa (o exportador pode ter capturado um texto inventado);
- quem é a pessoa que aceitou (`actorId` é uma etiqueta; não há contas);
- quando aconteceu (as datas são do relógio do exportador);
- o que foi rejeitado ou ficou de fora;
- que o motor do Sift aplicou as suas regras (o verificador não as repete).

| Saída | Significado |
|---|---|
| 0 | integridade e citações ok, tudo compreendido, chave esperada **e** o ponto confirmado é a cabeça |
| 2 | coerente, mas falta chave conhecida, assinatura ou ponto externo, o ponto é antigo («confirmado até N de M») ou há evidência não verificável (diz qual) |
| 1 | falhou (diz a linha e o motivo, sem imprimir texto de fontes) |
| 3 | formato, versão ou tipo de operação que não conhece |

## 5. Assinatura e chave
- `node:crypto`: `generateKeyPairSync('ed25519')`, `sign(null, bytes, chavePrivada)`, `verify(null, …)`.
- Assina-se `"sift-export-v1\n"` + todos os bytes antes da linha `sig`.
- **C2. A linha `sig` não está coberta pela própria assinatura**, por isso é conferida à parte: só os campos previstos, `alg` = `ed25519`, `publicKey` e `signature` em base64 canónico (descodificar e voltar a codificar dá o mesmo texto), chave Ed25519 em SPKI DER, assinatura de 64 bytes, e `keyId` **recalculado** a partir da `publicKey` e igual ao escrito. Qualquer falha é saída 1.
- `keyId` = sha256 da chave pública (SPKI DER). **A chave pública dentro do ficheiro não dá confiança:** o destinatário passa `--chave <keyId ou ficheiro .pem>` obtida por outro caminho.
- **Onde vive:** ficheiro PEM PKCS8 **cifrado com palavra-passe**, na máquina do dono, fora do repo e fora da base de dados; caminho em `SIFT_SIGNING_KEY_FILE`; palavra-passe pedida na altura. Nunca gerada às escondidas: há um comando explícito. No Windows, as permissões do ficheiro são as da pasta do utilizador.
- **Se se perder:** as exportações antigas continuam verificáveis com a chave pública; não se assina mais com essa identidade; cria-se outra e comunica-se o novo `keyId` por fora. Guardar uma cópia cifrada noutro sítio.
- **Se for roubada:** quem a tiver assina falsificações com datas antigas. Não há revogação na v1; só os pontos externos anteriores ao roubo protegem.

## 6. Onde vive o código (Fase B)
`packages/export/`, sem dependências e sem `package.json` por agora (o lock não muda):
- `verificar.mjs`: **um só ficheiro, só `node:*`**, legível de ponta a ponta. `node verificar.mjs projeto.siftlog`. O destinatário obtém-no do repositório público, não de quem lhe mandou o ficheiro.
- exportador: função pura que recebe entradas e conteúdos e devolve bytes.

O verificador repete `canonicalize` e o recorte por code points em vez de importar o core. Um teste diferencial contra o core e os hashes dourados impede que se afastem.

**Dependência a saber:** exportar um projeto **real** pede os dados. A API guarda em memória e não tem rota que devolva o log do núcleo com os conteúdos. A Fase B entrega exportador e verificador testados com o livro-razão em memória; o botão ou a rota exigem mexer em `apps/` (e talvez no contrato) e ficam para outra decisão.

## 7. Ameaças NÃO cobertas
Exportador desonesto sem ponto externo · fontes inventadas ou escolhidas a dedo · modelo errado ou manipulado pela fonte · máquina do exportador comprometida (assina o que lhe derem) · chave roubada · históricos paralelos · datas falsas · propostas rejeitadas apagadas · destinatário que usa um verificador ou uma chave fornecidos pelo atacante · **confidencialidade: o ficheiro leva o texto integral das fontes, em claro**.

## 8. Mutações que os testes têm de apanhar
| Critério | Mutação no verificador ou exportador |
|---|---|
| E1 | ordem de conteúdos pela do armazém; incluir data de exportação; JSON não canónico |
| E2 | não recalcular `entryHash`; ignorar `prevHash`; aceitar buraco ou versão repetida; não conferir `projectId`; não conferir o hash do conteúdo; ignorar contagens ou `headHash` do `end` |
| E3 | recorte por unidades UTF-16; só a primeira evidência; saltar entradas desfeitas; fonte em falta = ok; tipo desconhecido = ok |
| E4 | ignorar `--cabeca`; comparar só a versão e não o hash; `--anterior` sem exigir prefixo; saída 0 sem ponto externo; saída 0 com ponto antigo |
| E5 | saída 0 com chave só do próprio ficheiro; chamar «verificado» ao `supportVerdict` |
| E6 | aceitar versão 2; aceitar tipo de registo ou campo desconhecido |
| assinatura | não verificar; assinar sem o cabeçalho; aceitar bytes depois de `sig` |
| leitura | aceitar chave repetida, CRLF, BOM, surrogate solto; imprimir texto de fonte num erro |

**C6, uma mutação própria por correção:**
| Correção | Mutação | Teste que a apanha |
|---|---|---|
| C1 | dar 0 com N < M | exportar, guardar a cabeça N, acrescentar uma entrada, verificar com `--cabeca N:hash`: espera 2 e «confirmado até N de M» |
| C2 | confiar no `keyId` escrito sem o recalcular (e, à parte, aceitar base64 não canónico) | trocar o `keyId` pelo da chave esperada; alterar os bits de enchimento do base64: espera 1 |
| C3 | aceitar qualquer `prevHash` na versão 1 | cadeia inteira recalculada a partir de outro valor inicial: espera 1 |
| C4 | aceitar conteúdo não referido | juntar um conteúdo com hash certo, refazer `end` e assinatura: espera 1 |
| C5 | ignorar uma operação de tipo desconhecido | entrada bem encadeada com `op: "set_schema"`: espera 3 |

Além disso: um ficheiro dourado fixo (bytes exatos) e um teste que altera **cada byte** de um ficheiro pequeno assinado e exige falha.

## 9. Decisões do Osvaldo
| # | Decisão | Minha recomendação |
|---|---|---|
| R1 | A v1 leva só o que foi aplicado, ou também propostas rejeitadas e auditoria? | **Só o aplicado.** O resto hoje não está protegido por hash e pareceria que está. |
| R2 | Que fontes entram: todas as que o log refere, ou só as citadas? | **Todas as que o log refere** (capturadas incluídas). Atenção: texto integral em claro. |
| R3 | Ficheiro sem assinatura é permitido? | **Sim**, mas nunca sai com 0. |
| R4 | Ponto externo: `--cabeca`/`--anterior` com publicação manual? Onde publicas? | **Sim**; publicação manual, sem automatismos na v1. |
| R5 | Chave cifrada com palavra-passe, uma por pessoa? | **Sim.** |
| R6 | Verificador num só ficheiro, a repetir o `canonicalize`? | **Sim.** |
| R7 | Cifrar a exportação? | **Não na v1**; avisar no momento de exportar. |
| R8 | Nome e extensão do formato (`sift-export`, `.siftlog`)? | Estes, salvo preferência tua. |
