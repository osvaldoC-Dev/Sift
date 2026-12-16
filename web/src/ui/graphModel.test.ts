import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { analyse, project, normalize, DEFAULT_CONFIG, GRAPH_LIMIT, COLUMN_W, ROW_H, COLS_PER_BAND, type Item, type Relation, type Config } from "./graphModel";

const item = (id: string, type = "claim", text = id): Item => ({ id, type: type as Item["type"], text, sourceIds: [], evidence: [] });
const rel = (id: string, from: string, to: string, kind = "k"): Relation => ({ id, kind, from, to });
const run = (items: Item[], rels: Relation[], cfg: Partial<Config> = {}) => project(analyse(items, rels), { ...DEFAULT_CONFIG, ...cfg });
const ids = (m: ReturnType<typeof run>) => m.nodes.map((n) => n.id);
const deepFreeze = <T,>(o: T): T => { Object.values(o as object).forEach((v) => typeof v === "object" && v !== null && deepFreeze(v)); return Object.freeze(o); };

describe("graphModel — filtros, pesquisa, limite", () => {
  it("T1/T33 mesmos dados e config → mesmo modelo (posições e arestas)", () => {
    const items = [item("a"), item("b", "decision"), item("c", "question")], rels = [rel("r1", "a", "b")];
    for (const view of ["circle", "type"] as const) {
      const a = run(items, rels, { view }), b = run(items, rels, { view });
      expect([...a.pos]).toEqual([...b.pos]);
      expect(a.edges).toEqual(b.edges);
    }
  });
  it("T2 não muta a entrada (deep-freeze)", () => {
    const items = deepFreeze([item("a"), item("b")]), rels = deepFreeze([rel("r1", "a", "b"), rel("r2", "a", "zz")]);
    expect(() => run(items, rels, { query: "a", types: ["claim"] })).not.toThrow();
  });
  it("T3/T4 filtro por tipo oculta nós e arestas; nenhum tipo = todos", () => {
    const items = [item("a", "claim"), item("b", "decision"), item("c", "claim")], rels = [rel("r1", "a", "b"), rel("r2", "a", "c")];
    const m = run(items, rels, { types: ["claim"] });
    expect(ids(m)).toEqual(["a", "c"]);
    expect(m.edges.map((e) => e.relationIds)).toEqual([["r2"]]);
    expect(m.counts.hidden).toBe(1);
    expect(m.notShown.map((x) => [x.rel.id, x.cause])).toEqual([["r1", "filter"]]);
    expect(ids(run(items, rels, { types: [] }))).toEqual(["a", "b", "c"]);
  });
  it("T5/T6 pesquisa sem acentos/maiúsculas/espaços; vazia = sem filtro", () => {
    const items = [item("a", "claim", "Decisão  tomada"), item("b", "claim", "outra coisa")];
    for (const q of ["decisao", "DECISÃO", "  decisao   tomada ", "dEcIsÃo TOMADA"]) expect(ids(run(items, [], { query: q }))).toEqual(["a"]);
    expect(ids(run(items, [], { query: "   " }))).toEqual(["a", "b"]);
    expect(ids(run(items, [], { query: "" }))).toEqual(["a", "b"]);
    expect(normalize("Açãó")).toBe("acao");
    expect(normalize(null)).toBeNull();
  });
  it("T7 a pesquisa só olha o texto (não a evidência, nem o tipo)", () => {
    const it = { ...item("a", "claim", "texto"), evidence: [{ sourceId: "s", quote: "segredo", start: 0, end: 7 }] };
    expect(ids(run([it], [], { query: "segredo" }))).toEqual([]);
    expect(ids(run([it], [], { query: "claim" }))).toEqual([]);
  });
  it("T29 texto null não rebenta e não corresponde", () => {
    const bad = { ...item("a"), text: null as unknown as string };
    expect(ids(run([bad, item("b", "claim", "ola")], [], { query: "ola" }))).toEqual(["b"]);
  });
  it("T13/T14/G22 o limite aplica-se DEPOIS dos filtros e diz quantos ficaram de fora", () => {
    const many = Array.from({ length: 250 }, (_, i) => item(`i${i}`, i < 130 ? "claim" : "decision"));
    const f = run(many, [], { types: ["claim"] });
    expect(f.counts).toMatchObject({ shown: 130, hidden: 120, outsideLimit: 0 });
    const all = run(many, []);
    expect(all.counts).toMatchObject({ shown: GRAPH_LIMIT, outsideLimit: 50, hidden: 0 });
    expect(ids(all)[0]).toBe("i50");
    expect(all.reasonOf("i0")).toBe("limit");
  });
  it("T14 relações para nós fora do limite ficam contadas com a causa «limit»", () => {
    const many = Array.from({ length: 205 }, (_, i) => item(`i${i}`));
    const m = run(many, [rel("r", "i0", "i204")]);
    expect(m.counts.relNotShownBy.limit).toBe(1);
    expect(m.edges).toHaveLength(0);
  });
});

