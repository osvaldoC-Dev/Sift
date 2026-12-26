#!/usr/bin/env node
/**
 * Verificador de um ficheiro `sift-export` versão 1. Um só ficheiro, só módulos do Node: pode ser lido de ponta a
 * ponta. Obtém-no do repositório público do Sift, NÃO de quem te enviou o ficheiro a verificar.
 *
 *   node verificar.mjs projeto.siftlog [--chave <keyId|publica.pem>] [--cabeca N:hash]... [--anterior velho.siftlog]...
 *
 * Saída (com várias falhas ganha a primeira desta lista):
 *   1  falhou: adulteração, citação errada, assinatura inválida, ponto que não bate
 *   3  não compreendido: formato, versão ou tipo de operação desconhecido
 *   2  coerente, mas incompleto: falta chave, assinatura ou ponto externo, ponto antigo, evidência não verificável
 *   0  verificado: integridade e citações, chave esperada E o ponto confirmado é a cabeça
 *   4  não foi possível verificar (argumentos errados, ficheiro ilegível)
 * Nunca imprime texto das fontes nem outro conteúdo do ficheiro além de números de linha, versões e hashes.
 */
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FORMAT = 'sift-export';
export const FORMAT_VERSION = 1;
export const SIGN_DOMAIN = 'sift-export-v1\n';
export const GENESIS_HASH = '0'.repeat(64);
export const MAX_FILE_BYTES = 200_000_000;
const MIN_QUOTE = 5;
const MAX_QUOTE = 2000;

const HASH = /^[0-9a-f]{64}$/;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** O mesmo JSON canónico do core (chaves ordenadas, sem espaços). Um teste diferencial obriga-os a concordar. */
export function canonicalize(value) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('número não finito');
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return '[' + value.map((v) => canonicalize(v)).join(',') + ']';
      const parts = [];
      for (const key of Object.keys(value).sort()) {
        if (value[key] === undefined) continue;
        parts.push(JSON.stringify(key) + ':' + canonicalize(value[key]));
      }
      return '{' + parts.join(',') + '}';
    }
    default:
      throw new TypeError('tipo não suportado');
  }
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string';
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isHash = (v) => isText(v) && HASH.test(v);

/** `required` todos presentes; nada além de `required` + `optional`. */
function hasShape(v, required, optional = []) {
  return (
    isObject(v) &&
    required.every((k) => Object.hasOwn(v, k)) &&
    Object.keys(v).every((k) => required.includes(k) || optional.includes(k))
  );
}

function wellFormed(v) {
  if (isText(v)) return v.isWellFormed();
  if (Array.isArray(v)) return v.every(wellFormed);
  if (isObject(v)) return Object.entries(v).every(([k, x]) => k.isWellFormed() && wellFormed(x));
  return true;
}

