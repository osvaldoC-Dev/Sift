import { execFileSync, spawnSync } from 'node:child_process';
import { createPublicKey, sign, verify } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalize as coreCanonicalize, sliceCodePoints } from '@sift/core';
import { exportProject, generateSigningKey, loadSigningKey, loadSigningKeyFile, writeSigningKey } from '../src';
import { canonicalize, parseHead, run } from '../verificar.mjs';
import { setup } from './helpers';

const VERIFIER = fileURLToPath(new URL('../verificar.mjs', import.meta.url));
const PASS = 'uma palavra-passe longa';
const temp = () => mkdtempSync(join(tmpdir(), 'sift-exp-'));

let s: Awaited<ReturnType<typeof setup>>;
let dir: string;
let file: string;
let head: string;
beforeAll(async () => {
  s = await setup();
  dir = temp();
  file = join(dir, 'projeto.siftlog');
  writeFileSync(file, s.bytes);
  head = s.out.head!;
});
const cli = (args: string[]) => {
  const out: string[] = [];
  return { code: run(args, (l) => out.push(l)), out: out.join('\n') };
};
const save = (name: string, bytes: Buffer | string) => {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
};

describe('um comando, noutra pasta, sem o repositório', () => {
  const node = (args: string[], cwd: string) => spawnSync(process.execPath, ['verificar.mjs', ...args], { cwd, encoding: 'utf8' });
  it('o ficheiro único copiado sozinho corre e devolve o código', () => {
    const alone = temp();
    copyFileSync(VERIFIER, join(alone, 'verificar.mjs'));
    const r = node([file, '--chave', s.keyId, '--cabeca', head], alone);
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain('VERIFICADO');
    expect(r.status).toBe(0);
    expect(node([file], alone).status).toBe(2);
    expect(node([], alone).status).toBe(4);
  });
  it('só importa módulos node:*', () => {
    const specs = [...readFileSync(VERIFIER, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    expect(specs.length).toBeGreaterThan(0);
    expect(specs.filter((x) => !x.startsWith('node:'))).toEqual([]);
  });
});

describe('linha de comandos', () => {
  it('chave por keyId ou por PEM público; 0 com a cabeça', () => {
    const pem = save('publica.pem', createPublicKey(s.key).export({ type: 'spki', format: 'pem' }) as string);
    expect(cli([file, '--chave', pem, '--cabeca', head]).code).toBe(0);
    expect(cli([file, '--chave', s.keyId, '--cabeca', head]).out).toContain('NÃO provado');
  });
  it('o supportVerdict aparece como opinião, só depois de «NÃO provado»', () => {
    const { out } = cli([file, '--chave', s.keyId, '--cabeca', head]);
    const [proven, notProven] = out.split('NÃO provado:');
    expect(proven).not.toMatch(/full|partial|suporte|sustent/);
    expect(notProven).toContain('opinião do modelo');
  });
  it('--anterior: a cabeça do antigo confirma até lá; se for a atual, 0', async () => {
    const older = save('velho.siftlog', (await exportProject({ ...s.input, entries: s.input.entries.slice(0, 3) })).bytes);
    const r = cli([file, '--chave', s.keyId, '--anterior', older]);
    expect(r.code).toBe(2);
    expect(r.out).toContain(`confirmado até 3 de ${s.input.entries.length}`);
    expect(cli([file, '--chave', s.keyId, '--anterior', file]).code).toBe(0);
    expect(cli([older, '--anterior', file]).code).toBe(1); // o "novo" está cortado em relação ao antigo
  });
  it('--anterior partido ou de outro projeto: 1; que não compreende: 3', async () => {
    const broken = save('partido.siftlog', s.bytes.toString().replace('"t":"end"', '"t": "end"'));
    const other = save('outro.siftlog', (await exportProject({ ...s.input, projectId: 'zzz', entries: [] })).bytes);
    const v2 = save('v2.siftlog', s.bytes.toString().replace('"formatVersion":1', '"formatVersion":2'));
    expect(cli([file, '--chave', s.keyId, '--cabeca', head, '--anterior', broken]).code).toBe(1);
    expect(cli([file, '--chave', s.keyId, '--cabeca', head, '--anterior', other]).code).toBe(1);
    expect(cli([file, '--chave', s.keyId, '--cabeca', head, '--anterior', v2]).code).toBe(3);
  });
  it('uso errado: 4, nunca 0', () => {
    for (const args of [
      [], [file, file], [file, '--cabeca', '0:' + '0'.repeat(64)], [file, '--cabeca', 'x'], [file, '--chave'],
      [file, '--xpto', '1'], [join(dir, 'nao-existe')], [file, '--anterior', join(dir, 'nao-existe')],
      [file, '--chave', s.keyId, '--chave', s.keyId],
    ]) expect(cli(args).code, args.join(' ')).toBe(4);
    expect(parseHead('12:' + 'a'.repeat(64))).toEqual({ version: 12, hash: 'a'.repeat(64) });
  });
  it('nunca imprime texto das fontes nem das afirmações, passe ou falhe', () => {
    const bad = save('mau.siftlog', s.bytes.toString().replace('ferve a 100 °C ao', 'ferve a 101 °C ao'));
    for (const path of [file, bad]) {
      const { out } = cli([path, '--chave', s.keyId, '--cabeca', head]);
      expect(out).not.toMatch(/água|ferve|congela|Café|notas/);
    }
  });
});

describe('o verificador concorda com o core', () => {
  it('canonicalize: igual em valores JSON arbitrários', () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => canonicalize(v) === coreCanonicalize(v)), { numRuns: 500 });
  });
  it('recorte por code points: igual ao do core', () => {
    fc.assert(fc.property(fc.fullUnicodeString(), fc.nat(20), fc.nat(20), (t, a, b) => {
      const mine = a < b && b <= Array.from(t).length ? Array.from(t).slice(a, b).join('') : undefined;
      return mine === sliceCodePoints(t, a, b);
    }), { numRuns: 500 });
  });
});

