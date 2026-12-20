/**
 * PostgreSQL StorageProvider for AgentGear Hub DB.
 * Uses isolated schema `agentgear` so it can safely share a PostgreSQL database
 * with the Official MCP Registry (which uses schema `public`).
 */
import { Pool } from 'pg';
import type {
  AuditLogEntry,
  CallerRole,
  CatalogEntry,
  CustomMcpServerRecord,
  DraftSkillRecord,
  EvalRecord,
  McpServerOverride,
  PromotionRequestRecord,
  PublishedPluginBundle,
  PublishedSkillRelease,
  RegisteredAgentRecord,
  StorageProvider,
  StoredFileEntry,
  StoredServiceToken,
  UsageAnalyticsSummary,
} from './types.js';

export class PostgresStorageProvider implements StorageProvider {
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
          icon_url TEXT,
          website_url TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    } finally {
      client.release();
    }
  }

  private rowToDraft(row: Record<string, unknown>): DraftSkillRecord {
    return {
      owner: String(row.owner),
      name: String(row.name),
      title: String(row.title),
      description: String(row.description),
      tags: JSON.parse(String(row.tags_json || '[]')) as string[],
      mcpServers: JSON.parse(String(row.mcp_servers_json || '[]')) as string[],
      files: JSON.parse(String(row.files_json || '[]')) as StoredFileEntry[],
      autoLearned: Boolean(row.auto_learned),
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private rowToRelease(row: Record<string, unknown>): PublishedSkillRelease {
    return {
      name: String(row.name),
      version: String(row.version),
      digest: String(row.digest),
      ociRef: String(row.oci_ref),
      title: String(row.title),
      description: String(row.description),
      ...(row.license ? { license: String(row.license) } : {}),
      tags: JSON.parse(String(row.tags_json || '[]')) as string[],
      mcpServers: JSON.parse(String(row.mcp_servers_json || '[]')) as string[],
      origin: row.origin === 'git' ? 'git' : 'runtime',
      publishedBy: String(row.published_by),
      ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
      ...(row.source_revision ? { sourceRevision: String(row.source_revision) } : {}),
      configDigest: String(row.config_digest),
      layerDigest: String(row.layer_digest),
      fileCount: Number(row.file_count),
      publishedAt: String(row.published_at),
      deprecated: Boolean(row.deprecated),
      ...(row.signature_digest ? { signatureDigest: String(row.signature_digest) } : {}),
      ...(row.signed_by ? { signedBy: String(row.signed_by) } : {}),
      ...(row.signed_at ? { signedAt: String(row.signed_at) } : {}),
    };
  }

  private rowToPlugin(row: Record<string, unknown>): PublishedPluginBundle {
    return {
      name: String(row.name),
      version: String(row.version),
      digest: String(row.digest),
      ociRef: String(row.oci_ref),
      title: String(row.title),
      description: String(row.description),
      skills: JSON.parse(String(row.skills_json || '[]')) as string[],
      mcpServers: JSON.parse(String(row.mcp_servers_json || '[]')) as string[],
      tags: JSON.parse(String(row.tags_json || '[]')) as string[],
      publishedBy: String(row.published_by),
      configDigest: String(row.config_digest),
      layerDigest: String(row.layer_digest),
      publishedAt: String(row.published_at),
      ...(row.signature_digest ? { signatureDigest: String(row.signature_digest) } : {}),
      ...(row.signed_by ? { signedBy: String(row.signed_by) } : {}),
      ...(row.signed_at ? { signedAt: String(row.signed_at) } : {}),
    };
  }

  async listDrafts(owner: string): Promise<DraftSkillRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.drafts WHERE owner = $1 ORDER BY updated_at DESC',
      [owner.toLowerCase()]
    );
    return (res.rows as Record<string, unknown>[]).map((r) => this.rowToDraft(r));
  }

  async getDraft(owner: string, name: string): Promise<DraftSkillRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.drafts WHERE owner = $1 AND name = $2',
      [owner.toLowerCase(), name.toLowerCase()]
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToDraft(row) : null;
  }

  async upsertDraft(input: {
    owner: string;
    name: string;
    title: string;
    description: string;
    tags: string[];
    mcpServers: string[];
    files: StoredFileEntry[];
    autoLearned?: boolean;
  }): Promise<DraftSkillRecord> {
    const owner = input.owner.toLowerCase();
    const name = input.name.toLowerCase();
    const now = new Date().toISOString();
    const existing = await this.getDraft(owner, name);
    const revision = existing ? existing.revision + 1 : 1;
    const createdAt = existing ? existing.createdAt : now;

    await this.pool.query(
      `INSERT INTO agentgear.drafts
         (owner, name, title, description, tags_json, mcp_servers_json, files_json, auto_learned, revision, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (owner, name) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         tags_json = EXCLUDED.tags_json,
         mcp_servers_json = EXCLUDED.mcp_servers_json,
         files_json = EXCLUDED.files_json,
         auto_learned = EXCLUDED.auto_learned,
         revision = EXCLUDED.revision,
         updated_at = EXCLUDED.updated_at`,
      [
        owner,
        name,
        input.title,
        input.description,
        JSON.stringify(input.tags),
        JSON.stringify(input.mcpServers),
        JSON.stringify(input.files),
        Boolean(input.autoLearned),
        revision,
        createdAt,
        now,
      ]
    );
    return (await this.getDraft(owner, name))!;
  }

  async deleteDraft(owner: string, name: string): Promise<boolean> {
    const res = await this.pool.query(
      'DELETE FROM agentgear.drafts WHERE owner = $1 AND name = $2',
      [owner.toLowerCase(), name.toLowerCase()]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async recordRelease(release: PublishedSkillRelease): Promise<PublishedSkillRelease> {
    await this.pool.query(
      `INSERT INTO agentgear.releases (
         name, version, digest, oci_ref, title, description, license,
         tags_json, mcp_servers_json, origin, published_by,
         source_url, source_revision, config_digest, layer_digest,
         file_count, published_at, deprecated,
         signature_digest, signed_by, signed_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT (name, version) DO UPDATE SET
         digest = EXCLUDED.digest,
         oci_ref = EXCLUDED.oci_ref,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         license = EXCLUDED.license,
         tags_json = EXCLUDED.tags_json,
         mcp_servers_json = EXCLUDED.mcp_servers_json,
         origin = EXCLUDED.origin,
         published_by = EXCLUDED.published_by,
         source_url = EXCLUDED.source_url,
         source_revision = EXCLUDED.source_revision,
         config_digest = EXCLUDED.config_digest,
         layer_digest = EXCLUDED.layer_digest,
         file_count = EXCLUDED.file_count,
         published_at = EXCLUDED.published_at,
         deprecated = EXCLUDED.deprecated,
         signature_digest = EXCLUDED.signature_digest,
         signed_by = EXCLUDED.signed_by,
         signed_at = EXCLUDED.signed_at`,
      [
        release.name,
        release.version,
        release.digest,
        release.ociRef,
        release.title,
        release.description,
        release.license ?? null,
        JSON.stringify(release.tags),
        JSON.stringify(release.mcpServers),
        release.origin,
        release.publishedBy,
        release.sourceUrl ?? null,
        release.sourceRevision ?? null,
        release.configDigest,
        release.layerDigest,
        release.fileCount,
        release.publishedAt,
        Boolean(release.deprecated),
        release.signatureDigest ?? null,
        release.signedBy ?? null,
        release.signedAt ?? null,
      ]
    );
    return release;
  }

  async updateReleaseSignature(
    name: string,
    version: string,
    sig: { signatureDigest: string; signedBy: string; signedAt: string }
  ): Promise<void> {
    await this.pool.query(
      `UPDATE agentgear.releases SET signature_digest = $1, signed_by = $2, signed_at = $3
       WHERE name = $4 AND version = $5`,
      [sig.signatureDigest, sig.signedBy, sig.signedAt, name.toLowerCase(), version]
    );
  }

  async setReleaseDeprecated(name: string, deprecated: boolean, version?: string): Promise<number> {
    const res = version
      ? await this.pool.query(
          'UPDATE agentgear.releases SET deprecated = $1 WHERE name = $2 AND version = $3',
          [deprecated, name.toLowerCase(), version]
        )
      : await this.pool.query(
          'UPDATE agentgear.releases SET deprecated = $1 WHERE name = $2',
          [deprecated, name.toLowerCase()]
        );
    return res.rowCount ?? 0;
  }

  async listCatalog(opts: { query?: string; tag?: string; includeDeprecated?: boolean } = {}): Promise<CatalogEntry[]> {
    const depWhere = opts.includeDeprecated ? '' : 'WHERE deprecated = FALSE';
    const res = await this.pool.query(`
      WITH ranked AS (
        SELECT *,
               ROW_NUMBER() OVER (PARTITION BY name ORDER BY published_at DESC, version DESC) AS rn,
               COUNT(*) OVER (PARTITION BY name) AS version_count
        FROM agentgear.releases
        ${depWhere}
      )
      SELECT * FROM ranked WHERE rn = 1 ORDER BY published_at DESC
    `);

    const q = opts.query?.trim().toLowerCase();
    const tag = opts.tag?.trim().toLowerCase();

    const entries: CatalogEntry[] = (res.rows as Record<string, unknown>[]).map((row) => {
      const rel = this.rowToRelease(row);
      return {
        name: rel.name,
        latestVersion: rel.version,
        digest: rel.digest,
        ociRef: rel.ociRef,
        title: rel.title,
        description: rel.description,
        ...(rel.license ? { license: rel.license } : {}),
        tags: rel.tags,
        mcpServers: rel.mcpServers,
        origin: rel.origin,
        publishedBy: rel.publishedBy,
        publishedAt: rel.publishedAt,
        versionCount: Number(row.version_count || 1),
        ...(rel.signatureDigest ? { signatureDigest: rel.signatureDigest } : {}),
        ...(rel.signedBy ? { signedBy: rel.signedBy } : {}),
        ...(rel.signedAt ? { signedAt: rel.signedAt } : {}),
      };
    });

    return entries.filter((e) => {
      if (tag && !e.tags.map((t) => t.toLowerCase()).includes(tag)) return false;
      if (q) {
        const hay = `${e.name} ${e.title} ${e.description} ${e.tags.join(' ')} ${e.mcpServers.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async listVersions(name: string): Promise<PublishedSkillRelease[]> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.releases WHERE name = $1 ORDER BY published_at DESC, version DESC',
      [name.toLowerCase()]
    );
    return (res.rows as Record<string, unknown>[]).map((r) => this.rowToRelease(r));
  }

  async getRelease(name: string, version?: string): Promise<PublishedSkillRelease | null> {
    const res = version
      ? await this.pool.query(
          'SELECT * FROM agentgear.releases WHERE name = $1 AND version = $2',
          [name.toLowerCase(), version]
        )
      : await this.pool.query(
          'SELECT * FROM agentgear.releases WHERE name = $1 AND deprecated = FALSE ORDER BY published_at DESC, version DESC LIMIT 1',
          [name.toLowerCase()]
        );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToRelease(row) : null;
  }

  async getReleaseByDigest(digest: string): Promise<PublishedSkillRelease | null> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.releases WHERE digest = $1 LIMIT 1',
      [digest]
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToRelease(row) : null;
  }

  async recordPlugin(plugin: PublishedPluginBundle): Promise<PublishedPluginBundle> {
    await this.pool.query(
      `INSERT INTO agentgear.plugins (
         name, version, digest, oci_ref, title, description,
         skills_json, mcp_servers_json, tags_json, published_by,
         config_digest, layer_digest, published_at,
         signature_digest, signed_by, signed_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (name, version) DO UPDATE SET
         digest = EXCLUDED.digest,
         oci_ref = EXCLUDED.oci_ref,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         skills_json = EXCLUDED.skills_json,
         mcp_servers_json = EXCLUDED.mcp_servers_json,
         tags_json = EXCLUDED.tags_json,
         published_by = EXCLUDED.published_by,
         config_digest = EXCLUDED.config_digest,
         layer_digest = EXCLUDED.layer_digest,
         published_at = EXCLUDED.published_at,
         signature_digest = EXCLUDED.signature_digest,
         signed_by = EXCLUDED.signed_by,
         signed_at = EXCLUDED.signed_at`,
      [
        plugin.name,
        plugin.version,
        plugin.digest,
        plugin.ociRef,
        plugin.title,
        plugin.description,
        JSON.stringify(plugin.skills),
        JSON.stringify(plugin.mcpServers),
        JSON.stringify(plugin.tags),
        plugin.publishedBy,
        plugin.configDigest,
        plugin.layerDigest,
        plugin.publishedAt,
        plugin.signatureDigest ?? null,
        plugin.signedBy ?? null,
        plugin.signedAt ?? null,
      ]
    );
    return plugin;
  }

  async listPlugins(opts: { query?: string } = {}): Promise<PublishedPluginBundle[]> {
    const res = await this.pool.query(`
      WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY name ORDER BY published_at DESC, version DESC) AS rn
        FROM agentgear.plugins
      )
      SELECT * FROM ranked WHERE rn = 1 ORDER BY published_at DESC
    `);
    const items = (res.rows as Record<string, unknown>[]).map((r) => this.rowToPlugin(r));
    const q = opts.query?.trim().toLowerCase();
    if (!q) return items;
    return items.filter((p) =>
      `${p.name} ${p.title} ${p.description} ${p.skills.join(' ')} ${p.mcpServers.join(' ')} ${p.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }

  async getPlugin(name: string, version?: string): Promise<PublishedPluginBundle | null> {
    const res = version
      ? await this.pool.query(
          'SELECT * FROM agentgear.plugins WHERE name = $1 AND version = $2',
          [name.toLowerCase(), version]
        )
      : await this.pool.query(
          'SELECT * FROM agentgear.plugins WHERE name = $1 ORDER BY published_at DESC, version DESC LIMIT 1',
          [name.toLowerCase()]
        );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToPlugin(row) : null;
  }

  async getPluginByDigest(digest: string): Promise<PublishedPluginBundle | null> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.plugins WHERE digest = $1 LIMIT 1',
      [digest]
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToPlugin(row) : null;
  }

  async listMcpOverrides(): Promise<McpServerOverride[]> {
    const res = await this.pool.query('SELECT * FROM agentgear.mcp_overrides ORDER BY name ASC');
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      name: String(r.name),
      ...(r.title != null ? { title: String(r.title) } : {}),
      ...(r.description != null ? { description: String(r.description) } : {}),
      ...(r.category != null ? { category: String(r.category) } : {}),
      ...(r.owner != null ? { owner: String(r.owner) } : {}),
      ...(r.tags_json != null ? { tags: JSON.parse(String(r.tags_json)) as string[] } : {}),
      ...(r.notes != null ? { notes: String(r.notes) } : {}),
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    }));
  }

  async upsertMcpOverride(o: McpServerOverride): Promise<McpServerOverride> {
    await this.pool.query(
      `INSERT INTO agentgear.mcp_overrides (name, title, description, category, owner, tags_json, notes, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (name) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         category = EXCLUDED.category,
         owner = EXCLUDED.owner,
         tags_json = EXCLUDED.tags_json,
         notes = EXCLUDED.notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        o.name,
        o.title ?? null,
        o.description ?? null,
        o.category ?? null,
        o.owner ?? null,
        o.tags ? JSON.stringify(o.tags) : null,
        o.notes ?? null,
        o.updatedBy,
        o.updatedAt,
      ]
    );
    return o;
  }

  async deleteMcpOverride(name: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM agentgear.mcp_overrides WHERE name = $1', [name]);
    return (res.rowCount ?? 0) > 0;
  }

  async listCustomMcpServers(): Promise<CustomMcpServerRecord[]> {
    const res = await this.pool.query('SELECT * FROM agentgear.custom_mcp_servers ORDER BY title ASC');
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      name: String(r.name),
      title: String(r.title),
      description: String(r.description || ''),
      version: String(r.version || '1.0.0'),
      remoteUrl: String(r.remote_url),
      transport: String(r.transport || 'streamable-http'),
      ...(r.category ? { category: String(r.category) } : {}),
      ...(r.owner ? { owner: String(r.owner) } : {}),
      ...(r.auth ? { auth: String(r.auth) } : {}),
      ...(r.icon_url ? { iconUrl: String(r.icon_url) } : {}),
      ...(r.website_url ? { websiteUrl: String(r.website_url) } : {}),
      tags: JSON.parse(String(r.tags_json || '[]')) as string[],
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  async upsertCustomMcpServer(server: Omit<CustomMcpServerRecord, 'createdAt' | 'updatedAt'>): Promise<CustomMcpServerRecord> {
    const ex = await this.pool.query('SELECT created_at FROM agentgear.custom_mcp_servers WHERE name = $1', [server.name]);
    const now = new Date().toISOString();
    const createdAt = (ex.rows[0] as { created_at?: string } | undefined)?.created_at || now;
    await this.pool.query(
      `INSERT INTO agentgear.custom_mcp_servers (
         name, title, description, version, remote_url, transport,
         category, owner, auth, icon_url, website_url, tags_json,
         created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (name) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         version = EXCLUDED.version,
         remote_url = EXCLUDED.remote_url,
         transport = EXCLUDED.transport,
         category = EXCLUDED.category,
         owner = EXCLUDED.owner,
         auth = EXCLUDED.auth,
         icon_url = EXCLUDED.icon_url,
         website_url = EXCLUDED.website_url,
         tags_json = EXCLUDED.tags_json,
         updated_at = EXCLUDED.updated_at`,
      [
        server.name,
        server.title,
        server.description || '',
        server.version || '1.0.0',
        server.remoteUrl,
        server.transport || 'streamable-http',
        server.category ?? null,
        server.owner ?? null,
        server.auth ?? null,
        server.iconUrl ?? null,
        server.websiteUrl ?? null,
        JSON.stringify(server.tags || []),
        server.createdBy,
        createdAt,
        now,
      ]
    );
    return { ...server, createdAt, updatedAt: now };
  }

  async deleteCustomMcpServer(name: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM agentgear.custom_mcp_servers WHERE name = $1', [name]);
    return (res.rowCount ?? 0) > 0;
  }

  async getSetting<T>(key: string): Promise<T | null> {
    const res = await this.pool.query('SELECT value_json FROM agentgear.hub_settings WHERE key = $1', [key]);
    const row = res.rows[0] as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  async setSetting(key: string, value: unknown, updatedBy: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO agentgear.hub_settings (key, value_json, updated_by, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [key, JSON.stringify(value), updatedBy, new Date().toISOString()]
    );
  }

  private rowToServiceToken(r: Record<string, unknown>): StoredServiceToken {
    const role = r.role === 'admin' || r.role === 'operator' || r.role === 'viewer' ? (r.role as CallerRole) : 'operator';
    return {
      id: String(r.id),
      name: String(r.name),
      role,
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      ...(r.last_used_at ? { lastUsedAt: String(r.last_used_at) } : {}),
    };
  }

  async listServiceTokens(): Promise<StoredServiceToken[]> {
    const res = await this.pool.query('SELECT * FROM agentgear.service_tokens ORDER BY created_at DESC');
    return (res.rows as Record<string, unknown>[]).map((r) => this.rowToServiceToken(r));
  }

  async createServiceToken(input: {
    id: string;
    name: string;
    tokenHash: string;
    role: CallerRole;
    createdBy: string;
  }): Promise<StoredServiceToken> {
    const now = new Date().toISOString();
    await this.pool.query(
      `INSERT INTO agentgear.service_tokens (id, name, token_hash, role, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [input.id, input.name, input.tokenHash, input.role, input.createdBy, now]
    );
    return {
      id: input.id,
      name: input.name,
      role: input.role,
      createdBy: input.createdBy,
      createdAt: now,
    };
  }

  async findServiceTokenByHash(tokenHash: string): Promise<StoredServiceToken | null> {
    const res = await this.pool.query('SELECT * FROM agentgear.service_tokens WHERE token_hash = $1', [tokenHash]);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToServiceToken(row) : null;
  }

  async touchServiceToken(id: string): Promise<void> {
    await this.pool.query('UPDATE agentgear.service_tokens SET last_used_at = $1 WHERE id = $2', [
      new Date().toISOString(),
      id,
    ]);
  }

  async deleteServiceToken(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM agentgear.service_tokens WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO agentgear.audit_logs (actor, actor_role, action, target_type, target_id, details_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.actor,
        entry.actorRole,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.details ? JSON.stringify(entry.details) : null,
        new Date().toISOString(),
      ]
    );
  }

  async listAuditLogs(opts: { limit?: number; action?: string; actor?: string } = {}): Promise<AuditLogEntry[]> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 100));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.action) {
      params.push(opts.action);
      where.push(`action = $${params.length}`);
    }
    if (opts.actor) {
      params.push(opts.actor.toLowerCase());
      where.push(`actor = $${params.length}`);
    }
    params.push(limit);
    const sql = `SELECT * FROM agentgear.audit_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT $${params.length}`;
    const res = await this.pool.query(sql, params);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id),
      actor: String(r.actor),
      actorRole: String(r.actor_role),
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      ...(r.details_json ? { details: JSON.parse(String(r.details_json)) as Record<string, unknown> } : {}),
      createdAt: String(r.created_at),
    }));
  }

  async recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): Promise<void> {
    await this.pool.query(
      `INSERT INTO agentgear.usage_events (event_type, skill_name, client, actor, created_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [input.eventType, input.skillName ?? null, input.client ?? null, input.actor ?? null, new Date().toISOString()]
    );
  }

  async getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    const [totalRes, recentRes, typeRes, clientRes, skillRes] = await Promise.all([
      this.pool.query('SELECT COUNT(*)::int AS c FROM agentgear.usage_events'),
      this.pool.query('SELECT COUNT(*)::int AS c FROM agentgear.usage_events WHERE created_at >= $1', [sevenDaysAgo]),
      this.pool.query('SELECT event_type, COUNT(*)::int AS c FROM agentgear.usage_events GROUP BY event_type'),
      this.pool.query("SELECT COALESCE(client, 'unknown') AS cl, COUNT(*)::int AS c FROM agentgear.usage_events GROUP BY cl"),
      this.pool.query(`
        SELECT skill_name, COUNT(*)::int AS c, MAX(created_at) AS last_used
        FROM agentgear.usage_events
        WHERE skill_name IS NOT NULL AND skill_name != ''
        GROUP BY skill_name
        ORDER BY c DESC, last_used DESC
      `),
    ]);

    const byEventType: Record<string, number> = {};
    for (const r of typeRes.rows as Array<{ event_type: string; c: number }>) {
      byEventType[r.event_type] = Number(r.c);
    }

    const byClient: Record<string, number> = {};
    for (const r of clientRes.rows as Array<{ cl: string; c: number }>) {
      byClient[r.cl] = Number(r.c);
    }

    const skillCounts: Record<string, number> = {};
    const topSkills: Array<{ skillName: string; count: number; lastUsedAt: string }> = [];
    for (const r of skillRes.rows as Array<{ skill_name: string; c: number; last_used: string }>) {
      skillCounts[r.skill_name] = Number(r.c);
      if (topSkills.length < 15) {
        topSkills.push({ skillName: r.skill_name, count: Number(r.c), lastUsedAt: r.last_used });
      }
    }

    return {
      totalEvents: Number((totalRes.rows[0] as { c?: number } | undefined)?.c || 0),
      last7DaysEvents: Number((recentRes.rows[0] as { c?: number } | undefined)?.c || 0),
      byEventType,
      byClient,
      topSkills,
      skillCounts,
    };
  }

  private rowToPromotion(r: Record<string, unknown>): PromotionRequestRecord {
    const status = r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending';
    return {
      id: Number(r.id),
      owner: String(r.owner),
      skillName: String(r.skill_name),
      ...(r.requested_version ? { requestedVersion: String(r.requested_version) } : {}),
      ...(r.note ? { note: String(r.note) } : {}),
      status,
      ...(r.reviewer ? { reviewer: String(r.reviewer) } : {}),
      ...(r.review_note ? { reviewNote: String(r.review_note) } : {}),
      createdAt: String(r.created_at),
      ...(r.reviewed_at ? { reviewedAt: String(r.reviewed_at) } : {}),
    };
  }

  async createPromotionRequest(input: {
    owner: string;
    skillName: string;
    requestedVersion?: string;
    note?: string;
  }): Promise<PromotionRequestRecord> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO agentgear.promotion_requests (owner, skill_name, requested_version, note, status, created_at)
       VALUES ($1,$2,$3,$4,'pending',$5)
       RETURNING *`,
      [input.owner.toLowerCase(), input.skillName.toLowerCase(), input.requestedVersion ?? null, input.note ?? null, now]
    );
    return this.rowToPromotion(res.rows[0] as Record<string, unknown>);
  }

  async listPromotionRequests(
    opts: { status?: 'pending' | 'approved' | 'rejected'; owner?: string } = {}
  ): Promise<PromotionRequestRecord[]> {
    const where: string[] = [];
    const params: string[] = [];
    if (opts.status) {
      params.push(opts.status);
      where.push(`status = $${params.length}`);
    }
    if (opts.owner) {
      params.push(opts.owner.toLowerCase());
      where.push(`owner = $${params.length}`);
    }
    const sql = `SELECT * FROM agentgear.promotion_requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 100`;
    const res = await this.pool.query(sql, params);
    return (res.rows as Record<string, unknown>[]).map((r) => this.rowToPromotion(r));
  }

  async getPromotionRequest(id: number): Promise<PromotionRequestRecord | null> {
    const res = await this.pool.query('SELECT * FROM agentgear.promotion_requests WHERE id = $1', [id]);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToPromotion(row) : null;
  }

  async updatePromotionRequest(
    id: number,
    update: { status: 'approved' | 'rejected'; reviewer: string; reviewNote?: string }
  ): Promise<PromotionRequestRecord | null> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `UPDATE agentgear.promotion_requests
       SET status = $1, reviewer = $2, review_note = $3, reviewed_at = $4
       WHERE id = $5
       RETURNING *`,
      [update.status, update.reviewer.toLowerCase(), update.reviewNote ?? null, now, id]
    );
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToPromotion(row) : null;
  }

  private rowToAgent(r: Record<string, unknown>): RegisteredAgentRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      version: String(r.version || '1.0.0'),
      description: String(r.description || ''),
      url: String(r.url),
      agentCard: JSON.parse(String(r.agent_card_json || '{}')) as Record<string, unknown>,
      skills: JSON.parse(String(r.skills_json || '[]')) as string[],
      mcpServers: JSON.parse(String(r.mcp_servers_json || '[]')) as string[],
      tags: JSON.parse(String(r.tags_json || '[]')) as string[],
      status: r.status === 'deprecated' ? 'deprecated' : 'active',
      ...(r.owner ? { owner: String(r.owner) } : {}),
      registeredBy: String(r.registered_by),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  async listAgents(opts: { query?: string } = {}): Promise<RegisteredAgentRecord[]> {
    const res = await this.pool.query('SELECT * FROM agentgear.agents ORDER BY updated_at DESC');
    const items = (res.rows as Record<string, unknown>[]).map((r) => this.rowToAgent(r));
    const q = opts.query?.trim().toLowerCase();
    if (!q) return items;
    return items.filter((a) =>
      `${a.id} ${a.name} ${a.description} ${a.url} ${a.skills.join(' ')} ${a.mcpServers.join(' ')} ${a.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }

  async getAgent(id: string): Promise<RegisteredAgentRecord | null> {
    const res = await this.pool.query('SELECT * FROM agentgear.agents WHERE id = $1', [id.toLowerCase()]);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? this.rowToAgent(row) : null;
  }

  async upsertAgent(agent: Omit<RegisteredAgentRecord, 'createdAt' | 'updatedAt'>): Promise<RegisteredAgentRecord> {
    const id = agent.id.toLowerCase();
    const existing = await this.getAgent(id);
    const now = new Date().toISOString();
    const createdAt = existing ? existing.createdAt : now;
    await this.pool.query(
      `INSERT INTO agentgear.agents (
         id, name, version, description, url, agent_card_json,
         skills_json, mcp_servers_json, tags_json, status, owner,
         registered_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         version = EXCLUDED.version,
         description = EXCLUDED.description,
         url = EXCLUDED.url,
         agent_card_json = EXCLUDED.agent_card_json,
         skills_json = EXCLUDED.skills_json,
         mcp_servers_json = EXCLUDED.mcp_servers_json,
         tags_json = EXCLUDED.tags_json,
         status = EXCLUDED.status,
         owner = EXCLUDED.owner,
         registered_by = EXCLUDED.registered_by,
         updated_at = EXCLUDED.updated_at`,
      [
        id,
        agent.name,
        agent.version || '1.0.0',
        agent.description || '',
        agent.url,
        JSON.stringify(agent.agentCard || {}),
        JSON.stringify(agent.skills || []),
        JSON.stringify(agent.mcpServers || []),
        JSON.stringify(agent.tags || []),
        agent.status || 'active',
        agent.owner ?? null,
        agent.registeredBy,
        createdAt,
        now,
      ]
    );
    return (await this.getAgent(id))!;
  }

  async deleteAgent(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM agentgear.agents WHERE id = $1', [id.toLowerCase()]);
    return (res.rowCount ?? 0) > 0;
  }

  async recordEval(ev: Omit<EvalRecord, 'id' | 'createdAt'>): Promise<EvalRecord> {
    const now = new Date().toISOString();
    const res = await this.pool.query(
      `INSERT INTO agentgear.eval_records (
         target_type, target_name, target_version, category, provider,
         benchmark, score, passed, summary, referrer_digest, submitted_by, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING id`,
      [
        ev.targetType,
        ev.targetName.toLowerCase(),
        ev.targetVersion,
        ev.category,
        ev.provider,
        ev.benchmark,
        ev.score ?? null,
        Boolean(ev.passed),
        ev.summary ?? null,
        ev.referrerDigest ?? null,
        ev.submittedBy,
        now,
      ]
    );
    return {
      ...ev,
      targetName: ev.targetName.toLowerCase(),
      id: Number((res.rows[0] as { id: number }).id),
      createdAt: now,
    };
  }

  async listEvals(targetType: 'skill' | 'plugin' | 'agent', targetName: string): Promise<EvalRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM agentgear.eval_records WHERE target_type = $1 AND target_name = $2 ORDER BY id DESC LIMIT 50',
      [targetType, targetName.toLowerCase()]
    );
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id),
      targetType: (r.target_type as 'skill' | 'plugin' | 'agent') || 'skill',
      targetName: String(r.target_name),
      targetVersion: String(r.target_version),
      category: String(r.category),
      provider: String(r.provider),
      benchmark: String(r.benchmark),
      ...(r.score != null ? { score: Number(r.score) } : {}),
      passed: Boolean(r.passed),
      ...(r.summary ? { summary: String(r.summary) } : {}),
      ...(r.referrer_digest ? { referrerDigest: String(r.referrer_digest) } : {}),
      submittedBy: String(r.submitted_by),
      createdAt: String(r.created_at),
    }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
