import { beforeEach, describe, expect, it, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import { csvToText, docxToText, htmlToText, parseCsv, PluginError, CSV_MAX_ROWS, disabledImporters, setImporterEnabled, acceptList, importerFor } from "./importers";
import { importFiles } from "../state/importFiles";
import type { Sift } from "../state/useSift";

function zipOf(files: { name: string; data: string }[]): ArrayBuffer {
  const enc = new TextEncoder();
  const w16 = (n: number) => [n & 255, (n >> 8) & 255];
  const w32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const parts: number[][] = []; const central: number[][] = []; let off = 0;
  for (const f of files) {
    const name = [...enc.encode(f.name)]; const raw = enc.encode(f.data); const comp = [...deflateRawSync(raw)];
    const local = [...w32(0x04034b50), ...w16(20), ...w16(0x0800), ...w16(8), ...w16(0), ...w16(0), ...w32(0), ...w32(comp.length), ...w32(raw.length), ...w16(name.length), ...w16(0), ...name, ...comp];
    central.push([...w32(0x02014b50), ...w16(20), ...w16(20), ...w16(0x0800), ...w16(8), ...w16(0), ...w16(0), ...w32(0), ...w32(comp.length), ...w32(raw.length), ...w16(name.length), ...w16(0), ...w16(0), ...w16(0), ...w16(0), ...w32(0), ...w32(off), ...name]);
    parts.push(local); off += local.length;
  }
  const cd = central.flat();
  return new Uint8Array([...parts.flat(), ...cd, ...w32(0x06054b50), ...w16(0), ...w16(0), ...w16(files.length), ...w16(files.length), ...w32(cd.length), ...w32(off), ...w16(0)]).buffer as ArrayBuffer;
}
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docx = (body: string) => zipOf([{ name: "word/document.xml", data: `<?xml version="1.0"?><w:document ${NS}><w:body>${body}</w:body></w:document>` }, { name: "[Content_Types].xml", data: "<x/>" }]);
const para = (t: string, style?: string, list = false) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${list ? "<w:numPr/>" : ""}</w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
const fileOf = (name: string, data: BlobPart, type = "") => new File([data], name, { type });
const fake = () => { const calls: [string, string][] = []; const notes: string[] = []; return { calls, notes, s: { capture: vi.fn(async (n: string, t: string) => { calls.push([n, t]); return true; }), notify: (m: string) => notes.push(m) } as unknown as Sift }; };

beforeEach(() => window.localStorage.clear());

describe("importador Word", () => {
  it("W1: títulos viram #, listas viram -, parágrafos ficam, a ordem mantém-se", async () => {
    const t = await docxToText(docx(para("Plano do piloto", "Heading1") + para("Decidimos lançar em março.") + para("Turma A", undefined, true) + para("Objetivos", "Heading2")));
    expect(t).toBe("# Plano do piloto\nDecidimos lançar em março.\n- Turma A\n## Objetivos");
  });
  it("W2: ficheiro que não é Word diz isso mesmo; ZIP sem corpo também", async () => {
    await expect(docxToText(new TextEncoder().encode("não sou zip").buffer as ArrayBuffer)).rejects.toThrow(PluginError);
    await expect(docxToText(zipOf([{ name: "outro.xml", data: "<a/>" }]))).rejects.toThrow(/falta o corpo/);
  });
  it("W3: XML danificado é recusado, não importa lixo", async () => {
    await expect(docxToText(zipOf([{ name: "word/document.xml", data: "<w:document><w:p>" }]))).rejects.toThrow(/danificado/);
  });
});

describe("importador HTML", () => {
  it("H1: texto visível com títulos e listas; sem scripts nem estilos", () => {
    const t = htmlToText("<html><head><title>Ata</title><style>p{}</style></head><body><h2>Decisões</h2><p>Lançar em <b>março</b>.</p><ul><li>A</li><li>B</li></ul><script>alert(1)</script></body></html>");
    expect(t).toBe("# Ata\n\n## Decisões\n\nLançar em março.\n\n- A\n- B");
    expect(t).not.toMatch(/alert|p\{\}/);
  });
});

describe("importador CSV", () => {
  it("C1: cada linha vira «Coluna: valor; …», aspas e vírgulas dentro de aspas, ; como separador", () => {
    expect(csvToText('Nome,Nota\n"Silva, Ana",18\nRui,')).toBe("Nome: Silva, Ana; Nota: 18\nNome: Rui");
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(csvToText('a\n"linha\ndupla"')).toBe("a: linha\ndupla");
  });
  it("C2: acima do limite recusa com a frase certa", () => {
    expect(() => csvToText("a\n" + "1\n".repeat(CSV_MAX_ROWS + 1))).toThrow(/máximo é 5000/);
  });
});

describe("plugins ligados e desligados", () => {
  it("P1: por omissão tudo ligado; desligar persiste e sai do «accept»", () => {
    expect(disabledImporters().size).toBe(0);
    expect(acceptList()).toContain(".docx");
    setImporterEnabled("docx", false);
    expect([...disabledImporters()]).toEqual(["docx"]);
    expect(acceptList()).not.toContain(".docx");
    setImporterEnabled("docx", true);
    expect(disabledImporters().size).toBe(0);
  });
  it("P2: importar .docx, .html e .csv cria páginas com o texto convertido", async () => {
    const { s, calls, notes } = fake();
    const n = await importFiles(s, [fileOf("Plano.docx", docx(para("Decidimos lançar em março.")) as BlobPart), fileOf("Ata.html", "<p>Olá <b>mundo</b></p>"), fileOf("Notas.csv", "Tema,Estado\nPiloto,aprovado")]);
    expect(n).toBe(3);
    expect(Object.fromEntries(calls)).toEqual({ Plano: "Decidimos lançar em março.", Ata: "Olá mundo", Notas: "Tema: Piloto; Estado: aprovado" });
    expect(notes).toEqual(["Importadas 3 páginas."]);
  });
  it("P3: plugin desligado → ficheiro recusado com o nome do plugin; os outros entram", async () => {
    setImporterEnabled("docx", false);
    const { s, calls, notes } = fake();
    const n = await importFiles(s, [fileOf("Plano.docx", docx(para("x")) as BlobPart), fileOf("a.md", "texto")]);
    expect(n).toBe(1);
    expect(calls).toEqual([["a", "texto"]]);
    expect(notes[0]).toMatch(/Plugin desligado: Word \(\.docx\)\. Liga-o em Plugins/);
  });
  it("P4: dentro de um ZIP só entram formatos de plugins ligados (docx dentro do zip, com e sem plugin)", async () => {
    const inner = docx(para("Dentro do zip."));
    const z = zipOf([{ name: "Pasta/a.md", data: "um" }, { name: "Pasta/b.html", data: "<p>dois</p>" }]);
    const { s, calls } = fake();
    expect(await importFiles(s, [fileOf("e.zip", z as BlobPart)])).toBe(2);
    expect(calls.map((c) => c[0]).sort()).toEqual(["Pasta/a", "Pasta/b"]);
    setImporterEnabled("html", false);
    const f2 = fake();
    expect(await importFiles(f2.s, [fileOf("e.zip", z as BlobPart)])).toBe(1);
    expect(f2.calls).toEqual([["Pasta/a", "um"]]);
    expect(inner.byteLength).toBeGreaterThan(0);
  });
  it("P5: ZIP com o plugin «Pastas e ZIP» desligado é recusado", async () => {
    setImporterEnabled("zip", false);
    const { s, notes } = fake();
    expect(await importFiles(s, [fileOf("e.zip", zipOf([{ name: "a.md", data: "x" }]) as BlobPart)])).toBe(0);
    expect(notes[0]).toMatch(/Plugin desligado: Pastas e ZIP/);
  });
  it("P6: ficheiro Word estragado não deixa a importação cair: avisa qual e continua", async () => {
    const { s, notes } = fake();
    expect(await importFiles(s, [fileOf("mau.docx", "isto não é word"), fileOf("ok.txt", "bom", "text/plain")])).toBe(1);
    expect(notes[0]).toMatch(/mau\.docx: Isto não parece um ficheiro Word/);
  });
  it("P7: cada formato conhecido tem um importador", () => {
    for (const n of ["a.txt", "a.MD", "a.zip", "a.html", "a.HTM", "a.csv", "a.docx"]) expect(importerFor(n)).toBeDefined();
    expect(importerFor("a.pdf")).toBeUndefined();
  });
});
