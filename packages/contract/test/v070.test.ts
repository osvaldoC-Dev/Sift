import { describe, expect, it } from "vitest";
import { StateAtQuery, DiffQuery, StateDiff, StateView, LogEntry, Routes, ResponseSchemas, CONTRACT_VERSION } from "../src/index";
import pkg from "../package.json";

const h = "b".repeat(64);
const item = { id: "i1", type: "claim", text: "x", sourceIds: ["s1"], evidence: [] };
const entry = { seq: 2, action: "accept", targetId: "p1", prevHash: h, hash: "c".repeat(64), at: "2026-12-06T10:00:00Z" };

describe("contrato 0.7.0 — voltar no tempo (só leitura)", () => {
  it("versão do pacote = constante", () => { expect(pkg.version).toBe(CONTRACT_VERSION); expect(CONTRACT_VERSION).toBe("0.7.0"); });
  it("rota diff e esquema; o estado passado usa a rota do estado com ?at=", () => {
    expect(Routes.diffState).toBe("GET /projects/:projectId/diff");
    expect(ResponseSchemas.diff).toBe(StateDiff);
  });
  it("at: inteiro ≥ 0 (vem como texto do URL); recusa negativos, decimais e extras", () => {
    expect(StateAtQuery.parse({ at: "0" }).at).toBe(0);
    expect(StateAtQuery.parse({ at: "7" }).at).toBe(7);
    for (const bad of [{ at: "-1" }, { at: "1.5" }, { at: "abc" }, {}, { at: "1", x: 1 }]) expect(StateAtQuery.safeParse(bad).success).toBe(false);
  });
  it("diff: from e to inteiros ≥ 0", () => {
    expect(DiffQuery.parse({ from: "1", to: "4" })).toEqual({ from: 1, to: 4 });
    expect(DiffQuery.safeParse({ from: "1" }).success).toBe(false);
    expect(DiffQuery.safeParse({ from: "-1", to: "2" }).success).toBe(false);
  });
  it("StateView 0.6.0 (sem asOf) continua válido; com asOf (passado) também; asOf é estrito", () => {
    const base = { items: [item], relations: [], headHash: h, canUndo: false };
    expect(StateView.safeParse(base).success).toBe(true);
    expect(StateView.safeParse({ ...base, asOf: { seq: 3, hash: h, at: "2026-12-06T10:00:00Z" } }).success).toBe(true);
    expect(StateView.safeParse({ ...base, asOf: { seq: 0, hash: null, at: null } }).success).toBe(true);
    expect(StateView.safeParse({ ...base, asOf: { seq: -1, hash: null, at: null } }).success).toBe(false);
    expect(StateView.safeParse({ ...base, asOf: { seq: 1, hash: null, at: null, extra: 1 } }).success).toBe(false);
  });
  it("estado passado: itens com can* bloqueado por historical_view são válidos", () => {
    const past = { items: [{ ...item, canArchive: { ok: false, code: "historical_view" }, canCorrect: { ok: false, code: "historical_view" } }], relations: [], headHash: h, canUndo: false, asOf: { seq: 1, hash: h, at: "2026-12-06T10:00:00Z" } };
    expect(StateView.safeParse(past).success).toBe(true);
  });
  it("diff: estrutura estrita; motivos de saída conhecidos; supersededBy opcional", () => {
    const d = { from: 1, to: 3, items: { added: [item], removed: [{ item, reason: "superseded", supersededBy: "i2" }, { item, reason: "undone" }] }, relations: { added: [], removed: [{ id: "r1", kind: "k", from: "a", to: "b" }] }, entries: [entry] };
    expect(StateDiff.safeParse(d).success).toBe(true);
    expect(StateDiff.safeParse({ ...d, items: { ...d.items, removed: [{ item, reason: "apagado" }] } }).success).toBe(false);
    expect(StateDiff.safeParse({ ...d, extra: 1 }).success).toBe(false);
    expect(StateDiff.safeParse({ ...d, entries: undefined }).success).toBe(false);
  });
  it("LogEntry: changesState opcional (0.6.0 sem ele continua válido)", () => {
    expect(LogEntry.safeParse(entry).success).toBe(true);
    expect(LogEntry.safeParse({ ...entry, changesState: false }).success).toBe(true);
    expect(LogEntry.safeParse({ ...entry, changesState: "não" }).success).toBe(false);
  });
});
