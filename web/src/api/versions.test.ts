import { describe, expect, it } from "vitest";
import { createClient } from "./client";
import { realTransport } from "../test/realApi";

describe("nova versão de uma página (API real)", () => {
  it("captura a versão 2 ligada à anterior; a antiga fica intacta", async () => {
    const { transport } = realTransport();
    const c = createClient(transport);
    const v1 = await c.captureSource({ name: "nota", text: "Primeira." });
    const v2 = await c.captureSource({ name: "nota", text: "Segunda.", previousSourceId: v1.id });
    expect(v2.previousSourceId).toBe(v1.id);
    expect(v2.version).toBe(2);
    expect((await c.getSource(v1.id)).text).toBe("Primeira.");
  });
  it("só a mais recente aceita versão nova (409 tipado)", async () => {
    const { transport } = realTransport();
    const c = createClient(transport);
    const v1 = await c.captureSource({ name: "nota", text: "A." });
    await c.captureSource({ name: "nota", text: "B.", previousSourceId: v1.id });
    await expect(c.captureSource({ name: "nota", text: "C.", previousSourceId: v1.id })).rejects.toMatchObject({ status: 409, api: { code: "not_latest_version" } });
  });
});
