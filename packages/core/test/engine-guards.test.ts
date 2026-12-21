import { describe, expect, it } from 'vitest';
import type { UserId } from '../src';
import { agent, createItem, draftOf, human, retire, updateItem } from '../src/testing';
import { ev, newLedger } from './fixtures';

const U = { kind: 'human', id: 'u1' as UserId } as const;

async function pendingAlpha(l: ReturnType<typeof newLedger>, id = 'a1') {
  const o = await l.propose(draftOf(l, {
    origin: agent('run1'),
    ops: [createItem({ id, type: 'alpha', status: 'draft', content: 'ferve', evidence: [ev(l, 'ferve a 100 °C')] })],
  }));
  if (!o.ok || o.applied) throw new Error('proposta pendente esperada');
  return o.change!.id;
}

describe('guardas do motor (as mesmas em qualquer armazenamento)', () => {
  it('só uma pessoa decide: revisor agente ou sistema não aceita, rejeita nem adia, e nada fica registado', async () => {
    const l = newLedger();
    const id = await pendingAlpha(l);
    const before = l.reviews.length;
    for (const reviewer of [{ kind: 'system' }, { kind: 'agent', runId: 'run1' }] as never[]) {
      for (const decision of ['accept', 'reject', 'defer'] as const) {
        const o = await l.review({ changeId: id, decision, reviewer });
        expect(o.ok).toBe(false);
        if (!o.ok) expect(o.code).toBe('decision_not_allowed');
      }
    }
    expect(l.reviews.length).toBe(before);
    expect(l.statusOf(id)).toBe('proposed');
    expect(l.log).toHaveLength(0);
  });

  it('accept_edited cujas operações editadas tocam algo já alterado depois da base: stale, nada aplicado, status stale', async () => {
    const l = newLedger();
    const g = await l.submitHuman(draftOf(l, {
      origin: human(), ops: [createItem({ id: 'g1', type: 'gamma', status: 'open', content: 'pergunta' })],
    }));
    expect(g.ok && g.applied).toBe(true);
    const id = await pendingAlpha(l); // base = 1
    const bump = await l.submitHuman(draftOf(l, {
      origin: human(),
      ops: [updateItem({ id: 'g1', before: { content: 'pergunta' }, patch: { content: 'outra' } })],
    }));
    expect(bump.ok && bump.applied).toBe(true); // g1 passa a v2; a proposta não tocava g1, segue pendente
    expect(l.statusOf(id)).toBe('proposed');
    const logBefore = l.log.length;
    const o = await l.review({
      changeId: id, decision: 'accept_edited', reviewer: U,
      editedOperations: [
        createItem({ id: 'a1', type: 'alpha', status: 'draft', content: 'ferve', evidence: [ev(l, 'ferve a 100 °C')] }),
        retire({ item: 'g1' }),
      ],
    });
    expect(o.ok).toBe(false);
    if (!o.ok) expect(o.code).toBe('stale');
    expect(l.log).toHaveLength(logBefore);
    expect(l.statusOf(id)).toBe('stale');
  });
});
