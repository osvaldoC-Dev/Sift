# sift-web 0.5.0 — a página primeiro

Uma página em branco (como Obsidian/Notion). O Sift só aparece depois de escreveres e capturares:
o texto fica só de leitura, as propostas surgem no painel à direita e cada citação acende-se no próprio texto.
Selo de traço contínuo = confirmado por código; tracejado = opinião do modelo. A UI nunca calcula elegibilidade: só lê `canAccept/canReject/canBatchAccept`.

## 0.24.0 — Menu ao escrever `[[`
- Ao escrever `[[` no editor abre-se uma lista das páginas da barra lateral (só a versão mais recente de cada uma; a que estás a versionar não aparece). Filtra sem maiúsculas nem acentos: primeiro as que começam pelo que escreveste, depois as que o contêm (máx. 8).
- Escolher (Enter, Tab, clique) escreve `[[Nome]]` com o cursor depois de `]]` e sem duplicar `]]`. Insere o nome mais curto que não é ambíguo; se há duas páginas com o mesmo último segmento, leva a pasta (`[[Vendas/Plano]]`). Nunca fecha `]]` sozinho; Esc fecha e deixa o texto.
- Não abre em código (em linha ou bloco), com `|`, `#`, `^` na pesquisa, em `\[[` nem em `![[`. Só um menu de cada vez (com `[[` aberto, o «/» não abre o dos blocos).
- Só ajuda a escrever: o resultado é a mesma sintaxe da 0.21.0. Critérios em `docs/CRITERIOS-MENU-LIGACOES.md`. 280 testes; 17 mutações apanhadas.

## 0.23.0 — Botões e menu «/» com cara própria
- «Capturar» passa a **«Guardar página»** e «Extrair propostas» a **«Propor»**. Sem ícone de faíscas e sem azul: botão neutro (cor do texto sobre o fundo). Só há um «Propor» visível: o do painel; o do topo só aparece com o painel fechado.
- Menu «/»: **Secção / Subsecção / Detalhe** (os `#`, `##`, `###` de sempre) e **Nota** (`> 💡`). Grupos: Estrutura · Listas · Citar · **Para o Sift** · Inserir · Ações. «titulo», «heading» e «chamada» continuam a achar.
- **Para o Sift:** Afirmação, Premissa, Pergunta, Decisão. Escolher um põe `**Decisão:** ` no início da linha (depois de `- `, `> `, `# `), troca um marcador que já lá esteja e nunca duplica. É texto simples; o Markdown continua 1:1.
- Critérios em `docs/CRITERIOS-MENU-E-BOTOES.md`. 260 testes; 10 mutações apanhadas.

## 0.22.0 — Separadores de páginas
- Cada página aberta (barra lateral, ligação `[[…]]`, backlink, vista geral, grafo, pesquisa) ganha um **separador** por cima da página, como no Obsidian ou num navegador, dentro da app. Reabrir só ativa o que já existe.
- Fechar (×, ou clique do meio) **nunca apaga nem altera a página**: continua na barra lateral. Fechar o ativo passa para o da direita, senão o da esquerda, senão a página nova.
- Nova versão substitui o separador da anterior. O rascunho é o separador «Nova página» (fechá-lo não apaga o texto; «+» volta a abri-lo). Os separadores sobrevivem a recarregar (só ids, neste navegador).
- Teclado: ←/→ movem o foco, Enter/Espaço ativam. Sem Ctrl+W/Ctrl+Tab (o navegador reserva-os), sem reordenar, sem fixar.
- `src/state/tabs.ts` (puro + hook), `src/ui/Tabs.tsx`; critérios em `docs/CRITERIOS-SEPARADORES.md`. 249 testes; 13 mutações apanhadas (+ o ciclo da versão antiga, que o teste T4b apanha por bloquear).

