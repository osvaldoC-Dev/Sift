import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { backlinksFor, findLinks, latestPages, resolveLink, wikilinksOf, type PageRef } from "./wikilinks";

const pg = (id: string, name: string, text = "", previousSourceId?: string): PageRef => ({ id, name, text, ...(previousSourceId ? { previousSourceId } : {}) });
const one = (t: string) => findLinks(t)[0];

describe("ler ligações", () => {
  it("W1: as formas do Obsidian", () => {
    expect(one("ver [[Plano]] já")).toMatchObject({ target: "Plano", heading: null, block: false, alias: null, embed: false });
    expect(one("[[Plano|o plano]]")).toMatchObject({ target: "Plano", alias: "o plano" });
    expect(one("[[Plano#Riscos]]")).toMatchObject({ target: "Plano", heading: "Riscos", block: false });
    expect(one("[[Plano#^abc]]")).toMatchObject({ target: "Plano", heading: "abc", block: true });
    expect(one("[[#Riscos]]")).toMatchObject({ target: "", heading: "Riscos" });
  });
  it("W1: a parte mostrada é o texto, se houver, senão o alvo", () => {
    const t = "a [[Plano#Riscos|ver riscos]] b";
    const l = one(t)!;
    expect(t.slice(l.dispStart, l.dispEnd)).toBe("ver riscos");
    const u = "a [[Plano#Riscos]] b";
    const k = one(u)!;
    expect(u.slice(k.dispStart, k.dispEnd)).toBe("Plano#Riscos");
  });
  it("W2: incorporar reconhece-se mas é só ligação", () => {
    const l = one("![[Imagem]]")!;
    expect(l.embed).toBe(true);
    expect(l.start).toBe(0);
  });
  it("W3: nada dentro de código", () => {
    expect(findLinks("usa `[[A]]` assim")).toEqual([]);
    expect(wikilinksOf("```\n[[A]]\n```\n[[B]]").map((x) => x.link.target)).toEqual(["B"]);
    expect(wikilinksOf("~~~\n[[A]]\n~~~").length).toBe(0);
  });
  it("W4: o que não é ligação", () => {
    for (const t of ["[[]]", "[[ ]]", "[[|x]]", "[[#]]", "[[a\nb]]", "[[a", "a]]"]) expect(findLinks(t), t).toEqual([]);
    expect(findLinks("[[a[[b]]]]").map((l) => l.target)).toEqual(["b"]);
  });
  it("W5: com barra não é ligação", () => {
    expect(findLinks("\\[[a]]")).toEqual([]);
    expect(findLinks("x [[a]] y \\[[b]] z [[c]]").map((l) => l.target)).toEqual(["a", "c"]);
  });
  it("as posições batem com o texto", () => {
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 12 }).filter((s) => !/[[\]|#\n\\`]/.test(s) && s.trim() !== ""), (name) => {
      const t = `antes [[${name}]] depois`;
      const l = findLinks(t)[0]!;
      expect(t.slice(l.start, l.end)).toBe(`[[${name}]]`);
      expect(l.target).toBe(name.trim());
    }));
  });
});

describe("resolver", () => {
  const pages = [pg("1", "Plano", "# Riscos\ntexto"), pg("2", "Equipa/Notas"), pg("3", "Outra/Notas"), pg("4", "Ação")];
  const r = (target: string, heading: string | null = null, from: PageRef | null = null) => resolveLink({ target, heading, block: false }, from, pages);
  it("R1: ignora maiúsculas, não ignora acentos", () => {
    expect(r("plano")).toMatchObject({ kind: "found", id: "1" });
    expect(r("PLANO")).toMatchObject({ kind: "found", id: "1" });
    expect(r("ação")).toMatchObject({ kind: "found", id: "4" });
    expect(r("acao")).toEqual({ kind: "missing" });
  });
  it("R2: nome completo primeiro, depois o último segmento; vários = ambígua; nenhum = em falta", () => {
    expect(r("Equipa/Notas")).toMatchObject({ kind: "found", id: "2" });
    expect(r("Notas")).toEqual({ kind: "ambiguous", names: ["Equipa/Notas", "Outra/Notas"] });
    expect(r("Nada")).toEqual({ kind: "missing" });
  });
  it("R3: uma cadeia de versões é uma página, a última", () => {
    const all = [pg("a", "Ata", "v1"), pg("b", "Ata", "v2", "a"), pg("c", "Outra")];
    const last = latestPages(all);
    expect(last.map((p) => p.id)).toEqual(["b", "c"]);
    expect(resolveLink({ target: "Ata", heading: null, block: false }, null, last)).toMatchObject({ kind: "found", id: "b" });
  });
  it("R4: [[#Título]] é a própria página", () => {
    const self = pages[0]!;
    expect(r("", "Riscos", self)).toEqual({ kind: "found", id: "1", headingFound: true });
    expect(r("", "Riscos", null)).toEqual({ kind: "missing" });
  });
  it("R5: título em falta não torna a ligação inválida", () => {
    expect(r("Plano", "Riscos")).toEqual({ kind: "found", id: "1", headingFound: true });
    expect(r("Plano", "riscos")).toEqual({ kind: "found", id: "1", headingFound: true });
    expect(r("Plano", "Inexistente")).toEqual({ kind: "found", id: "1", headingFound: false });
    expect(r("Plano")).toEqual({ kind: "found", id: "1", headingFound: null });
    expect(resolveLink({ target: "Plano", heading: "x", block: true }, null, pages)).toEqual({ kind: "found", id: "1", headingFound: null });
  });
});

describe("backlinks", () => {
  const A = pg("A", "A", "ligo a [[B]] e outra vez [[b]]\nsegunda");
  const B = pg("B", "B", "sem ligações");
  const C = pg("C", "C", "```\n[[B]]\n```\nver [[B#x]]");
  const D = pg("D", "D", "[[B]] mas é a versão antiga");
  const D2 = pg("D2", "D", "nada", "D");
  const pages = latestPages([A, B, C, D, D2]);
  it("B1/B2: uma linha por página, menções contadas, contexto da primeira, só últimas versões, sem a própria", () => {
    const b = backlinksFor(B, pages);
    expect(b.map((x) => [x.from.id, x.mentions])).toEqual([["A", 2], ["C", 1]]);
    expect(b[0]!.context).toBe("ligo a [[B]] e outra vez [[b]]");
    expect(backlinksFor(A, pages)).toEqual([]);
    expect(backlinksFor(B, [...pages, pg("B", "B", "eu [[B]]")].filter((p, i, arr) => arr.findIndex((q) => q.id === p.id) === i && true)).every((x) => x.from.id !== "B")).toBe(true);
  });
  it("a página que se liga a si própria não conta", () => {
    const S = pg("S", "S", "eu: [[S]]");
    expect(backlinksFor(S, [S])).toEqual([]);
  });
});
