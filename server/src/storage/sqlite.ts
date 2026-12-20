/**
 * SQLite-WAL StorageProvider powered by Node 26 built-in `node:sqlite`.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

export class SqliteStorageProvider implements StorageProvider {
  private readonly db: DatabaseSync;

  constructor(sqlitePath: string) {
    if (sqlitePath !== ':memory:') {
      mkdirSync(dirname(sqlitePath), { recursive: true });
    }
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  async init(): Promise<void> {
    // Migration already runs synchronously in constructor for SQLite
  }

  private migrate(): void {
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

    // Idempotent column additions for APS §13 signatures on existing databases
    for (const col of ['signature_digest TEXT', 'signed_by TEXT', 'signed_at TEXT']) {
      try {
        this.db.exec(`ALTER TABLE releases ADD COLUMN ${col};`);
      } catch {
        // column already exists
      }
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
    const stmt = this.db.prepare('SELECT * FROM drafts WHERE owner = ? ORDER BY updated_at DESC');
    return (stmt.all(owner.toLowerCase()) as Record<string, unknown>[]).map((r) => this.rowToDraft(r));
  }

  async getDraft(owner: string, name: string): Promise<DraftSkillRecord | null> {
    const stmt = this.db.prepare('SELECT * FROM drafts WHERE owner = ? AND name = ?');
    const row = stmt.get(owner.toLowerCase(), name.toLowerCase()) as Record<string, unknown> | undefined;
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

    this.db
      .prepare(
        `INSERT INTO drafts (owner, name, title, description, tags_json, mcp_servers_json, files_json, auto_learned, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner, name) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           tags_json = excluded.tags_json,
           mcp_servers_json = excluded.mcp_servers_json,
           files_json = excluded.files_json,
           auto_learned = excluded.auto_learned,
           revision = excluded.revision,
           updated_at = excluded.updated_at`
      )
      .run(
        owner,
        name,
        input.title,
        input.description,
        JSON.stringify(input.tags),
        JSON.stringify(input.mcpServers),
        JSON.stringify(input.files),
        input.autoLearned ? 1 : 0,
        revision,
        createdAt,
        now
      );

    return (await this.getDraft(owner, name))!;
  }

  async deleteDraft(owner: string, name: string): Promise<boolean> {
    const res = this.db
      .prepare('DELETE FROM drafts WHERE owner = ? AND name = ?')
      .run(owner.toLowerCase(), name.toLowerCase());
    return Number(res.changes) > 0;
  }

  async recordRelease(release: PublishedSkillRelease): Promise<PublishedSkillRelease> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO releases (
           name, version, digest, oci_ref, title, description, license,
           tags_json, mcp_servers_json, origin, published_by,
           source_url, source_revision, config_digest, layer_digest,
           file_count, published_at, deprecated,
           signature_digest, signed_by, signed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        release.deprecated ? 1 : 0,
        release.signatureDigest ?? null,
        release.signedBy ?? null,
        release.signedAt ?? null
      );
    return release;
  }

  async updateReleaseSignature(
    name: string,
    version: string,
    sig: { signatureDigest: string; signedBy: string; signedAt: string }
  ): Promise<void> {
    this.db
      .prepare(
        `UPDATE releases SET signature_digest = ?, signed_by = ?, signed_at = ?
         WHERE name = ? AND version = ?`
      )
      .run(sig.signatureDigest, sig.signedBy, sig.signedAt, name.toLowerCase(), version);
  }

  async setReleaseDeprecated(name: string, deprecated: boolean, version?: string): Promise<number> {
    const val = deprecated ? 1 : 0;
    const res = version
      ? this.db.prepare('UPDATE releases SET deprecated = ? WHERE name = ? AND version = ?').run(val, name.toLowerCase(), version)
      : this.db.prepare('UPDATE releases SET deprecated = ? WHERE name = ?').run(val, name.toLowerCase());
    return Number(res.changes);
  }

  async listCatalog(opts: { query?: string; tag?: string; includeDeprecated?: boolean } = {}): Promise<CatalogEntry[]> {
    const depFilter = opts.includeDeprecated ? '' : 'WHERE r.deprecated = 0';
    const subDepFilter = opts.includeDeprecated ? '' : 'AND r3.deprecated = 0';
    const countDepFilter = opts.includeDeprecated ? '' : 'AND r2.deprecated = 0';
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM releases r2 WHERE r2.name = r.name ${countDepFilter}) AS version_count
         FROM releases r
         ${depFilter}
           ${depFilter ? 'AND' : 'WHERE'} r.rowid = (
             SELECT r3.rowid FROM releases r3
             WHERE r3.name = r.name ${subDepFilter}
             ORDER BY r3.published_at DESC, r3.rowid DESC
             LIMIT 1
           )
         ORDER BY r.published_at DESC`
      )
      .all() as Record<string, unknown>[];

    const q = opts.query?.trim().toLowerCase();
    const tag = opts.tag?.trim().toLowerCase();

    const entries: CatalogEntry[] = rows.map((row) => {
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
    const rows = this.db
      .prepare('SELECT * FROM releases WHERE name = ? ORDER BY published_at DESC, rowid DESC')
      .all(name.toLowerCase()) as Record<string, unknown>[];
    return rows.map((r) => this.rowToRelease(r));
  }

  async getRelease(name: string, version?: string): Promise<PublishedSkillRelease | null> {
    const row = version
      ? (this.db
          .prepare('SELECT * FROM releases WHERE name = ? AND version = ?')
          .get(name.toLowerCase(), version) as Record<string, unknown> | undefined)
      : (this.db
          .prepare('SELECT * FROM releases WHERE name = ? AND deprecated = 0 ORDER BY published_at DESC, rowid DESC LIMIT 1')
          .get(name.toLowerCase()) as Record<string, unknown> | undefined);
    return row ? this.rowToRelease(row) : null;
  }

  async getReleaseByDigest(digest: string): Promise<PublishedSkillRelease | null> {
    const row = this.db
      .prepare('SELECT * FROM releases WHERE digest = ? LIMIT 1')
      .get(digest) as Record<string, unknown> | undefined;
    return row ? this.rowToRelease(row) : null;
  }

  async recordPlugin(plugin: PublishedPluginBundle): Promise<PublishedPluginBundle> {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO plugins (
           name, version, digest, oci_ref, title, description,
           skills_json, mcp_servers_json, tags_json, published_by,
           config_digest, layer_digest, published_at,
           signature_digest, signed_by, signed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
        plugin.signedAt ?? null
      );
    return plugin;
  }

  async listPlugins(opts: { query?: string } = {}): Promise<PublishedPluginBundle[]> {
    const rows = this.db
      .prepare(
        `SELECT p.* FROM plugins p
         WHERE p.rowid = (
           SELECT p2.rowid FROM plugins p2
           WHERE p2.name = p.name
           ORDER BY p2.published_at DESC, p2.rowid DESC
           LIMIT 1
         )
         ORDER BY p.published_at DESC`
      )
      .all() as Record<string, unknown>[];
    const items = rows.map((r) => this.rowToPlugin(r));
    const q = opts.query?.trim().toLowerCase();
    if (!q) return items;
    return items.filter((p) =>
      `${p.name} ${p.title} ${p.description} ${p.skills.join(' ')} ${p.mcpServers.join(' ')} ${p.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }

  async getPlugin(name: string, version?: string): Promise<PublishedPluginBundle | null> {
    const row = version
      ? (this.db
          .prepare('SELECT * FROM plugins WHERE name = ? AND version = ?')
          .get(name.toLowerCase(), version) as Record<string, unknown> | undefined)
      : (this.db
          .prepare('SELECT * FROM plugins WHERE name = ? ORDER BY published_at DESC, rowid DESC LIMIT 1')
          .get(name.toLowerCase()) as Record<string, unknown> | undefined);
    return row ? this.rowToPlugin(row) : null;
  }

  async getPluginByDigest(digest: string): Promise<PublishedPluginBundle | null> {
    const row = this.db
      .prepare('SELECT * FROM plugins WHERE digest = ? LIMIT 1')
      .get(digest) as Record<string, unknown> | undefined;
    return row ? this.rowToPlugin(row) : null;
  }

  async listMcpOverrides(): Promise<McpServerOverride[]> {
    const rows = this.db.prepare('SELECT * FROM mcp_overrides ORDER BY name ASC').all() as Record<string, unknown>[];
    return rows.map((r) => ({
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
    this.db
      .prepare(
        `INSERT INTO mcp_overrides (name, title, description, category, owner, tags_json, notes, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           category = excluded.category,
           owner = excluded.owner,
           tags_json = excluded.tags_json,
           notes = excluded.notes,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(
        o.name,
        o.title ?? null,
        o.description ?? null,
        o.category ?? null,
        o.owner ?? null,
        o.tags ? JSON.stringify(o.tags) : null,
        o.notes ?? null,
        o.updatedBy,
        o.updatedAt
      );
    return o;
  }

  async deleteMcpOverride(name: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM mcp_overrides WHERE name = ?').run(name);
    return Number(res.changes) > 0;
  }

  async listCustomMcpServers(): Promise<CustomMcpServerRecord[]> {
    const rows = this.db.prepare('SELECT * FROM custom_mcp_servers ORDER BY title ASC').all() as Record<string, unknown>[];
    return rows.map((r) => ({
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
    const existing = this.db.prepare('SELECT created_at FROM custom_mcp_servers WHERE name = ?').get(server.name) as
      | { created_at?: string }
      | undefined;
    const now = new Date().toISOString();
    const createdAt = existing?.created_at || now;
    this.db
      .prepare(
        `INSERT INTO custom_mcp_servers (
           name, title, description, version, remote_url, transport,
           category, owner, auth, icon_url, website_url, tags_json,
           created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           version = excluded.version,
           remote_url = excluded.remote_url,
           transport = excluded.transport,
           category = excluded.category,
           owner = excluded.owner,
           auth = excluded.auth,
           icon_url = excluded.icon_url,
           website_url = excluded.website_url,
           tags_json = excluded.tags_json,
           updated_at = excluded.updated_at`
      )
      .run(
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
        now
      );
    return { ...server, createdAt, updatedAt: now };
  }

  async deleteCustomMcpServer(name: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM custom_mcp_servers WHERE name = ?').run(name);
    return Number(res.changes) > 0;
  }

  // ---- Runtime Hub Settings ----

  async getSetting<T>(key: string): Promise<T | null> {
    const row = this.db.prepare('SELECT value_json FROM hub_settings WHERE key = ?').get(key) as
      | { value_json?: string }
      | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  async setSetting(key: string, value: unknown, updatedBy: string): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO hub_settings (key, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), updatedBy, new Date().toISOString());
  }

  // ---- Service Tokens ----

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
    const rows = this.db.prepare('SELECT * FROM service_tokens ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToServiceToken(r));
  }

  async createServiceToken(input: {
    id: string;
    name: string;
    tokenHash: string;
    role: CallerRole;
    createdBy: string;
  }): Promise<StoredServiceToken> {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO service_tokens (id, name, token_hash, role, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.id, input.name, input.tokenHash, input.role, input.createdBy, now);
    return {
      id: input.id,
      name: input.name,
      role: input.role,
      createdBy: input.createdBy,
      createdAt: now,
    };
  }

  async findServiceTokenByHash(tokenHash: string): Promise<StoredServiceToken | null> {
    const row = this.db.prepare('SELECT * FROM service_tokens WHERE token_hash = ?').get(tokenHash) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToServiceToken(row) : null;
  }

  async touchServiceToken(id: string): Promise<void> {
    this.db.prepare('UPDATE service_tokens SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  async deleteServiceToken(id: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM service_tokens WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // ---- Audit Logs ----

  async recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO audit_logs (actor, actor_role, action, target_type, target_id, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.actor,
        entry.actorRole,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.details ? JSON.stringify(entry.details) : null,
        new Date().toISOString()
      );
  }

  async listAuditLogs(opts: { limit?: number; action?: string; actor?: string } = {}): Promise<AuditLogEntry[]> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 100));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.action) {
      where.push('action = ?');
      params.push(opts.action);
    }
    if (opts.actor) {
      where.push('actor = ?');
      params.push(opts.actor.toLowerCase());
    }
    const sql = `SELECT * FROM audit_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({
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

  // ---- Usage Analytics ----

  async recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO usage_events (event_type, skill_name, client, actor, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        input.eventType,
        input.skillName ?? null,
        input.client ?? null,
        input.actor ?? null,
        new Date().toISOString()
      );
  }

  async getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    const totalRow = this.db.prepare('SELECT COUNT(*) AS c FROM usage_events').get() as { c?: number };
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    const recentRow = this.db.prepare('SELECT COUNT(*) AS c FROM usage_events WHERE created_at >= ?').get(sevenDaysAgo) as {
      c?: number;
    };

    const typeRows = this.db
      .prepare('SELECT event_type, COUNT(*) AS c FROM usage_events GROUP BY event_type')
      .all() as Array<{ event_type: string; c: number }>;
    const byEventType: Record<string, number> = {};
    for (const r of typeRows) byEventType[r.event_type] = Number(r.c);

    const clientRows = this.db
      .prepare("SELECT COALESCE(client, 'unknown') AS cl, COUNT(*) AS c FROM usage_events GROUP BY cl")
      .all() as Array<{ cl: string; c: number }>;
    const byClient: Record<string, number> = {};
    for (const r of clientRows) byClient[r.cl] = Number(r.c);

    const skillRows = this.db
      .prepare(
        `SELECT skill_name, COUNT(*) AS c, MAX(created_at) AS last_used
         FROM usage_events
         WHERE skill_name IS NOT NULL AND skill_name != ''
         GROUP BY skill_name
         ORDER BY c DESC, last_used DESC`
      )
      .all() as Array<{ skill_name: string; c: number; last_used: string }>;

    const skillCounts: Record<string, number> = {};
    const topSkills: Array<{ skillName: string; count: number; lastUsedAt: string }> = [];
    for (const r of skillRows) {
      skillCounts[r.skill_name] = Number(r.c);
      if (topSkills.length < 15) {
        topSkills.push({ skillName: r.skill_name, count: Number(r.c), lastUsedAt: r.last_used });
      }
    }

    return {
      totalEvents: Number(totalRow?.c || 0),
      last7DaysEvents: Number(recentRow?.c || 0),
      byEventType,
      byClient,
      topSkills,
      skillCounts,
    };
  }

  // ---- Promotion / Approval Workflow ----

  private rowToPromotion(r: Record<string, unknown>): PromotionRequestRecord {
    const status =
      r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending';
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
    const res = this.db
      .prepare(
        `INSERT INTO promotion_requests (owner, skill_name, requested_version, note, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`
      )
      .run(
        input.owner.toLowerCase(),
        input.skillName.toLowerCase(),
        input.requestedVersion ?? null,
        input.note ?? null,
        now
      );
    return (await this.getPromotionRequest(Number(res.lastInsertRowid)))!;
  }

  async listPromotionRequests(opts: { status?: 'pending' | 'approved' | 'rejected'; owner?: string } = {}): Promise<PromotionRequestRecord[]> {
    const where: string[] = [];
    const params: string[] = [];
    if (opts.status) {
      where.push('status = ?');
      params.push(opts.status);
    }
    if (opts.owner) {
      where.push('owner = ?');
      params.push(opts.owner.toLowerCase());
    }
    const sql = `SELECT * FROM promotion_requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 100`;
    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => this.rowToPromotion(r));
  }

  async getPromotionRequest(id: number): Promise<PromotionRequestRecord | null> {
    const row = this.db.prepare('SELECT * FROM promotion_requests WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToPromotion(row) : null;
  }

  async updatePromotionRequest(
    id: number,
    update: { status: 'approved' | 'rejected'; reviewer: string; reviewNote?: string }
  ): Promise<PromotionRequestRecord | null> {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE promotion_requests SET status = ?, reviewer = ?, review_note = ?, reviewed_at = ?
         WHERE id = ?`
      )
      .run(update.status, update.reviewer.toLowerCase(), update.reviewNote ?? null, now, id);
    if (Number(res.changes) === 0) return null;
    return this.getPromotionRequest(id);
  }

  // ---- A2A AgentCard Registry ----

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
    const rows = this.db.prepare('SELECT * FROM agents ORDER BY updated_at DESC').all() as Record<string, unknown>[];
    const items = rows.map((r) => this.rowToAgent(r));
    const q = opts.query?.trim().toLowerCase();
    if (!q) return items;
    return items.filter((a) =>
      `${a.id} ${a.name} ${a.description} ${a.url} ${a.skills.join(' ')} ${a.mcpServers.join(' ')} ${a.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    );
  }

  async getAgent(id: string): Promise<RegisteredAgentRecord | null> {
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id.toLowerCase()) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToAgent(row) : null;
  }

  async upsertAgent(agent: Omit<RegisteredAgentRecord, 'createdAt' | 'updatedAt'>): Promise<RegisteredAgentRecord> {
    const id = agent.id.toLowerCase();
    const existing = await this.getAgent(id);
    const now = new Date().toISOString();
    const createdAt = existing ? existing.createdAt : now;
    this.db
      .prepare(
        `INSERT INTO agents (
           id, name, version, description, url, agent_card_json,
           skills_json, mcp_servers_json, tags_json, status, owner,
           registered_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           version = excluded.version,
           description = excluded.description,
           url = excluded.url,
           agent_card_json = excluded.agent_card_json,
           skills_json = excluded.skills_json,
           mcp_servers_json = excluded.mcp_servers_json,
           tags_json = excluded.tags_json,
           status = excluded.status,
           owner = excluded.owner,
           registered_by = excluded.registered_by,
           updated_at = excluded.updated_at`
      )
      .run(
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
        now
      );
    return (await this.getAgent(id))!;
  }

  async deleteAgent(id: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM agents WHERE id = ?').run(id.toLowerCase());
    return Number(res.changes) > 0;
  }

  // ---- External Evaluation Signals (APS §13) ----

  async recordEval(ev: Omit<EvalRecord, 'id' | 'createdAt'>): Promise<EvalRecord> {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO eval_records (
           target_type, target_name, target_version, category, provider,
           benchmark, score, passed, summary, referrer_digest, submitted_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ev.targetType,
        ev.targetName.toLowerCase(),
        ev.targetVersion,
        ev.category,
        ev.provider,
        ev.benchmark,
        ev.score ?? null,
        ev.passed ? 1 : 0,
        ev.summary ?? null,
        ev.referrerDigest ?? null,
        ev.submittedBy,
        now
      );
    return {
      ...ev,
      targetName: ev.targetName.toLowerCase(),
      id: Number(res.lastInsertRowid),
      createdAt: now,
    };
  }

  async listEvals(targetType: 'skill' | 'plugin' | 'agent', targetName: string): Promise<EvalRecord[]> {
    const rows = this.db
      .prepare('SELECT * FROM eval_records WHERE target_type = ? AND target_name = ? ORDER BY id DESC LIMIT 50')
      .all(targetType, targetName.toLowerCase()) as Record<string, unknown>[];
    return rows.map((r) => ({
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
    this.db.close();
  }
}
