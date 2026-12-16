import type { Sift } from "./useSift";
import { readZip, ZipError } from "./zip";
import { PluginError, acceptList, disabledImporters, extOf, importerFor, enabledImporters, type Importer } from "../plugins/importers";

const readAs = <T,>(f: File, how: "text" | "buffer") => new Promise<T>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result as T);
  r.onerror = () => rej(r.error);
  if (how === "text") r.readAsText(f); else r.readAsArrayBuffer(f);
});

export const MAX_PAGES = 300;

/** Nome da página a partir de um caminho: sem extensão e, em cada parte, sem o código de 32 letras que o Notion acrescenta. */
export function pageNameFromPath(path: string): string {
  const parts = path.split("/").filter((x) => x !== "");
  return parts.map((p, i) => {
    const base = i === parts.length - 1 ? p.replace(/\.[^.]+$/, "") : p;
    return base.replace(/\s+[0-9a-f]{32}$/i, "").trim();
  }).filter((x) => x !== "").join("/");
}
const hidden = (path: string) => path.split("/").some((seg) => seg.startsWith(".") || seg === "__MACOSX");

interface Entry { path: string; text: () => Promise<string> }
const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
/** ZIP aberto só se o plugin «Pastas e ZIP» estiver ligado; dentro, cada ficheiro vai ao importador ligado que o entende. */
async function zipEntries(buf: ArrayBuffer, on: Importer[], depth: number, problems: string[]): Promise<Entry[]> {
  const readers = on.filter((i) => i.read);
  const handled = (n: string) => readers.find((i) => i.extensions.includes(extOf(n)));
  const found = await readZip(buf, (n) => !hidden(n) && (handled(n) !== undefined || (depth === 0 && /\.zip$/i.test(n))));
  const out: Entry[] = [];
  for (const e of found) {
    if (/\.zip$/i.test(e.name)) { out.push(...await zipEntries(ab(e.data), on, depth + 1, problems)); continue; }
    const imp = handled(e.name)!;
    out.push({ path: e.name, text: async () => { try { return await imp.read!(ab(e.data)); } catch (err) { problems.push(`${e.name}: ${err instanceof PluginError ? err.message : "não consegui ler."}`); return ""; } } });
  }
  return out;
}

/** Cada ficheiro de texto/Markdown (também dentro de pastas e de ZIP: Obsidian, Notion) vira uma página; o caminho vira «Pasta/Nome».
 *  Ignora o resto e diz o que ignorou. Devolve quantas páginas entraram. */
export async function importFiles(s: Sift, files: File[]): Promise<number> {
  const on = enabledImporters();
  const off = disabledImporters();
  const entries: Entry[] = [];
  const skipped: string[] = [];
  const problems: string[] = [];
  const turnedOff = new Set<string>();
  for (const f of files) {
    const path = f.webkitRelativePath || f.name;
    if (hidden(path)) continue;
    const imp = importerFor(f.name);
    if (imp && off.has(imp.id)) { turnedOff.add(imp.name); continue; }
    if (imp?.id === "zip") {
      try { entries.push(...await zipEntries(await readAs<ArrayBuffer>(f, "buffer"), on, 0, problems)); }
      catch (e) { problems.push(`${f.name}: ${e instanceof ZipError ? e.message : "não consegui ler."}`); }
    } else if (imp?.read) {
      const read = imp.read;
      entries.push({ path, text: async () => { try { return await read(await readAs<ArrayBuffer>(f, "buffer")); } catch (e) { problems.push(`${f.name}: ${e instanceof PluginError ? e.message : "não consegui ler."}`); return ""; } } });
    } else if (!imp && !off.has("texto") && f.type.startsWith("text/") && !/\.[a-z0-9]+$/i.test(f.name)) entries.push({ path, text: () => readAs<string>(f, "text") });
    else skipped.push(f.name);
  }
  let ok = 0, empty = 0;
  const list = entries.slice(0, MAX_PAGES);
  for (const e of list) {
    const text = await e.text();
    const name = pageNameFromPath(e.path);
    if (text.trim() === "" || name === "") { empty += 1; continue; }
    if (await s.capture(name, text)) ok += 1;
  }
  const parts: string[] = [];
  if (ok > 0) parts.push(`${ok === 1 ? "Importada 1 página" : `Importadas ${ok} páginas`}.`);
  if (entries.length > MAX_PAGES) parts.push(`Só entraram as primeiras ${MAX_PAGES}; faltam ${entries.length - MAX_PAGES}.`);
  if (empty > 0) parts.push(`${empty} sem texto, ignoradas.`);
  if (turnedOff.size > 0) parts.push(`Plugin desligado: ${[...turnedOff].join(", ")}. Liga-o em Plugins para importar estes ficheiros.`);
  if (skipped.length > 0) parts.push(`Ignorado (formato sem plugin ligado): ${skipped.join(", ")}.`);
  parts.push(...problems);
  if (parts.length > 0) s.notify(parts.join(" "));
  return ok;
}

export { acceptList };
