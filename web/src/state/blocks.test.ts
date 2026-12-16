import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyBlock, deleteLine, duplicateLine, filterItems, moveLine, moveLineToGap, plusBelow, slashContext, splitBlock, toggleWrap, wrapLink, MENU_ITEMS } from "./blocks";

describe("tipo de bloco de uma linha", () => {
  it("reconhece título, listas, tarefa, citação, chamada, divisor; cerca de código não se transforma", () => {
    expect(splitBlock("## Olá")).toEqual({ kind: "h2", indent: "", body: "Olá" });
    expect(splitBlock("#### fundo")?.kind).toBe("h3");
    expect(splitBlock("  - item")).toEqual({ kind: "bullet", indent: "  ", body: "item" });
    expect(splitBlock("3. três")?.kind).toBe("number");
    expect(splitBlock("- [x] feito")).toEqual({ kind: "todo", indent: "", body: "feito" });
    expect(splitBlock("> 💡 nota")?.kind).toBe("callout");
    expect(splitBlock("> dito")?.kind).toBe("quote");
    expect(splitBlock("---")?.kind).toBe("divider");
    expect(splitBlock("texto")?.kind).toBe("text");
    expect(splitBlock("```js")).toBeNull();
  });
});

describe("menu «/»", () => {
  it("abre no início da linha ou depois de espaço, com o filtro; nunca dentro de uma palavra ou de um endereço", () => {
    expect(slashContext("/", 1)).toEqual({ line: 0, start: 0, query: "" });
    expect(slashContext("a\nfoo /tit", 10)).toEqual({ line: 1, start: 6, query: "tit" });
    expect(slashContext("http://x", 8)).toBeNull();
    expect(slashContext("a/b", 3)).toBeNull();
    expect(slashContext("/tit ", 5)).toBeNull();
    expect(slashContext("abc", 3)).toBeNull();
  });
  it("filtra sem acentos nem maiúsculas: prefixo do nome primeiro, depois palavras-chave", () => {
    expect(filterItems("tit").slice(0, 3).map((i) => i.id)).toEqual(["h1", "h2", "h3"]);
    expect(filterItems("TAREF").map((i) => i.id)).toContain("todo");
    expect(filterItems("citaçao")[0]!.id).toBe("quote");
    expect(filterItems("divider").map((i) => i.id)).toEqual(["divider"]);
    expect(filterItems("zzzz")).toEqual([]);
    expect(filterItems("")).toHaveLength(MENU_ITEMS.length);
  });
});

describe("aplicar um bloco", () => {
  it("«/tit» → título: tira o filtro, põe «# » e o cursor no fim da linha", () => {
    expect(applyBlock("/tit", 0, "h1", { start: 0, end: 4 })).toEqual({ text: "# ", start: 2, end: 2 });
    expect(applyBlock("a\nolá /h2", 1, "h2", { start: 6, end: 9 })).toEqual({ text: "a\n## olá ", start: 9, end: 9 });
  });
  it("transformar troca o marcador anterior e mantém o corpo e a indentação", () => {
    expect(applyBlock("# Título", 0, "bullet")?.text).toBe("- Título");
    expect(applyBlock("  - item", 0, "number")?.text).toBe("  1. item");
    expect(applyBlock("- [ ] x", 0, "text")?.text).toBe("x");
    expect(applyBlock("> 💡 nota", 0, "quote")?.text).toBe("> nota");
  });
  it("lista numerada continua a numeração da linha de cima", () => {
    expect(applyBlock("1. a\n2. b\nc", 2, "number")?.text).toBe("1. a\n2. b\n3. c");
  });
  it("divisor numa linha vazia fica «---» e abre linha por baixo; com texto vai para baixo do texto", () => {
    expect(applyBlock("/div", 0, "divider", { start: 0, end: 4 })).toEqual({ text: "---\n", start: 4, end: 4 });
    expect(applyBlock("olá", 0, "divider")).toEqual({ text: "olá\n---\n", start: 8, end: 8 });
  });
  it("código: linha vazia → cerca com o cursor no meio; com texto → cerca à volta", () => {
    expect(applyBlock("/cod", 0, "code", { start: 0, end: 4 })).toEqual({ text: "```\n\n```", start: 4, end: 4 });
    expect(applyBlock("x = 1", 0, "code")).toEqual({ text: "```\nx = 1\n```", start: 9, end: 9 });
  });
  it("linha de cerca de código não se transforma", () => { expect(applyBlock("```", 0, "h1")).toBeNull(); });
});

