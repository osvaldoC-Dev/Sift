/**
 * Prova o SQL num Postgres REAL. Só corre com SIFT_TEST_DATABASE_URL (e `psql` no PATH); sem ela aparece como saltado.
 * Cada teste usa um esquema próprio, apagado no fim. O utilizador da ligação precisa de CREATE ROLE.
 */
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APPEND_ONLY_TABLES, grantAppRole, migrate, rollback } from '../src';
import { psqlClient, type PsqlClient } from './psql-client';

const url = process.env['SIFT_TEST_DATABASE_URL'];
const H = (c: string) => c.repeat(64);
const ZERO = H('0');

describe.skipIf(!url)('esquema em Postgres real', () => {
  let db: PsqlClient;
  let schema: string;
  let role: string;
  const extra: PsqlClient[] = [];

  const connect = async (): Promise<PsqlClient> => {
    const c = psqlClient(url!);
    await c.query(`SET search_path TO ${schema}`);
    await c.query('SET client_min_messages TO warning');
    extra.push(c);
    return c;
  };
  const q = async (sql: string) => (await db.query(sql)).rows;
  const seed = async (): Promise<void> => {
    await db.query(`INSERT INTO projects VALUES ('p', 'research', 1, '${H('a')}', 't')`);
    await db.query(`INSERT INTO projects VALUES ('p2', 'research', 1, '${H('a')}', 't')`);
    await db.query(`INSERT INTO contents VALUES ('p', '${H('b')}', '\\x00ff')`);
    await db.query(`INSERT INTO sources (project_id, id, content_hash, previous_source_id, name_sha256, body)
      VALUES ('p', 's1', '${H('b')}', NULL, '${H('c')}', '{}')`);
    await db.query(`INSERT INTO changes (project_id, id, body, status) VALUES ('p', 'c1', '{}', 'proposed')`);
    await db.query(`INSERT INTO review_events (project_id, id, change_id, body) VALUES ('p', 'r1', 'c1', '{}')`);
    await db.query(`INSERT INTO log_entries VALUES ('p', 1, 'c1', '{}', '${ZERO}', '${H('1')}')`);
    await db.query(`INSERT INTO audit_entries VALUES ('p', 1, 'capture', 's1', 't', NULL, '${H('2')}', 1)`);
    await db.query(`INSERT INTO idempotency VALUES ('p', 'human', '${H('d')}', '{}')`);
  };

  beforeEach(async () => {
    const id = randomBytes(6).toString('hex');
    schema = `test_${id}`;
    role = `sift_app_${id}`;
    db = await connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await migrate(db);
  });
  afterEach(async () => {
    const admin = await connect();
    await db.query('ROLLBACK');
    await db.query('RESET ROLE');
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await Promise.all(extra.splice(0).map((c) => c.close()));
  });

  const tables = async () =>
    (await q(`SELECT tablename FROM pg_tables WHERE schemaname = '${schema}' ORDER BY tablename`)).map((r) => r['tablename']);
  const shape = async () => ({
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_schema = '${schema}' ORDER BY table_name, ordinal_position`),
    triggers: await q(`SELECT tgname, tgrelid::regclass::text AS t FROM pg_trigger WHERE NOT tgisinternal
      AND tgrelid::regclass::text IN (SELECT tablename FROM pg_tables WHERE schemaname = '${schema}') ORDER BY 2, 1`),
    indexes: await q(`SELECT indexname FROM pg_indexes WHERE schemaname = '${schema}' ORDER BY 1`),
  });

  it('up → down → up dá o mesmo esquema; repetir o up não faz nada', async () => {
    const first = await shape();
    expect(await migrate(db)).toEqual([]);
    expect(await rollback(db, { to: 0, allowDown: true })).toEqual([1]);
    expect(await tables()).toEqual(['schema_migrations']);
    expect(await q(`SELECT proname FROM pg_proc WHERE pronamespace = '${schema}'::regnamespace`)).toEqual([]);
    expect(await migrate(db)).toEqual([1]);
    expect(await shape()).toEqual(first);
  });

  it('down com dados recusa e não apaga nada; com destroyData apaga', async () => {
    await db.query(`INSERT INTO projects VALUES ('p', 'research', 1, '${H('a')}', 't')`);
    await expect(rollback(db, { to: 0, allowDown: true })).rejects.toMatchObject({ code: 'data_present' });
    expect(await q('SELECT id FROM projects')).toEqual([{ id: 'p' }]);
    expect(await rollback(db, { to: 0, allowDown: true, destroyData: true })).toEqual([1]);
  });

  it('dois runners ao mesmo tempo num esquema vazio: um aplica, o outro não faz nada', async () => {
    await rollback(db, { to: 0, allowDown: true });
    const [a, b] = await Promise.all([connect(), connect()]);
    const done = await Promise.all([migrate(a), migrate(b)]);
    expect(done.flat()).toEqual([1]);
  });

  it('o dono também não altera nem apaga o que só acrescenta (gatilhos), tabela a tabela', async () => {
    await seed();
    for (const t of APPEND_ONLY_TABLES) {
      const set = t === 'projects' ? 'schema_key = schema_key' : t === 'changes' ? "body = 'x'" : 'project_id = project_id';
      await expect(db.query(`UPDATE ${t} SET ${set}`), `update ${t}`).rejects.toThrow(`immutable_violation: ${t}`);
      await expect(db.query(`TRUNCATE ${t} CASCADE`), `truncate ${t}`).rejects.toThrow('immutable_violation');
      await expect(db.query(`DELETE FROM ${t} WHERE ${t === 'projects' ? "id = 'p2'" : 'true'}`), `delete ${t}`)
        .rejects.toThrow(`immutable_violation: ${t}`);
    }
  });

  it('changes: só o status muda', async () => {
    await seed();
    await db.query("UPDATE changes SET status = 'rejected'");
    expect(await q('SELECT status, body FROM changes')).toEqual([{ status: 'rejected', body: '{}' }]);
    for (const set of ["id = 'z'", "project_id = 'p2'", "body = 'x', status = 'stale'"]) {
      await expect(db.query(`UPDATE changes SET ${set}`), set).rejects.toThrow('immutable_violation: changes');
    }
  });

  it('o log e a auditoria recusam linhas mal encadeadas, por projeto', async () => {
    await seed();
    const log = (p: string, v: number, prev: string, c = 'c9') =>
      db.query(`INSERT INTO log_entries VALUES ('${p}', ${v}, '${c}', '{}', '${prev}', '${H('3')}')`);
    await expect(log('p', 3, H('1'))).rejects.toThrow('chain_violation: log_entries'); // salta uma versão
    await expect(log('p', 2, ZERO)).rejects.toThrow('chain_violation: log_entries'); // prev errado
    await expect(log('p2', 2, H('1'))).rejects.toThrow('chain_violation: log_entries'); // continua o projeto errado
    await log('p', 2, H('1'));
    await log('p2', 1, ZERO);
    const audit = (seq: number, prev: string) =>
      db.query(`INSERT INTO audit_entries VALUES ('p', ${seq}, 'x', 'y', 't', ${prev}, '${H('4')}', NULL)`);
    await expect(audit(3, `'${H('2')}'`)).rejects.toThrow('chain_violation: audit_entries');
    await expect(audit(2, 'NULL')).rejects.toThrow('chain_violation: audit_entries');
    await audit(2, `'${H('2')}'`);
  });

  it('auditoria não aponta para uma versão do núcleo que não existe (verificado no COMMIT)', async () => {
    await seed();
    await db.query('BEGIN');
    await db.query(`INSERT INTO audit_entries VALUES ('p', 2, 'x', 'y', 't', '${H('2')}', '${H('4')}', 7)`);
    await expect(db.query('COMMIT')).rejects.toThrow('foreign key');
  });

  it('versão de fonte repetida viola o índice único; sem anterior não', async () => {
    await seed();
    const src = (id: string, prev: string, name = H('c')) =>
      db.query(`INSERT INTO sources (project_id, id, content_hash, previous_source_id, name_sha256, body)
        VALUES ('p', '${id}', '${H('b')}', ${prev}, '${name}', '{}')`);
    await src('s2', 'NULL');
    await src('v1', "'s1'");
    await src('v2', "'s1'", H('e'));
    await expect(src('v3', "'s1'")).rejects.toThrow('sources_version_unique');
  });

  it('papel da aplicação: lê e acrescenta; não altera, não apaga, não cria nem desliga gatilhos', async () => {
    await seed();
    await db.query(`CREATE ROLE ${role} NOLOGIN`);
    await grantAppRole(db, role);
    await grantAppRole(db, role); // repetível
    for (const t of APPEND_ONLY_TABLES) {
      const [p] = await q(`SELECT has_table_privilege('${role}', '${schema}.${t}', 'INSERT') AS i,
        has_table_privilege('${role}', '${schema}.${t}', 'UPDATE') AS u,
        has_table_privilege('${role}', '${schema}.${t}', 'DELETE') AS d,
        has_table_privilege('${role}', '${schema}.${t}', 'TRUNCATE') AS tr`);
      expect(p, t).toEqual({ i: true, u: false, d: false, tr: false });
    }
    await db.query(`SET ROLE ${role}`);
    await db.query(`INSERT INTO changes (project_id, id, body, status) VALUES ('p', 'c2', '{}', 'proposed')`);
    await db.query(`INSERT INTO log_entries VALUES ('p', 2, 'c2', '{}', '${H('1')}', '${H('5')}')`);
    await db.query("UPDATE changes SET status = 'accepted' WHERE id = 'c2'");
    await db.query(`INSERT INTO runs VALUES ('p', 'r', '1') ON CONFLICT (project_id, run_id) DO UPDATE SET body = '2'`);
    for (const sql of [
      "UPDATE changes SET body = 'x'",
      "UPDATE contents SET body = '\\x00'",
      'DELETE FROM log_entries',
      'DELETE FROM runs',
      'ALTER TABLE log_entries DISABLE TRIGGER ALL',
      'CREATE TABLE intruso (x int)',
      "INSERT INTO schema_migrations (version, name, checksum) VALUES (9, 'x', 'y')",
    ]) {
      await expect(db.query(sql), sql).rejects.toThrow(/permission denied|must be owner/);
    }
    await db.query('RESET ROLE');
  });
});
