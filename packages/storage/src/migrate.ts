import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * O que o runner pede a quem fala com o banco. Tem de ser UMA ligação (as transações dependem disso), nunca um pool.
 * `query` sem `params` pode levar várias instruções. O cliente do driver aprovado encaixa aqui sem adaptação.
 */
export interface SqlClient {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface Migration {
  version: number;
  name: string;
  up: string;
  down: string;
  /** sha256 do `up` com fins de linha normalizados (um checkout no Windows não muda o checksum). */
  checksum: string;
}

export class MigrationError extends Error {
  constructor(
    readonly code: 'bad_files' | 'checksum_mismatch' | 'unknown_version' | 'down_not_allowed' | 'data_present',
    message: string,
  ) {
    super(message);
    this.name = 'MigrationError';
  }
}

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

export const checksumOf = (sql: string): string =>
  createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex');

/** Lê `NNNN_nome.up.sql` + `.down.sql`, numerados de 1 em diante sem buracos. */
export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
  const ups = files.filter((f) => f.endsWith('.up.sql')).sort();
  const out = ups.map((file, i): Migration => {
    const m = /^(\d{4})_([a-z0-9_]+)\.up\.sql$/.exec(file);
    if (!m || Number(m[1]) !== i + 1) throw new MigrationError('bad_files', `migração fora de ordem ou mal nomeada: ${file}`);
    const downFile = file.replace(/\.up\.sql$/, '.down.sql');
    if (!files.includes(downFile)) throw new MigrationError('bad_files', `falta ${downFile}`);
    const up = readFileSync(join(dir, file), 'utf8');
    return { version: i + 1, name: m[2]!, up, down: readFileSync(join(dir, downFile), 'utf8'), checksum: checksumOf(up) };
  });
  if (files.length !== ups.length * 2) throw new MigrationError('bad_files', 'há ficheiros .sql sem par up/down');
  return out;
}

async function locked<T>(client: SqlClient, fn: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    // Um runner de cada vez por esquema; o lock cai no fim da transação.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sift:migrations:' || current_schema(), 0))");
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const out = await fn();
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** Lê o que está aplicado e recusa divergências entre o banco e o código. */
async function appliedVersions(client: SqlClient, migrations: readonly Migration[]): Promise<Set<number>> {
  const { rows } = await client.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
  const out = new Set<number>();
  for (const row of rows) {
    const version = Number(row['version']);
    const known = migrations.find((m) => m.version === version);
    if (!known) throw new MigrationError('unknown_version', `o banco tem a migração ${version}, que este código não conhece`);
    if (known.checksum !== row['checksum']) {
      throw new MigrationError('checksum_mismatch', `a migração ${version} mudou depois de aplicada`);
    }
    out.add(version);
  }
  return out;
}

/** Aplica o que falta, cada migração na sua transação. Devolve as versões aplicadas agora. */
export async function migrate(client: SqlClient, migrations: readonly Migration[] = loadMigrations()): Promise<number[]> {
  const done: number[] = [];
  for (const m of migrations) {
    await locked(client, async () => {
      if ((await appliedVersions(client, migrations)).has(m.version)) return;
      await client.query(m.up);
      await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
        m.version, m.name, m.checksum,
      ]);
      done.push(m.version);
    });
  }
  return done;
}

export interface RollbackOptions {
  /** Desfaz as versões acima desta (0 = tudo). */
  to: number;
  /** Sem isto o runner não desfaz nada. */
  allowDown?: boolean;
  /** Sem isto o runner não desfaz se houver linhas em alguma tabela. */
  destroyData?: boolean;
}

export async function rollback(
  client: SqlClient,
  options: RollbackOptions,
  migrations: readonly Migration[] = loadMigrations(),
): Promise<number[]> {
  if (options.allowDown !== true) throw new MigrationError('down_not_allowed', 'desfazer exige allowDown');
  return locked(client, async () => {
    const applied = await appliedVersions(client, migrations);
    const targets = migrations.filter((m) => m.version > options.to && applied.has(m.version)).reverse();
    if (targets.length > 0 && options.destroyData !== true) {
      const { rows } = await client.query(
        "SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'schema_migrations'",
      );
      for (const row of rows) {
        const table = String(row['t']);
        // Trava antes de olhar: nada é escrito entre a verificação e o DROP.
        await client.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
        const found = await client.query(`SELECT EXISTS (SELECT 1 FROM ${table}) AS has`);
        if (found.rows[0]?.['has'] === true) {
          throw new MigrationError('data_present', `há dados em ${table}; desfazer exige destroyData`);
        }
      }
    }
    for (const m of targets) {
      await client.query(m.down);
      await client.query('DELETE FROM schema_migrations WHERE version = $1', [m.version]);
    }
    return targets.map((m) => m.version);
  });
}