describe("mover, duplicar, apagar, «+»", () => {
  it("mover troca linhas e seleciona a linha movida; fronteiras e inválidos → null", () => {
    expect(moveLine("a\nb\nc", 0, 1)).toEqual({ text: "b\na\nc", start: 2, end: 3 });
    expect(moveLine("a\nb\nc", 2, 0)).toEqual({ text: "c\na\nb", start: 0, end: 1 });
    expect(moveLine("a\nb", 0, 0)).toBeNull();
    expect(moveLine("a\nb", 0, 5)).toBeNull();
  });
  it("largar numa fronteira (arrastar): 0..n", () => {
    expect(moveLineToGap("a\nb\nc", 0, 3)?.text).toBe("b\nc\na");
    expect(moveLineToGap("a\nb\nc", 2, 0)?.text).toBe("c\na\nb");
    expect(moveLineToGap("a\nb\nc", 1, 2)).toBeNull();
    expect(moveLineToGap("a\nb\nc", 1, 1)).toBeNull();
  });
  it("duplicar põe a cópia por baixo; apagar tira a linha e deixa uma linha vazia se for a única", () => {
    expect(duplicateLine("a\nb", 0)).toEqual({ text: "a\na\nb", start: 2, end: 3 });
    expect(deleteLine("a\nb\nc", 1)).toEqual({ text: "a\nc", start: 2, end: 2 });
    expect(deleteLine("a\nb\nc", 2)).toEqual({ text: "a\nb", start: 2, end: 2 });
    expect(deleteLine("só", 0)).toEqual({ text: "", start: 0, end: 0 });
  });
  it("«+»: abre linha nova com «/» por baixo; numa linha vazia usa a própria", () => {
    expect(plusBelow("olá\nfim", 0)).toEqual({ text: "olá\n/\nfim", start: 5, end: 5 });
    expect(plusBelow("olá\n\nfim", 1)).toEqual({ text: "olá\n/\nfim", start: 5, end: 5 });
  });
  it("propriedade: mover e voltar a mover repõe o texto; duplicar+apagar repõe", () => {
    fc.assert(fc.property(fc.array(fc.string({ maxLength: 6 }).filter((s) => !s.includes("\n")), { minLength: 2, maxLength: 8 }), fc.nat(), fc.nat(), (ls, a, b) => {
      const t = ls.join("\n"); const i = a % ls.length, j = b % ls.length;
      const m = moveLine(t, i, j);
      if (!m) return i === j;
      const back = moveLine(m.text, j, i)!;
      const dup = duplicateLine(t, i)!;
      return back.text === t && deleteLine(dup.text, i + 1)!.text === t;
    }), { numRuns: 200 });
  });
});

describe("formatar a seleção", () => {
  it("negrito liga e desliga; itálico não confunde com negrito; código", () => {
    expect(toggleWrap("olá mundo", 4, 9, "**")).toEqual({ text: "olá **mundo**", start: 6, end: 11 });
    expect(toggleWrap("olá **mundo**", 6, 11, "**")).toEqual({ text: "olá mundo", start: 4, end: 9 });
    expect(toggleWrap("**mundo**", 0, 9, "**")).toEqual({ text: "mundo", start: 0, end: 5 });
    expect(toggleWrap("**mundo**", 2, 7, "*").text).toBe("***mundo***");
    expect(toggleWrap("a b", 0, 1, "`")).toEqual({ text: "`a` b", start: 1, end: 2 });
  });
  it("ligação deixa o endereço selecionado para escrever", () => {
    expect(wrapLink("ver Sift", 4, 8)).toEqual({ text: "ver [Sift](https://)", start: 11, end: 19 });
  });
});
