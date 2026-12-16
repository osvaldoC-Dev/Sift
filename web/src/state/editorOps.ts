/** Operações de bloco de notas, puras (sem DOM): posição, procurar, substituir, ir para linha, data/hora e histórico de desfazer. */

export interface Snap { text: string; start: number; end: number }

/** Linha e coluna (a começar em 1; a coluna conta carateres, não unidades UTF-16). */
export function lineCol(text: string, caret: number): { line: number; col: number } {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const nl = before.lastIndexOf("\n");
  return { line: before.split("\n").length, col: [...before.slice(nl + 1)].length + 1 };
}

const esc = (q: string) => q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = (q: string, matchCase: boolean) => new RegExp(esc(q), matchCase ? "gu" : "giu");

/** Posições (início) de todas as ocorrências, sem sobreposição. Vazio se a pesquisa for vazia. */
export function findAll(text: string, q: string, matchCase = false): number[] {
  if (q === "") return [];
  return [...text.matchAll(rx(q, matchCase))].map((m) => m.index!);
}

/** Próxima (dir>0) ou anterior (dir<0) ocorrência a partir da seleção, a dar a volta ao texto. */
export function nextMatch(text: string, q: string, sel: { start: number; end: number }, dir: 1 | -1, matchCase = false): { index: number; wrapped: boolean } | null {
  const all = findAll(text, q, matchCase);
  if (all.length === 0) return null;
  if (dir > 0) {
    const i = all.find((p) => p >= sel.end);
    return i !== undefined ? { index: i, wrapped: false } : { index: all[0]!, wrapped: true };
  }
  const before = all.filter((p) => p < sel.start);
  return before.length > 0 ? { index: before[before.length - 1]!, wrapped: false } : { index: all[all.length - 1]!, wrapped: true };
}

export function replaceAll(text: string, q: string, r: string, matchCase = false): { text: string; count: number } {
  if (q === "") return { text, count: 0 };
  let count = 0;
  const out = text.replace(rx(q, matchCase), () => { count += 1; return r; });
  return { text: out, count };
}

/** Substitui exatamente o intervalo [start,end). */
export function replaceRange(text: string, start: number, end: number, r: string): { text: string; caret: number } {
  return { text: text.slice(0, start) + r + text.slice(end), caret: start + r.length };
}

/** A seleção é mesmo uma ocorrência da pesquisa? (para «Substituir» só mexer no que está selecionado) */
export const selectionIsMatch = (text: string, q: string, sel: { start: number; end: number }, matchCase = false): boolean =>
  q !== "" && sel.end > sel.start && findAll(text, q, matchCase).includes(sel.start) && sel.end - sel.start === q.length;

/** Posição do início da linha n (a contar de 1), ou null se não existir. */
export function lineOffset(text: string, line: number): number | null {
  if (!Number.isInteger(line) || line < 1) return null;
  const lines = text.split("\n");
  if (line > lines.length) return null;
  let off = 0;
  for (let i = 0; i < line - 1; i++) off += lines[i]!.length + 1;
  return off;
}

const p2 = (n: number) => String(n).padStart(2, "0");
/** Como o F5 do Bloco de Notas: «14:32 09/12/2026». */
export const stamp = (d: Date): string => `${p2(d.getHours())}:${p2(d.getMinutes())} ${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;

export const countChars = (text: string): number => [...text].length;
export const countLines = (text: string): number => text.split("\n").length;

/** Nome de ficheiro seguro a partir do título da página. */
export function fileNameFor(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().replace(/^[.-]+|[.\s-]+$/g, "") || "Sem título";
  return /\.(txt|md|markdown)$/i.test(base) ? base : `${base}.txt`;
}

/** Histórico de desfazer/refazer. `record` guarda o estado ANTES de uma mudança; escrever seguido junta-se num só passo
 *  (pausa de `gap` ms separa passos); `force` obriga a passo próprio (substituir tudo, colar data, abrir ficheiro). */
export class EditHistory {
  private past: Snap[] = [];
  private future: Snap[] = [];
  private last = Number.NEGATIVE_INFINITY;
  constructor(private readonly gap = 700, private readonly limit = 200) {}
  record(before: Snap, now: number, force = false): void {
    if (force || this.past.length === 0 || now - this.last > this.gap) {
      this.past.push(before);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.last = now;
    this.future = [];
  }
  undo(cur: Snap): Snap | null {
    const p = this.past.pop();
    if (!p) return null;
    this.future.push(cur);
    this.last = Number.NEGATIVE_INFINITY;
    return p;
  }
  redo(cur: Snap): Snap | null {
    const f = this.future.pop();
    if (!f) return null;
    this.past.push(cur);
    this.last = Number.NEGATIVE_INFINITY;
    return f;
  }
  clear(): void { this.past = []; this.future = []; this.last = Number.NEGATIVE_INFINITY; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
}