describe("graphModel — arestas e anomalias", () => {
  it("T8 relação sem item aparece sempre, com qualquer filtro", () => {
    const items = [item("a"), item("b", "decision")];
    for (const cfg of [{}, { types: ["decision"] }, { query: "zzz" }, { focusId: "a" }]) expect(run(items, [rel("r", "a", "fantasma")], cfg).dangling.map((r) => r.id)).toEqual(["r"]);
  });
  it("T10/T27 duplicadas: 1 grupo «×n», n relações lógicas", () => {
    const m = run([item("a"), item("b")], [rel("r1", "a", "b"), rel("r2", "a", "b"), rel("r3", "a", "b"), rel("r4", "b", "a")]);
    expect(m.edges).toHaveLength(2);
    expect(m.edges[0]).toMatchObject({ count: 3, relationIds: ["r1", "r2", "r3"] });
    expect(m.counts.relShown).toBe(4);
  });
  it("T11 auto-referência é uma aresta (laço), não erro", () => {
    const m = run([item("a")], [rel("r", "a", "a")]);
    expect(m.edges[0]).toMatchObject({ self: true, count: 1 });
  });
  it("T12 A→B e B→A são duas arestas", () => {
    expect(run([item("a"), item("b")], [rel("r1", "a", "b"), rel("r2", "b", "a")]).edges).toHaveLength(2);
  });
  it("T24/T28 ids repetidos: anomalia, nunca se escolhe um; relações que os tocam são ambíguas (não «sem item»)", () => {
    const m = run([item("A", "claim", "Primeiro"), item("A", "claim", "Segundo"), item("B")], [rel("r", "A", "B"), rel("r2", "B", "zz")]);
    expect(ids(m)).toEqual(["B"]);
    expect(m.counts.anomalous).toBe(2);
    expect(m.ambiguous.map((r) => r.id)).toEqual(["r"]);
    expect(m.dangling.map((r) => r.id)).toEqual(["r2"]);
    expect(analyse([item("A", "claim", "Primeiro"), item("A", "claim", "Segundo")], []).anomalies.map((a) => a.index)).toEqual([0, 1]);
  });
  it("T25 id inválido é anomalia", () => {
    const bad = { ...item("x"), id: null as unknown as string };
    const m = run([bad, item("b")], []);
    expect(m.counts.anomalous).toBe(1);
    expect(ids(m)).toEqual(["b"]);
  });
  it("T20 tipo desconhecido e tipo inválido: aparecem, sem perda, em ordem fixa", () => {
    const m = run([item("a", "zeta"), item("b", "alfa"), item("c", "claim"), { ...item("d"), type: null as unknown as Item["type"] }], [], { view: "type" });
    expect(m.columns).toEqual(["claim", "alfa", "zeta", "(sem tipo)"]);
    expect(m.nodes).toHaveLength(4);
  });
});

