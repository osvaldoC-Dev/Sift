/**
 * Blocos de texto, à maneira do Notion mas SEMPRE como Markdown simples: «transformar em título» é pôr «# » no início da linha, etc.
 * O texto continua a ser um único texto, que é o que o servidor guarda e onde as citações são verificadas. Tudo aqui é puro (sem DOM).
 */

export type BlockKind = "text" | "h1" | "h2" | "h3" | "bullet" | "number" | "todo" | "quote" | "callout" | "divider" | "code";
export interface BlockEdit { text: string; start: number; end: number }

export type BlockGroup = "Estrutura" | "Listas" | "Citar";
export interface BlockDef { kind: BlockKind; label: string; hint?: string; keywords: string; group: BlockGroup }
/** Os que mudam a forma de uma linha («Blocos básicos» do menu). */
export const BLOCKS: readonly BlockDef[] = [
  { kind: "text", label: "Texto", keywords: "texto paragrafo normal text", group: "Estrutura" },
  { kind: "h1", label: "Secção", hint: "#", keywords: "seccao titulo cabecalho heading h1", group: "Estrutura" },
  { kind: "h2", label: "Subsecção", hint: "##", keywords: "subseccao titulo cabecalho heading h2", group: "Estrutura" },
  { kind: "h3", label: "Detalhe", hint: "###", keywords: "detalhe titulo cabecalho heading h3", group: "Estrutura" },
  { kind: "bullet", label: "Lista com marcadores", hint: "-", keywords: "lista marcadores bullet ul", group: "Listas" },
  { kind: "number", label: "Lista numerada", hint: "1.", keywords: "lista numerada numbered ol", group: "Listas" },
  { kind: "todo", label: "Lista de tarefas", hint: "[ ]", keywords: "tarefas todo checkbox caixa", group: "Listas" },
  { kind: "quote", label: "Citação", hint: ">", keywords: "citacao quote", group: "Citar" },
  { kind: "callout", label: "Nota", hint: "> 💡", keywords: "nota chamada destaque callout", group: "Citar" },
  { kind: "divider", label: "Divisor", hint: "---", keywords: "divisor linha separador divider hr", group: "Estrutura" },
  { kind: "code", label: "Código", hint: "```", keywords: "codigo code bloco", group: "Estrutura" },
];

