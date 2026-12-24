import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checksumOf, grantAppRole, loadMigrations, migrate, rollback, type Migration, type SqlClient,
} from '../src';

/** Banco de mentira: regista o que o runner manda, para provar ordem, transações e recusas sem Postgres. */
function fake(applied: Record<string, unknown>[] = [], fail?: string) {
  const sent: string[] = [];
  const client: SqlClient = {
    async query(sql) {
      sent.push(sql);
      if (fail !== undefined && sql === fail) throw new Error('falhou');
      return { rows: sql.startsWith('SELECT version, checksum') ? applied : [] };
    },
  };
  return { client, sent };
}
const mig = (version: number): Migration => ({
  version, name: `m${version}`, up: `UP ${version}`, down: `DOWN ${version}`, checksum: checksumOf(`UP ${version}`),
});
const row = (m: Migration) => ({ version: m.version, checksum: m.checksum });
const dirWith = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sift-mig-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
};

describe('ficheiros de migração', () => {
  it('os reais carregam, numerados a partir de 1, cada um com up e down', () => {
    const all = loadMigrations();
    expect(all.map((m) => m.version)).toEqual(all.map((_, i) => i + 1));
    expect(all[0]!.name).toBe('init');
    expect(all[0]!.down).toContain('DROP TABLE');
  });

  it('CRLF (checkout no Windows) dá o mesmo checksum; outra mudança não', () => {
    expect(checksumOf('a;\r\nb;\r\n')).toBe(checksumOf('a;\nb;\n'));
    expect(checksumOf('a;\n')).not.toBe(checksumOf('a ;\n'));
  });

  it('recusa buraco na numeração, up sem down e down sem up', () => {
    for (const files of [
      { '0002_x.up.sql': '', '0002_x.down.sql': '' },
      { '0001_x.up.sql': '' },
      { '0001_x.up.sql': '', '0001_x.down.sql': '', '0002_y.down.sql': '' },
    ] as Record<string, string>[]) {
      expect(() => loadMigrations(dirWith(files))).toThrow(expect.objectContaining({ code: 'bad_files' }));
    }
  });
});

describe('runner', () => {
  it('cada migração corre numa transação própria, com lock, e fica registada', async () => {
    const { client, sent } = fake();
    expect(await migrate(client, [mig(1), mig(2)])).toEqual([1, 2]);
    expect(sent.filter((s) => s === 'BEGIN')).toHaveLength(2);
    expect(sent.filter((s) => s === 'COMMIT')).toHaveLength(2);
    expect(sent[1]).toContain('pg_advisory_xact_lock');
    expect(sent.indexOf('UP 1')).toBeLessThan(sent.indexOf('UP 2'));
    expect(sent.filter((s) => s.startsWith('INSERT INTO schema_migrations'))).toHaveLength(2);
  });

  it('não repete o que já está aplicado', async () => {
    const { client, sent } = fake([row(mig(1))]);
    expect(await migrate(client, [mig(1)])).toEqual([]);
    expect(sent).not.toContain('UP 1');
  });

  it('erro na migração: ROLLBACK, sem registo nem COMMIT, e o erro sobe', async () => {
    const { client, sent } = fake([], 'UP 1');
    await expect(migrate(client, [mig(1)])).rejects.toThrow('falhou');
    expect(sent.at(-1)).toBe('ROLLBACK');
    expect(sent).not.toContain('COMMIT');
    expect(sent.some((s) => s.startsWith('INSERT'))).toBe(false);
  });

  it('recusa migração alterada depois de aplicada, e banco mais novo que o código', async () => {
    await expect(migrate(fake([{ version: 1, checksum: 'outro' }]).client, [mig(1)]))
      .rejects.toMatchObject({ code: 'checksum_mismatch' });
    await expect(migrate(fake([row(mig(1)), { version: 9, checksum: 'x' }]).client, [mig(1)]))
      .rejects.toMatchObject({ code: 'unknown_version' });
  });

  it('desfazer exige allowDown e, sem ele, não fala com o banco', async () => {
    const { client, sent } = fake([row(mig(1))]);
    await expect(rollback(client, { to: 0 }, [mig(1)])).rejects.toMatchObject({ code: 'down_not_allowed' });
    expect(sent).toEqual([]);
  });

  it('desfaz do mais novo para o mais antigo, só acima de `to`', async () => {
    const all = [mig(1), mig(2), mig(3)];
    const { client, sent } = fake(all.map(row));
    expect(await rollback(client, { to: 1, allowDown: true, destroyData: true }, all)).toEqual([3, 2]);
    expect(sent.filter((s) => s.startsWith('DOWN'))).toEqual(['DOWN 3', 'DOWN 2']);
  });

  it('nome de papel fora do padrão é recusado antes de qualquer SQL', async () => {
    const { client, sent } = fake();
    for (const bad of ['a; DROP TABLE x', 'Papel', '"x"', '']) await expect(grantAppRole(client, bad)).rejects.toThrow();
    expect(sent).toEqual([]);
  });
});
