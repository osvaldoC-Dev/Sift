import { generateKeyPairSync, sign, createPublicKey, type KeyObject } from 'node:crypto';
import { sourceCreationOp } from '@sift/ai';
import { sha256Hex, type ItemId, type UserId } from '@sift/core';
import { agent, createItem, createRelation, draftOf, human, retire, updateItem } from '@sift/core/testing';
import { newLedger, TEXT } from '../../core/test/fixtures';
import { exportProject, type ExportInput } from '../src';
import { canonicalize, GENESIS_HASH, keyIdOf, SIGN_DOMAIN, verifyBytes } from '../verificar.mjs';

export const U = { kind: 'human', id: 'u1' as UserId } as const;
export const TEXT2 = 'Segunda versão: a água ferve a 100 °C ao nível do mar.\nE congela a 0 °C.';

export const newKey = (): { key: KeyObject; keyId: string } => {
  const { privateKey } = generateKeyPairSync('ed25519');
  return { key: privateKey, keyId: keyIdOf(createPublicKey(privateKey)) };
};

const ok = <T extends { ok: boolean }>(o: T): T => {
  if (!o.ok) throw new Error(JSON.stringify(o));
  return o;
};

/** Histórico real, com todas as operações da v1: fonte, versão, proposta aceite/editada, relação, arquivo e desfazer. */
export async function history() {
  const l = newLedger();
  const capture = async (id: string, label: string, text: string) => {
    const hash = l.contents.add(text);
    ok(await l.submitHuman(draftOf(l, {
      origin: human(),
      ops: [{ ...sourceCreationOp({ id: id as ItemId, label, contentHash: hash, originType: 'human' }), type: 'doc', status: 'live' } as never],
    })));
    return hash;
  };
  const evidence = (text: string, quote: string) => {
    const at = Array.from(text.slice(0, text.indexOf(quote))).length;
    return { contentHash: l.contents.add(text), start: at, end: at + Array.from(quote).length, quote, supportVerdict: 'full' as const };
  };
  const h1 = await capture('s1', 'notas', TEXT);
  const p = ok(await l.propose(draftOf(l, {
    origin: agent('run1'),
    ops: [createItem({ id: 'a1', type: 'alpha', status: 'draft', content: 'a água ferve', evidence: [evidence(TEXT, 'ferve a 100 °C'), evidence(TEXT, '😀 Café')] })],
  })));
  if (p.ok && !p.applied) ok(await l.review({ changeId: p.change!.id, decision: 'accept', reviewer: U }));
  const h2 = await capture('s2', 'notas v2', TEXT2);
  const p2 = ok(await l.propose(draftOf(l, {
    origin: agent('run2'),
    ops: [createItem({ id: 'a2', type: 'alpha', status: 'draft', content: 'congela', evidence: [evidence(TEXT2, 'congela a 0 °C')] })],
  })));
  if (p2.ok && !p2.applied) {
    ok(await l.review({
      changeId: p2.change!.id, decision: 'accept_edited', reviewer: U,
      editedOperations: [createItem({ id: 'a2', type: 'alpha', status: 'draft', content: 'a água congela', evidence: [evidence(TEXT2, 'congela a 0 °C')] })],
    }));
  }
  ok(await l.submitHuman(draftOf(l, {
    origin: human(), ops: [createRelation({ id: 'r1', type: 'backs', from: 'a1', to: 'a2' })],
  })));
  ok(await l.submitHuman(draftOf(l, {
    origin: human(), ops: [updateItem({ id: 'a1', before: { content: 'a água ferve' }, patch: { content: 'ferve ao nível do mar' } })],
  })));
  ok(await l.submitHuman(draftOf(l, { origin: human(), ops: [retire({ item: 'a2' })] })));
  ok(await l.undo(l.head, U.id));
  const input: ExportInput = {
    projectId: l.deps.projectId, schema: { key: l.deps.schema.key, version: l.deps.schema.version },
    entries: l.log, contents: l.contents,
  };
  return { l, input, h1, h2 };
}

export type Rec = Record<string, any>;
export const records = (bytes: Buffer): Rec[] =>
  bytes.toString('utf8').slice(0, -1).split('\n').map((line) => JSON.parse(line) as Rec);
export const toBytes = (recs: readonly Rec[]): Buffer => Buffer.from(recs.map((r) => canonicalize(r)).join('\n') + '\n', 'utf8');
export const entriesOf = (recs: Rec[]) => recs.filter((r) => 'entryHash' in r);
export const headOf = (bytes: Buffer): { version: number; hash: string } => {
  const e = entriesOf(records(bytes));
  return { version: e.length, hash: e[e.length - 1]!.entryHash };
};

/**
 * O exportador desonesto: altera o que quiser e refaz TUDO o que não precisa de segredo (cadeia, ordem dos
 * conteúdos, contagens, cabeça) e, se tiver a chave, assina de novo.
 */
export function forge(bytes: Buffer, mutate: (recs: Rec[]) => void, key?: KeyObject, genesis = GENESIS_HASH): Buffer {
  const recs = records(bytes).filter((r) => r.t !== 'sig');
  mutate(recs);
  const header = recs[0]!;
  const contents = recs.filter((r) => r.t === 'content').sort((a, b) => (a.hash < b.hash ? -1 : 1));
  const entries = entriesOf(recs);
  let prev = genesis;
  entries.forEach((e, i) => {
    const { prevHash: _p, entryHash: _h, ...body } = e;
    body.version = i + 1;
    e.version = i + 1;
    e.prevHash = prev;
    e.entryHash = sha256Hex(prev + '\n' + canonicalize(body));
    prev = e.entryHash;
  });
  const out = [header, ...contents, ...entries, { t: 'end', contents: contents.length, entries: entries.length, headHash: prev }];
  return key ? signed(toBytes(out), key) : toBytes(out);
}

export function signed(bytes: Buffer, key: KeyObject): Buffer {
  const publicKey = createPublicKey(key);
  const line = canonicalize({
    t: 'sig', alg: 'ed25519', keyId: keyIdOf(publicKey),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    signature: sign(null, Buffer.concat([Buffer.from(SIGN_DOMAIN), bytes]), key).toString('base64'),
  });
  return Buffer.concat([bytes, Buffer.from(line + '\n')]);
}

/** Verificação com tudo o que um destinatário cuidadoso daria: a chave e a cabeça do ficheiro original. */
export async function setup() {
  const h = await history();
  const k = newKey();
  const out = await exportProject(h.input, k.key);
  const trust = { expectedKeyId: k.keyId, heads: [headOf(out.bytes)] };
  return { ...h, ...k, bytes: out.bytes, out, trust, check: (b: Buffer) => verifyBytes(b, trust) };
}
