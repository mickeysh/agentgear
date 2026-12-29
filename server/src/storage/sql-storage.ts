/**
 * Shared SQL StorageProvider implementation backed by a thin SqlDialect seam.
 * Both SQLite (Node 26 `node:sqlite`) and PostgreSQL (`pg.Pool`) execute identical
 * repository queries, row mappers, filtering, and analytics through this module.
 */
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

export type SqlParam = string | number | boolean | null;

export interface SqlDialect {
  /** Schema prefix with trailing dot (e.g. "agentgear.") or empty string for SQLite. */
  readonly schemaPrefix: string;
  /** Initialize schema/tables idempotently. */
  init(): Promise<void>;
  /** Execute a query using `$1, $2, ...` placeholders and return rows. */
  query(sql: string, params?: readonly SqlParam[]): Promise<Record<string, unknown>[]>;
  /** Execute a statement using `$1, $2, ...` placeholders and return affected row count. */
  execute(sql: string, params?: readonly SqlParam[]): Promise<number>;
  /** Close underlying connections. */
  close(): Promise<void>;
}

export class SqlStorageProvider implements StorageProvider {
  constructor(private readonly dialect: SqlDialect) {}

  private t(name: string): string {
    return `${this.dialect.schemaPrefix}${name}`;
  }

  async init(): Promise<void> {
    await this.dialect.init();
  }

