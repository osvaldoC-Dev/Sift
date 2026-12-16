/** Leitor mínimo de ZIP (sem bibliotecas). Só o que o Sift precisa para importar uma exportação do Notion ou do Obsidian:
 *  ficheiros guardados (método 0) ou comprimidos (método 8, deflate), sem ZIP64, sem cifra. Tem limites contra «bombas»:
 *  número de entradas, tamanho de cada ficheiro e total descomprimido. Só lê; nunca escreve nem executa nada. */
export interface ZipEntry { name: string; data: Uint8Array }
export interface ZipLimits { maxEntries: number; maxFileBytes: number; maxTotalBytes: number }
export const ZIP_LIMITS: ZipLimits = { maxEntries: 2000, maxFileBytes: 2_000_000, maxTotalBytes: 50_000_000 };

export class ZipError extends Error {}

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

async function inflateRaw(data: Uint8Array, cap: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new ZipError("Este navegador não sabe descomprimir ZIP.");
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter();
  void w.write(data as unknown as BufferSource).then(() => w.close()).catch(() => undefined);
  const r = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await r.read();
    if (done) break;
    total += value.length;
    if (total > cap) { await r.cancel().catch(() => undefined); throw new ZipError("Um ficheiro do ZIP é grande demais."); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Lê as entradas escolhidas por `want(name)`; as outras nem se descomprimem. */
export async function readZip(buf: ArrayBuffer, want: (name: string) => boolean, limits: ZipLimits = ZIP_LIMITS): Promise<ZipEntry[]> {
  const bytes = new Uint8Array(buf);
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) { if (u32(v, i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new ZipError("Isto não parece um ficheiro ZIP.");
  const count = u16(v, eocd + 10);
  let p = u32(v, eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError("ZIP64 não é suportado.");
  if (count > limits.maxEntries) throw new ZipError(`O ZIP tem demasiados ficheiros (máx. ${limits.maxEntries}).`);
  const dec = new TextDecoder("utf-8");
  const out: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(v, p) !== 0x02014b50) throw new ZipError("O ZIP está danificado.");
    const flags = u16(v, p + 8), method = u16(v, p + 10), csize = u32(v, p + 20), usize = u32(v, p + 24);
    const nlen = u16(v, p + 28), elen = u16(v, p + 30), clen = u16(v, p + 32), lho = u32(v, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (name.endsWith("/") || !want(name)) continue;
    if (flags & 1) throw new ZipError("ZIP com palavra-passe não é suportado.");
    if (usize > limits.maxFileBytes) throw new ZipError(`«${name}» é grande demais.`);
    if (lho + 30 > bytes.length || u32(v, lho) !== 0x04034b50) throw new ZipError("O ZIP está danificado.");
    const start = lho + 30 + u16(v, lho + 26) + u16(v, lho + 28);
    if (start + csize > bytes.length) throw new ZipError("O ZIP está danificado.");
    const raw = bytes.subarray(start, start + csize);
    const data = method === 0 ? raw.slice() : method === 8 ? await inflateRaw(raw, limits.maxFileBytes) : null;
    if (data === null) throw new ZipError(`Método de compressão não suportado em «${name}».`);
    total += data.length;
    if (total > limits.maxTotalBytes) throw new ZipError("O ZIP descomprimido é grande demais.");
    out.push({ name, data });
  }
  return out;
}
