import { InMemoryContents, agent, createItem, createRelation, evidenceFor, human, retire } from '@sift/core/testing';
import { verifyChain, type ChangeDraft, type ChangeId, type ProjectId } from '@sift/core';
import { ResponseSchemas, StateView } from '@sift/contract';
import { researchV1 } from '@sift/schemas';
import { describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../src';
import { withLatency } from './latency-store';
import { PROJECT, TEXT, capture, claim, claim2, decision, ext, extract, harness, proposalsOf, question, ver, type Harness } from './helpers';

/**
 * Rodada 6 (contrato 0.6.0): arquivar e corrigir um item aceite. Tudo passa pela API; o armazém só serve para FORJAR
 * situações que a extração não produz (uma relação aceite entre dois itens) e para LER o que foi gravado no núcleo.
 * Cada teste falha se a regra que nomeia for violada (mutações no relatório).
 */
const P = `/projects/${PROJECT}`;
type Item = { id: string; type: string; text: string; sourceIds: string[]; evidence: unknown[]; canArchive?: { ok: boolean; code?: string }; canCorrect?: { ok: boolean; code?: string } };
type State = { items: Item[]; relations: { id: string; kind: string; from: string; to: string }[]; retired: { item: Item; reason: string; supersededBy?: string }[]; canUndo: boolean; headHash: string | null };
const body = (r: { body: unknown }) => r.body as Record<string, any>;

const state = async (h: Harness): Promise<State> => (await h.call('GET', `${P}/state`)).body as State;
const archive = (h: Harness, id: string, b: unknown = {}) => h.call('POST', `${P}/items/${id}/archive`, b);
const correct = (h: Harness, id: string, text: string, b?: Record<string, unknown>) => h.call('POST', `${P}/items/${id}/correction`, { text, ...b });
const undo = (h: Harness) => h.call('POST', `${P}/undo`, {});
const counts = async (h: Harness) => {
  const ps = (await h.store.project(PROJECT))!;
  return { core: (await ps.entries()).length, audit: (await ps.audit()).length, version: (await ps.state()).version as number, items: (await ps.state()).items.size };
};

async function setup(wrap?: (s: any) => any, extra: { question?: boolean } = {}) {
  const items = [claim, claim2, ...(extra.question ? [question, decision] : [])];
  const h = harness([ext(items), ...items.map(() => ver('full'))], {}, wrap);
  const sid = await capture(h);
  const props = body(await extract(h, sid)).proposals as { id: string; text: string }[];
  const accept = async (text: string) => {
    const r = await h.call('POST', `${P}/proposals/${props.find((p) => p.text === text)!.id}/decision`, { kind: 'accept' });
    if (r.status !== 200) throw new Error(`aceitar falhou: ${JSON.stringify(r.body)}`);
  };
  await accept('Alpha is true.');
  await accept('Beta is also true.');
  if (extra.question) { await accept('Is Gamma ready?'); await accept('Ship Alpha first.'); }
  const st = await state(h);
  const idOf = (text: string) => st.items.find((i) => i.text === text)!.id;
  const alpha = idOf('Alpha is true.');
  const beta = idOf('Beta is also true.');
  const ps = (await h.store.project(PROJECT))!;
  // relação ACEITE entre os dois itens (forjada como proposta de agente e aceite pela API)
  const contents = new InMemoryContents();
  const draft: ChangeDraft = {
    id: 'rel-change' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
    schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: agent('run-forjada'),
    rationale: 'Beta sustenta Alpha.', createdAt: '2026-11-07T12:30:00.000Z',
    operations: [createRelation({ id: 'rel-ab', type: 'supports', from: beta, to: alpha, evidence: [evidenceFor(contents, TEXT, 'Alpha is true here.')] })],
  };
  const out = await ps.proposeChange(draft);
  if (!out.ok) throw new Error(`forja falhou: ${JSON.stringify(out)}`);
  await ps.saveMeta('rel-change' as ChangeId, { runId: 'run-forjada', sourceId: sid, ref: 'rel-change', verifierFailed: false });
  const acc = await h.call('POST', `${P}/proposals/rel-change/decision`, { kind: 'accept' });
  if (acc.status !== 200) throw new Error(`aceitar a relação falhou: ${JSON.stringify(acc.body)}`);
  return { h, ps, sid, alpha, beta, idOf, props };
}

const lastEntry = async (h: Harness) => {
  const es = await (await h.store.project(PROJECT))!.entries();
  return es[es.length - 1]!;
};

describe('estado: canArchive/canCorrect sempre presentes e `retired` sempre devolvido', () => {
  it('todo item ativo traz os dois; `retired` é uma lista (vazia no início)', async () => {
    const { h } = await setup();
    const st = await state(h);
    expect(StateView.safeParse(st).success).toBe(true);
    expect(st.retired).toEqual([]);
    expect(st.items.length).toBeGreaterThan(0);
    for (const i of st.items) {
      expect(i.canArchive).toEqual({ ok: true });
      expect(i.canCorrect).toEqual({ ok: true });
    }
  });
});

describe('arquivar', () => {
  it('retira o item e as suas relações ativas NUMA entrada; a resposta cumpre o contrato', async () => {
    const { h, alpha, beta } = await setup();
    const before = await counts(h);
    const r = await archive(h, alpha);
    expect(r.status).toBe(200);
    expect(ResponseSchemas.itemChange.safeParse(r.body).success).toBe(true);
    expect(body(r)).toMatchObject({ itemId: alpha, newItemId: null, retiredRelationIds: ['rel-ab'], log: { action: 'archive_item', targetId: alpha } });
    const after = await counts(h);
    expect([after.core, after.audit, after.version]).toEqual([before.core + 1, before.audit + 1, before.version + 1]);
    const st = await state(h);
    expect(st.items.map((i) => i.id)).toEqual([beta]);
    expect(st.relations).toEqual([]); // sem arestas penduradas
    expect(st.retired).toHaveLength(1);
    expect(st.retired[0]).toMatchObject({ reason: 'archived', item: { id: alpha, text: 'Alpha is true.', canArchive: { ok: false, code: 'already_archived' }, canCorrect: { ok: false, code: 'already_archived' } } });
    expect('supersededBy' in st.retired[0]!).toBe(false);
  });

  it('o que fica gravado: UMA entrada humana com retire da relação e do item; o conteúdo do item não muda; cadeias verificam', async () => {
    const { h, ps, alpha } = await setup();
    await archive(h, alpha);
    const e = await lastEntry(h);
    expect(e.origin.kind).toBe('human');
    expect(e.appliedOperations.map((o) => o.op)).toEqual(['retire', 'retire']);
    expect(e.appliedOperations.map((o) => (o.op === 'retire' ? o.target.kind : ''))).toEqual(['relation', 'item']);
    const it = (await ps.state()).items.get(alpha as never)!;
    expect([it.retired, it.content]).toEqual([true, 'Alpha is true.']);
    expect(verifyChain(await ps.entries()).ok).toBe(true);
    expect(verifyAuditChain(await ps.audit()).ok).toBe(true);
  });

  it('corpo vazio ou ausente é aceite; campos a mais são recusados (400) e nada se escreve', async () => {
    const { h, alpha, beta } = await setup();
    const n = await counts(h);
    expect((await archive(h, alpha, { itemId: alpha })).status).toBe(400);
    expect(await counts(h)).toEqual(n);
    expect((await h.call('POST', `${P}/items/${beta}/archive`)).status).toBe(200); // sem corpo
  });

  it('erros: inexistente → 404 not_found; relação, fonte ou id de proposta → 404 (nunca «já arquivado»); já arquivado → 409 not_allowed/already_archived; nada se escreve', async () => {
    const { h, alpha, sid } = await setup();
    await archive(h, alpha);
    const n = await counts(h);
    for (const id of ['nao-existe', 'rel-ab', sid, 'rel-change']) {
      const r = await archive(h, id);
      expect([id, r.status, body(r).code]).toEqual([id, 404, 'not_found']);
      expect(ResponseSchemas.error.safeParse(r.body).success).toBe(true);
    }
    const again = await archive(h, alpha);
    expect(again.status).toBe(409);
    expect(body(again)).toMatchObject({ code: 'not_allowed', block: 'already_archived' });
    expect(await counts(h)).toEqual(n);
  });

  it('propostas pendentes que tocam o item ficam obsoletas; aceitar dá 409 stale', async () => {
    const { h, ps, alpha, beta, sid } = await setup();
    // uma segunda proposta de relação, ainda pendente, entre os mesmos itens
    const contents = new InMemoryContents();
    const out = await ps.proposeChange({
      id: 'rel2' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: agent('run-forjada'),
      rationale: 'outra', createdAt: '2026-11-07T12:31:00.000Z',
      operations: [createRelation({ id: 'rel-2', type: 'challenges', from: beta, to: alpha, attributes: { contradicts: 'Alpha' }, evidence: [evidenceFor(contents, TEXT, 'Alpha is true here.')] })],
    });
    if (!out.ok) throw new Error(`forja falhou: ${JSON.stringify(out)}`);
    await ps.saveMeta('rel2' as ChangeId, { runId: 'run-forjada', sourceId: sid, ref: 'rel2', verifierFailed: false });
    expect((await proposalsOf(h)).find((p) => p.id === 'rel2')).toMatchObject({ stale: false, canAccept: { ok: true } });
    await archive(h, alpha);
    expect((await proposalsOf(h)).find((p) => p.id === 'rel2')).toMatchObject({ stale: true, canAccept: { ok: false, code: 'stale' } });
    const r = await h.call('POST', `${P}/proposals/rel2/decision`, { kind: 'accept' });
    expect(r.status).toBe(409);
    expect(body(r).code).toBe('stale');
  });

  it('nenhuma rota de arquivar chama o fornecedor', async () => {
    const { h, alpha } = await setup();
    const calls = h.model.calls.length;
    await archive(h, alpha);
    expect(h.model.calls.length).toBe(calls);
  });
});

describe('corrigir', () => {
  it('cria item NOVO + supersedes (novo → antigo) + aposenta o antigo e as suas relações, NUMA entrada; resposta do contrato', async () => {
    const { h, ps, alpha, beta } = await setup();
    const before = await counts(h);
    const r = await correct(h, alpha, '  Alpha is false.  ');
    expect(r.status).toBe(200);
    expect(ResponseSchemas.itemChange.safeParse(r.body).success).toBe(true);
    const newId = body(r).newItemId as string;
    expect(newId).toBeTruthy();
    expect(newId).not.toBe(alpha);
    expect(body(r)).toMatchObject({ itemId: alpha, retiredRelationIds: ['rel-ab'], log: { action: 'correct_item', targetId: alpha } });
    const after = await counts(h);
    expect([after.core, after.audit, after.version]).toEqual([before.core + 1, before.audit + 1, before.version + 1]);
    expect(after.items).toBe(before.items + 1);
    const st = await state(h);
    expect(st.items.map((i) => [i.id, i.text]).sort()).toEqual([[beta, 'Beta is also true.'], [newId, 'Alpha is false.']].sort());
    expect(st.relations).toEqual([]); // a relação do antigo foi retirada, e `supersedes` não é aresta de nós ativos
    expect(st.retired).toHaveLength(1);
    expect(st.retired[0]).toMatchObject({ reason: 'superseded', supersededBy: newId, item: { id: alpha, text: 'Alpha is true.' } });
    expect((await ps.state()).items.get(alpha as never)!.content).toBe('Alpha is true.'); // NUNCA edita em silêncio
  });

  it('o que fica gravado: create_item + create_relation supersedes + retires, sem update_item; evidência copiada SEM veredito', async () => {
    const { h, ps, alpha } = await setup();
    const oldEvidence = (await ps.state()).items.get(alpha as never)!.evidence;
    expect(oldEvidence.length).toBeGreaterThan(0);
    const newId = body(await correct(h, alpha, 'Alpha is false.')).newItemId as string;
    const e = await lastEntry(h);
    expect(e.origin.kind).toBe('human');
    expect(e.appliedOperations.map((o) => o.op)).toEqual(['create_item', 'create_relation', 'retire', 'retire']);
    expect(e.appliedOperations.some((o) => o.op === 'update_item')).toBe(false);
    const [ci, cr] = e.appliedOperations as [any, any, ...unknown[]];
    expect(ci).toMatchObject({ itemId: newId, type: 'claim', status: 'active', content: 'Alpha is false.' });
    expect(cr).toMatchObject({ type: 'supersedes', from: newId, to: alpha });
    expect(ci.evidence.map((x: any) => [x.contentHash, x.start, x.end, x.quote])).toEqual(oldEvidence.map((x: any) => [x.contentHash, x.start, x.end, x.quote]));
    expect(ci.evidence.every((x: any) => !('supportVerdict' in x))).toBe(true); // `unchecked`: nunca verificado contra a fonte
    const fresh = (await ps.state()).items.get(newId as never)!;
    expect(fresh.evidence).toHaveLength(oldEvidence.length);
    expect(verifyChain(await ps.entries()).ok).toBe(true);
    expect(verifyAuditChain(await ps.audit()).ok).toBe(true);
  });

  it('a vista do item novo leva a MESMA evidência e fonte do antigo (o texto novo não é apresentado como verificado)', async () => {
    const { h, alpha } = await setup();
    const old = (await state(h)).items.find((i) => i.id === alpha)!;
    const newId = body(await correct(h, alpha, 'Alpha is false.')).newItemId as string;
    const fresh = (await state(h)).items.find((i) => i.id === newId)!;
    expect(fresh.sourceIds).toEqual(old.sourceIds);
    expect(fresh.evidence).toEqual(old.evidence);
    expect(fresh.canCorrect).toEqual({ ok: true });
  });

  it('estado inicial do item novo por tipo (criação humana): question→open, decision→adopted, claim→active', async () => {
    const { h, ps, idOf } = await setup(undefined, { question: true });
    const q = body(await correct(h, idOf('Is Gamma ready?'), 'Is Delta ready?')).newItemId as string;
    const d = body(await correct(h, idOf('Ship Alpha first.'), 'Ship Beta first.')).newItemId as string;
    const c = body(await correct(h, idOf('Beta is also true.'), 'Beta is not true.')).newItemId as string;
    const s = await ps.state();
    expect([s.items.get(q as never)!.status, s.items.get(d as never)!.status, s.items.get(c as never)!.status]).toEqual(['open', 'adopted', 'active']);
    expect([s.items.get(q as never)!.type, s.items.get(d as never)!.type, s.items.get(c as never)!.type]).toEqual(['question', 'decision', 'claim']);
  });

  it('no_change: texto igual (também depois de aparar e normalizar) → 409 not_allowed/no_change; nada se escreve', async () => {
    const { h, alpha } = await setup();
    const n = await counts(h);
    for (const t of ['Alpha is true.', '   Alpha is true.   ', 'Alpha is true.\r\n']) {
      const r = await correct(h, alpha, t);
      expect([t, r.status, body(r).code, body(r).block]).toEqual([t, 409, 'not_allowed', 'no_change']);
    }
    expect(await counts(h)).toEqual(n);
  });

  it('pedido inválido: texto vazio, só espaços, com 5001 caracteres, campos a mais (id, support) → 400; nada se escreve', async () => {
    const { h, alpha } = await setup();
    const n = await counts(h);
    for (const b of [{ text: '' }, { text: '   ' }, { text: 'a'.repeat(5001) }, { text: 'x', id: 'novo' }, { text: 'x', support: 'full' }, {}]) {
      const r = await h.call('POST', `${P}/items/${alpha}/correction`, b);
      expect([JSON.stringify(b).slice(0, 30), r.status, body(r).code]).toEqual([JSON.stringify(b).slice(0, 30), 400, 'invalid_request']);
    }
    expect(await counts(h)).toEqual(n);
  });

  it('erros: inexistente → 404; já arquivado ou já substituído → 409 not_allowed/already_archived; nada se escreve', async () => {
    const { h, alpha, beta } = await setup();
    await archive(h, beta);
    await correct(h, alpha, 'Alpha is false.');
    const n = await counts(h);
    expect(body(await correct(h, 'nao-existe', 'x')).code).toBe('not_found');
    expect(body(await correct(h, 'rel-ab', 'x')).code).toBe('not_found');
    for (const id of [alpha, beta]) {
      const r = await correct(h, id, 'outro texto');
      expect([r.status, body(r).code, body(r).block]).toEqual([409, 'not_allowed', 'already_archived']);
    }
    expect(await counts(h)).toEqual(n);
  });

  it('o item novo pode voltar a ser corrigido e arquivado; a cadeia de substituições aparece em `retired`', async () => {
    const { h, alpha } = await setup();
    const n1 = body(await correct(h, alpha, 'Alpha v2.')).newItemId as string;
    const n2 = body(await correct(h, n1, 'Alpha v3.')).newItemId as string;
    const st = await state(h);
    expect(st.items.map((i) => i.id)).toContain(n2);
    expect(st.retired.map((r) => [r.item.id, r.reason, r.supersededBy])).toEqual([[alpha, 'superseded', n1], [n1, 'superseded', n2]]);
    expect(body(await archive(h, n2)).newItemId).toBeNull();
  });

  it('nenhuma rota de corrigir chama o fornecedor', async () => {
    const { h, alpha } = await setup();
    const calls = h.model.calls.length;
    await correct(h, alpha, 'Alpha is false.');
    expect(h.model.calls.length).toBe(calls);
  });

  it('um provisório SEM evidência não pode ser corrigido (a promoção exige base); `canCorrect` diz porquê', async () => {
    const { h, ps, alpha } = await setup();
    const out = await ps.proposeChange({
      id: 'prov' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: agent('run-forjada'),
      rationale: 'premissa só com justificação', createdAt: '2026-11-07T12:40:00.000Z',
      operations: [{ ...createItem({ id: 'prem', type: 'assumption', status: 'provisional', content: 'Premissa solta.' }), justification: { statement: 'premissa sustentada só por justificação escrita', basedOn: [alpha as never] } }],
    });
    if (!out.ok) throw new Error(`forja falhou: ${JSON.stringify(out)}`);
    const rev = await ps.review({ changeId: 'prov' as ChangeId, decision: 'accept', reviewer: { kind: 'human', id: 'u1' as never } });
    if (!rev.ok) throw new Error(`aceitar falhou: ${JSON.stringify(rev)}`);
    const it = (await state(h)).items.find((i) => i.id === 'prem');
    expect(it?.canCorrect).toEqual({ ok: false, code: 'core_refused' });
    expect(it?.canArchive).toEqual({ ok: true }); // arquivar continua possível
    const n = await counts(h);
    const r = await correct(h, 'prem', 'Premissa nova.');
    expect([r.status, body(r).code, body(r).block]).toEqual([409, 'not_allowed', 'core_refused']);
    expect(await counts(h)).toEqual(n);
  });

  it('esquema sem a relação `supersedes`: corrigir é recusado (core_refused), arquivar continua a funcionar', async () => {
    const schema = JSON.parse(JSON.stringify(researchV1)) as any;
    delete schema.relationTypes.supersedes;
    const h = harness([ext([claim]), ver('full')], {}, undefined, schema);
    const sid = await capture(h);
    const prop = body(await extract(h, sid)).proposals[0];
    await h.call('POST', `${P}/proposals/${prop.id}/decision`, { kind: 'accept' });
    const it = (await state(h)).items[0]!;
    expect(it.canCorrect).toEqual({ ok: false, code: 'core_refused' });
    const n = await counts(h);
    const r = await correct(h, it.id, 'Outro texto.');
    expect([r.status, body(r).block]).toEqual([409, 'core_refused']);
    expect(await counts(h)).toEqual(n);
    expect((await archive(h, it.id)).status).toBe(200);
  });
});

describe('desfazer arquivar e corrigir (pilha)', () => {
  const view = async (h: Harness) => { const s = await state(h); return { items: s.items.map((i) => [i.id, i.text]).sort(), relations: s.relations, retired: s.retired.length }; };

  it('desfazer arquivar repõe o item e as relações, numa entrada; `canUndo` coerente; a resposta não leva proposta', async () => {
    const { h, ps, alpha } = await setup();
    const before = await view(h);
    await archive(h, alpha);
    expect((await state(h)).canUndo).toBe(true);
    const n = await counts(h);
    const r = await undo(h);
    expect(r.status).toBe(200);
    expect(ResponseSchemas.undo.safeParse(r.body).success).toBe(true);
    expect(body(r)).toMatchObject({ proposal: null, log: { action: 'undo' } });
    expect(await view(h)).toEqual(before);
    const after = await counts(h);
    expect([after.core, after.audit]).toEqual([n.core + 1, n.audit + 1]);
    expect((await ps.state()).items.get(alpha as never)!.retired).toBe(false);
    expect(verifyChain(await ps.entries()).ok).toBe(true);
    expect(verifyAuditChain(await ps.audit()).ok).toBe(true);
  });

  it('desfazer corrigir repõe o antigo e as relações, aposenta o novo e a relação supersedes; o estado volta ao de antes', async () => {
    const { h, ps, alpha } = await setup();
    const before = await view(h);
    const newId = body(await correct(h, alpha, 'Alpha is false.')).newItemId as string;
    expect((await undo(h)).status).toBe(200);
    expect(await view(h)).toEqual(before);
    const s = await ps.state();
    expect([s.items.get(newId as never)!.retired, s.items.get(alpha as never)!.retired]).toEqual([true, false]);
    expect([...s.relations.values()].filter((x) => x.type === 'supersedes').every((x) => x.retired)).toBe(true);
    expect((await state(h)).retired).toEqual([]); // nem «arquivado» nem «substituído»
    // pode corrigir outra vez depois de desfeito
    expect((await correct(h, alpha, 'Alpha again.')).status).toBe(200);
  });

  it('a pilha tem arquivar/corrigir E decisões de agente, por ordem; `capture_source` no meio é ignorada', async () => {
    const { h, alpha, beta } = await setup();
    const aliveBefore = (await state(h)).items.map((i) => i.id).sort();
    await archive(h, beta);
    await capture(h, 'Outra fonte qualquer, sem relação com os itens.', 'outra.txt'); // entrada humana NÃO desfazível, por cima da pilha
    await correct(h, alpha, 'Alpha is false.');
    expect((await undo(h)).status).toBe(200); // desfaz a correção
    expect((await state(h)).items.map((i) => i.id).sort()).toEqual(aliveBefore.filter((x) => x !== beta));
    expect((await undo(h)).status).toBe(200); // desfaz o arquivo de beta (passa por cima da captura)
    expect((await state(h)).items.map((i) => i.id).sort()).toEqual(aliveBefore);
    // o que sobra no topo (aceitação da relação, de agente) tocou alvos que entretanto foram arquivados e repostos: conflito honesto
    expect((await state(h)).canUndo).toBe(false);
  });

  it('conflito: se algo tocou o mesmo alvo depois, `canUndo` é false e desfazer dá 409 conflict sem escrever nada', async () => {
    const { h, ps, alpha } = await setup();
    await archive(h, alpha);
    // reposição manual do item feita por fora (toca o mesmo alvo depois do arquivo)
    const o = await ps.submitHuman({
      id: 'manual' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: human('u1'),
      rationale: 'reposição manual', createdAt: '2026-11-07T13:00:00.000Z',
      operations: [retire({ item: alpha, retired: false, reason: 'manual' })],
    });
    expect(o.ok).toBe(true);
    expect((await state(h)).canUndo).toBe(false);
    const n = await counts(h);
    const r = await undo(h);
    expect([r.status, body(r).code]).toEqual([409, 'conflict']);
    expect(await counts(h)).toEqual(n);
  });

  it('conflito ao desfazer corrigir: o item novo foi alterado depois → 409 conflict e nada se escreve', async () => {
    const { h, ps, alpha } = await setup();
    const newId = body(await correct(h, alpha, 'Alpha is false.')).newItemId as string;
    const o = await ps.submitHuman({
      id: 'manual2' as ChangeId, projectId: PROJECT as ProjectId, baseVersion: (await ps.state()).version,
      schemaRef: { key: ps.schema.key, version: ps.schema.version }, origin: human('u1'),
      rationale: 'edição do novo', createdAt: '2026-11-07T13:01:00.000Z',
      operations: [{ op: 'update_item', itemId: newId as never, before: { content: 'Alpha is false.' }, patch: { content: 'Alpha is FALSE.' }, evidence: [] }],
    });
    expect(o.ok).toBe(true);
    const n = await counts(h);
    const r = await undo(h);
    expect([r.status, body(r).code]).toEqual([409, 'conflict']);
    expect(await counts(h)).toEqual(n);
  });

  it('item arquivado e desfeito pode ser arquivado outra vez; já desfeito não volta a ser alvo do desfazer', async () => {
    const { h, alpha } = await setup();
    await archive(h, alpha);
    await undo(h);
    expect((await archive(h, alpha)).status).toBe(200);
    expect((await undo(h)).status).toBe(200);
    expect((await state(h)).items.map((i) => i.id)).toContain(alpha);
  });
});

describe('concorrência (fila de escrita por projeto)', () => {
  it('dois arquivos do MESMO item ao mesmo tempo: exatamente um passa, o outro already_archived', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { h, alpha } = await setup((s) => withLatency(s, seed, 6));
      const n = await counts(h);
      const [a, b] = await Promise.all([archive(h, alpha), archive(h, alpha)]);
      expect([a.status, b.status].sort(), `semente ${seed}`).toEqual([200, 409]);
      expect(body(a.status === 409 ? a : b)).toMatchObject({ code: 'not_allowed', block: 'already_archived' });
      const after = await counts(h);
      expect([after.core, after.audit], `semente ${seed}`).toEqual([n.core + 1, n.audit + 1]);
    }
  });

  it('arquivar e corrigir o mesmo item ao mesmo tempo: um só vence; duas correções: uma só substitui', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { h, alpha } = await setup((s) => withLatency(s, seed, 6));
      const n = await counts(h);
      const [a, c] = await Promise.all([archive(h, alpha), correct(h, alpha, 'Alpha is false.')]);
      expect([a.status, c.status].sort(), `semente ${seed}`).toEqual([200, 409]);
      expect((await counts(h)).core, `semente ${seed}`).toBe(n.core + 1);
    }
    for (const seed of [1, 2, 3, 4]) {
      const { h, alpha } = await setup((s) => withLatency(s, seed, 6));
      const [x, y] = await Promise.all([correct(h, alpha, 'Alpha one.'), correct(h, alpha, 'Alpha two.')]);
      expect([x.status, y.status].sort(), `semente ${seed}`).toEqual([200, 409]);
      const st = await state(h);
      expect(st.items.filter((i) => i.text.startsWith('Alpha ')).filter((i) => i.text !== 'Alpha is true.')).toHaveLength(1);
      expect(st.retired).toHaveLength(1);
    }
  });
});