describe('chave de assinatura', () => {
  it('sai cifrada; só abre com a palavra-passe certa; assina de forma verificável', () => {
    const k = generateSigningKey(PASS);
    expect(k.privatePem).toContain('BEGIN ENCRYPTED PRIVATE KEY');
    expect(k.publicPem).toContain('BEGIN PUBLIC KEY');
    const key = loadSigningKey(k.privatePem, PASS);
    const signature = sign(null, Buffer.from('x'), key);
    expect(verify(null, Buffer.from('x'), createPublicKey(k.publicPem), signature)).toBe(true);
    expect(() => loadSigningKey(k.privatePem, 'errada errada errada')).toThrow('palavra-passe');
  });
  it('palavra-passe curta, chave em claro ou de outro tipo: recusadas', () => {
    expect(() => generateSigningKey('curta')).toThrow('12');
    const plain = execFileSync(process.execPath, ['-e',
      "process.stdout.write(require('crypto').generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}))"]).toString();
    expect(() => loadSigningKey(plain, PASS)).toThrow('cifrada');
    const rsa = execFileSync(process.execPath, ['-e',
      `process.stdout.write(require('crypto').generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:'${PASS}'}))`]).toString();
    expect(() => loadSigningKey(rsa, PASS)).toThrow('Ed25519');
  });
  it('grava fora de repositórios, não escreve por cima e lê-se por SIFT_SIGNING_KEY_FILE', () => {
    const out = temp();
    const w = writeSigningKey(out, PASS);
    expect(loadSigningKeyFile({ SIFT_SIGNING_KEY_FILE: w.privateFile }, PASS).asymmetricKeyType).toBe('ed25519');
    expect(() => loadSigningKeyFile({}, PASS)).toThrow('SIFT_SIGNING_KEY_FILE');
    const before = readFileSync(w.privateFile, 'utf8');
    expect(() => writeSigningKey(out, PASS)).toThrow('já há');
    expect(readFileSync(w.privateFile, 'utf8')).toBe(before);
    const repo = temp();
    mkdirSync(join(repo, '.git'));
    mkdirSync(join(repo, 'sub'));
    expect(() => writeSigningKey(join(repo, 'sub'), PASS)).toThrow('repositório');
  });
});
