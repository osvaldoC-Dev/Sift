/**
 * Exportador `sift-export` v1. Função pura: recebe o log do núcleo e o leitor de conteúdos, devolve bytes.
 * Sem datas de exportação nem nada que mude: o mesmo estado (e a mesma chave) dá os mesmos bytes (E1).
 */
import { createPublicKey, sign, type KeyObject } from 'node:crypto';
import { canonicalize, GENESIS_HASH, sha256Hex, verifyChain, type ContentReader, type LogEntry } from '@sift/core';
import { FORMAT, FORMAT_VERSION, keyIdOf, SIGN_DOMAIN, verifyBytes } from '../verificar.mjs';

export interface ExportInput {
  projectId: string;
  schema: { key: string; version: number };
  /** O log completo do núcleo, da versão 1 à atual. */
  entries: readonly LogEntry[];
  contents: ContentReader;
}

export interface Exported {
  bytes: Buffer;
  /** `N:hash` da última entrada, para enviar ao destinatário por fora; ausente se o log está vazio. */
  head?: string;
  keyId?: string;
}

/** C4: exatamente os conteúdos que as operações do log referem. */
function referencedHashes(entries: readonly LogEntry[]): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    for (const op of e.appliedOperations) {
      if (op.op === 'create_item' && op.contentHash !== undefined) out.add(op.contentHash);
      if (op.op === 'update_item') {
        for (const side of [op.before, op.patch]) if (side.contentHash !== undefined) out.add(side.contentHash);
      }
      for (const ref of op.evidence) out.add(ref.contentHash);
    }
  }
  return [...out].sort();
}

/** `privateKey`: chave Ed25519 já decifrada (ver `keys.ts`). Sem ela o ficheiro sai sem assinatura. */
export async function exportProject(input: ExportInput, privateKey?: KeyObject): Promise<Exported> {
  const { entries } = input;
  if (!verifyChain(entries).ok || entries.some((e, i) => e.version !== i + 1)) {
    throw new Error('o log não está íntegro e completo; nada foi exportado');
  }
  const lines: string[] = [
    canonicalize({
      format: FORMAT, formatVersion: FORMAT_VERSION, projectId: input.projectId,
      schema: { key: input.schema.key, version: input.schema.version },
    }),
  ];
  const hashes = referencedHashes(entries);
  for (const hash of hashes) {
    const text = await input.contents.get(hash);
    if (text === undefined || sha256Hex(text) !== hash) throw new Error(`conteúdo em falta ou alterado: ${hash}`);
    lines.push(canonicalize({ t: 'content', hash, text }));
  }
  for (const entry of entries) lines.push(canonicalize(entry));
  const headHash = entries.length > 0 ? entries[entries.length - 1]!.entryHash : GENESIS_HASH;
  lines.push(canonicalize({ t: 'end', contents: hashes.length, entries: entries.length, headHash }));

  let keyId: string | undefined;
  if (privateKey !== undefined) {
    if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('a chave tem de ser Ed25519');
    const publicKey = createPublicKey(privateKey);
    keyId = keyIdOf(publicKey);
    const signature = sign(null, Buffer.from(SIGN_DOMAIN + lines.join('\n') + '\n', 'utf8'), privateKey);
    lines.push(canonicalize({
      t: 'sig', alg: 'ed25519', keyId,
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      signature: signature.toString('base64'),
    }));
  }
  const bytes = Buffer.from(lines.join('\n') + '\n', 'utf8');
  // Nunca entregar um ficheiro que o verificador vá recusar (p. ex. texto com surrogate solto).
  const check = verifyBytes(bytes);
  if (check.code === 1 || check.code === 3) throw new Error('o ficheiro produzido não passaria a verificação; nada foi exportado');
  return {
    bytes,
    ...(entries.length > 0 ? { head: `${entries.length}:${headHash}` } : {}),
    ...(keyId !== undefined ? { keyId } : {}),
  };
}
