import { describe, expect, it, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import type { Sift } from "./useSift";
import { importFiles, pageNameFromPath, MAX_PAGES } from "./importFiles";
import { readZip, ZipError } from "./zip";

/** Constrói um ZIP à mão (guardado ou deflate) só para os testes. */
function makeZip(files: { name: string; data: string | Uint8Array; deflate?: boolean }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  const w16 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255]);
  const w32 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
  const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const comp = f.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = f.deflate ? 8 : 0;
    const local = cat(w32(0x04034b50), w16(20), w16(0x0800), w16(method), w16(0), w16(0), w32(0), w32(comp.length), w32(raw.length), w16(name.length), w16(0), name, comp);
    central.push(cat(w32(0x02014b50), w16(20), w16(20), w16(0x0800), w16(method), w16(0), w16(0), w32(0), w32(comp.length), w32(raw.length), w16(name.length), w16(0), w16(0), w16(0), w16(0), w32(0), w32(off), name));
    parts.push(local); off += local.length;
  }
  const cd = cat(...central);
  return cat(...parts, cd, w32(0x06054b50), w16(0), w16(0), w16(files.length), w16(files.length), w32(cd.length), w32(off), w16(0));
}
const fileOf = (name: string, bytes: Uint8Array | string, type = "") => new File([bytes as BlobPart], name, { type });
const fakeSift = (accept = true) => { const calls: [string, string][] = []; const notes: string[] = []; return { calls, notes, s: { capture: vi.fn(async (n: string, t: string) => { calls.push([n, t]); return accept; }), notify: (m: string) => notes.push(m) } as unknown as Sift }; };

describe("nomes das páginas a partir do caminho", () => {
  it("tira a extensão e o código do Notion de cada parte", () => {
    expect(pageNameFromPath("Reuniões/Ata de março.md")).toBe("Reuniões/Ata de março");
    expect(pageNameFromPath("Plano 0123456789abcdef0123456789abcdef/Fase 1 fedcba9876543210fedcba9876543210.md")).toBe("Plano/Fase 1");
    expect(pageNameFromPath("a.b.c.txt")).toBe("a.b.c");
    expect(pageNameFromPath("/ / .md")).toBe("");
  });
});

