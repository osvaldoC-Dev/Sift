/**
 * Plugins de importação. Regra do Sift: um plugin só CONVERTE um formato em texto; quem cria a página, verifica citações e decide
 * continua a ser o Sift e a pessoa. Cada importador recebe os bytes do ficheiro e devolve texto; se não conseguir, lança PluginError
 * com uma frase que a pessoa entende. Ligar/desligar fica só neste navegador (conveniência por pessoa).
 */
import { useSyncExternalStore } from "react";
import { readZip, ZipError } from "../state/zip";

export class PluginError extends Error {}

export type ImporterId = "texto" | "zip" | "html" | "csv" | "docx";
export interface Importer {
  id: ImporterId;
  name: string;
  description: string;
  /** Extensões (sem ponto, minúsculas). */
  extensions: readonly string[];
  /** `zip` não converte: abre ZIP/pastas e entrega cada ficheiro ao importador certo. */
  read?: (buf: ArrayBuffer) => Promise<string>;
}

const utf8 = (buf: ArrayBuffer) => new TextDecoder("utf-8").decode(buf);
const squeeze = (t: string) => t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/* ── HTML: texto visível, com títulos e listas em Markdown ── */
const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "main", "aside", "ul", "ol", "table", "tr", "blockquote", "pre", "figure", "form", "nav"]);
const SKIP = new Set(["script", "style", "noscript", "template", "head", "svg", "iframe"]);
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out += (n.textContent ?? "").replace(/\s+/g, " "); return; }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return;
    if (tag === "br") { out += "\n"; return; }
    const h = /^h([1-6])$/.exec(tag);
    if (h) { out += `\n\n${"#".repeat(Number(h[1]))} `; el.childNodes.forEach(walk); out += "\n\n"; return; }
    if (tag === "li") { out += "\n- "; el.childNodes.forEach(walk); return; }
    if (tag === "td" || tag === "th") { el.childNodes.forEach(walk); out += " | "; return; }
    const block = BLOCK.has(tag);
    if (block) out += "\n\n";
    el.childNodes.forEach(walk);
    if (block) out += "\n\n";
  };
  const title = doc.title.trim();
  walk(doc.body);
  const body = squeeze(out.replace(/ *\n */g, "\n").replace(/ \| \n/g, "\n"));
  return squeeze(title && !body.startsWith(title) ? `# ${title}\n\n${body}` : body);
}

/* ── CSV: cada linha vira «Coluna: valor; Coluna: valor» ── */
export const CSV_MAX_ROWS = 5000;
export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}
export function csvToText(text: string): string {
  const rows = parseCsv(text);
  if (rows.length > CSV_MAX_ROWS + 1) throw new PluginError(`Tem ${rows.length - 1} linhas; o máximo é ${CSV_MAX_ROWS}. Divide o ficheiro.`);
  const head = rows[0];
  if (!head || rows.length < 2) return rows.map((r) => r.join("; ")).join("\n");
  return rows.slice(1).map((r) => head.map((h, i) => ((r[i] ?? "").trim() === "" ? "" : `${h.trim() || `Coluna ${i + 1}`}: ${(r[i] ?? "").trim()}`)).filter(Boolean).join("; ")).filter(Boolean).join("\n");
}

