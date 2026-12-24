/**
 * Ligações entre páginas no estilo do Obsidian: [[Página]], [[Página|texto]], [[Página#Título]], [[Página#^bloco]], [[#Título]].
 * Tudo aqui é puro e só LÊ texto: uma ligação nunca muda o texto, nunca cria estado e nunca escreve no registo.
 * Não adivinha: se o alvo é ambíguo, diz-se; se não existe, diz-se.
 */

export interface LinkMatch {
  /** Posições em unidades UTF-16 dentro da linha: toda a ligação (com `!` e `[[ ]]`). */
  start: number; end: number;
  /** A parte que se mostra como ligação (o texto depois de `|`, ou o alvo com o título). */
  dispStart: number; dispEnd: number;
  embed: boolean;
  target: string;
  heading: string | null;
  block: boolean;
  alias: string | null;
}

/** Troca por espaços o que está dentro de código em linha, para não contar ligações aí. */
function maskCode(line: string): string {
  return line.replace(/`[^`\n]+`/g, (m) => " ".repeat(m.length));
}

export function findLinks(line: string): LinkMatch[] {
  const masked = maskCode(line);
  const out: LinkMatch[] = [];
  for (const m of masked.matchAll(/(!?)\[\[([^[\]\n]*)\]\]/g)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (start > 0 && masked[start - 1] === "\\") continue; // \[[a]] não é ligação
    const embed = m[1] === "!";
    const inner = m[2]!;
    const innerStart = start + (embed ? 1 : 0) + 2;
    const bar = inner.indexOf("|");
    const left = bar >= 0 ? inner.slice(0, bar) : inner;
    const alias = bar >= 0 ? inner.slice(bar + 1) : null;
    const hash = left.indexOf("#");
    const target = (hash >= 0 ? left.slice(0, hash) : left).trim();
    const rest = hash >= 0 ? left.slice(hash + 1) : null;
    const block = rest !== null && rest.startsWith("^");
    const heading = rest === null ? null : (block ? rest.slice(1) : rest).trim();
    if (target === "" && (heading === null || heading === "")) continue; // [[]], [[ ]], [[|x]], [[#]]
    const dispStart = alias !== null && alias !== "" ? innerStart + bar + 1 : innerStart;
    const dispEnd = alias !== null && alias !== "" ? innerStart + inner.length : innerStart + left.length;
    out.push({ start, end, dispStart, dispEnd, embed, target, heading, block, alias: alias === "" ? null : alias });
  }
  return out;
}

export interface TextLink { line: number; context: string; link: LinkMatch }

/** Todas as ligações de um texto, fora dos blocos de código cercados. */
export function wikilinksOf(text: string): TextLink[] {
  const out: TextLink[] = [];
  let fence = false;
  text.split("\n").forEach((ln, i) => {
    if (/^\s{0,3}(```|~~~)/.test(ln)) { fence = !fence; return; }
    if (fence) return;
    for (const link of findLinks(ln)) out.push({ line: i, context: ln.trim(), link });
  });
  return out;
}

export interface PageRef { id: string; name: string; text: string; previousSourceId?: string }

/** Uma cadeia de versões conta como uma página: fica a última (a que nenhuma outra tem como anterior). */
export function latestPages<T extends PageRef>(all: readonly T[]): T[] {
  const replaced = new Set<string>();
  for (const p of all) if (p.previousSourceId) replaced.add(p.previousSourceId);
  return all.filter((p) => !replaced.has(p.id));
}

const norm = (s: string) => s.normalize("NFC").trim().toLocaleLowerCase();
const lastSegment = (name: string) => name.split("/").pop() ?? name;

export type Resolution =
  | { kind: "found"; id: string; headingFound: boolean | null }
  | { kind: "ambiguous"; names: string[] }
  | { kind: "missing" };

function hasHeading(text: string, heading: string): boolean {
  const want = norm(heading);
  return text.split("\n").some((ln) => {
    const m = /^#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(ln);
    return m !== null && norm(m[1]!) === want;
  });
}

/**
 * `from` é a página onde a ligação está (para `[[#Título]]`). `pages` são as ÚLTIMAS versões.
 * Nome completo primeiro; depois o último segmento. Um só candidato = encontrada; vários = ambígua; nenhum = em falta.
 */
