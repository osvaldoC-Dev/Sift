import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exportProject } from '../src';
import { verifyBytes } from '../verificar.mjs';
import { headOf, history } from './helpers';

const file = (name: string) => readFileSync(new URL(`./golden/${name}`, import.meta.url));
/** Chave descartável: a privada nunca foi guardada. */
const KEY_ID = 'f21f96f18e3093313616ec31046db0dbe8962b0a11761f5f642194b4bee7f453';

describe('ficheiros dourados (bytes exatos do formato v1)', () => {
  it('o exportador continua a produzir os mesmos bytes', async () => {
    expect((await exportProject((await history()).input)).bytes.equals(file('sem-assinatura.siftlog'))).toBe(true);
  });
  it('o ficheiro assinado continua a verificar com 0', () => {
    const b = file('assinado.siftlog');
    expect(verifyBytes(b, { expectedKeyId: KEY_ID, heads: [headOf(b)] })).toMatchObject({ code: 0 });
  });
});
