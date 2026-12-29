/**
 * SQLite-WAL dialect adapter powered by Node 26 built-in `node:sqlite`.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { type SqlDialect, type SqlParam, SqlStorageProvider } from './sql-storage.js';

function toSqliteQuery(sql: string, params: readonly SqlParam[]): { sql: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = [];
  const translated = sql.replace(/\$(\d+)/g, (_m, idxStr: string) => {
    const raw = params[Number(idxStr) - 1];
    values.push(typeof raw === 'boolean' ? (raw ? 1 : 0) : (raw ?? null));
    return '?';
  });
  return { sql: translated, values };
}

class SqliteDialect implements SqlDialect {
  readonly schemaPrefix = '';
  private readonly db: DatabaseSync;

  constructor(sqlitePath: string) {
    if (sqlitePath !== ':memory:') {
      mkdirSync(dirname(sqlitePath), { recursive: true });
    }
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrateSync();
  }

  async init(): Promise<void> {
    // Migration runs synchronously in constructor for SQLite
  }

  private migrateSync(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS drafts (
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        mcp_servers_json TEXT NOT NULL DEFAULT '[]',
        files_json TEXT NOT NULL,
        auto_learned INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner, name)
      );

      CREATE TABLE IF NOT EXISTS releases (
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        digest TEXT NOT NULL,
        oci_ref TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        license TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        mcp_servers_json TEXT NOT NULL DEFAULT '[]',
        origin TEXT NOT NULL DEFAULT 'runtime',
        published_by TEXT NOT NULL,
        source_url TEXT,
        source_revision TEXT,
        config_digest TEXT NOT NULL,
        layer_digest TEXT NOT NULL,
        file_count INTEGER NOT NULL DEFAULT 1,
        published_at TEXT NOT NULL,
        deprecated INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (name, version)
      );

      CREATE INDEX IF NOT EXISTS idx_releases_digest ON releases(digest);
      CREATE INDEX IF NOT EXISTS idx_releases_name_published ON releases(name, published_at DESC);

      CREATE TABLE IF NOT EXISTS mcp_overrides (
        name TEXT PRIMARY KEY,
        title TEXT,
        description TEXT,
        category TEXT,
        owner TEXT,
        tags_json TEXT,
        notes TEXT,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugins (
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        digest TEXT NOT NULL,
        oci_ref TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        skills_json TEXT NOT NULL DEFAULT '[]',
        mcp_servers_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        published_by TEXT NOT NULL,
        config_digest TEXT NOT NULL,
        layer_digest TEXT NOT NULL,
        published_at TEXT NOT NULL,
        signature_digest TEXT,
        signed_by TEXT,
        signed_at TEXT,
        PRIMARY KEY (name, version)
      );

      CREATE INDEX IF NOT EXISTS idx_plugins_digest ON plugins(digest);

      CREATE TABLE IF NOT EXISTS hub_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS service_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL DEFAULT 'operator',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        skill_name TEXT,
        client TEXT,
        actor TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_skill ON usage_events(skill_name);
      CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS promotion_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        skill_name TEXT NOT NULL,
        requested_version TEXT,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewer TEXT,
        review_note TEXT,
        created_at TEXT NOT NULL,
        reviewed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_promo_status ON promotion_requests(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '1.0.0',
        description TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL,
        agent_card_json TEXT NOT NULL DEFAULT '{}',
        skills_json TEXT NOT NULL DEFAULT '[]',
        mcp_servers_json TEXT NOT NULL DEFAULT '[]',
        tags_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        owner TEXT,
        registered_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_type TEXT NOT NULL,
        target_name TEXT NOT NULL,
        target_version TEXT NOT NULL,
        category TEXT NOT NULL,
        provider TEXT NOT NULL,
        benchmark TEXT NOT NULL,
        score REAL,
        passed INTEGER NOT NULL DEFAULT 1,
        summary TEXT,
        referrer_digest TEXT,
        submitted_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_eval_target ON eval_records(target_type, target_name, id DESC);

      CREATE TABLE IF NOT EXISTS custom_mcp_servers (
        name TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        version TEXT NOT NULL DEFAULT '1.0.0',
        remote_url TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'streamable-http',
        category TEXT,
        owner TEXT,
        auth TEXT,
        icon_url TEXT,
        website_url TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    for (const [table, col] of [
      ['releases', 'signature_digest TEXT'],
      ['releases', 'signed_by TEXT'],
      ['releases', 'signed_at TEXT'],
      ['custom_mcp_servers', 'auth_config_json TEXT'],
      ['mcp_overrides', 'auth TEXT'],
      ['mcp_overrides', 'auth_config_json TEXT'],
    ]) {
      try {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col};`);
      } catch {
        // column already exists
      }
    }
  }

  async query(sql: string, params: readonly SqlParam[] = []): Promise<Record<string, unknown>[]> {
    const { sql: translated, values } = toSqliteQuery(sql, params);
    return this.db.prepare(translated).all(...values) as Record<string, unknown>[];
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<number> {
    const { sql: translated, values } = toSqliteQuery(sql, params);
    const res = this.db.prepare(translated).run(...values);
    return Number(res.changes || 0);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export class SqliteStorageProvider extends SqlStorageProvider {
  constructor(sqlitePath: string) {
    super(new SqliteDialect(sqlitePath));
  }
}