/** Uma linha só vale se for byte a byte o canónico do que se lê (apanha chaves repetidas e reformatação). */
function parseLine(line) {
  try {
    const value = JSON.parse(line);
    return isObject(value) && wellFormed(value) && canonicalize(value) === line ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Base64 canónico: descodificar e voltar a codificar dá o mesmo texto. */
function fromBase64(text) {
  if (!isText(text)) return undefined;
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : undefined;
}

export const keyIdOf = (publicKey) => sha256(publicKey.export({ type: 'spki', format: 'der' }));

const ENTRY_FIELDS = [
  'projectId', 'version', 'changeId', 'origin', 'appliedOperations', 'schemaRef', 'appliedBy', 'appliedAt',
  'baseVersion', 'decision', 'appliedBasisKind', 'prevHash', 'entryHash',
];
/** Conjunto FECHADO de operações da versão 1: [obrigatórios, opcionais]. */
const OPERATIONS = new Map([
  ['create_item', [['op', 'itemId', 'type', 'status', 'attributes', 'evidence'], ['content', 'contentHash', 'justification']]],
  ['update_item', [['op', 'itemId', 'before', 'patch', 'evidence'], ['justification']]],
  ['create_relation', [['op', 'relationId', 'type', 'from', 'to', 'attributes', 'evidence'], ['justification']]],
  ['retire', [['op', 'target', 'retired', 'reason', 'evidence'], ['justification']]],
]);
const ITEM_FIELDS = ['status', 'content', 'contentHash', 'attributes'];

/**
 * Verifica bytes. Devolve `{ code, failures, unknown, gaps, facts }`; não lê ficheiros nem escreve nada.
 * `expectedKeyId`: chave em que o destinatário confia. `heads`: pontos `{ version, hash }` guardados por ele.
 */
export function verifyBytes(bytes, { expectedKeyId, heads = [] } = {}) {
  const failures = [];
  const unknown = [];
  const gaps = [];
  const facts = { entries: 0, citations: 0, unverifiable: 0, verdicts: {}, signed: false, headHash: GENESIS_HASH };
  const done = () => ({
    code: failures.length ? 1 : unknown.length ? 3 : gaps.length ? 2 : 0,
    failures, unknown, gaps, facts,
  });
  const fail = (line, reason) => failures.push(`linha ${line}: ${reason}`);

  // E6: antes de tudo, saber se é um formato que conhecemos. Se não for, não se lê mais nada.
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const firstEnd = bytes.indexOf(0x0a);
  let header;
  try {
    header = JSON.parse(bytes.subarray(bom ? 3 : 0, firstEnd < 0 ? bytes.length : firstEnd).toString('utf8'));
  } catch {
    header = undefined;
  }
  if (!isObject(header) || header.format !== FORMAT || header.formatVersion !== FORMAT_VERSION) {
    unknown.push('formato ou versão desconhecidos');
    return done();
  }
  if (bom) fail(1, 'o ficheiro começa com BOM');

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    failures.push('UTF-8 inválido');
    return done();
  }
  if (!text.endsWith('\n')) {
    failures.push('o ficheiro não termina em fim de linha (cortado?)');
    return done();
  }
  const lines = (bom ? text.slice(1) : text).slice(0, -1).split('\n');
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    const record = parseLine(lines[i]);
    if (record === undefined) {
      fail(i + 1, 'não é JSON canónico');
      return done();
    }
    records.push(record);
  }

  const head = records[0];
  if (
    !hasShape(head, ['format', 'formatVersion', 'projectId', 'schema']) || !isText(head.projectId) ||
    !hasShape(head.schema, ['key', 'version']) || !isText(head.schema.key) || !isCount(head.schema.version)
  ) {
    fail(1, 'cabeçalho mal formado');
    return done();
  }

  // Ordem fixa: cabeçalho, conteúdos, entradas, end, e no máximo uma assinatura.
  let i = 1;
  const contents = new Map();
  let previousHash = '';
  for (; records[i]?.t === 'content'; i++) {
    const c = records[i];
    if (!hasShape(c, ['t', 'hash', 'text']) || !isHash(c.hash) || !isText(c.text)) {
      fail(i + 1, 'conteúdo mal formado');
      continue;
    }
    if (c.hash <= previousHash) fail(i + 1, 'conteúdo repetido ou fora de ordem');
    previousHash = c.hash;
    if (sha256(c.text) !== c.hash) fail(i + 1, 'o texto não tem o hash declarado');
    contents.set(c.hash, c.text);
  }

  const referenced = new Set();
  let unknownOps = 0;
  let previous = GENESIS_HASH; // C3: a versão 1 continua exatamente o valor inicial do core.
  const hashByVersion = new Map();
  const refer = (hash, line) => {
    if (!isHash(hash)) return fail(line, 'hash de conteúdo mal formado');
    referenced.add(hash);
    if (!contents.has(hash)) fail(line, `falta no ficheiro o conteúdo ${hash}`);
  };

  const checkEvidence = (ref, line) => {
    if (!isObject(ref)) return fail(line, 'evidência mal formada');
    refer(ref.contentHash, line);
    const verdict = isText(ref.supportVerdict) ? ref.supportVerdict : 'unchecked';
    if (ref.kind !== undefined) {
      // 'text' escrito explicitamente não é uma forma canónica: o core recusa-o.
      if (!isText(ref.kind) || ref.kind === 'text') return fail(line, 'evidência mal formada');
      facts.unverifiable++;
      return undefined;
    }
    if (
      !hasShape(ref, ['contentHash', 'start', 'end', 'quote'], ['supportVerdict']) ||
      !isCount(ref.start) || !isCount(ref.end) || !isText(ref.quote)
    ) return fail(line, 'evidência mal formada');
    const length = Array.from(ref.quote).length;
    if (length < MIN_QUOTE || length > MAX_QUOTE) return fail(line, 'citação fora dos limites de tamanho');
    const body = contents.get(ref.contentHash);
    if (body === undefined) return undefined; // já registado por `refer`
    const points = Array.from(body); // offsets em code points, não em unidades UTF-16
    if (ref.start >= ref.end || ref.end > points.length) return fail(line, 'citação fora do texto da fonte');
    if (points.slice(ref.start, ref.end).join('') !== ref.quote) return fail(line, 'a citação não está no texto da fonte');
    facts.citations++;
    facts.verdicts[verdict] = (facts.verdicts[verdict] ?? 0) + 1;
    return undefined;
  };

  const checkOperation = (op, line) => {
    if (!isObject(op)) return fail(line, 'operação mal formada');
    const shape = OPERATIONS.get(op.op);
    if (shape === undefined) {
      unknownOps++; // C5: nunca dá 0. O que se conseguir ler da evidência continua a ser conferido.
      if (Array.isArray(op.evidence)) for (const ref of op.evidence) checkEvidence(ref, line);
      return undefined;
    }
    if (!hasShape(op, shape[0], shape[1]) || !Array.isArray(op.evidence)) return fail(line, 'operação mal formada');
    if (op.op === 'create_item' && op.contentHash !== undefined) refer(op.contentHash, line);
    if (op.op === 'update_item') {
      for (const side of [op.before, op.patch]) {
        if (!hasShape(side, [], ITEM_FIELDS)) return fail(line, 'operação mal formada');
        if (side.contentHash !== undefined) refer(side.contentHash, line);
      }
    }
    for (const ref of op.evidence) checkEvidence(ref, line);
    return undefined;
  };

  for (; records[i]?.t === undefined && records[i] !== undefined; i++) {
    const line = i + 1;
    const e = records[i];
    if (!hasShape(e, ENTRY_FIELDS) || !Array.isArray(e.appliedOperations) || !isHash(e.entryHash) || !isHash(e.prevHash)) {
      fail(line, 'entrada mal formada ou registo desconhecido');
      continue;
    }
    facts.entries++;
    const { prevHash, entryHash, ...body } = e;
    if (e.version !== facts.entries) fail(line, `versão fora de sequência (esperava ${facts.entries})`);
    if (prevHash !== previous) fail(line, 'não continua a entrada anterior');
    if (sha256(prevHash + '\n' + canonicalize(body)) !== entryHash) fail(line, 'o hash da entrada não confere');
    if (e.projectId !== head.projectId) fail(line, 'entrada de outro projeto');
    if (e.schemaRef?.key !== head.schema.key || e.schemaRef?.version !== head.schema.version) fail(line, 'schema diferente');
    previous = entryHash;
    hashByVersion.set(facts.entries, entryHash);
    for (const op of e.appliedOperations) checkOperation(op, line);
  }
  facts.headHash = previous;

  const end = records[i];
  if (end?.t !== 'end' || !hasShape(end, ['t', 'contents', 'entries', 'headHash'])) {
    fail(i + 1, 'falta o registo final, ou há um registo desconhecido');
    return done();
  }
  if (end.contents !== contents.size) fail(i + 1, 'o número de conteúdos não confere');
  if (end.entries !== facts.entries) fail(i + 1, 'o número de entradas não confere');
  if (end.headHash !== previous) fail(i + 1, 'a cabeça declarada não confere');
  i++;

  if (unknownOps > 0) unknown.push(`${unknownOps} operação(ões) de tipo desconhecido`);
  else {
    // C4: só os conteúdos que o log refere. (Com operações que não se compreendem não se sabe o que elas referem.)
    for (const hash of contents.keys()) if (!referenced.has(hash)) failures.push(`conteúdo que o log não refere: ${hash}`);
  }

  // Assinatura (C2: a própria linha não está assinada, por isso é toda conferida aqui).
  const sig = records[i];
  if (sig !== undefined) {
    const line = i + 1;
    const publicDer = fromBase64(sig.publicKey);
    const signature = fromBase64(sig.signature);
    let publicKey;
    try {
      publicKey = publicDer && createPublicKey({ key: publicDer, format: 'der', type: 'spki' });
    } catch {
      publicKey = undefined;
    }
    if (
      !hasShape(sig, ['t', 'alg', 'keyId', 'publicKey', 'signature']) || sig.t !== 'sig' || sig.alg !== 'ed25519' ||
      publicKey?.asymmetricKeyType !== 'ed25519' || signature?.length !== 64 ||
      !publicKey.export({ type: 'spki', format: 'der' }).equals(publicDer)
    ) fail(line, 'linha de assinatura mal formada, ou registo desconhecido');
    else {
      if (keyIdOf(publicKey) !== sig.keyId) fail(line, 'keyId não corresponde à chave pública');
      const signed = Buffer.from(SIGN_DOMAIN + lines.slice(0, i).join('\n') + '\n', 'utf8');
      if (!verifySignature(null, signed, publicKey, signature)) fail(line, 'assinatura inválida');
      else {
        facts.signed = true;
        facts.keyId = keyIdOf(publicKey);
      }
    }
    if (records.length > i + 1) fail(i + 2, 'há dados depois da assinatura');
  }

  if (!facts.signed) gaps.push('sem assinatura');
  else if (expectedKeyId === undefined) gaps.push('a assinatura é válida, mas não indicaste em que chave confias (--chave)');
  if (expectedKeyId !== undefined && facts.signed && facts.keyId !== expectedKeyId) {
    failures.push('assinado por outra chave, não pela que indicaste');
  }

  // E4 + C1: um ponto antigo só confirma até ele.
  let confirmed = 0;
  for (const point of heads) {
    if (point.version > facts.entries) failures.push(`cortado: esperava a versão ${point.version}, o ficheiro acaba na ${facts.entries}`);
    else if (hashByVersion.get(point.version) !== point.hash) failures.push(`a versão ${point.version} não é a que guardaste`);
    else confirmed = Math.max(confirmed, point.version);
  }
  facts.confirmed = confirmed;
  if (heads.length === 0) gaps.push('sem ponto externo (--cabeca ou --anterior): o corte das últimas entradas não se deteta');
  else if (confirmed < facts.entries) gaps.push(`confirmado até ${confirmed} de ${facts.entries}`);
  if (facts.unverifiable > 0) gaps.push(`${facts.unverifiable} evidência(s) de um tipo que este verificador não sabe conferir`);
  return done();
}

