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
