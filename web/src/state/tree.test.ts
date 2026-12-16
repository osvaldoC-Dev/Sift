import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildTree, pageIds, segmentsOf, type TreeNode } from "./tree";

const shape = (n: TreeNode[]): unknown[] => n.map((x) => (x.kind === "page" ? x.label : { [x.name]: shape(x.children) }));

describe("pastas pelo nome da página", () => {
  it("sem «/» a página fica na raiz", () => {
    expect(shape(buildTree([{ id: "1", name: "Ata" }]))).toEqual(["Ata"]);
  });
  it("«Pasta/Nome» cria a pasta; subpastas aninham; a ordem é a de chegada", () => {
    const t = buildTree([{ id: "1", name: "Reuniões/Março/Ata" }, { id: "2", name: "Solta" }, { id: "3", name: "Reuniões/Abril" }, { id: "4", name: "Reuniões/Março/Notas" }]);
    expect(shape(t)).toEqual([{ Reuniões: [{ Março: ["Ata", "Notas"] }, "Abril"] }, "Solta"]);
  });
  it("espaços e barras a mais não criam pastas vazias", () => {
    expect(segmentsOf(" a / / b //")).toEqual(["a", "b"]);
    expect(shape(buildTree([{ id: "1", name: "/Ata/" }]))).toEqual(["Ata"]);
    expect(shape(buildTree([{ id: "1", name: " / " }]))).toEqual(["/"]); // sem segmentos: usa o nome tal como veio
  });
  it("uma pasta e uma página com o mesmo nome convivem", () => {
    expect(shape(buildTree([{ id: "1", name: "Plano" }, { id: "2", name: "Plano/A" }]))).toEqual(["Plano", { Plano: ["A"] }]);
  });
  it("nenhuma página se perde nem se duplica (propriedade)", () => {
    const name = fc.array(fc.constantFrom("a", "b", "/", " ", "Pasta", "x/y"), { maxLength: 6 }).map((a) => a.join(""));
    fc.assert(fc.property(fc.array(name, { maxLength: 20 }), (names) => {
      const entries = names.map((n, i) => ({ id: `id${i}`, name: n }));
      const ids = buildTree(entries).flatMap(pageIds).sort();
      expect(ids).toEqual(entries.map((e) => e.id).sort());
    }), { numRuns: 300 });
  });
});