/** `N:hash` com N >= 1. */
export function parseHead(text) {
  const m = /^([1-9]\d{0,9}):([0-9a-f]{64})$/.exec(text);
  return m ? { version: Number(m[1]), hash: m[2] } : undefined;
}

class Usage extends Error {}

function read(path) {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) throw new Usage(`ficheiro demasiado grande: ${path}`);
    return readFileSync(path);
  } catch (e) {
    if (e instanceof Usage) throw e;
    throw new Usage(`não consigo ler ${path}`);
  }
}

function keyIdFrom(value) {
  if (HASH.test(value)) return value;
  const pem = read(value).toString('utf8');
  if (!pem.includes('BEGIN PUBLIC KEY')) throw new Usage('--chave: esperava um keyId ou um PEM de chave PÚBLICA');
  try {
    return keyIdOf(createPublicKey(pem));
  } catch {
    throw new Usage('--chave: chave pública inválida');
  }
}

/** Linha de comandos. Devolve o código de saída; escreve por `out`. */
export function run(argv, out = console.log) {
  try {
    const files = [];
    const heads = [];
    const previous = [];
    let expectedKeyId;
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (!arg.startsWith('--')) {
        files.push(arg);
        continue;
      }
      const value = argv[++i];
      if (value === undefined) throw new Usage(`${arg} pede um valor`);
      if (arg === '--chave') {
        if (expectedKeyId !== undefined) throw new Usage('--chave só uma vez');
        expectedKeyId = keyIdFrom(value);
      } else if (arg === '--cabeca') {
        const point = parseHead(value);
        if (!point) throw new Usage('--cabeca: o formato é N:hash');
        heads.push(point);
      } else if (arg === '--anterior') previous.push(value);
      else throw new Usage(`opção desconhecida: ${arg}`);
    }
    if (files.length !== 1) throw new Usage('uso: node verificar.mjs ficheiro.siftlog [--chave ...] [--cabeca N:hash] [--anterior velho]');

    const bytes = read(files[0]);
    const earlier = [];
    const projectOf = (b) => {
      try {
        return JSON.parse(b.subarray(0, b.indexOf(0x0a)).toString('utf8')).projectId;
      } catch {
        return undefined;
      }
    };
    for (const path of previous) {
      // O ficheiro antigo é verificado primeiro; o ponto que ele dá é a sua cabeça.
      const old = read(path);
      const r = verifyBytes(old);
      if (r.code === 1) earlier.push({ code: 1, text: `--anterior ${path}: o próprio ficheiro antigo falha` });
      else if (r.code === 3) earlier.push({ code: 3, text: `--anterior ${path}: não o compreendo` });
      else if (projectOf(old) !== projectOf(bytes)) earlier.push({ code: 1, text: `--anterior ${path}: é de outro projeto` });
      else if (r.facts.entries === 0) earlier.push({ code: 2, text: `--anterior ${path}: está vazio, não confirma nada` });
      else heads.push({ version: r.facts.entries, hash: r.facts.headHash });
    }

    const result = verifyBytes(bytes, { expectedKeyId, heads });
    for (const x of earlier) (x.code === 1 ? result.failures : x.code === 3 ? result.unknown : result.gaps).push(x.text);
    const code = result.failures.length ? 1 : result.unknown.length ? 3 : result.gaps.length ? 2 : 0;
    report(result, code, out);
    return code;
  } catch (e) {
    if (e instanceof Usage) {
      out(e.message);
      return 4;
    }
    out('FALHOU: o ficheiro não pôde ser processado');
    return 1;
  }
}