  async close(): Promise<void> {
    await this.dialect.close();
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

  async listDrafts(owner: string): Promise<DraftSkillRecord[]> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('drafts')} WHERE owner = $1 ORDER BY updated_at DESC`,
      [owner.toLowerCase()]
    );
    return rows.map((r) => this.rowToDraft(r));
  }

  async getDraft(owner: string, name: string): Promise<DraftSkillRecord | null> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('drafts')} WHERE owner = $1 AND name = $2`,
      [owner.toLowerCase(), name.toLowerCase()]
    );
    return rows[0] ? this.rowToDraft(rows[0]) : null;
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

    await this.dialect.execute(
      `INSERT INTO ${this.t('drafts')}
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
    const changes = await this.dialect.execute(
      `DELETE FROM ${this.t('drafts')} WHERE owner = $1 AND name = $2`,
      [owner.toLowerCase(), name.toLowerCase()]
    );
    return changes > 0;
  }

  async recordRelease(release: PublishedSkillRelease): Promise<PublishedSkillRelease> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('releases')} (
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
    await this.dialect.execute(
      `UPDATE ${this.t('releases')} SET signature_digest = $1, signed_by = $2, signed_at = $3
       WHERE name = $4 AND version = $5`,
      [sig.signatureDigest, sig.signedBy, sig.signedAt, name.toLowerCase(), version]
    );
  }

  async setReleaseDeprecated(name: string, deprecated: boolean, version?: string): Promise<number> {
    if (version) {
      return this.dialect.execute(
        `UPDATE ${this.t('releases')} SET deprecated = $1 WHERE name = $2 AND version = $3`,
        [deprecated, name.toLowerCase(), version]
      );
    }
    return this.dialect.execute(
      `UPDATE ${this.t('releases')} SET deprecated = $1 WHERE name = $2`,
      [deprecated, name.toLowerCase()]
    );
  }

  async listCatalog(opts: { query?: string; tag?: string; includeDeprecated?: boolean } = {}): Promise<CatalogEntry[]> {
    const depWhere = opts.includeDeprecated ? '' : 'WHERE deprecated = FALSE';
    const rows = await this.dialect.query(`
      WITH ranked AS (
        SELECT *,
               ROW_NUMBER() OVER (PARTITION BY name ORDER BY published_at DESC, version DESC) AS rn,
               COUNT(*) OVER (PARTITION BY name) AS version_count
        FROM ${this.t('releases')}
        ${depWhere}
      )
      SELECT * FROM ranked WHERE rn = 1 ORDER BY published_at DESC
    `);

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
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('releases')} WHERE name = $1 ORDER BY published_at DESC, version DESC`,
      [name.toLowerCase()]
    );
    return rows.map((r) => this.rowToRelease(r));
  }

  async getRelease(name: string, version?: string): Promise<PublishedSkillRelease | null> {
    const rows = version
      ? await this.dialect.query(
          `SELECT * FROM ${this.t('releases')} WHERE name = $1 AND version = $2`,
          [name.toLowerCase(), version]
        )
      : await this.dialect.query(
          `SELECT * FROM ${this.t('releases')} WHERE name = $1 AND deprecated = FALSE ORDER BY published_at DESC, version DESC LIMIT 1`,
          [name.toLowerCase()]
        );
    return rows[0] ? this.rowToRelease(rows[0]) : null;
  }

  async getReleaseByDigest(digest: string): Promise<PublishedSkillRelease | null> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('releases')} WHERE digest = $1 LIMIT 1`,
      [digest]
    );
    return rows[0] ? this.rowToRelease(rows[0]) : null;
  }

  async recordPlugin(plugin: PublishedPluginBundle): Promise<PublishedPluginBundle> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('plugins')} (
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
    const rows = await this.dialect.query(`
      WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY name ORDER BY published_at DESC, version DESC) AS rn
        FROM ${this.t('plugins')}
      )
      SELECT * FROM ranked WHERE rn = 1 ORDER BY published_at DESC
    `);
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
    const rows = version
      ? await this.dialect.query(
          `SELECT * FROM ${this.t('plugins')} WHERE name = $1 AND version = $2`,
          [name.toLowerCase(), version]
        )
      : await this.dialect.query(
          `SELECT * FROM ${this.t('plugins')} WHERE name = $1 ORDER BY published_at DESC, version DESC LIMIT 1`,
          [name.toLowerCase()]
        );
    return rows[0] ? this.rowToPlugin(rows[0]) : null;
  }

  async getPluginByDigest(digest: string): Promise<PublishedPluginBundle | null> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('plugins')} WHERE digest = $1 LIMIT 1`,
      [digest]
    );
    return rows[0] ? this.rowToPlugin(rows[0]) : null;
  }

  async listMcpOverrides(): Promise<McpServerOverride[]> {
    const rows = await this.dialect.query(`SELECT * FROM ${this.t('mcp_overrides')} ORDER BY name ASC`);
    return rows.map((r) => ({
      name: String(r.name),
      ...(r.title != null ? { title: String(r.title) } : {}),
      ...(r.description != null ? { description: String(r.description) } : {}),
      ...(r.category != null ? { category: String(r.category) } : {}),
      ...(r.owner != null ? { owner: String(r.owner) } : {}),
      ...(r.auth != null ? { auth: String(r.auth) } : {}),
      ...(r.auth_config_json != null ? { authConfig: JSON.parse(String(r.auth_config_json)) } : {}),
      ...(r.tags_json != null ? { tags: JSON.parse(String(r.tags_json)) as string[] } : {}),
      ...(r.notes != null ? { notes: String(r.notes) } : {}),
      updatedBy: String(r.updated_by),
      updatedAt: String(r.updated_at),
    }));
  }

  async upsertMcpOverride(o: McpServerOverride): Promise<McpServerOverride> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('mcp_overrides')} (name, title, description, category, owner, auth, auth_config_json, tags_json, notes, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (name) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         category = EXCLUDED.category,
         owner = EXCLUDED.owner,
         auth = EXCLUDED.auth,
         auth_config_json = EXCLUDED.auth_config_json,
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
        o.auth ?? null,
        o.authConfig ? JSON.stringify(o.authConfig) : null,
        o.tags ? JSON.stringify(o.tags) : null,
        o.notes ?? null,
        o.updatedBy,
        o.updatedAt,
      ]
    );
    return o;
  }

  async deleteMcpOverride(name: string): Promise<boolean> {
    return (await this.dialect.execute(`DELETE FROM ${this.t('mcp_overrides')} WHERE name = $1`, [name])) > 0;
  }

  async listCustomMcpServers(): Promise<CustomMcpServerRecord[]> {
    const rows = await this.dialect.query(`SELECT * FROM ${this.t('custom_mcp_servers')} ORDER BY title ASC`);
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
      ...(r.auth_config_json ? { authConfig: JSON.parse(String(r.auth_config_json)) } : {}),
      ...(r.icon_url ? { iconUrl: String(r.icon_url) } : {}),
      ...(r.website_url ? { websiteUrl: String(r.website_url) } : {}),
      tags: JSON.parse(String(r.tags_json || '[]')) as string[],
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  async upsertCustomMcpServer(server: Omit<CustomMcpServerRecord, 'createdAt' | 'updatedAt'>): Promise<CustomMcpServerRecord> {
    const ex = await this.dialect.query(
      `SELECT created_at FROM ${this.t('custom_mcp_servers')} WHERE name = $1`,
      [server.name]
    );
    const now = new Date().toISOString();
    const createdAt = (ex[0]?.created_at as string | undefined) || now;
    await this.dialect.execute(
      `INSERT INTO ${this.t('custom_mcp_servers')} (
         name, title, description, version, remote_url, transport,
         category, owner, auth, auth_config_json, icon_url, website_url, tags_json,
         created_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (name) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         version = EXCLUDED.version,
         remote_url = EXCLUDED.remote_url,
         transport = EXCLUDED.transport,
         category = EXCLUDED.category,
         owner = EXCLUDED.owner,
         auth = EXCLUDED.auth,
         auth_config_json = EXCLUDED.auth_config_json,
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
        server.authConfig ? JSON.stringify(server.authConfig) : null,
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
    return (await this.dialect.execute(`DELETE FROM ${this.t('custom_mcp_servers')} WHERE name = $1`, [name])) > 0;
  }

  async getSetting<T>(key: string): Promise<T | null> {
    const rows = await this.dialect.query(
      `SELECT value_json FROM ${this.t('hub_settings')} WHERE key = $1`,
      [key]
    );
    const val = rows[0]?.value_json;
    if (!val || typeof val !== 'string') return null;
    try {
      return JSON.parse(val) as T;
    } catch {
      return null;
    }
  }

  async setSetting(key: string, value: unknown, updatedBy: string): Promise<void> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('hub_settings')} (key, value_json, updated_by, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (key) DO UPDATE SET
         value_json = EXCLUDED.value_json,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [key, JSON.stringify(value), updatedBy, new Date().toISOString()]
    );
  }

  async listServiceTokens(): Promise<StoredServiceToken[]> {
    const rows = await this.dialect.query(`SELECT * FROM ${this.t('service_tokens')} ORDER BY created_at DESC`);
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
    await this.dialect.execute(
      `INSERT INTO ${this.t('service_tokens')} (id, name, token_hash, role, created_by, created_at)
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
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('service_tokens')} WHERE token_hash = $1`,
      [tokenHash]
    );
    return rows[0] ? this.rowToServiceToken(rows[0]) : null;
  }

  async touchServiceToken(id: string): Promise<void> {
    await this.dialect.execute(
      `UPDATE ${this.t('service_tokens')} SET last_used_at = $1 WHERE id = $2`,
      [new Date().toISOString(), id]
    );
  }

  async deleteServiceToken(id: string): Promise<boolean> {
    return (await this.dialect.execute(`DELETE FROM ${this.t('service_tokens')} WHERE id = $1`, [id])) > 0;
  }

  async recordAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): Promise<void> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('audit_logs')} (actor, actor_role, action, target_type, target_id, details_json, created_at)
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
    const params: SqlParam[] = [];
    if (opts.action) {
      params.push(opts.action);
      where.push(`action = $${params.length}`);
    }
    if (opts.actor) {
      params.push(opts.actor.toLowerCase());
      where.push(`actor = $${params.length}`);
    }
    params.push(limit);
    const sql = `SELECT * FROM ${this.t('audit_logs')} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT $${params.length}`;
    const rows = await this.dialect.query(sql, params);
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

  async recordUsage(input: { eventType: string; skillName?: string; client?: string; actor?: string }): Promise<void> {
    await this.dialect.execute(
      `INSERT INTO ${this.t('usage_events')} (event_type, skill_name, client, actor, created_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [input.eventType, input.skillName ?? null, input.client ?? null, input.actor ?? null, new Date().toISOString()]
    );
  }

  async getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    const tbl = this.t('usage_events');
    const [totalRows, recentRows, typeRows, clientRows, skillRows] = await Promise.all([
      this.dialect.query(`SELECT COUNT(*) AS c FROM ${tbl}`),
      this.dialect.query(`SELECT COUNT(*) AS c FROM ${tbl} WHERE created_at >= $1`, [sevenDaysAgo]),
      this.dialect.query(`SELECT event_type, COUNT(*) AS c FROM ${tbl} GROUP BY event_type`),
      this.dialect.query(`SELECT COALESCE(client, 'unknown') AS cl, COUNT(*) AS c FROM ${tbl} GROUP BY cl`),
      this.dialect.query(`
        SELECT skill_name, COUNT(*) AS c, MAX(created_at) AS last_used
        FROM ${tbl}
        WHERE skill_name IS NOT NULL AND skill_name != ''
        GROUP BY skill_name
        ORDER BY c DESC, last_used DESC
      `),
    ]);

    const byEventType: Record<string, number> = {};
    for (const r of typeRows) {
      byEventType[String(r.event_type)] = Number(r.c);
    }

    const byClient: Record<string, number> = {};
    for (const r of clientRows) {
      byClient[String(r.cl)] = Number(r.c);
    }

    const skillCounts: Record<string, number> = {};
    const topSkills: Array<{ skillName: string; count: number; lastUsedAt: string }> = [];
    for (const r of skillRows) {
      const skillName = String(r.skill_name);
      const count = Number(r.c);
      skillCounts[skillName] = count;
      if (topSkills.length < 15) {
        topSkills.push({ skillName, count, lastUsedAt: String(r.last_used) });
      }
    }

    return {
      totalEvents: Number(totalRows[0]?.c || 0),
      last7DaysEvents: Number(recentRows[0]?.c || 0),
      byEventType,
      byClient,
      topSkills,
      skillCounts,
    };
  }

  async createPromotionRequest(input: {
    owner: string;
    skillName: string;
    requestedVersion?: string;
    note?: string;
  }): Promise<PromotionRequestRecord> {
    const now = new Date().toISOString();
    const rows = await this.dialect.query(
      `INSERT INTO ${this.t('promotion_requests')} (owner, skill_name, requested_version, note, status, created_at)
       VALUES ($1,$2,$3,$4,'pending',$5)
       RETURNING *`,
      [input.owner.toLowerCase(), input.skillName.toLowerCase(), input.requestedVersion ?? null, input.note ?? null, now]
    );
    return this.rowToPromotion(rows[0]!);
  }

  async listPromotionRequests(
    opts: { status?: 'pending' | 'approved' | 'rejected'; owner?: string } = {}
  ): Promise<PromotionRequestRecord[]> {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (opts.status) {
      params.push(opts.status);
      where.push(`status = $${params.length}`);
    }
    if (opts.owner) {
      params.push(opts.owner.toLowerCase());
      where.push(`owner = $${params.length}`);
    }
    const sql = `SELECT * FROM ${this.t('promotion_requests')} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 100`;
    const rows = await this.dialect.query(sql, params);
    return rows.map((r) => this.rowToPromotion(r));
  }

  async getPromotionRequest(id: number): Promise<PromotionRequestRecord | null> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('promotion_requests')} WHERE id = $1`,
      [id]
    );
    return rows[0] ? this.rowToPromotion(rows[0]) : null;
  }

  async updatePromotionRequest(
    id: number,
    update: { status: 'approved' | 'rejected'; reviewer: string; reviewNote?: string }
  ): Promise<PromotionRequestRecord | null> {
    const now = new Date().toISOString();
    const rows = await this.dialect.query(
      `UPDATE ${this.t('promotion_requests')}
       SET status = $1, reviewer = $2, review_note = $3, reviewed_at = $4
       WHERE id = $5
       RETURNING *`,
      [update.status, update.reviewer.toLowerCase(), update.reviewNote ?? null, now, id]
    );
    return rows[0] ? this.rowToPromotion(rows[0]) : null;
  }

  async listAgents(opts: { query?: string } = {}): Promise<RegisteredAgentRecord[]> {
    const rows = await this.dialect.query(`SELECT * FROM ${this.t('agents')} ORDER BY updated_at DESC`);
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
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('agents')} WHERE id = $1`,
      [id.toLowerCase()]
    );
    return rows[0] ? this.rowToAgent(rows[0]) : null;
  }

  async upsertAgent(agent: Omit<RegisteredAgentRecord, 'createdAt' | 'updatedAt'>): Promise<RegisteredAgentRecord> {
    const id = agent.id.toLowerCase();
    const existing = await this.getAgent(id);
    const now = new Date().toISOString();
    const createdAt = existing ? existing.createdAt : now;
    await this.dialect.execute(
      `INSERT INTO ${this.t('agents')} (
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
    return (await this.dialect.execute(`DELETE FROM ${this.t('agents')} WHERE id = $1`, [id.toLowerCase()])) > 0;
  }

  async recordEval(ev: Omit<EvalRecord, 'id' | 'createdAt'>): Promise<EvalRecord> {
    const now = new Date().toISOString();
    const rows = await this.dialect.query(
      `INSERT INTO ${this.t('eval_records')} (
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
      id: Number(rows[0]!.id),
      createdAt: now,
    };
  }

  async listEvals(targetType: 'skill' | 'plugin' | 'agent', targetName: string): Promise<EvalRecord[]> {
    const rows = await this.dialect.query(
      `SELECT * FROM ${this.t('eval_records')} WHERE target_type = $1 AND target_name = $2 ORDER BY id DESC LIMIT 50`,
      [targetType, targetName.toLowerCase()]
    );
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
}