export function resolveLink(link: Pick<LinkMatch, "target" | "heading" | "block">, from: PageRef | null, pages: readonly PageRef[]): Resolution {
  const check = (p: PageRef): Resolution => ({
    kind: "found",
    id: p.id,
    headingFound: link.heading === null || link.heading === "" || link.block ? null : hasHeading(p.text, link.heading),
  });
  if (link.target === "") return from ? check(from) : { kind: "missing" };
  const want = norm(link.target);
  const full = pages.filter((p) => norm(p.name) === want);
  const cands = full.length > 0 ? full : pages.filter((p) => norm(lastSegment(p.name)) === want);
  if (cands.length === 1) return check(cands[0]!);
  if (cands.length > 1) return { kind: "ambiguous", names: cands.map((p) => p.name).sort((a, b) => a.localeCompare(b)) };
  return { kind: "missing" };
}

export interface Backlink { from: PageRef; mentions: number; context: string }

/** As páginas (últimas versões) que ligam a `page`, com o número de menções e a linha da primeira. Sem a própria página. */
export function backlinksFor(page: PageRef, pages: readonly PageRef[]): Backlink[] {
  const out: Backlink[] = [];
  for (const other of pages) {
    if (other.id === page.id) continue;
    let mentions = 0;
    let context = "";
    for (const l of wikilinksOf(other.text)) {
      const r = resolveLink(l.link, other, pages);
      if (r.kind === "found" && r.id === page.id) { mentions += 1; if (mentions === 1) context = l.context; }
    }
    if (mentions > 0) out.push({ from: other, mentions, context });
  }
  return out.sort((a, b) => a.from.name.localeCompare(b.from.name));
}

/* ───── menu ao escrever «[[» (só ajuda a escrever; o resultado é texto simples) ───── */

export interface LinkContext { /** índice do primeiro «[» */ start: number; query: string }
const FENCE = /^\s{0,3}(```|~~~)/;
/** O cursor está logo a seguir a «[[pesquisa» (sem [ ] | # ^), fora de código e sem escape? */
export function linkContext(text: string, caret: number): LinkContext | null {
  if (caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const ls = before.lastIndexOf("\n") + 1;
  let fence = false;
  if (ls > 0) for (const ln of before.slice(0, ls - 1).split("\n")) if (FENCE.test(ln)) fence = !fence;
  const line = before.slice(ls);
  if (fence || FENCE.test(line)) return null;
  const m = /\[\[([^[\]|#^\n]*)$/.exec(line);
  if (!m) return null;
  const i = m.index;
  if (i > 0 && (line[i - 1] === "\\" || line[i - 1] === "!")) return null;
  if (((line.slice(0, i).match(/`/g) ?? []).length) % 2 === 1) return null;
  return { start: ls + i, query: m[1]! };
}

export interface LinkOption { id: string; /** o que se escreve entre [[ e ]] */ insert: string; name: string; folder: string | null }
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
/** Páginas (já só as versões mais recentes) que combinam com a pesquisa: primeiro as que começam, depois as que contêm; no máximo `max`. */
export function linkOptions(query: string, pages: readonly PageRef[], excludeIds: readonly string[] = [], max = 8): LinkOption[] {
  const q = plain(query.trim());
  const lasts = new Map<string, number>();
  for (const p of pages) { const k = norm(lastSegment(p.name)); lasts.set(k, (lasts.get(k) ?? 0) + 1); }
  const ranked: { p: PageRef; rank: number }[] = [];
  for (const p of pages) {
    if (excludeIds.includes(p.id)) continue;
    const full = plain(p.name), last = plain(lastSegment(p.name));
    const rank = q === "" || full.startsWith(q) || last.startsWith(q) ? 0 : full.includes(q) ? 1 : -1;
    if (rank >= 0) ranked.push({ p, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank);
  return ranked.slice(0, max).map(({ p }) => {
    const last = lastSegment(p.name);
    const folder = p.name.includes("/") ? p.name.slice(0, p.name.lastIndexOf("/")) : null;
    return { id: p.id, insert: (lasts.get(norm(last)) ?? 0) === 1 ? last : p.name, name: last, folder };
  });
}

/** Troca a pesquisa pelo nome e fecha com «]]» (sem duplicar); o cursor fica depois de «]]». */
export function applyLinkChoice(text: string, ctx: LinkContext, caret: number, insert: string): { text: string; caret: number } {
  const from = ctx.start + 2;
  const rest = text.slice(caret);
  const tail = rest.startsWith("]]") ? rest : `]]${rest}`;
  return { text: text.slice(0, from) + insert + tail, caret: from + insert.length + 2 };
}