describe('recusa do núcleo numa mudança humana', () => {
  /** Embrulho que faz `submitHuman` devolver o resultado pedido (só enquanto `mode.code` estiver definido). */
  const refusing = (mode: { code?: string }) => (inner: any) => ({
    async project(id: string) {
      const ps = await inner.project(id);
      if (ps === undefined) return undefined;
      return new Proxy(ps, {
        get(t, p, r) {
          const v = Reflect.get(t, p, r);
          if (p !== 'submitHuman') return typeof v === 'function' ? v.bind(t) : v;
          return async (...a: unknown[]) => (mode.code === undefined ? (v as any).apply(t, a) : { ok: false, code: mode.code, issues: [] });
        },
      });
    },
  });

  it('o núcleo recusa → 409 not_allowed/core_refused (nunca 500); conflito → 409 conflict; nada se escreve', async () => {
    const mode: { code?: string } = {};
    const { h, alpha } = await setup(refusing(mode));
    const n = await counts(h);
    mode.code = 'invalid';
    for (const call of [() => archive(h, alpha), () => correct(h, alpha, 'Alpha is false.')]) {
      const r = await call();
      expect([r.status, body(r).code, body(r).block]).toEqual([409, 'not_allowed', 'core_refused']);
    }
    mode.code = 'conflict';
    for (const call of [() => archive(h, alpha), () => correct(h, alpha, 'Alpha is false.')]) {
      const r = await call();
      expect([r.status, body(r).code]).toEqual([409, 'conflict']);
    }
    expect(await counts(h)).toEqual(n);
    mode.code = undefined;
    expect((await archive(h, alpha)).status).toBe(200);
  });
});
