import { createPublicKey } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifyChain, type ItemId } from '@sift/core';
import { draftOf, human } from '@sift/core/testing';
import { newLedger } from '../../core/test/fixtures';
import { exportProject } from '../src';
import { keyIdOf, verifyBytes } from '../verificar.mjs';
import { entriesOf, forge, newKey, records, setup, signed, toBytes, type Rec } from './helpers';

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  s = await setup();
});

/**
 * Adulteração sem refazer nada, sobre o ficheiro SEM assinatura: com ela, a assinatura inválida daria sempre 1 e
 * esconderia se a verificação em causa existe.
 */
const unsigned = (): Rec[] => records(s.bytes).filter((r) => r.t !== 'sig');
const tamper = (mutate: (r: Rec[]) => void): Buffer => {
  const r = unsigned();
  mutate(r);
  return toBytes(r);
};
const firstEntry = (r: Rec[]) => entriesOf(r)[0]!;
const evidenceEntries = (r: Rec[]) => entriesOf(r).filter((e) => e.appliedOperations.some((o: Rec) => o.evidence?.length > 0));
const firstContent = (r: Rec[]) => r.find((x) => x.t === 'content')!;
/** O exportador desonesto com a chave certa e o destinatário sem ponto anterior: só a lógica de conteúdo o apanha. */
const forged = (mutate: (r: Rec[]) => void) => verifyBytes(forge(s.bytes, mutate, s.key), { expectedKeyId: s.keyId });

describe('E1: o mesmo estado dá os mesmos bytes', () => {
  it('duas exportações, e um segundo histórico igual, são byte a byte iguais', async () => {
    expect((await exportProject(s.input, s.key)).bytes.equals(s.bytes)).toBe(true);
    const again = await setup();
    expect((await exportProject(again.input)).bytes.equals((await exportProject(s.input)).bytes)).toBe(true);
  });
  it('conteúdos por ordem de hash, entradas por versão, cada linha canónica, sem campos de exportação', () => {
    const r = records(s.bytes);
    const hashes = r.filter((x) => x.t === 'content').map((x) => x.hash);
    expect(hashes).toEqual([...hashes].sort());
    expect(entriesOf(r).map((e) => e.version)).toEqual(s.input.entries.map((e) => e.version));
    expect(toBytes(r).equals(s.bytes)).toBe(true);
    expect(Object.keys(r[0]!)).toEqual(['format', 'formatVersion', 'projectId', 'schema']);
  });
  it('a ordem em que o armazém guardou os conteúdos não muda nada', async () => {
    const texts = records(s.bytes).filter((x) => x.t === 'content').reverse();
    const map = new Map(texts.map((x) => [x.hash as string, x.text as string]));
    const out = await exportProject({ ...s.input, contents: { get: async (h) => map.get(h) } }, s.key);
    expect(out.bytes.equals(s.bytes)).toBe(true);
  });
});

describe('E1: ordem dos conteúdos com várias fontes', () => {
  it('saem por ordem de hash mesmo quando o log os refere por outra ordem', async () => {
    const l = newLedger();
    // Textos escolhidos para a ordem de captura NÃO ser a ordem dos hashes (o próprio teste o confirma).
    const texts = ['fonte um', 'fonte dois', 'fonte três', 'fonte quatro'];
    const hashes = texts.map((t) => l.contents.add(t));
    expect(hashes).not.toEqual([...hashes].sort());
    for (const [i, hash] of hashes.entries()) {
      const o = await l.submitHuman(draftOf(l, {
        origin: human(),
        ops: [{ op: 'create_item', itemId: `s${i}` as ItemId, type: 'doc', status: 'live', contentHash: hash, attributes: { label: 'f', originType: 'human' }, evidence: [] }],
      }));
      expect(o.ok).toBe(true);
    }
    const out = await exportProject({
      projectId: l.deps.projectId, schema: { key: l.deps.schema.key, version: l.deps.schema.version },
      entries: l.log, contents: l.contents,
    });
    expect(records(out.bytes).filter((x) => x.t === 'content').map((x) => x.hash)).toEqual([...hashes].sort());
  });
});

