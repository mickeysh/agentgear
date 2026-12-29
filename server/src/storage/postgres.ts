/**
 * PostgreSQL dialect adapter for AgentGear Hub DB.
 * Uses isolated schema `agentgear` so it can safely share a PostgreSQL database
 * with the Official MCP Registry (which uses schema `public`).
 */
import { Pool } from 'pg';
import { type SqlDialect, type SqlParam, SqlStorageProvider } from './sql-storage.js';

class PostgresDialect implements SqlDialect {
  readonly schemaPrefix = 'agentgear.';
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }

  async init(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS agentgear;

        CREATE TABLE IF NOT EXISTS agentgear.drafts (
          owner TEXT NOT NULL,
          name TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          mcp_servers_json TEXT NOT NULL DEFAULT '[]',
          files_json TEXT NOT NULL,
          auto_learned BOOLEAN NOT NULL DEFAULT FALSE,
          revision INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (owner, name)
        );

        CREATE TABLE IF NOT EXISTS agentgear.releases (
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
          deprecated BOOLEAN NOT NULL DEFAULT FALSE,
          signature_digest TEXT,
          signed_by TEXT,
          signed_at TEXT,
          PRIMARY KEY (name, version)
        );

        CREATE INDEX IF NOT EXISTS idx_ag_releases_digest ON agentgear.releases(digest);
        CREATE INDEX IF NOT EXISTS idx_ag_releases_name_published ON agentgear.releases(name, published_at DESC);

        CREATE TABLE IF NOT EXISTS agentgear.mcp_overrides (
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

        CREATE TABLE IF NOT EXISTS agentgear.plugins (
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

        CREATE INDEX IF NOT EXISTS idx_ag_plugins_digest ON agentgear.plugins(digest);

        CREATE TABLE IF NOT EXISTS agentgear.hub_settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_by TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agentgear.service_tokens (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL DEFAULT 'operator',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_used_at TEXT
        );

        CREATE TABLE IF NOT EXISTS agentgear.audit_logs (
          id SERIAL PRIMARY KEY,
          actor TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          details_json TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ag_audit_created ON agentgear.audit_logs(created_at DESC);

        CREATE TABLE IF NOT EXISTS agentgear.usage_events (
          id SERIAL PRIMARY KEY,
          event_type TEXT NOT NULL,
          skill_name TEXT,
          client TEXT,
          actor TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ag_usage_skill ON agentgear.usage_events(skill_name);
        CREATE INDEX IF NOT EXISTS idx_ag_usage_created ON agentgear.usage_events(created_at DESC);

        CREATE TABLE IF NOT EXISTS agentgear.promotion_requests (
          id SERIAL PRIMARY KEY,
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
        CREATE INDEX IF NOT EXISTS idx_ag_promo_status ON agentgear.promotion_requests(status, created_at DESC);

        CREATE TABLE IF NOT EXISTS agentgear.agents (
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

        CREATE TABLE IF NOT EXISTS agentgear.eval_records (
          id SERIAL PRIMARY KEY,
          target_type TEXT NOT NULL,
          target_name TEXT NOT NULL,
          target_version TEXT NOT NULL,
          category TEXT NOT NULL,
          provider TEXT NOT NULL,
          benchmark TEXT NOT NULL,
          score DOUBLE PRECISION,
          passed BOOLEAN NOT NULL DEFAULT TRUE,
          summary TEXT,
          referrer_digest TEXT,
          submitted_by TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ag_eval_target ON agentgear.eval_records(target_type, target_name, id DESC);

        CREATE TABLE IF NOT EXISTS agentgear.custom_mcp_servers (
          name TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          version TEXT NOT NULL DEFAULT '1.0.0',
          remote_url TEXT NOT NULL,
          transport TEXT NOT NULL DEFAULT 'streamable-http',
          category TEXT,
          owner TEXT,
          auth TEXT,
          auth_config_json TEXT,
          icon_url TEXT,
          website_url TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        ALTER TABLE agentgear.custom_mcp_servers ADD COLUMN IF NOT EXISTS auth_config_json TEXT;
        ALTER TABLE agentgear.mcp_overrides ADD COLUMN IF NOT EXISTS auth TEXT;
        ALTER TABLE agentgear.mcp_overrides ADD COLUMN IF NOT EXISTS auth_config_json TEXT;
      `);
    } finally {
      client.release();
    }
  }

  async query(sql: string, params: readonly SqlParam[] = []): Promise<Record<string, unknown>[]> {
    const res = await this.pool.query(sql, [...params]);
    return res.rows as Record<string, unknown>[];
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<number> {
    const res = await this.pool.query(sql, [...params]);
    return res.rowCount ?? 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export class PostgresStorageProvider extends SqlStorageProvider {
  constructor(databaseUrl: string) {
    super(new PostgresDialect(databaseUrl));
  }
}
