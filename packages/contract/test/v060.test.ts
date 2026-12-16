import { describe, expect, it } from "vitest";
import {
  ArchiveItemRequest, CorrectItemRequest, ItemChangeResponse, RetiredItem, StateView, LogEntry, Routes, ResponseSchemas, CONTRACT_VERSION,
} from "../src/index";
import pkg from "../package.json";

const h = "a".repeat(64);
const log = { seq: 1, action: "archive_item", targetId: "i1", prevHash: null, hash: h, at: "2026-12-02T10:00:00Z" };
const item = { id: "i1", type: "claim", text: "x", sourceIds: ["s1"], evidence: [] };

describe("contrato 0.6.0 — arquivar e corrigir", () => {
  it("versão do pacote = constante", () => { expect(pkg.version).toBe(CONTRACT_VERSION); expect(CONTRACT_VERSION).toBe("0.7.0"); });
  it("rotas e esquema de resposta existem", () => {
    expect(Routes.archiveItem).toContain("/items/:itemId/archive");
    expect(Routes.correctItem).toContain("/items/:itemId/correction");
    expect(ResponseSchemas.itemChange).toBe(ItemChangeResponse);
  });
  it("arquivar não aceita campos (só a intenção)", () => {
    expect(ArchiveItemRequest.safeParse({}).success).toBe(true);
    expect(ArchiveItemRequest.safeParse({ itemId: "i1" }).success).toBe(false);
  });
  it("corrigir: texto aparado, não vazio, ≤ 5000, sem veredito/id/suporte", () => {
    expect(CorrectItemRequest.parse({ text: "  novo  " }).text).toBe("novo");
    expect(CorrectItemRequest.safeParse({ text: "   " }).success).toBe(false);
    expect(CorrectItemRequest.safeParse({ text: "a".repeat(5001) }).success).toBe(false);
    expect(CorrectItemRequest.safeParse({ text: "x", support: "full" }).success).toBe(false);
    expect(CorrectItemRequest.safeParse({ text: "x", id: "novo" }).success).toBe(false);
  });
  it("resposta: strict e newItemId nulo ao arquivar", () => {
    expect(ItemChangeResponse.safeParse({ itemId: "i1", newItemId: null, retiredRelationIds: ["r1"], log }).success).toBe(true);
    expect(ItemChangeResponse.safeParse({ itemId: "i1", retiredRelationIds: [], log }).success).toBe(false);
    expect(ItemChangeResponse.safeParse({ itemId: "i1", newItemId: null, retiredRelationIds: [], log, extra: 1 }).success).toBe(false);
  });
  it("log aceita as duas ações novas e continua a recusar as desconhecidas", () => {
    expect(LogEntry.safeParse({ ...log, action: "correct_item" }).success).toBe(true);
    expect(LogEntry.safeParse({ ...log, action: "delete_item" }).success).toBe(false);
  });
  it("retirado: substituído ⇔ supersededBy", () => {
    expect(RetiredItem.safeParse({ item, reason: "archived" }).success).toBe(true);
    expect(RetiredItem.safeParse({ item, reason: "superseded", supersededBy: "i2" }).success).toBe(true);
    expect(RetiredItem.safeParse({ item, reason: "superseded" }).success).toBe(false);
    expect(RetiredItem.safeParse({ item, reason: "archived", supersededBy: "i2" }).success).toBe(false);
  });
  it("StateView 0.5.0 (sem retired nem can*) continua válido; com eles também", () => {
    const base = { items: [item], relations: [], headHash: null, canUndo: false };
    expect(StateView.safeParse(base).success).toBe(true);
    const full = { ...base, items: [{ ...item, canArchive: { ok: true }, canCorrect: { ok: false, code: "already_archived" } }], retired: [{ item, reason: "archived" }] };
    expect(StateView.safeParse(full).success).toBe(true);
    expect(StateView.safeParse({ ...base, items: [{ ...item, canArchive: { ok: false } }] }).success).toBe(false);
  });
});