const PREFIX: Record<Exclude<BlockKind, "divider" | "code">, string> = { text: "", h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", todo: "- [ ] ", quote: "> ", callout: "> 💡 " };

export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const lines = (text: string) => text.split("\n");
const startOf = (ls: string[], i: number) => ls.slice(0, i).reduce((n, l) => n + l.length + 1, 0);

/** Que tipo de bloco é esta linha, e qual o corpo sem o marcador. `null` para linhas de cerca de código (não se transformam). */
export function splitBlock(line: string): { kind: BlockKind; indent: string; body: string } | null {
  if (/^\s{0,3}(```|~~~)/.test(line)) return null;
  let m: RegExpExecArray | null;
  if ((m = /^(\s*)(?:-{3,}|\*{3,}|_{3,})\s*$/.exec(line))) return { kind: "divider", indent: m[1]!, body: "" };
  if ((m = /^(\s*)[-*+] \[[ xX]\] ?/.exec(line))) return { kind: "todo", indent: m[1]!, body: line.slice(m[0].length) };
  if ((m = /^(\s*)[-*+] /.exec(line))) return { kind: "bullet", indent: m[1]!, body: line.slice(m[0].length) };
  if ((m = /^(\s*)\d{1,9}[.)] /.exec(line))) return { kind: "number", indent: m[1]!, body: line.slice(m[0].length) };
  if ((m = /^> 💡 ?/.exec(line))) return { kind: "callout", indent: "", body: line.slice(m[0].length) };
  if ((m = /^> ?/.exec(line))) return { kind: "quote", indent: "", body: line.slice(m[0].length) };
  if ((m = /^(#{1,6}) +/.exec(line))) return { kind: `h${Math.min(m[1]!.length, 3)}` as BlockKind, indent: "", body: line.slice(m[0].length) };
  return { kind: "text", indent: "", body: line };
}

export interface SlashContext { line: number; start: number; query: string }
/** O cursor está logo a seguir a «/palavra» no início da linha ou depois de um espaço? */
export function slashContext(text: string, caret: number): SlashContext | null {
  if (caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const ls = before.lastIndexOf("\n") + 1;
  const m = /(?:^|\s)\/([^\s/]*)$/.exec(before.slice(ls));
  if (!m) return null;
  return { line: before.slice(0, ls).split("\n").length - 1, start: caret - m[1]!.length - 1, query: m[1]! };
}

export interface MenuItem { id: string; label: string; hint?: string; keywords: string; group: BlockGroup | "Para o Sift" | "Inserir" | "Ações" | "Páginas" }
export const ACTION_ITEMS: readonly MenuItem[] = [
  { id: "date", label: "Data e hora", hint: "F5", keywords: "data hora hoje date time agora", group: "Inserir" },
  { id: "find", label: "Localizar", hint: "Ctrl+F", keywords: "localizar procurar find search", group: "Ações" },
  { id: "replace", label: "Substituir", hint: "Ctrl+H", keywords: "substituir trocar replace", group: "Ações" },
  { id: "goto", label: "Ir para a linha", hint: "Ctrl+G", keywords: "linha ir goto line", group: "Ações" },
  { id: "open", label: "Abrir ficheiro", keywords: "abrir ficheiro open file importar", group: "Ações" },
  { id: "save", label: "Guardar cópia (.txt)", hint: "Ctrl+S", keywords: "guardar copia descarregar txt save download", group: "Ações" },
];
/** Os tipos de proposta do Sift como marcadores de texto simples: `**Decisão:** …`. */
export const SIFT_MARKS = [
  { id: "mark:afirmacao", label: "Afirmação", word: "Afirmação", keywords: "afirmacao afirmar claim facto" },
  { id: "mark:premissa", label: "Premissa", word: "Premissa", keywords: "premissa assumption pressuposto" },
  { id: "mark:pergunta", label: "Pergunta", word: "Pergunta", keywords: "pergunta question duvida" },
  { id: "mark:decisao", label: "Decisão", word: "Decisão", keywords: "decisao decidir decision" },
] as const;
export const SIFT_ITEMS: readonly MenuItem[] = SIFT_MARKS.map((m) => ({ id: m.id, label: m.label, hint: `**${m.word}:**`, keywords: m.keywords, group: "Para o Sift" as const }));

const blockItems = (g: BlockGroup): MenuItem[] => BLOCKS.filter((b) => b.group === g).map((b) => ({ id: b.kind, label: b.label, hint: b.hint, keywords: b.keywords, group: g }));
export const MENU_ITEMS: readonly MenuItem[] = [...blockItems("Estrutura"), ...blockItems("Listas"), ...blockItems("Citar"), ...SIFT_ITEMS, ...ACTION_ITEMS];
export const isBlockId = (id: string): boolean => BLOCKS.some((b) => b.kind === id);

const MARK_RE = new RegExp(`^\\*\\*(?:${SIFT_MARKS.map((m) => m.word).join("|")}):\\*\\* ?`);
/** Põe `**Palavra:** ` no início do corpo da linha `i` (depois de `- `, `> `, `# `…), trocando um marcador que já lá esteja. `cut` apaga antes o «/filtro». */
export function applyMark(text: string, i: number, markId: string, cut?: { start: number; end: number }): BlockEdit | null {
  const m = SIFT_MARKS.find((x) => x.id === markId);
  if (!m) return null;
  const t = cut ? text.slice(0, cut.start) + text.slice(cut.end) : text;
  const ls = lines(t);
  const cur = ls[i];
  if (cur === undefined) return null;
  const parts = splitBlock(cur);
  if (!parts) return null;
  const prefixLen = cur.length - parts.body.length;
  const body = parts.body.replace(MARK_RE, "");
  const mark = `**${m.word}:** `;
  const next = cur.slice(0, prefixLen) + mark + body;
  const out = [...ls];
  out[i] = next;
  const caret = startOf(ls, i) + prefixLen + mark.length;
  return { text: out.join("\n"), start: caret, end: caret };
}
/** Filtra por prefixo do nome primeiro, depois por qualquer parte do nome ou das palavras-chave (sem acentos nem maiúsculas). */
export function filterItems(query: string, items: readonly MenuItem[] = MENU_ITEMS): MenuItem[] {
  const q = norm(query.trim());
  if (q === "") return [...items];
  // só no início de uma palavra: «tit» acha «Título», não «Substituir»
  const words = (s: string) => norm(s).split(/[\s()/.-]+/).filter(Boolean);
  const starts = items.filter((i) => norm(i.label).startsWith(q));
  const rest = items.filter((i) => !starts.includes(i) && (words(i.label).some((w) => w.startsWith(q)) || words(i.keywords).some((k) => k.startsWith(q))));
  return [...starts, ...rest];
}

/** Põe a linha `i` no tipo `kind` (tirando o marcador anterior). `cut` remove antes o «/filtro» (offsets absolutos). */
export function applyBlock(text: string, i: number, kind: BlockKind, cut?: { start: number; end: number }): BlockEdit | null {
  let t = text;
  if (cut) t = text.slice(0, cut.start) + text.slice(cut.end);
  const ls = lines(t);
  const cur = ls[i];
  if (cur === undefined) return null;
  const parts = splitBlock(cur);
  if (!parts) return null;
  const at = startOf(ls, i);
  const join = (arr: string[]) => arr.join("\n");
  if (kind === "divider") {
    const out = [...ls];
    if (parts.kind === "divider" || parts.body.trim() === "") { out.splice(i, 1, "---", ""); return { text: join(out), start: at + 4, end: at + 4 }; }
    out.splice(i + 1, 0, "---", "");
    const p = at + cur.length + 1 + 4;
    return { text: join(out), start: p, end: p };
  }
  if (kind === "code") {
    const out = [...ls];
    const body = parts.kind === "text" ? parts.body : cur;
    out.splice(i, 1, "```", body, "```");
    const p = at + 4 + body.length;
    return { text: join(out), start: p, end: p };
  }
  const prevNum = i > 0 ? /^(\s*)(\d{1,9})[.)] /.exec(ls[i - 1]!) : null;
  const prefix = kind === "number" && prevNum ? `${Number(prevNum[2]) + 1}. ` : PREFIX[kind];
  const body = parts.kind === "divider" ? "" : parts.body;
  const line = (kind === "text" ? "" : parts.indent) + prefix + body;
  const out = [...ls]; out[i] = line;
  const p = at + line.length;
  return { text: join(out), start: p, end: p };
}

export function moveLine(text: string, i: number, to: number): BlockEdit | null {
  const ls = lines(text);
  if (i < 0 || i >= ls.length || to < 0 || to >= ls.length || to === i) return null;
  const [one] = ls.splice(i, 1);
  ls.splice(to, 0, one!);
  const p = startOf(ls, to);
  return { text: ls.join("\n"), start: p, end: p + one!.length };
}
/** Largar a linha `i` na fronteira `gap` (0 = antes da primeira, n = depois da última). */
export function moveLineToGap(text: string, i: number, gap: number): BlockEdit | null {
  const to = gap > i ? gap - 1 : gap;
  return moveLine(text, i, to);
}
export function duplicateLine(text: string, i: number): BlockEdit | null {
  const ls = lines(text);
  if (i < 0 || i >= ls.length) return null;
  ls.splice(i + 1, 0, ls[i]!);
  const p = startOf(ls, i + 1);
  return { text: ls.join("\n"), start: p, end: p + ls[i]!.length };
}
export function deleteLine(text: string, i: number): BlockEdit | null {
  const ls = lines(text);
  if (i < 0 || i >= ls.length) return null;
  if (ls.length === 1) return { text: "", start: 0, end: 0 };
  ls.splice(i, 1);
  const p = startOf(ls, Math.min(i, ls.length - 1));
  return { text: ls.join("\n"), start: p, end: p };
}
/** O «+» do Notion: abre uma linha nova por baixo com «/» (ou usa a própria linha se estiver vazia) para abrir o menu. */
export function plusBelow(text: string, i: number): BlockEdit | null {
  const ls = lines(text);
  const cur = ls[i];
  if (cur === undefined) return null;
  if (cur.trim() === "") { ls[i] = "/"; const p = startOf(ls, i) + 1; return { text: ls.join("\n"), start: p, end: p }; }
  ls.splice(i + 1, 0, "/");
  const p = startOf(ls, i + 1) + 1;
  return { text: ls.join("\n"), start: p, end: p };
}

export type Wrap = "**" | "*" | "`";
/** Negrito/itálico/código à volta da seleção; se já estiver, tira. */
export function toggleWrap(text: string, start: number, end: number, m: Wrap): BlockEdit {
  const n = m.length;
  const single = n === 1 && m === "*";
  const around = text.slice(start - n, start) === m && text.slice(end, end + n) === m && !(single && (text[start - 2] === "*" || text[end + 1] === "*"));
  if (around) return { text: text.slice(0, start - n) + text.slice(start, end) + text.slice(end + n), start: start - n, end: end - n };
  const sel = text.slice(start, end);
  if (sel.length > 2 * n && sel.startsWith(m) && sel.endsWith(m) && !(single && (sel.startsWith("**") || sel.endsWith("**")))) {
    return { text: text.slice(0, start) + sel.slice(n, sel.length - n) + text.slice(end), start, end: end - 2 * n };
  }
  return { text: text.slice(0, start) + m + sel + m + text.slice(end), start: start + n, end: end + n };
}
export function wrapLink(text: string, start: number, end: number): BlockEdit {
  const sel = text.slice(start, end);
  const out = `${text.slice(0, start)}[${sel}](https://)${text.slice(end)}`;
  const u = start + sel.length + 3;
  return { text: out, start: u, end: u + "https://".length };
}
