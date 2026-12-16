import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { EditHistory, countChars, fileNameFor, findAll, lineCol, lineOffset, nextMatch, replaceAll, replaceRange, selectionIsMatch, stamp } from "./editorOps";

describe("linha e coluna", () => {
  it("começa em 1,1; conta depois de cada \\n; colunas por carater (emoji = 1)", () => {
    expect(lineCol("", 0)).toEqual({ line: 1, col: 1 });
    expect(lineCol("ab\ncd", 3)).toEqual({ line: 2, col: 1 });
    expect(lineCol("ab\ncd", 5)).toEqual({ line: 2, col: 3 });
    expect(lineCol("😀😀x", 4)).toEqual({ line: 1, col: 3 });
    expect(lineCol("a", 99)).toEqual({ line: 1, col: 2 });
  });
});

describe("procurar", () => {
  it("ignora maiúsculas por omissão; opção distingue; carateres especiais são literais", () => {
    expect(findAll("Casa casa CASA", "casa")).toEqual([0, 5, 10]);
    expect(findAll("Casa casa CASA", "casa", true)).toEqual([5]);
    expect(findAll("a.b a*b (x)", ".")).toEqual([1]);
    expect(findAll("a+b", "+")).toEqual([1]);
    expect(findAll("aaa", "aa")).toEqual([0]);
    expect(findAll("abc", "")).toEqual([]);
  });
  it("próxima e anterior dão a volta ao texto", () => {
    const t = "x a x a x";
    expect(nextMatch(t, "a", { start: 0, end: 0 }, 1)).toEqual({ index: 2, wrapped: false });
    expect(nextMatch(t, "a", { start: 2, end: 3 }, 1)).toEqual({ index: 6, wrapped: false });
    expect(nextMatch(t, "a", { start: 6, end: 7 }, 1)).toEqual({ index: 2, wrapped: true });
    expect(nextMatch(t, "a", { start: 6, end: 7 }, -1)).toEqual({ index: 2, wrapped: false });
    expect(nextMatch(t, "a", { start: 2, end: 3 }, -1)).toEqual({ index: 6, wrapped: true });
    expect(nextMatch(t, "z", { start: 0, end: 0 }, 1)).toBeNull();
  });
});

describe("substituir", () => {
  it("tudo, com contagem; o texto de substituição é literal ($& não é especial)", () => {
    expect(replaceAll("um dois um", "um", "$&-1")).toEqual({ text: "$&-1 dois $&-1", count: 2 });
    expect(replaceAll("Um um", "um", "x", true)).toEqual({ text: "Um x", count: 1 });
    expect(replaceAll("abc", "", "x")).toEqual({ text: "abc", count: 0 });
  });
  it("propriedade: a contagem de «substituir tudo» é o número de ocorrências, e o resultado é o texto com cada uma trocada", () => {
    fc.assert(fc.property(fc.string({ maxLength: 60 }), fc.string({ minLength: 1, maxLength: 3 }), (t, q) => {
      const r = replaceAll(t, q, "\u0001");
      return r.count === findAll(t, q).length && (r.count > 0 || r.text === t);
    }), { numRuns: 200 });
  });
  it("substituir intervalo e reconhecer a seleção como ocorrência", () => {
    expect(replaceRange("ola mundo", 4, 9, "Sift")).toEqual({ text: "ola Sift", caret: 8 });
    expect(selectionIsMatch("ola mundo", "mundo", { start: 4, end: 9 })).toBe(true);
    expect(selectionIsMatch("ola mundo", "mundo", { start: 4, end: 8 })).toBe(false);
    expect(selectionIsMatch("ola mundo", "mundo", { start: 0, end: 0 })).toBe(false);
  });
});

describe("ir para linha, data e nome de ficheiro", () => {
  it("início de cada linha; fora do intervalo ou não inteiro → null", () => {
    expect(lineOffset("ab\ncd\n", 1)).toBe(0);
    expect(lineOffset("ab\ncd\n", 2)).toBe(3);
    expect(lineOffset("ab\ncd\n", 3)).toBe(6);
    expect(lineOffset("ab\ncd\n", 4)).toBeNull();
    expect(lineOffset("ab", 0)).toBeNull();
    expect(lineOffset("ab", 1.5)).toBeNull();
  });
  it("data e hora no formato do Bloco de Notas", () => {
    expect(stamp(new Date(2026, 11, 9, 8, 5))).toBe("08:05 09/12/2026");
  });
  it("nome de ficheiro: tira carateres proibidos, mantém .md/.txt, vazio → Sem título", () => {
    expect(fileNameFor("Reunião: 9/12?")).toBe("Reunião- 9-12.txt");
    expect(fileNameFor("notas.md")).toBe("notas.md");
    expect(fileNameFor("  ..  ")).toBe("Sem título.txt");
    expect(fileNameFor("Pasta/Nome")).toBe("Pasta-Nome.txt");
    expect(countChars("a😀b")).toBe(3);
  });
});

describe("histórico", () => {
  const s = (text: string) => ({ text, start: text.length, end: text.length });
  it("escrever seguido é um passo; uma pausa abre outro; force é sempre passo próprio", () => {
    const h = new EditHistory(700);
    h.record(s(""), 0); h.record(s("a"), 100); h.record(s("ab"), 200);
    h.record(s("abc"), 2000);
    h.record(s("abcd"), 2100, true);
    expect(h.undo(s("abcde"))).toEqual(s("abcd"));
    expect(h.undo(s("abcd"))).toEqual(s("abc"));
    expect(h.undo(s("abc"))).toEqual(s(""));
    expect(h.undo(s(""))).toBeNull();
  });
  it("refazer devolve o que se desfez; uma mudança nova apaga o futuro", () => {
    const h = new EditHistory();
    h.record(s(""), 0);
    const back = h.undo(s("x"))!;
    expect(back.text).toBe("");
    expect(h.canRedo).toBe(true);
    expect(h.redo(s(""))?.text).toBe("x");
    h.undo(s("x"));
    h.record(s(""), 5000);
    expect(h.canRedo).toBe(false);
  });
  it("tem limite e limpa", () => {
    const h = new EditHistory(0, 3);
    for (let i = 0; i < 10; i++) h.record(s(String(i)), i * 10, true);
    let n = 0; while (h.undo(s("z"))) n++;
    expect(n).toBe(3);
    h.record(s("a"), 0); h.clear();
    expect(h.canUndo || h.canRedo).toBe(false);
  });
});