describe('o caso bom', () => {
  it('chave esperada e cabeça confirmada: 0, com todas as operações da v1 no histórico', () => {
    expect(verifyChain(s.input.entries).ok).toBe(true);
    const ops = new Set(entriesOf(records(s.bytes)).flatMap((e) => e.appliedOperations.map((o: Rec) => o.op)));
    expect([...ops].sort()).toEqual(['create_item', 'create_relation', 'retire', 'update_item']);
    const r = s.check(s.bytes);
    expect(r).toMatchObject({ code: 0, failures: [], unknown: [], gaps: [] });
    expect(r.facts.citations).toBeGreaterThanOrEqual(3);
    expect(s.out.head).toBe(`${s.input.entries.length}:${s.input.entries.at(-1)!.entryHash}`);
  });
  it('sem ponto externo, sem chave ou sem assinatura: 2, nunca 0', async () => {
    expect(verifyBytes(s.bytes, { expectedKeyId: s.keyId }).code).toBe(2);
    expect(verifyBytes(s.bytes, { heads: s.trust.heads }).code).toBe(2);
    expect(verifyBytes(s.bytes).code).toBe(2);
    expect(verifyBytes(s.bytes, { expectedKeyId: s.keyId }).gaps.join()).toContain('sem ponto externo');
    expect(s.check((await exportProject(s.input)).bytes).code).toBe(2);
  });
});

describe('E2: adulteração sem recalcular', () => {
  const cases: [string, string, (r: Rec[]) => void][] = [
    ['entrada alterada', 'o hash da entrada não confere', (r) => { firstEntry(r).appliedAt = '2000-01-01T00:00:00.000Z'; }],
    ['entrada removida', 'não continua a entrada anterior', (r) => { r.splice(r.indexOf(entriesOf(r)[1]!), 1); }],
    ['entrada inserida', 'não continua a entrada anterior', (r) => { r.splice(r.indexOf(entriesOf(r)[1]!), 0, { ...firstEntry(r) }); }],
    ['entradas trocadas', 'versão fora de sequência', (r) => { const i = r.indexOf(firstEntry(r)); [r[i], r[i + 1]] = [r[i + 1]!, r[i]!]; }],
    ['texto de fonte alterado', 'o texto não tem o hash declarado', (r) => { firstContent(r).text += '.'; }],
    ['contagem de entradas do end', 'o número de entradas não confere', (r) => { r.at(-1)!.entries += 1; }],
    ['contagem de conteúdos do end', 'o número de conteúdos não confere', (r) => { r.at(-1)!.contents += 1; }],
    ['cabeça do end', 'a cabeça declarada não confere', (r) => { r.at(-1)!.headHash = 'a'.repeat(64); }],
    ['projeto do cabeçalho', 'entrada de outro projeto', (r) => { r[0]!.projectId = 'outro'; }],
  ];
  it('o ponto de partida sem adulteração não tem falhas', () => {
    expect(verifyBytes(toBytes(unsigned()))).toMatchObject({ code: 2, failures: [] });
  });
  it.each(cases)('%s: 1, pelo motivo certo', (_name, reason, mutate) => {
    const r = verifyBytes(tamper(mutate));
    expect(r.code).toBe(1);
    expect(r.failures.join('\n')).toContain(reason);
  });

  // Mesmo com a cadeia toda refeita e assinada de novo, o que é incoerente continua a falhar.
  it('entrada de outro projeto ou de outro schema, com cadeia refeita: 1', () => {
    expect(forged((r) => { firstEntry(r).projectId = 'outro'; }).code).toBe(1);
    expect(forged((r) => { firstEntry(r).schemaRef = { key: 'x', version: 1 }; }).code).toBe(1);
  });
  it('quem recalcula e assina passa a cadeia: só o ponto guardado o apanha (limite declarado)', () => {
    const b = forge(s.bytes, (r) => { firstEntry(r).appliedAt = '2000-01-01T00:00:00.000Z'; }, s.key);
    expect(verifyBytes(b, { expectedKeyId: s.keyId }).code).toBe(2);
    expect(s.check(b).code).toBe(1);
  });
});