## 0.21.0 — Ligações entre páginas e backlinks
- Escreve `[[Página]]`, `[[Página|texto]]`, `[[Página#Título]]` ou `[[#Título]]` (a sintaxe do Obsidian, segundo o `obsidian-skills`). Na página capturada, a ligação encontrada abre a página; a ambígua mostra os candidatos e não abre nada; a que falta oferece abrir um rascunho com esse nome (nada se cria sozinho; se já tens um rascunho por guardar, não o substitui).
- O texto **nunca muda**: `[[`, `]]` e `|` ficam esbatidos, nada é escondido nem expandido (`![[Imagem]]` é só ligação). Ligações dentro de código não contam.
- Em cada página, «Ligações para esta página (N)» lista as páginas (últimas versões) que a ligam, com as menções e a linha de contexto. Usa os textos que a app já tem, por isso só conta as páginas da barra lateral.
- Comparação: maiúsculas ignoram-se; acentos contam (`Ação` ≠ `Acao`). Nome completo primeiro, depois o último segmento da pasta.
- `src/state/wikilinks.ts` (puro), `src/ui/WikiLink.tsx`; critérios em `docs/CRITERIOS-WIKILINKS-BACKLINKS.md`. 233 testes; 15 mutações apanhadas.
- Não incluído: menu ao escrever `[[` no editor, tags, propriedades, `%%comentários%%` e `==destaques==`, incorporar notas, arestas página→página no grafo.

## 0.20.0 — Editor de blocos (como no Notion)
- A barra de ferramentas fixa saiu. Ao passar o rato por uma linha aparecem **«+»** (abre uma linha nova com «/» e o menu) e **«⋮⋮»** (clicar abre o menu do bloco: transformar em, duplicar, mover, apagar; arrastar muda de sítio e mostra onde vai cair).
- Escrever **«/»** abre o menu de blocos com filtro (sem acentos; «tit» acha Título, não Substituir): Texto, Títulos 1–3, listas, tarefas, citação, chamada, divisor, código + Data e hora, Localizar, Substituir, Ir para a linha, Abrir ficheiro, Guardar cópia. Esc fecha.
- Ao selecionar texto aparece uma barra flutuante (negrito, itálico, código, ligação). Atalhos: Ctrl+B/I, Alt+↑/↓ (mover linha), Ctrl+Shift+D (duplicar), Ctrl+Shift+K (apagar). Todas as funções do 0.19.0 continuam (atalhos e menu «/»).
- Tudo escreve Markdown simples **no mesmo texto**: nada fica escondido, por isso as citações continuam certas. Tarefas `- [ ]`/`- [x]` e chamadas `> 💡` desenham-se só com classes (caixa, fundo), sem mudar o texto.
- `src/state/blocks.ts`, `blockGeometry.ts` (puros/medida), `src/ui/BlockTools.tsx`; 211 testes; 6 mutações apanhadas (a 7.ª era equivalente e foi reforçada com o teste S5).
- Não incluído: arrastar vários blocos; blocos aninhados; clicar na caixa `[ ]` para marcar (ainda é texto: escreve `x`).

## 0.19.0 — Funções de bloco de notas
- Ao escrever uma página (rascunho e nova versão) há uma barra: Desfazer/Refazer (Ctrl+Z / Ctrl+Y, histórico próprio: escrever seguido é um passo), Localizar (Ctrl+F, F3 seguinte, maiúsculas, contagem), Substituir e Substituir tudo (Ctrl+H, desfazível), Ir para a linha (Ctrl+G), Data e hora (F5), Quebra de linha, Tamanho do texto (Ctrl+- / Ctrl++ / Ctrl+0), Abrir ficheiro (desfazível) e Guardar cópia .txt (Ctrl+S).
- Barra de estado: Ln/Col, carateres, selecionados, zoom. Quebra e zoom ficam guardados neste navegador.
- Só mexe no rascunho: «Guardar cópia» descarrega um ficheiro; a página só entra no Sift ao capturar. `src/state/editorOps.ts` (puro) + `src/ui/Notepad.tsx`; 178 testes; 6 mutações apanhadas.
- Não incluído: Tab não insere tabulação (prende o teclado); Imprimir; localizar no texto já capturado (usa o Ctrl+F do navegador).

