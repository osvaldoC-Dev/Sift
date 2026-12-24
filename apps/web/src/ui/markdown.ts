import type { Range } from "./codepoints";
import { findLinks } from "../state/wikilinks";

/**
 * Markdown que NÃO muda o texto. Cada caractere da fonte continua no desenho, exatamente onde estava: só se acrescentam classes
 * (título, lista, citação, código, negrito…) e os marcadores (`#`, `**`, `-`) ficam esbatidos, não escondidos. Assim as posições
 * das citações (pontos de código sobre o texto guardado) continuam certas e o que se lê é o que o servidor verificou.
 */
/** Ligação [[…]] que este troço mostra. Só descreve: quem desenha decide se existe, se é ambígua ou se falta. */
export interface MdLink { target: string; heading: string | null; block: boolean; embed: boolean }
export interface MdSegment { text: string; ids: string[]; cls: string[]; link?: MdLink }
export interface MdLine { kind: string; segments: MdSegment[] }

interface Span { start: number; end: number; cls: string; link?: MdLink } // pontos de código, absolutos

const MARK = "md-m";

/** Mapa índice UTF-16 → ponto de código para uma linha. */
function cpMap(line: string): number[] {
  const map: number[] = new Array(line.length + 1);
  let cp = 0;
  for (let i = 0; i < line.length; ) {
    const c = line.codePointAt(i)!;
    const w = c > 0xffff ? 2 : 1;
    for (let k = 0; k < w; k++) map[i + k] = cp;
    i += w; cp++;
  }
  map[line.length] = cp;
  return map;
}