describe('E3: cada citação contra o texto incluído', () => {
  const evidence = (r: Rec[], entry = 0): Rec => evidenceEntries(r)[entry]!.appliedOperations.find((o: Rec) => o.evidence?.length).evidence[0];
  it('citação, offsets ou tamanho errados, com a cadeia refeita: 1', () => {
    expect(forged((r) => { evidence(r).quote = 'ferve a 999 °C'; }).code).toBe(1);
    expect(forged((r) => { evidence(r).start += 1; evidence(r).end += 1; }).code).toBe(1);
    expect(forged((r) => { evidence(r).end = 9999; }).code).toBe(1);
    expect(forged((r) => { const e = evidence(r); e.quote = e.quote.slice(0, 4); e.end = e.start + 4; }).code).toBe(1);
  });
  it('a segunda evidência e as entradas seguintes também são conferidas', () => {
    expect(forged((r) => { evidenceEntries(r)[0]!.appliedOperations[0].evidence[1].quote = 'outra coisa'; }).code).toBe(1);
    expect(forged((r) => { evidence(r, 1).quote = 'outra coisa'; }).code).toBe(1);
  });
  it('offsets contam code points: depois de um emoji continuam certos', () => {
    const ev = evidenceEntries(records(s.bytes))[0]!.appliedOperations[0].evidence[1];
    expect(ev.quote).toBe('😀 Café');
    expect(s.check(s.bytes).code).toBe(0);
  });
  it('fonte citada que não vem no ficheiro: 1', () => {
    expect(forged((r) => { r.splice(r.indexOf(firstContent(r)), 1); }).code).toBe(1);
  });
  it('evidência localizada ou de tipo desconhecido: nunca ok (2); `kind: "text"` explícito: 1', () => {
    const add = (kind: string, hashFrom: 'present' | 'absent') => forged((r) => {
      const hash = hashFrom === 'present' ? firstContent(r).hash : 'b'.repeat(64);
      evidence(r).kind = kind;
      Object.assign(evidence(r), { locator: { line: 1 }, contentHash: evidence(r).contentHash ?? hash });
      if (hashFrom === 'absent') evidence(r).contentHash = hash;
    });
    const r = add('lines', 'present');
    expect(r).toMatchObject({ code: 2, failures: [] });
    expect(r.facts.unverifiable).toBe(1);
    expect(add('lines', 'absent').code).toBe(1);
    expect(add('text', 'present').code).toBe(1);
  });
});

describe('E4 + C1: corte e pontos antigos', () => {
  const cut = (n: number) => forge(s.bytes, (r) => {
    for (const e of entriesOf(r).slice(n)) r.splice(r.indexOf(e), 1);
    const used = new Set(JSON.stringify(entriesOf(r)).match(/[0-9a-f]{64}/g));
    for (const c of r.filter((x) => x.t === 'content' && !used.has(x.hash))) r.splice(r.indexOf(c), 1);
  }, s.key);
  const at = (n: number) => ({ version: n, hash: s.input.entries[n - 1]!.entryHash });

  it('cortado e refeito: sem ponto externo passa (2); com a cabeça guardada falha (1)', () => {
    const b = cut(3);
    expect(verifyBytes(b, { expectedKeyId: s.keyId }).code).toBe(2);
    expect(s.check(b).code).toBe(1);
  });
  it('C1: ponto antigo não confirma o resto: 2 e «confirmado até N de M»', () => {
    const r = verifyBytes(s.bytes, { expectedKeyId: s.keyId, heads: [at(3)] });
    expect(r.code).toBe(2);
    expect(r.gaps).toContain(`confirmado até 3 de ${s.input.entries.length}`);
  });
  it('mesma versão com outro hash: 1; vários pontos: todos têm de bater e conta o maior', () => {
    const bad = { version: 3, hash: 'c'.repeat(64) };
    expect(verifyBytes(s.bytes, { expectedKeyId: s.keyId, heads: [bad] }).code).toBe(1);
    expect(verifyBytes(s.bytes, { expectedKeyId: s.keyId, heads: [...s.trust.heads, bad] }).code).toBe(1);
    expect(verifyBytes(s.bytes, { expectedKeyId: s.keyId, heads: [at(2), ...s.trust.heads, at(3)] }).code).toBe(0);
  });
});