## 0.18.0 — Plugins com vida (importadores)
- Página Plugins: cada importador tem um interruptor que liga/desliga de verdade (guardado neste navegador). Desligado, o Sift recusa esses ficheiros e diz qual plugin ligar; o seletor de ficheiros deixa de os aceitar na hora.
- Três importadores novos, sem bibliotecas: Word (.docx: títulos, listas, parágrafos), HTML (texto visível, títulos, listas) e CSV (cada linha vira «Coluna: valor; …», máx. 5000 linhas). Funcionam também dentro de ZIP e de pastas.
- Regra mantida: um plugin só converte um formato em texto; a página, a verificação de citações e a decisão continuam do Sift e da pessoa. PDF continua «Em breve» (precisa de biblioteca).
- `src/plugins/importers.ts`; 155 testes; 5 mutações apanhadas.

## 0.17.0 — Arquivar e Corrigir (contrato 0.6.0)
- No Estado, cada item tem «Corrigir» e «Arquivar». Só a API diz se se pode (`canCorrect`/`canArchive`); se não, o botão fica desativado com o motivo. No passado não há botões.
- Corrigir abre uma caixa de texto com aviso («o texto novo não é verificado contra a fonte»); o item antigo fica guardado como substituído. Arquivar tira o item e as suas relações.
- «Arquivados e substituídos» lista o que saiu e, nos corrigidos, o que está agora no lugar. «Desfazer a última mudança» aparece no próprio Estado.
- 141 testes com a API real (A1–A5); 5 mutações da interface apanhadas.

## 0.16.2 — Tema antigo de volta
- Volta o tema escuro/claro anterior (sem o verde e sem serifa). Fica só a linha do tempo do voltar no tempo, nas cores do tema.

## 0.16.1 — Voltar no tempo: linha do tempo
- Na faixa do passado, uma linha com um ponto por entrada (+ «antes de tudo»): cheio = mudou o estado, pequeno = não mudou; o ponto grande é onde estás; o que vem depois fica a tracejado; o intervalo comparado fica a verde. Clicar num ponto salta para lá. A faixa fica colada ao topo.
- Comparação mais compacta: +/− por item, «novo» / «saiu · motivo» na mesma linha. 136 testes (V12).

## 0.16.0 — Nova aparência («livro-razão»)
- Texto que se lê (títulos, páginas, itens do Estado, citações) em serifa; interface em sans. Só CSS: nenhum teste nem comportamento mudou (135 testes).
- Verde só onde algo foi verificado: cada item do Estado tem um selo ✓ e a citação como nota de margem com a frase sublinhada.
- O passado tem outra cor de papel e uma faixa listrada em âmbar, para nunca se confundir com o presente.
- Cartões de revisão com barra de estado (por rever / aceite / rejeitado), etiquetas sem maiúsculas, grafo sobre papel pontilhado, claro e escuro afinados.

## 0.15.0 — Voltar no tempo (contrato 0.7.0)
- No Histórico, «Ver o estado» em cada entrada abre o Estado ou o Grafo como estavam DEPOIS dessa entrada. Faixa sempre visível («Estás a ver o estado de …, depois de … (entrada N de M). Só leitura.»), hash curto e «verificado» só se o hash do servidor for o da entrada que o cliente já tem.
- ‹ Antes / Depois › (com «Só mudanças», que salta as entradas sem mudança no estado), «Comparar com» (entrou / saiu / arquivado / substituído / desfeito, em texto, com contas) e «Voltar ao presente» (também Esc ou trocar de vista).
- O servidor reconstrói tudo; a interface não calcula. Servidor que ignore `?at=` → aviso «ainda não guarda o passado»; nunca se mostra o atual como passado. Nada escreve; recarregar volta ao presente.
- `src/state/timeTravel.ts`, `src/ui/TimeBanner.tsx`; cliente com `getStateAt` e `getDiff`. 135 testes; 7 mutações da interface apanhadas.
- Sincroniza a rodada 7 do Claude 2 (arquivar/corrigir + voltar no tempo); `tsc` da raiz volta a ficar limpo.

