import { describe, it, expect } from "vitest";
import { linkContext, linkOptions, applyLinkChoice } from "./wikilinks";

const ctx = (t: string, c = t.length) => linkContext(t, c);
const P = (id: string, name: string) => ({ id, name, text: "" });

describe("menu [[ — quando abre (M1–M2)", () => {
  it("abre a seguir a [[ com a pesquisa", () => {
    expect(ctx("ver [[")).toEqual({ start: 4, query: "" });
    expect(ctx("ver [[Pla")).toEqual({ start: 4, query: "Pla" });
    expect(ctx("a\nver [[Pl", 10)).toEqual({ start: 6, query: "Pl" });
    expect(ctx("[[A b c")).toEqual({ start: 0, query: "A b c" });
  });
  it("fecha com [ ] | # ^ ou quebra de linha na pesquisa", () => {
    for (const bad of ["[[A|", "[[A#", "[[A#^", "[[A]]", "[[A]", "[[A\n"]) expect(ctx(bad)).toBeNull();
  });
  it("não abre sem [[, com [ só, com escape nem como incorporação", () => {
    expect(ctx("ver [")).toBeNull();
    expect(ctx("ver Pla")).toBeNull();
    expect(ctx("\\[[Pla")).toBeNull();
    expect(ctx("![[Pla")).toBeNull();
  });
  it("não abre em código em linha nem em bloco de código", () => {
    expect(ctx("`[[Pla")).toBeNull();
    expect(ctx("`a` e [[Pla")).toEqual({ start: 6, query: "Pla" });
    expect(ctx("```\n[[Pla")).toBeNull();
    expect(ctx("```\nx\n```\n[[Pla")).not.toBeNull();
    expect(ctx("~~~js\n[[Pla")).toBeNull();
  });
  it("o cursor tem de estar a seguir à pesquisa (não antes)", () => {
    expect(ctx("[[Plano", 3)).toEqual({ start: 0, query: "P" });
    expect(ctx("[[Plano", 1)).toBeNull();
  });
});

describe("menu [[ — o que mostra (P1–P3)", () => {
  const pages = [P("1", "Plano"), P("2", "Metas/Plano de vendas"), P("3", "Equipa"), P("4", "Árvore")];
  it("começa antes de contém; sem acentos nem maiúsculas", () => {
    expect(linkOptions("plan", pages).map((o) => o.id)).toEqual(["1", "2"]);
    expect(linkOptions("ipa", pages).map((o) => o.id)).toEqual(["3"]);
    expect(linkOptions("arvore", pages).map((o) => o.name)).toEqual(["Árvore"]);
    expect(linkOptions("ANO", pages).map((o) => o.id)).toEqual(["1", "2"]); // contém, na ordem da barra lateral
    const mix = [P("a", "Zeta plano"), P("b", "Plano b")];
    expect(linkOptions("plano", mix).map((o) => o.id)).toEqual(["b", "a"]);
  });
  it("pesquisa vazia: as primeiras 8; máximo 8", () => {
    const many = Array.from({ length: 12 }, (_, i) => P(String(i), `Pág ${i}`));
    expect(linkOptions("", many)).toHaveLength(8);
    expect(linkOptions("", many)[0]!.id).toBe("0");
  });
  it("exclui a página indicada; mostra a pasta", () => {
    expect(linkOptions("plan", pages, ["1"]).map((o) => o.id)).toEqual(["2"]);
    expect(linkOptions("vendas", pages)[0]).toMatchObject({ name: "Plano de vendas", folder: "Metas" });
    expect(linkOptions("equipa", pages)[0]!.folder).toBeNull();
  });
  it("sem resultados dá lista vazia", () => { expect(linkOptions("zzz", pages)).toEqual([]); });
});

describe("menu [[ — o que insere (I1–I2)", () => {
  it("o mais curto sem ambiguidade; com pasta se há dois iguais", () => {
    const unico = [P("1", "Metas/Plano"), P("2", "Equipa")];
    expect(linkOptions("plano", unico)[0]!.insert).toBe("Plano");
    const dois = [P("1", "Metas/Plano"), P("2", "Vendas/Plano")];
    expect(linkOptions("plano", dois).map((o) => o.insert)).toEqual(["Metas/Plano", "Vendas/Plano"]);
    const raizEPasta = [P("1", "Plano"), P("2", "Metas/Plano")];
    expect(linkOptions("plano", raizEPasta).map((o) => o.insert)).toEqual(["Plano", "Metas/Plano"]);
    expect(linkOptions("plano", [P("1", "PLANO"), P("2", "a/plano")]).map((o) => o.insert)).toEqual(["PLANO", "a/plano"]); // maiúsculas contam como o mesmo
  });
  it("fecha com ]] e o cursor fica depois; não duplica ]]", () => {
    const t = "ver [[Pl e mais";
    const c = linkContext(t, 8)!;
    expect(applyLinkChoice(t, c, 8, "Plano")).toEqual({ text: "ver [[Plano]] e mais", caret: 13 });
    const t2 = "ver [[Pl]] fim";
    const c2 = linkContext(t2, 8)!;
    expect(applyLinkChoice(t2, c2, 8, "Plano")).toEqual({ text: "ver [[Plano]] fim", caret: 13 });
  });
  it("troca a pesquisa por inteiro (não deixa restos)", () => {
    const t = "[[Equ";
    expect(applyLinkChoice(t, linkContext(t, 5)!, 5, "Equipa").text).toBe("[[Equipa]]");
  });
});
