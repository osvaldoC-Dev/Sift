import { describe, it, expect } from "vitest";
import { applyMark, filterItems, MENU_ITEMS, BLOCKS } from "./blocks";

const mark = (text: string, line: number, id: string, cut?: { start: number; end: number }) => applyMark(text, line, id, cut);

describe("blocos «Para o Sift» e nomes novos (puro)", () => {
  it("S1: põe o marcador no início do corpo, depois do marcador de bloco, e o cursor a seguir", () => {
    expect(mark("vamos usar Postgres", 0, "mark:decisao")).toEqual({ text: "**Decisão:** vamos usar Postgres", start: 13, end: 13 });
    expect(mark("- item", 0, "mark:pergunta")?.text).toBe("- **Pergunta:** item");
    expect(mark("## Risco", 0, "mark:premissa")?.text).toBe("## **Premissa:** Risco");
    expect(mark("> frase", 0, "mark:afirmacao")?.text).toBe("> **Afirmação:** frase");
  });
  it("S1: apaga o «/filtro»", () => {
    const text = "x\n/dec";
    expect(mark(text, 1, "mark:decisao", { start: 2, end: 6 })?.text).toBe("x\n**Decisão:** ");
  });
  it("S2: troca um marcador que já lá esteja, nunca duplica; o resto do texto não muda", () => {
    expect(mark("**Pergunta:** quando?", 0, "mark:decisao")?.text).toBe("**Decisão:** quando?");
    expect(mark("- **Decisão:** x", 0, "mark:decisao")?.text).toBe("- **Decisão:** x");
    expect(mark("a\nb\nc", 1, "mark:pergunta")?.text).toBe("a\n**Pergunta:** b\nc");
  });
  it("S2: linhas de código e ids desconhecidos não mudam nada", () => {
    expect(mark("```", 0, "mark:decisao")).toBeNull();
    expect(mark("x", 0, "mark:nada")).toBeNull();
    expect(mark("x", 5, "mark:decisao")).toBeNull();
  });
  it("S4: o filtro acha em PT e EN", () => {
    const f = (q: string) => filterItems(q).map((i) => i.label);
    expect(f("decis")).toEqual(["Decisão"]);
    expect(f("decision")).toEqual(["Decisão"]);
    expect(f("claim")).toEqual(["Afirmação"]);
    expect(f("question")).toEqual(["Pergunta"]);
    expect(f("assumption")).toEqual(["Premissa"]);
  });
  it("N1: nomes novos e palavras antigas ainda acham", () => {
    expect(BLOCKS.filter((b) => ["h1", "h2", "h3", "callout"].includes(b.kind)).map((b) => b.label)).toEqual(["Secção", "Subsecção", "Detalhe", "Nota"]);
    expect(filterItems("titulo").map((i) => i.label)).toEqual(["Secção", "Subsecção", "Detalhe"]);
    expect(filterItems("heading").map((i) => i.label)).toEqual(["Secção", "Subsecção", "Detalhe"]);
    expect(filterItems("chamada").map((i) => i.label)).toEqual(["Nota"]);
    expect(filterItems("callout").map((i) => i.label)).toEqual(["Nota"]);
  });
  it("N2: grupos pela ordem pedida", () => {
    const seq: string[] = [];
    for (const i of MENU_ITEMS) if (seq[seq.length - 1] !== i.group) seq.push(i.group);
    expect(seq).toEqual(["Estrutura", "Listas", "Citar", "Para o Sift", "Inserir", "Ações"]);
    expect(MENU_ITEMS.filter((i) => i.group === "Estrutura").map((i) => i.label)).toEqual(["Texto", "Secção", "Subsecção", "Detalhe", "Divisor", "Código"]);
  });
});