function inline(line: string, base: number, from: number, out: Span[]) {
  const map = cpMap(line);
  const used = new Array<boolean>(line.length).fill(false);
  for (let i = 0; i < from; i++) used[i] = true;
  const free = (a: number, b: number) => { for (let i = a; i < b; i++) if (used[i]) return false; return true; };
  const take = (a: number, b: number) => { for (let i = a; i < b; i++) used[i] = true; };
  const add = (a: number, b: number, cls: string, link?: MdLink) => { if (b > a) out.push({ start: base + map[a]!, end: base + map[b]!, cls, ...(link ? { link } : {}) }); };
  const pass = (re: RegExp, open: number, close: (m: RegExpExecArray) => number, cls: string, openLen?: (m: RegExpExecArray) => number) => {
    for (const m of line.matchAll(re)) {
      const a = m.index!, b = a + m[0].length;
      if (!free(a, b)) continue;
      const o = openLen ? openLen(m) : open, c = close(m);
      take(a, b);
      add(a, a + o, MARK); add(a + o, b - c, cls); add(b - c, b, MARK);
    }
  };
  pass(/`[^`\n]+`/g, 1, () => 1, "md-c");
  // [[ligações]] estilo Obsidian: só classes (marcadores esbatidos, alvo com classe e dados da ligação); o texto fica igual.
  // Podem estar dentro de negrito ou itálico, por isso não ocupam o texto e os troços acumulam as classes.
  for (const l of findLinks(line)) {
    if (l.start < from || !free(l.start, l.end)) continue;
    const link: MdLink = { target: l.target, heading: l.heading, block: l.block, embed: l.embed };
    add(l.start, l.dispStart, MARK); add(l.dispStart, l.dispEnd, "md-wl", link); add(l.dispEnd, l.end, MARK);
  }
  pass(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, 2, () => 2, "md-b");
  pass(/(?<![*_\w])([*_])(?=[^\s*_])([^*_\n]+?)(?<=\S)\1(?![*_\w])/g, 1, () => 1, "md-i");
  for (const m of line.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
    const a = m.index!, b = a + m[0].length;
    if (!free(a, b)) continue;
    take(a, b);
    add(a, a + 1, MARK); add(a + 1, a + 1 + m[1]!.length, "md-l"); add(a + 1 + m[1]!.length, b, MARK);
  }
}

function linkOf(spans: readonly Span[], a: number, b: number): { link?: MdLink } {
  const s = spans.find((x) => x.link && x.start <= a && x.end >= b);
  return s?.link ? { link: s.link } : {};
}

/** Parte o texto em linhas com tipo e, dentro de cada linha, em troços com classes e citações. */
export function layoutMarkdown(text: string, ranges: readonly Range[]): MdLine[] {
  const cps = Array.from(text);
  const raw = text.split("\n"); // cada linha, sem o "\n"
  const spans: Span[] = [];
  const lines: { kind: string; start: number; end: number }[] = []; // `end` inclui o "\n"
  let pos = 0, fence = false;
  raw.forEach((ln, idx) => {
    const len = Array.from(ln).length;
    const start = pos, end = pos + len + (idx < raw.length - 1 ? 1 : 0);
    let kind = "p";
    if (/^\s{0,3}(```|~~~)/.test(ln)) { kind = "fence"; fence = !fence; spans.push({ start, end: start + len, cls: MARK }); }
    else if (fence) kind = "code";
    else {
      let m: RegExpMatchArray | null;
      let from = 0;
      if ((m = /^(#{1,6})([ \t]+)/.exec(ln))) { kind = `h${Math.min(m[1]!.length, 3)}`; spans.push({ start, end: start + Array.from(m[0]).length, cls: MARK }); from = m[0].length; }
      else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(ln)) { kind = "hr"; spans.push({ start, end: start + len, cls: MARK }); from = ln.length; }
      else if ((m = /^(\s*)([-*+])([ \t]+)\[([ xX])\]([ \t]+|$)/.exec(ln))) {
        // tarefa: «- [ ] texto» ou «- [x] texto». O desenho é só de classes; o texto fica igual
        const on = m[4] !== " ";
        kind = on ? "tododone" : "todo";
        const a = Array.from(m[1]!).length, d = Array.from(m[2]!).length, g = Array.from(m[3]!).length;
        spans.push({ start: start + a, end: start + a + d, cls: MARK });
        spans.push({ start: start + a + d + g, end: start + a + d + g + 3, cls: on ? "md-box md-box-on" : "md-box" });
        from = m[0].length;
      }
      else if ((m = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)/.exec(ln))) { kind = "li"; const a = Array.from(m[1]!).length; spans.push({ start: start + a, end: start + a + Array.from(m[2]!).length, cls: MARK }); from = m[0].length; }
      else if ((m = /^> 💡[ \t]?/.exec(ln))) { kind = "callout"; spans.push({ start, end: start + 1, cls: MARK }); from = m[0].length; }
      else if ((m = /^>[ \t]?/.exec(ln))) { kind = "quote"; spans.push({ start, end: start + 1, cls: MARK }); from = m[0].length; }
      if (kind !== "hr") inline(ln, start, from, spans);
    }
    lines.push({ kind, start, end });
    pos = end;
  });

  const valid = ranges.filter((r) => Number.isInteger(r.start) && Number.isInteger(r.end) && r.start >= 0 && r.end > r.start && r.end <= cps.length);
  const cuts = new Set<number>([0, cps.length]);
  for (const l of lines) { cuts.add(l.start); cuts.add(l.end); }
  for (const s of spans) { cuts.add(s.start); cuts.add(s.end); }
  for (const r of valid) { cuts.add(r.start); cuts.add(r.end); }
  const pts = [...cuts].sort((a, b) => a - b);

  return lines.map((l) => {
    const segments: MdSegment[] = [];
    const inLine = pts.filter((p) => p >= l.start && p <= l.end);
    for (let i = 0; i < inLine.length - 1; i++) {
      const a = inLine[i]!, b = inLine[i + 1]!;
      if (b <= a) continue;
      segments.push({
        text: cps.slice(a, b).join(""),
        ids: valid.filter((r) => r.start <= a && r.end >= b).map((r) => r.id),
        cls: spans.filter((s) => s.start <= a && s.end >= b).map((s) => s.cls),
        ...linkOf(spans, a, b),
      });
    }
    return { kind: l.kind, segments };
  });
}