describe('C2: a linha de assinatura', () => {
  const sig = (mutate: (l: Rec) => void) => {
    const r = records(s.bytes); // aqui é a própria assinatura que se altera
    mutate(r.at(-1)!);
    return s.check(toBytes(r));
  };
  /** Muda só os bits de enchimento: os mesmos bytes, outro texto. */
  const padding = (b64: string): string => {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const i = b64.indexOf('=') - 1;
    const other = b64.slice(0, i) + abc[abc.indexOf(b64[i]!) ^ 1] + b64.slice(i + 1);
    expect(Buffer.from(other, 'base64').equals(Buffer.from(b64, 'base64'))).toBe(true);
    return other;
  };
  it('keyId trocado pelo da chave esperada: 1', () => {
    const attacker = newKey();
    const r = records(signed(toBytes(records(s.bytes).slice(0, -1)), attacker.key));
    r.at(-1)!.keyId = s.keyId;
    expect(s.check(toBytes(r)).code).toBe(1);
    expect(verifyBytes(toBytes(r)).code).toBe(1);
  });
  it('base64 não canónico, na chave ou na assinatura: 1', () => {
    expect(sig((l) => { l.publicKey = padding(l.publicKey); }).code).toBe(1);
    expect(sig((l) => { l.signature = padding(l.signature); }).code).toBe(1);
  });
  it('algoritmo, campo a mais, chave de outro tipo ou bytes depois: 1', () => {
    expect(sig((l) => { l.alg = 'none'; }).code).toBe(1);
    expect(sig((l) => { l.extra = 1; }).code).toBe(1);
    expect(sig((l) => { l.publicKey = createPublicKey(newKey().key).export({ type: 'spki', format: 'der' }).toString('base64'); }).code).toBe(1);
    expect(s.check(Buffer.concat([s.bytes, Buffer.from('{}\n')])).code).toBe(1);
  });
  it('assinado por outra chave que não a esperada: 1; assinatura sem o domínio: 1', async () => {
    const other = newKey();
    expect(s.check((await exportProject(s.input, other.key)).bytes).code).toBe(1);
    expect(verifyBytes(s.bytes, { expectedKeyId: keyIdOf(createPublicKey(other.key)) }).code).toBe(1);
  });
});

describe('C3, C4, C5', () => {
  it('C3: cadeia inteira refeita a partir de outro valor inicial: 1', () => {
    const b = forge(s.bytes, () => {}, s.key, 'f'.repeat(64));
    expect(verifyBytes(b, { expectedKeyId: s.keyId }).code).toBe(1);
  });
  it('C4: conteúdo com hash certo que o log não refere: 1', async () => {
    const { sha256Hex } = await import('@sift/core');
    const r = forged((x) => { x.push({ t: 'content', hash: sha256Hex('intruso'), text: 'intruso' }); });
    expect(r.code).toBe(1);
    expect(r.failures.join()).toContain('não refere');
  });
  const unknownOp = (r: Rec[]) => { entriesOf(r).at(-1)!.appliedOperations.push({ op: 'set_schema', version: 2 }); };
  it('C5: operação de tipo desconhecido, bem encadeada: 3, nunca 0', () => {
    const b = forge(s.bytes, unknownOp, s.key);
    const r = verifyBytes(b, { expectedKeyId: s.keyId, heads: [{ version: s.input.entries.length, hash: entriesOf(records(b)).at(-1)!.entryHash }] });
    expect(r).toMatchObject({ code: 3, failures: [], gaps: [] });
  });
  it('C5: um conteúdo que só a operação desconhecida poderia referir não vira falha', async () => {
    const { sha256Hex } = await import('@sift/core');
    const r = forged((x) => { unknownOp(x); x.push({ t: 'content', hash: sha256Hex('da op nova'), text: 'da op nova' }); });
    expect(r.code).toBe(3);
  });

  describe('com várias falhas: 1, depois 3, depois 2', () => {
    it('1 ganha a 3 e a 2', () => {
      const r = verifyBytes(forge(s.bytes, (x) => { unknownOp(x); evidenceEntries(x)[0]!.appliedOperations[0].evidence[0].quote = 'nada disto'; }));
      expect(r.code).toBe(1);
      expect(r.unknown.length).toBeGreaterThan(0);
      expect(r.gaps.length).toBeGreaterThan(0);
    });
    it('3 ganha a 2', () => {
      const r = verifyBytes(forge(s.bytes, unknownOp));
      expect(r.code).toBe(3);
      expect(r.gaps.length).toBeGreaterThan(0);
    });
    it('exceção de E6: formato ou versão desconhecidos dão 3 sem ler o resto, mesmo que esteja partido', () => {
      const v2 = Buffer.from(s.bytes.toString('utf8').replace('"formatVersion":1', '"formatVersion":2') + 'lixo');
      expect(s.check(v2)).toMatchObject({ code: 3, failures: [] });
    });
  });
});

