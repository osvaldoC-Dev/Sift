/**
 * Cliente SÓ DE TESTE sobre o `psql`, para provar o SQL num Postgres real enquanto o driver não está aprovado.
 * Sai quando o driver entrar. Parâmetros são substituídos por literais: nunca usar fora de testes.
 */
import { spawn } from 'node:child_process';
import type { SqlClient } from '../src';

export interface PsqlClient extends SqlClient {
  close(): Promise<void>;
}

const literal = (v: unknown): string =>
  v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

export function psqlClient(url: string): PsqlClient {
  const u = new URL(url);
  // A ligação vai por variáveis de ambiente, não pela linha de comandos (que outros processos veem).
  const env = {
    ...process.env,
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: u.pathname.slice(1) || 'postgres',
    PGCLIENTENCODING: 'UTF8',
  };
  const child = spawn('psql', ['-X', '-q', '-A', '-t'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let dead: Error | undefined;
  let waiting: (() => void) | undefined;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buffer += d;
    waiting?.();
  });
  child.stderr.resume();
  const die = (e: Error): void => {
    dead = e;
    waiting?.();
  };
  child.on('error', die);
  child.on('close', () => die(new Error('psql terminou')));

  let n = 0;
  async function run(sql: string): Promise<string> {
    const mark = `__sift_end_${++n}__`;
    child.stdin.write(`${sql}\n;\n\\echo ${mark} :ERROR :LAST_ERROR_MESSAGE\n`);
    const re = new RegExp(`${mark} (true|false) ?([^\\n]*)\\n`);
    for (;;) {
      const m = re.exec(buffer);
      if (m) {
        const out = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        if (m[1] === 'true') throw new Error(m[2]);
        return out;
      }
      if (dead) throw dead;
      await new Promise<void>((resolve) => (waiting = resolve));
    }
  }

  return {
    async query(sql, params) {
      const text = params?.length ? sql.replace(/\$(\d+)/g, (_, i: string) => literal(params[Number(i) - 1])) : sql;
      if (!/^\s*select\b/i.test(text)) {
        await run(text);
        return { rows: [] };
      }
      const out = await run(`SELECT coalesce(json_agg(q), '[]') FROM (${text}) q`);
      return { rows: JSON.parse(out.trim()) as Record<string, unknown>[] };
    },
    async close() {
      if (dead) return;
      const closed = new Promise((resolve) => child.once('close', resolve));
      child.stdin.end();
      await closed;
    },
  };
}