/* ── Word (.docx): o texto principal, com títulos e listas ── */
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export async function docxToText(buf: ArrayBuffer): Promise<string> {
  let found;
  try { found = await readZip(buf, (n) => n === "word/document.xml"); }
  catch (e) { throw new PluginError(e instanceof ZipError ? "Isto não parece um ficheiro Word (.docx) válido." : "Não consegui abrir o ficheiro Word."); }
  const entry = found[0];
  if (!entry) throw new PluginError("Isto não parece um ficheiro Word (.docx): falta o corpo do documento.");
  const xml = new DOMParser().parseFromString(utf8(entry.data.buffer.slice(entry.data.byteOffset, entry.data.byteOffset + entry.data.byteLength) as ArrayBuffer), "application/xml");
  if (xml.getElementsByTagName("parsererror").length > 0) throw new PluginError("O corpo do documento Word está danificado.");
  const lines: string[] = [];
  for (const p of Array.from(xml.getElementsByTagNameNS(W, "p"))) {
    let text = "";
    const walk = (n: Node) => {
      if (n.nodeType !== 1) return;
      const el = n as Element;
      if (el.namespaceURI === W) {
        if (el.localName === "t") { text += el.textContent ?? ""; return; }
        if (el.localName === "tab") { text += "\t"; return; }
        if (el.localName === "br" || el.localName === "cr") { text += "\n"; return; }
      }
      el.childNodes.forEach(walk);
    };
    p.childNodes.forEach(walk);
    const style = p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") ?? "";
    const heading = /^(?:heading|t[ií]tulo)\s*(\d)$/i.exec(style);
    const level = heading ? Number(heading[1]) : /^title$/i.test(style) ? 1 : 0;
    const listed = p.getElementsByTagNameNS(W, "numPr").length > 0;
    lines.push(text.trim() === "" ? "" : level > 0 ? `${"#".repeat(Math.min(level, 6))} ${text.trim()}` : listed ? `- ${text.trim()}` : text.trim());
  }
  return squeeze(lines.join("\n"));
}

export const IMPORTERS: readonly Importer[] = [
  { id: "texto", name: "Texto e Markdown", description: "Ficheiros .txt e .md viram páginas.", extensions: ["txt", "md", "markdown"], read: async (b) => utf8(b) },
  { id: "zip", name: "Pastas e ZIP (Obsidian, Notion)", description: "Uma pasta do Obsidian ou um ZIP exportado do Notion; as subpastas ficam como pastas.", extensions: ["zip"] },
  { id: "html", name: "Páginas web (HTML)", description: "Ficheiros .html guardados do navegador: fica o texto visível, com títulos e listas.", extensions: ["html", "htm"], read: async (b) => htmlToText(utf8(b)) },
  { id: "csv", name: "Folhas de cálculo (CSV)", description: "Cada linha vira «Coluna: valor; Coluna: valor».", extensions: ["csv"], read: async (b) => csvToText(utf8(b)) },
  { id: "docx", name: "Word (.docx)", description: "O texto principal, com títulos e listas. Tabelas, caixas de texto e notas de rodapé não entram.", extensions: ["docx"], read: docxToText },
];

/* ── ligado/desligado (por navegador) ── */
const KEY = "sift.plugins.off";
export function disabledImporters(): Set<ImporterId> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(raw)) return new Set(IMPORTERS.map((i) => i.id).filter((id) => raw.includes(id)));
  } catch { /* sem preferências */ }
  return new Set();
}
const listeners = new Set<() => void>();
export function setImporterEnabled(id: ImporterId, on: boolean): void {
  const off = disabledImporters();
  if (on) off.delete(id); else off.add(id);
  try { window.localStorage.setItem(KEY, JSON.stringify([...off])); } catch { /* fica só nesta sessão */ }
  listeners.forEach((l) => l());
}
export const enabledImporters = (): Importer[] => { const off = disabledImporters(); return IMPORTERS.filter((i) => !off.has(i.id)); };

export const extOf = (name: string) => /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
/** O importador que trata deste nome de ficheiro (ligado ou não). */
export const importerFor = (name: string): Importer | undefined => IMPORTERS.find((i) => i.extensions.includes(extOf(name)));
/** Lista para o `accept` do seletor de ficheiros: só o que está ligado. */
export const acceptList = (): string => enabledImporters().flatMap((i) => i.extensions.map((e) => `.${e}`)).join(",") + ",text/plain,text/markdown";

/** O `accept` atual, a atualizar sozinho quando se liga ou desliga um plugin (em qualquer parte da interface). */
export function useAcceptList(): string {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, acceptList);
}