## 0.14.0 — Funcionalidades a sério
- **Importar pasta e ZIP**: uma pasta do Obsidian ou um ZIP exportado do Notion; os caminhos viram «Pasta/Nome» (os códigos de 32 letras do Notion saem do nome). Leitor de ZIP próprio (`src/state/zip.ts`, sem bibliotecas) com limites contra «bombas» (entradas, tamanho por ficheiro medido na saída real, total). Máx. 300 páginas por importação, com aviso.
- **Nova versão**: botão «Nova versão» numa página; o texto edita-se, «Guardar versão» liga a nova à anterior (`previousSourceId`), a antiga fica intacta com as suas propostas. Sem mudanças não se guarda. «v2» na barra; «ver a versão anterior».
- **Recuperar páginas**: `listSources` no cliente; num navegador novo as páginas do servidor aparecem sozinhas; em Privacidade, «Trazer» recupera as que esqueceste.
- 125 testes; mutações apanhadas (guarda de «sem mudanças», recuperação no arranque, limite do ZIP, `previousSourceId` enviado).

## 0.13.0 — Estado filtrável e telemóvel
- Estado: pesquisa sem acentos/maiúsculas e filtro por tipo (reusa o modelo do grafo), com «A mostrar X de Y»; relações com um item filtrado deixam de aparecer e a página diz quantas.
- Telemóvel (≤720 px): a barra começa fechada, abre como gaveta com fundo e fecha ao escolher uma vista, a pesquisa, as definições ou importar.
- 111 testes.

## 0.12.0 — Pastas e Plugins
- Pastas na barra lateral a partir do nome («Reuniões/Março/Ata»), como no Obsidian: abrem e fecham (guardado neste navegador), com contador de pendentes por pasta. Não muda nada no servidor; `src/state/tree.ts` é puro, com teste de que nenhuma página se perde.
- Plugins: botão na barra e página nas Definições (importadores, esquemas e modelos, vistas). Só estrutura: o que existe diz «Incluído», o resto «Em breve». Regra escrita: um plugin só propõe; nunca aceita nem verifica.
- 106 testes.

## 0.11.0 — Markdown nas páginas
- Títulos, listas, citações, código, negrito/itálico e ligações têm estilo; **o texto não muda**: cada caractere fica onde estava e os marcadores (`#`, `**`, `-`) ficam esbatidos, não escondidos. Assim as posições das citações (pontos de código) continuam exatas e o que se lê é o que foi verificado.
- `src/ui/markdown.ts` (puro) + propriedade fast-check: o texto desenhado é sempre igual à fonte. Ligações só se estilizam, não se clicam.
- 99 testes.

## 0.10.1 — Importar direto, sem logótipo
- «Importar ficheiros» (botão da barra e paleta) abre logo o seletor, sem passar pelas definições, e leva à página importada. A página Importar das definições continua lá (arrastar e largar).
- Barra sem o quadrado do logótipo: só o nome «Sift». Lógica de importação partilhada em `src/state/importFiles.ts`.

## 0.10.0 — Grafo G15–G24 (filtros, pesquisa, vistas, vizinhança)
- Modelo puro `src/ui/graphModel.ts` (`analyse` → `project`); a interface só desenha e guarda seleção/vista/filtros/foco.
- Filtro por tipo, pesquisa sem acentos nem maiúsculas, vista «Por tipo» (6 colunas por faixa), vizinhança de profundidade 1 (o foco entra sempre; filtros em pausa, nunca alterados).
- Limite de 200 depois dos filtros; contagens que fecham (itens e relações); relações não mostradas, sem item e ambíguas; ids repetidos/inválidos como anomalias.
- Contrato 0.6.0 (arquivar/corrigir): só rótulos por agora; os botões esperam a API do Claude 2. Nota: o `tsc` da raiz falha em `packages/api` até haver os handlers `archiveItem`/`correctItem`.
- 92 testes; 7 mutações do modelo apanhadas.

## 0.9.0 — Grafo «Tudo»

- Nova vista «Grafo» em CONHECIMENTO: os itens do estado são os nós, as relações são as arestas. Só lê o que o servidor devolveu.
- Critérios G1–G14 escritos antes (`criterios-grafo-tudo.md`): relações para itens inexistentes não se desenham e aparecem à parte; mais de 200 itens mostram os mais recentes e dizem quantos ficaram de fora; layout sem aleatoriedade; tudo o que se desenha existe também como lista por teclado; painel com evidências e «Abrir na página».
- 58 testes, `tsc` limpo, 4 mutações apanhadas.

## 0.8.0 — Barra lateral por secções, Visão geral e Rever