describe('E6 e leitura estrita', () => {
  const text = () => toBytes(unsigned()).toString('utf8'); // sem assinatura, para ela não mascarar a regra
  const check = (t: string | Buffer) => s.check(Buffer.from(t));
  it('versão 2, outro formato, ou não é um export: 3', () => {
    expect(check(text().replace('"formatVersion":1', '"formatVersion":2')).code).toBe(3);
    expect(check(text().replace('sift-export', 'outro-export')).code).toBe(3);
    expect(check('isto não é nada\n').code).toBe(3);
    expect(check('').code).toBe(3);
  });
  it('registo ou campo desconhecido: 1', () => {
    expect(check(tamper((r) => { r.splice(-2, 0, { t: 'nota', x: 1 }); })).code).toBe(1);
    expect(forged((r) => { firstEntry(r).extra = 1; }).code).toBe(1);
    expect(forged((r) => { firstEntry(r).appliedOperations[0].extra = 1; }).code).toBe(1);
    expect(forged((r) => { evidenceEntries(r)[0]!.appliedOperations[0].evidence[0].extra = 1; }).code).toBe(1);
    expect(check(tamper((r) => { r[0]!.exportedAt = 'hoje'; })).code).toBe(1);
  });
  it('CRLF, BOM, chave repetida, reformatação, sem fim de linha, UTF-8 inválido: 1', () => {
    expect(check(text().replace(/\n/g, '\r\n')).code).toBe(1);
    expect(check('\uFEFF' + text()).code).toBe(1);
    expect(check(text().replace('"t":"end"', '"t":"end","t":"end"')).code).toBe(1);
    expect(check(text().replace('"t":"end"', '"t": "end"')).code).toBe(1);
    expect(check(text().slice(0, -1)).code).toBe(1);
    const bad = Buffer.from(s.bytes);
    bad[bad.indexOf('notas')] = 0xff;
    expect(s.check(bad).code).toBe(1);
  });
  it('surrogate solto é recusado, mesmo com o hash certo; e o exportador não o produz', async () => {
    const { sha256Hex } = await import('@sift/core');
    const lone = 'abc \ud800 def';
    const r = forged((x) => {
      const c = firstContent(x);
      const old = c.hash;
      c.text = lone;
      c.hash = sha256Hex(lone);
      for (const e of entriesOf(x)) {
        for (const o of e.appliedOperations) {
          if (o.contentHash === old) o.contentHash = c.hash;
          o.evidence = o.evidence.filter((v: Rec) => v.contentHash !== old);
        }
      }
    });
    expect(r.code).toBe(1);
    const entries = s.input.entries;
    await expect(exportProject({ ...s.input, entries, contents: { get: async () => lone } })).rejects.toThrow();
  });
  it('um byte inválido no lugar de um U+FFFD legítimo não passa (decodificação estrita)', async () => {
    const text = 'antes \uFFFD depois do carácter de substituição';
    const l = newLedger();
    const hash = l.contents.add(text);
    await l.submitHuman(draftOf(l, {
      origin: human(),
      ops: [{ op: 'create_item', itemId: 's1' as ItemId, type: 'doc', status: 'live', contentHash: hash, attributes: { label: 'f', originType: 'human' }, evidence: [] }],
    }));
    const k = newKey();
    const { bytes } = await exportProject({
      projectId: l.deps.projectId, schema: { key: l.deps.schema.key, version: l.deps.schema.version },
      entries: l.log, contents: l.contents,
    }, k.key);
    const at = bytes.indexOf(Buffer.from('\uFFFD'));
    const bad = Buffer.concat([bytes.subarray(0, at), Buffer.from([0xff]), bytes.subarray(at + 3)]);
    expect(verifyBytes(bytes, { expectedKeyId: k.keyId }).code).toBe(2);
    expect(verifyBytes(bad, { expectedKeyId: k.keyId })).toMatchObject({ code: 1, failures: ['UTF-8 inválido'] });
  });
  it('o exportador nunca entrega o que o verificador recusaria, nem conteúdo trocado', async () => {
    await expect(exportProject({ ...s.input, projectId: 'outro' })).rejects.toThrow('não passaria a verificação');
    await expect(exportProject({ ...s.input, contents: { get: async () => 'outro texto' } })).rejects.toThrow('em falta ou alterado');
  });
  it('o exportador recusa log partido, incompleto ou conteúdo em falta', async () => {
    await expect(exportProject({ ...s.input, entries: s.input.entries.slice(1) })).rejects.toThrow('íntegro');
    await expect(exportProject({ ...s.input, contents: { get: async () => undefined } })).rejects.toThrow('em falta');
  });
  it('cada byte alterado num ficheiro assinado dá 1 ou 3, nunca 0 nem 2', () => {
    const passed: number[] = [];
    for (let i = 0; i < s.bytes.length; i++) {
      for (const bit of [0x01, 0x20]) {
        const b = Buffer.from(s.bytes);
        b[i] = b[i]! ^ bit;
        const code = s.check(b).code;
        if (code !== 1 && code !== 3) passed.push(i);
      }
    }
    expect(passed).toEqual([]);
  }, 120_000);
});
