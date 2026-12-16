import { describe, it, expect } from "vitest";
import { visibleTabs, neighborAfterClose } from "./tabs";

const P = (id: string, previousSourceId?: string) => ({ id, name: id, text: "", previousSourceId });

describe("separadores (puro)", () => {
  it("ignora ids inexistentes e repetidos", () => { expect(visibleTabs(["a", "x", "a", "b"], [P("a"), P("b")])).toEqual(["a", "b"]); });
  it("a versão antiga passa a ser a nova, na mesma posição", () => { expect(visibleTabs(["a", "b1", "c"], [P("a"), P("b1"), P("b2", "b1"), P("c")])).toEqual(["a", "b2", "c"]); });
  it("cadeia de versões chega à última; sem duplicar se a nova já tinha separador", () => {
    expect(visibleTabs(["v1"], [P("v1"), P("v2", "v1"), P("v3", "v2")])).toEqual(["v3"]);
    expect(visibleTabs(["v1", "v2"], [P("v1"), P("v2", "v1")])).toEqual(["v2"]);
  });
  it("vizinho: direita, senão esquerda, senão nada", () => {
    expect(neighborAfterClose(["a", "b", "c"], "b")).toBe("c");
    expect(neighborAfterClose(["a", "b", "c"], "c")).toBe("b");
    expect(neighborAfterClose(["a"], "a")).toBeNull();
    expect(neighborAfterClose(["a"], "z")).toBeNull();
  });
});