- Barra lateral em secções: ESPAÇO DE TRABALHO (Visão geral, Páginas com Fixadas), CONHECIMENTO (Estado, Histórico), FLUXO (Rever). Só entra o que existe.
- Visão geral: números e listas que o servidor devolveu (páginas, por rever, estado, histórico, perguntas no estado, últimas decisões).
- Rever: a fila de tudo o que espera decisão, em todas as páginas; abrir leva à frase na página.
- «Importar» passou a ícone ao lado de «Nova página»; «Integrações» está no menu da conta e nas Definições.
- Demo autónoma de um ficheiro: `npm run build:demo` (gera `dist-demo/sift-demo.html`).
- 48 testes, `tsc` limpo, 3 mutações apanhadas (mais 1 que escapou e foi coberta com teste).

## 0.7.0 — Atalhos na barra lateral, Revisão, Programador e planos previstos

- Barra lateral: «Por rever» (com o total e salta para a primeira página com propostas), «Integrações» e «Importar».
- «Fazer upgrade» no menu da conta, na pesquisa e nas Definições: mostra Free, Pro e Pro Max como previstos, com «Preço a definir» e botões desativados. Nada se compra.
- Definições novas: Revisão (abrir a seguinte depois de decidir; mostrar as teclas) e Programador (endereço da API, versão do contrato e as rotas do contrato).
- 45 testes, `tsc` limpo, 4 mutações apanhadas.

## 0.6.0 — Definições em ecrã inteiro

- Definições como no Notion: ecrã inteiro, navegação à esquerda com pesquisa (sem ligar a acentos), 12 páginas em 4 grupos (Conta, Espaço de trabalho, Funcionalidades, Acesso e plano). `Ctrl+,` abre/fecha; `Esc` fecha.
- Rodapé da barra lateral: chip da conta com menu (Definições, Atalhos, Plano e uso, Exportar). Diz «Sem plano»: não inventa planos.
- Páginas fixadas (alfinete ao passar o rato), guardadas só como ids neste navegador.
- Importar ficheiros .txt/.md (cada um vira uma página; o resto é ignorado com aviso). Exportar JSON.
- «Provas»: as garantias que não se desligam, com a legenda dos selos. «Integrações» e outros formatos aparecem só como «Em breve».
- Acessibilidade: movimento reduzido e contraste alto.
- 40 testes, `tsc` limpo, 4 mutações apanhadas.

## Correr (Git Bash, na raiz do repo)
    npm ci
    PORT=8787 SIFT_ALLOWED_ORIGIN=http://localhost:5173 npx vite-node packages/api/src/start.ts   # terminal 1
    cd web && npm install && npm run dev                                                         # terminal 2
    abre http://localhost:5173   (usa localhost, não 127.0.0.1: o CORS)

## Testes
    cd web && npm test && npm run typecheck && npm run build

Sem a API a UI mostra um ecrã de ligação; não há servidor falso no produto.
Não faças `git add .` na pasta pessoal: faz `git add web` dentro do repo Sift.

## Novidades da 0.4.0
- Propostas em **ordem de leitura** (a das frases na página) e filtros «Por rever / Decididas / Todas».
- Nota de atenção: quantas propostas só se aceitam uma a uma (só contagens; a decisão vem do servidor).
- A lista de páginas ainda vem do navegador (localStorage): falta a rota `listSources` do contrato 0.5.0 (tarefa do Claude 2).
- O texto da página mostra-se como foi escrito: o Markdown (`#`, `**`) ainda não é interpretado.

## Novidades da 0.5.0 (a casca da app)
- Barra lateral completa: projeto, **Procurar (Ctrl+K)**, Nova página, Páginas (recolhíveis, com contagem por rever), Estado, Histórico, Definições e estado da ligação.
- **Procurar (Ctrl+K):** salta para páginas, propostas por rever e itens do estado; ignora acentos. Só navega, não pede nada ao modelo.
- **Definições:** tema (Sistema/Claro/Escuro), tamanho do texto, largura da página, atalhos, ligação (API, projeto, versão do contrato, testar), exportar tudo em JSON, esquecer as páginas deste navegador (pede confirmação; não apaga no servidor).
- «Conta e plano» diz a verdade: ainda não existem contas nem planos.
- Realce da proposta selecionada sem caixas à volta de linhas vazias.
