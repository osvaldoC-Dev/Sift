import type { SqlClient } from './migrate';

/** Tabelas que a aplicação só pode ler e acrescentar (`changes` só muda a coluna `status`). */
export const APPEND_ONLY_TABLES = [
  'projects', 'contents', 'sources', 'log_entries', 'changes', 'review_events', 'audit_entries', 'idempotency',
] as const;
/** Tabelas que a aplicação regrava (upsert). */
export const UPSERT_TABLES = ['proposal_meta', 'runs'] as const;

/**
 * Dá ao papel da aplicação o mínimo. Corre como dono do esquema; o papel já tem de existir (quem o cria é o
 * operador, com a palavra-passe dele, nunca em ficheiro). Repetível.
 */
export async function grantAppRole(client: SqlClient, role: string): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error('nome de papel inválido');
  const { rows } = await client.query('SELECT quote_ident(current_schema()) AS s');
  const s = String(rows[0]?.['s']);
  const at = (t: string): string => `${s}.${t}`;
  const append = APPEND_ONLY_TABLES.map(at).join(', ');
  const upsert = UPSERT_TABLES.map(at).join(', ');
  await client.query('BEGIN');
  try {
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA ${s} FROM ${role}`);
    await client.query(`GRANT USAGE ON SCHEMA ${s} TO ${role}`);
    await client.query(`GRANT SELECT, INSERT ON ${append} TO ${role}`);
    await client.query(`GRANT UPDATE (status) ON ${at('changes')} TO ${role}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE ON ${upsert} TO ${role}`);
    await client.query(`GRANT SELECT ON ${at('schema_migrations')} TO ${role}`);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}