function report({ failures, unknown, gaps, facts }, code, out) {
  out({ 0: 'VERIFICADO', 1: 'FALHOU', 2: 'INCOMPLETO', 3: 'NÃO COMPREENDIDO' }[code]);
  for (const f of failures.slice(0, 20)) out(`  falha: ${f}`);
  if (failures.length > 20) out(`  ... e mais ${failures.length - 20}`);
  for (const u of unknown) out(`  desconhecido: ${u}`);
  for (const g of gaps) out(`  falta: ${g}`);
  if (code === 1 || code === 3) return;
  out('\nProvado:');
  out(`  cadeia coerente: ${facts.entries} entradas, cabeça ${facts.entries}:${facts.headHash}`);
  out(`  ${facts.citations} citações existem, palavra por palavra, nos textos de fonte incluídos`);
  if (facts.signed) out(`  assinado pela chave ${facts.keyId}${gaps.some((g) => g.includes('--chave')) ? ' (chave NÃO confirmada)' : ''}`);
  if (facts.confirmed > 0) out(`  confirmado até ${facts.confirmed} de ${facts.entries}`);
  out('\nNÃO provado:');
  out('  que as afirmações sejam verdadeiras ou que as citações as sustentem');
  const verdicts = Object.entries(facts.verdicts).map(([k, n]) => `${['full', 'partial', 'none', 'unchecked'].includes(k) ? k : 'outro'}=${n}`);
  if (verdicts.length) out(`  (opinião do modelo sobre o suporte, não conferida: ${verdicts.join(', ')})`);
  out('  que as fontes sejam autênticas ou completas; quem decidiu; quando aconteceu');
  out('  o que foi rejeitado ou ficou de fora; que o Sift aplicou as suas regras');
}

const isMain = () => {
  if (!process.argv[1]) return false;
  try {
    const a = realpathSync(process.argv[1]);
    const b = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
};
if (isMain()) process.exitCode = run(process.argv.slice(2));
