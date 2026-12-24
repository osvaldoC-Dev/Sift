import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { layoutMarkdown } from "./markdown";

const flat = (t: string, r: { id: string; start: number; end: number }[] = []) => layoutMarkdown(t, r);
const joined = (t: string, r: { id: string; start: number; end: number }[] = []) => flat(t, r).map((l) => l.segments.map((s) => s.text).join("")).join("");
const clsOf = (t: string, text: string) => flat(t).flatMap((l) => l.segments).find((s) => s.text === text)?.cls ?? null;

describe("markdown sem mudar o texto", () => {
  it("tipos de linha", () => {
    const k = flat("# T\n## S\n#### Q\n- a\n1. b\n> c\n---\n```\ncode\n```\nsimples").map((l) => l.kind);
    expect(k).toEqual(["h1", "h2", "h3", "li", "li", "quote", "hr", "fence", "code", "fence", "p"]);
  });
  it("marcadores esbatidos, conteúdo com classe, nada escondido", () => {
    expect(clsOf("# Título", "# ")).toEqual(["md-m"]);
    expect(clsOf("a **forte** b", "forte")).toEqual(["md-b"]);
    expect(clsOf("a **forte** b", "**")).toEqual(["md-m"]);
    expect(clsOf("um *it* ok", "it")).toEqual(["md-i"]);
    expect(clsOf("usa `x` já", "x")).toEqual(["md-c"]);
    expect(clsOf("ver [site](http://a.b) já", "site")).toEqual(["md-l"]);
    expect(clsOf("- item", "-")).toEqual(["md-m"]);
  });
  it("tarefas e chamadas: só classes, o texto fica igual", () => {
    const k = flat("- [ ] a fazer\n- [x] feito\n> 💡 nota\n> citação").map((l) => l.kind);
    expect(k).toEqual(["todo", "tododone", "callout", "quote"]);
    expect(clsOf("- [ ] a fazer", "[ ]")).toEqual(["md-box"]);
    expect(clsOf("- [x] feito", "[x]")).toEqual(["md-box md-box-on"]);
    expect(clsOf("- [ ] a fazer", "-")).toEqual(["md-m"]);
    expect(clsOf("> 💡 nota", ">")).toEqual(["md-m"]);
    expect(joined("- [ ] a fazer\n- [x] feito\n> 💡 nota")).toBe("- [ ] a fazer\n- [x] feito\n> 💡 nota");
    expect(flat("- [ ]sem espaço")[0]!.kind).toBe("li"); // sem espaço depois da caixa não é tarefa
  });
  it("ligações [[…]]: só classes, o texto fica igual", () => {
    const seg = (t: string, text: string) => flat(t).flatMap((l) => l.segments).find((x) => x.text === text);
    expect(seg("ver [[Plano]] já", "Plano")).toMatchObject({ cls: ["md-wl"], link: { target: "Plano", heading: null, block: false, embed: false } });
    expect(seg("ver [[Plano]] já", "[[")!.cls).toEqual(["md-m"]);
    expect(seg("ver [[Plano]] já", "[[")!.link).toBeUndefined();
    expect(seg("[[Plano#Riscos|o texto]]", "o texto")).toMatchObject({ cls: ["md-wl"], link: { target: "Plano", heading: "Riscos" } });
    expect(seg("[[Plano#Riscos|o texto]]", "[[Plano#Riscos|")!.cls).toEqual(["md-m"]);
    expect(seg("![[Img]]", "![[")!.cls).toEqual(["md-m"]);
    expect(seg("![[Img]]", "Img")!.link!.embed).toBe(true);
    expect(seg("**[[A]]**", "A")!.cls.sort()).toEqual(["md-b", "md-wl"]);
    expect(seg("usa `[[A]]` já", "[[A]]")!.link).toBeUndefined();
    expect(flat("```\n[[A]]\n```").flatMap((l) => l.segments).some((x) => x.link)).toBe(false);
    for (const t of ["ver [[Plano]] já", "[[a|b]] e ![[c#d]]", "**[[A]]** e *[[B]]* `[[C]]`", "- [ ] [[Tarefa]] ok", "> 💡 vê [[A]]"]) expect(joined(t), t).toBe(t);
  });
  it("não formata o que não é Markdown", () => {
    expect(clsOf("2 * 3 * 4", "2 * 3 * 4")).toEqual([]);
    expect(clsOf("snake_case_nome", "snake_case_nome")).toEqual([]);
    expect(clsOf("#semespaço", "#semespaço")).toEqual([]);
  });
  it("dentro de bloco de código nada é inline", () => {
    const l = flat("```\n**x**\n```")[1]!;
    expect(l.kind).toBe("code");
    expect(l.segments.every((s) => s.cls.length === 0)).toBe(true);
  });
  it("as citações (pontos de código) caem exatamente nos mesmos caracteres, com emoji e Markdown à mistura", () => {
    const t = "# Ata 😀\nDecidimos **lançar** o piloto 🚀 em março.\n- A escola tem 400 alunos.";
    const cps = Array.from(t);
    const q = "lançar** o piloto 🚀 em março";
    const start = cps.join("").indexOf(q), startCp = Array.from(t.slice(0, start)).length, endCp = startCp + Array.from(q).length;
    const hit = flat(t, [{ id: "p1", start: startCp, end: endCp }]).flatMap((l) => l.segments).filter((s) => s.ids.includes("p1")).map((s) => s.text).join("");
    expect(hit).toBe(q);
  });
  it("PROPRIEDADE: o texto desenhado é sempre igual ao texto da fonte (qualquer string)", () => {
    fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 200 }), (t) => { expect(joined(t)).toBe(t); }), { numRuns: 400 });
    const md = fc.array(fc.constantFrom("# ", "## ", "- ", "1. ", "> ", "**", "*", "_", "`", "```", "[a](b)", "\n", "\n\n", "x", " ", "😀", "---"), { maxLength: 40 }).map((a) => a.join(""));
    fc.assert(fc.property(md, (t) => { expect(joined(t)).toBe(t); }), { numRuns: 600 });
  });
});
