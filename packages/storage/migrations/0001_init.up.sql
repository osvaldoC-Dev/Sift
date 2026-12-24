-- Sift, Postgres 1b: esquema inicial.
-- Regras: tudo com project_id; o que a pessoa ou a IA escreveu vai em `bytea` (texto da fonte) ou em JSON como TEXTO
-- (nunca jsonb: reordena chaves, e nunca colunas soltas: `text` recusa o carácter nulo). Datas são TEXTO ISO, porque
-- entram nos hashes. Os gatilhos são defesa extra: o dono da base pode desligá-los; a garantia é a cadeia de hashes.

CREATE TABLE projects (
  id            text PRIMARY KEY,
  schema_key    text NOT NULL,
  schema_version integer NOT NULL,
  schema_sha256 text NOT NULL CHECK (schema_sha256 ~ '^[0-9a-f]{64}$'),
  created_at    text NOT NULL
);

CREATE TABLE contents (
  project_id text NOT NULL REFERENCES projects (id),
  hash       text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  body       bytea NOT NULL,                       -- UTF-8 do texto normalizado (NFC)
  PRIMARY KEY (project_id, hash)
);

CREATE TABLE sources (
  project_id   text NOT NULL REFERENCES projects (id),
  id           text NOT NULL,
  seq          bigint GENERATED ALWAYS AS IDENTITY,   -- ordem de captura
  content_hash text NOT NULL,
  previous_source_id text,
  name_sha256  text NOT NULL CHECK (name_sha256 ~ '^[0-9a-f]{64}$'),
  body         text NOT NULL,                       -- SourceRecord em JSON
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, content_hash) REFERENCES contents (project_id, hash)
);
CREATE UNIQUE INDEX sources_version_unique ON sources (project_id, previous_source_id, content_hash, name_sha256)
  WHERE previous_source_id IS NOT NULL;
CREATE INDEX sources_order ON sources (project_id, seq);
CREATE INDEX sources_by_hash ON sources (project_id, content_hash, seq);

CREATE TABLE log_entries (
  project_id text NOT NULL REFERENCES projects (id),
  version    integer NOT NULL CHECK (version > 0),
  change_id  text NOT NULL,
  body       text NOT NULL,                         -- canonicalize(corpo): exatamente o que o hash cobre
  prev_hash  text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash text NOT NULL CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (project_id, version),
  UNIQUE (project_id, change_id)
);

CREATE TABLE changes (
  project_id text NOT NULL REFERENCES projects (id),
  id         text NOT NULL,
  seq        bigint GENERATED ALWAYS AS IDENTITY,     -- ordem de inserção
  body       text NOT NULL,                         -- proposta em JSON (imutável)
  status     text NOT NULL CHECK (status IN
    ('proposed', 'deferred', 'stale', 'accepted', 'accepted_provisional', 'accepted_edited', 'rejected')),
  PRIMARY KEY (project_id, id)
);
CREATE INDEX changes_open ON changes (project_id, seq) WHERE status IN ('proposed', 'deferred');

CREATE TABLE review_events (
  project_id text NOT NULL REFERENCES projects (id),
  seq        bigint GENERATED ALWAYS AS IDENTITY,
  id         text NOT NULL,
  change_id  text NOT NULL,
  body       text NOT NULL,                         -- ReviewEvent em JSON
  PRIMARY KEY (project_id, seq),
  FOREIGN KEY (project_id, change_id) REFERENCES changes (project_id, id)
);
CREATE INDEX review_events_by_change ON review_events (project_id, change_id, seq);

CREATE TABLE proposal_meta (
  project_id text NOT NULL REFERENCES projects (id),
  change_id  text NOT NULL,
  body       text NOT NULL,
  PRIMARY KEY (project_id, change_id)
);

CREATE TABLE runs (
  project_id text NOT NULL REFERENCES projects (id),
  run_id     text NOT NULL,
  body       text NOT NULL,
  PRIMARY KEY (project_id, run_id)
);

CREATE TABLE audit_entries (
  project_id   text NOT NULL REFERENCES projects (id),
  seq          integer NOT NULL CHECK (seq > 0),
  action       text NOT NULL,
  target_id    text NOT NULL,
  at           text NOT NULL,
  prev_hash    text CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  hash         text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  core_version integer,
  PRIMARY KEY (project_id, seq),
  FOREIGN KEY (project_id, core_version) REFERENCES log_entries (project_id, version) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE idempotency (
  project_id text NOT NULL REFERENCES projects (id),
  scope      text NOT NULL CHECK (scope IN ('propose', 'human')),
  key_sha256 text NOT NULL CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  body       text NOT NULL,                         -- chave e resultado em JSON
  PRIMARY KEY (project_id, scope, key_sha256)
);

-- Só acrescenta. A mensagem é constante: nunca leva valores da linha.
CREATE FUNCTION sift_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable_violation: %', TG_TABLE_NAME;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects', 'contents', 'sources', 'log_entries', 'review_events', 'audit_entries', 'idempotency']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sift_immutable()', t);
    EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION sift_immutable()', t);
  END LOOP;
END $$;

-- A proposta é imutável; só a projeção `status` muda.
CREATE FUNCTION sift_change_status_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (OLD.project_id, OLD.id, OLD.seq, OLD.body) IS DISTINCT FROM (NEW.project_id, NEW.id, NEW.seq, NEW.body) THEN
    RAISE EXCEPTION 'immutable_violation: changes';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON changes FOR EACH ROW EXECUTE FUNCTION sift_change_status_only();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON changes FOR EACH STATEMENT EXECUTE FUNCTION sift_immutable();

-- Encadeamento: a linha nova continua a anterior do MESMO projeto. O hash em si é calculado só no código.
-- Escritas concorrentes: o advisory lock por projeto é do armazém; a chave primária é a rede de segurança.
CREATE FUNCTION sift_log_chain() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE last_version integer; last_hash text;
BEGIN
  SELECT version, entry_hash INTO last_version, last_hash FROM log_entries
    WHERE project_id = NEW.project_id ORDER BY version DESC LIMIT 1;
  IF NEW.version <> coalesce(last_version, 0) + 1 OR NEW.prev_hash <> coalesce(last_hash, repeat('0', 64)) THEN
    RAISE EXCEPTION 'chain_violation: log_entries';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER chain BEFORE INSERT ON log_entries FOR EACH ROW EXECUTE FUNCTION sift_log_chain();

CREATE FUNCTION sift_audit_chain() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE last_seq integer; last_hash text;
BEGIN
  SELECT seq, hash INTO last_seq, last_hash FROM audit_entries
    WHERE project_id = NEW.project_id ORDER BY seq DESC LIMIT 1;
  IF NEW.seq <> coalesce(last_seq, 0) + 1 OR NEW.prev_hash IS DISTINCT FROM last_hash THEN
    RAISE EXCEPTION 'chain_violation: audit_entries';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER chain BEFORE INSERT ON audit_entries FOR EACH ROW EXECUTE FUNCTION sift_audit_chain();