describe("leitor de ZIP", () => {
  it("lê ficheiros guardados e comprimidos, com acentos e emoji", async () => {
    const z = makeZip([{ name: "a.md", data: "Olá 😀 mundo" }, { name: "pasta/b.md", data: "x".repeat(5000) + " ação", deflate: true }]);
    const out = await readZip(z.buffer as ArrayBuffer, () => true);
    const dec = new TextDecoder();
    expect(out.map((e) => e.name)).toEqual(["a.md", "pasta/b.md"]);
    expect(dec.decode(out[0]!.data)).toBe("Olá 😀 mundo");
    expect(dec.decode(out[1]!.data)).toBe("x".repeat(5000) + " ação");
  });
  it("recusa uma bomba que mente no tamanho declarado (o limite vale para o que sai de verdade)", async () => {
    const z = makeZip([{ name: "a.md", data: "y".repeat(50_000), deflate: true }]);
    const v = new DataView(z.buffer as ArrayBuffer);
    for (let i = 0; i < z.length - 4; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint32(i + 24, 10, true); // declara 10 bytes
    await expect(readZip(z.buffer as ArrayBuffer, () => true, { maxEntries: 10, maxFileBytes: 1000, maxTotalBytes: 10_000_000 })).rejects.toThrow(/grande/);
  });
  it("só descomprime o que se pede", async () => {
    const z = makeZip([{ name: "a.md", data: "um" }, { name: "b.png", data: new Uint8Array([1, 2, 3]) }]);
    expect((await readZip(z.buffer as ArrayBuffer, (n) => n.endsWith(".md"))).map((e) => e.name)).toEqual(["a.md"]);
  });
  it("recusa lixo, ficheiros grandes e bombas", async () => {
    await expect(readZip(new TextEncoder().encode("isto não é um zip").buffer as ArrayBuffer, () => true)).rejects.toBeInstanceOf(ZipError);
    const big = makeZip([{ name: "a.md", data: "y".repeat(3000), deflate: true }]);
    await expect(readZip(big.buffer as ArrayBuffer, () => true, { maxEntries: 10, maxFileBytes: 1000, maxTotalBytes: 10_000 })).rejects.toThrow(/grande/);
    await expect(readZip(big.buffer as ArrayBuffer, () => true, { maxEntries: 0, maxFileBytes: 10_000, maxTotalBytes: 10_000 })).rejects.toThrow(/demasiados/);
    await expect(readZip(big.buffer as ArrayBuffer, () => true, { maxEntries: 10, maxFileBytes: 10_000, maxTotalBytes: 1000 })).rejects.toThrow(/grande/);
  });
});

describe("importar ficheiros, pastas e ZIP", () => {
  it("uma pasta (webkitRelativePath) vira «Pasta/Nome»", async () => {
    const f = fileOf("Ata.md", "Decidimos lançar.", "text/markdown");
    Object.defineProperty(f, "webkitRelativePath", { value: "Cofre/Reuniões/Ata.md" });
    const { s, calls } = fakeSift();
    expect(await importFiles(s, [f])).toBe(1);
    expect(calls).toEqual([["Cofre/Reuniões/Ata", "Decidimos lançar."]]);
  });
  it("ZIP (Notion/Obsidian): só texto, sem ocultos nem __MACOSX, ZIP dentro de ZIP um nível", async () => {
    const inner = makeZip([{ name: "Sub 0123456789abcdef0123456789abcdef.md", data: "dentro" }]);
    const z = makeZip([
      { name: "Plano 0123456789abcdef0123456789abcdef/Ideia.md", data: "uma ideia", deflate: true },
      { name: "__MACOSX/._Ideia.md", data: "lixo" }, { name: ".obsidian/app.json", data: "{}" }, { name: ".oculto.md", data: "oculto" },
      { name: "imagem.png", data: new Uint8Array([1]) }, { name: "export-Part-1.zip", data: inner },
    ]);
    const { s, calls, notes } = fakeSift();
    expect(await importFiles(s, [fileOf("export.zip", z, "application/zip")])).toBe(2);
    expect(calls.map((c) => c[0]).sort()).toEqual(["Plano/Ideia", "Sub"]);
    expect(notes[0]).toBe("Importadas 2 páginas.");
  });
  it("ZIP estragado: avisa e não rebenta; o resto continua", async () => {
    const { s, calls, notes } = fakeSift();
    expect(await importFiles(s, [fileOf("mau.zip", "isto não é zip"), fileOf("ok.txt", "texto", "text/plain")])).toBe(1);
    expect(calls).toHaveLength(1);
    expect(notes[0]).toMatch(/mau\.zip: Isto não parece um ficheiro ZIP/);
  });
  it("ignora vazios e formatos desconhecidos, e diz o que fez", async () => {
    const { s, notes } = fakeSift();
    await importFiles(s, [fileOf("vazio.md", "   ", "text/markdown"), fileOf("foto.png", "x", "image/png"), fileOf("a.md", "ok", "text/markdown")]);
    expect(notes[0]).toBe("Importada 1 página. 1 sem texto, ignoradas. Ignorado (formato sem plugin ligado): foto.png.");
  });
  it("limita o número de páginas por importação", async () => {
    const many = Array.from({ length: MAX_PAGES + 5 }, (_, i) => ({ name: `n${i}.md`, data: `t${i}` }));
    const { s, calls, notes } = fakeSift();
    await importFiles(s, [fileOf("tudo.zip", makeZip(many))]);
    expect(calls).toHaveLength(MAX_PAGES);
    expect(notes[0]).toMatch(/faltam 5/);
  });
});