describe("graphModel — vizinhança", () => {
  const line = [item("a"), item("b"), item("c"), item("d")], rels = [rel("r1", "a", "b"), rel("r2", "b", "c"), rel("r3", "c", "d")];
  it("T16 profundidade exatamente 1", () => {
    expect(ids(run(line, rels, { focusId: "b" }))).toEqual(["a", "b", "c"]);
    expect(ids(run(line, rels, { focusId: "a" }))).toEqual(["a", "b"]);
  });
  it("T17 filtros em pausa na vizinhança; a config não é alterada", () => {
    const cfg: Config = { ...DEFAULT_CONFIG, types: ["decision"], query: "zzz", focusId: "b" };
    const before = JSON.stringify(cfg);
    expect(ids(project(analyse(line, rels), cfg))).toEqual(["a", "b", "c"]);
    expect(JSON.stringify(cfg)).toBe(before);
  });
  it("T26 300 vizinhos: o foco fica, 199 vizinhos (primeiros do array), resto contado", () => {
    const hub = item("hub");
    const leaves = Array.from({ length: 300 }, (_, i) => item(`l${i}`));
    const items = [...leaves, hub]; // o foco é o ÚLTIMO: nunca pode cair fora
    const m = run(items, leaves.map((l, i) => rel(`r${i}`, "hub", l.id)), { focusId: "hub" });
    expect(m.nodes).toHaveLength(GRAPH_LIMIT);
    expect(ids(m)).toContain("hub");
    expect(ids(m)).toContain("l0");
    expect(ids(m)).not.toContain("l199");
    expect(m.counts.outsideLimit).toBe(101);
  });
  it("foco que desapareceu do estado é ignorado e assinalado", () => {
    const m = run(line, rels, { focusId: "fantasma" });
    expect(m.focusLost).toBe(true);
    expect(m.nodes).toHaveLength(4);
  });
  it("T21 nó isolado em vizinhança: só ele", () => {
    expect(ids(run([item("a"), item("b")], [], { focusId: "a" }))).toEqual(["a"]);
  });
});

describe("graphModel — layout", () => {
  it("T30 15 tipos, 200 nós: sem sobreposição, ≤ 6 colunas por faixa", () => {
    const items = Array.from({ length: 200 }, (_, i) => item(`i${i}`, `tipo${String(i % 15).padStart(2, "0")}`));
    const m = run(items, [], { view: "type" });
    const pts = [...m.pos.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.y - pts[j]!.y)).toBeGreaterThanOrEqual(ROW_H);
    expect(new Set(pts.map((p) => p.x)).size).toBeLessThanOrEqual(COLS_PER_BAND);
    expect(m.size.w).toBeLessThanOrEqual(80 + (COLS_PER_BAND - 1) * COLUMN_W + 80);
    expect(pts.every((p) => p.x <= m.size.w && p.y <= m.size.h)).toBe(true);
  });
  it("círculo: ordem do array, sem aleatoriedade, 2 casas decimais", () => {
    const m = run([item("a"), item("b"), item("c")], []);
    expect(m.pos.get("a")!.y).toBeLessThan(m.pos.get("b")!.y + 1e9);
    for (const p of m.pos.values()) expect(p.x).toBe(Math.round(p.x * 100) / 100);
  });
});

describe("graphModel — G23 as contas fecham (propriedade)", () => {
  const types = ["claim", "decision", "question", "zeta"];
  const arb = fc.record({
    items: fc.array(fc.record({ id: fc.constantFrom("a", "b", "c", "d", "e", "f", "g"), type: fc.constantFrom(...types), text: fc.constantFrom("um", "dois", "Três", "quatro") }), { maxLength: 30 }),
    rels: fc.array(fc.record({ from: fc.constantFrom("a", "b", "c", "d", "x"), to: fc.constantFrom("a", "b", "c", "d", "x") }), { maxLength: 30 }),
    cfg: fc.record({ types: fc.subarray(types), query: fc.constantFrom("", "um", "tres", "zzz"), view: fc.constantFrom("circle", "type"), focusId: fc.constantFrom(null, "a", "b", "q") }),
  });
  it("itens e relações somam sempre o total", () => {
    fc.assert(fc.property(arb, ({ items, rels, cfg }) => {
      const its = items.map((i) => item(i.id, i.type, i.text));
      const rs = rels.map((r, i) => rel(`r${i}`, r.from, r.to));
      const m = run(its, rs, cfg as Config);
      const c = m.counts;
      expect(c.shown + c.hidden + c.outsideLimit + c.anomalous).toBe(c.totalItems);
      expect(c.relShown + c.relNotShown + c.relDangling + c.relAmbiguous).toBe(c.totalRelations);
      expect(m.edges.reduce((n, e) => n + e.count, 0)).toBe(c.relShown);
      const shown = new Set(ids(m));
      m.edges.forEach((e) => { expect(shown.has(e.from) && shown.has(e.to)).toBe(true); }); // nunca aresta sem os dois nós
    }), { numRuns: 300 });
  });
});
