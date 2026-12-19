/**
 * SQLite-WAL StorageProvider powered by Node 26 built-in `node:sqlite`.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  CatalogEntry,
  DraftSkillRecord,
  McpServerOverride,
  PublishedPluginBundle,
  PublishedSkillRelease,
  StorageProvider,
  StoredFileEntry,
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

  listDrafts(owner: string): DraftSkillRecord[] {
    const stmt = this.db.prepare('SELECT * FROM drafts WHERE owner = ? ORDER BY updated_at DESC');
    return (stmt.all(owner.toLowerCase()) as Record<string, unknown>[]).map((r) => this.rowToDraft(r));
  }

  getDraft(owner: string, name: string): DraftSkillRecord | null {
    const stmt = this.db.prepare('SELECT * FROM drafts WHERE owner = ? AND name = ?');
    const row = stmt.get(owner.toLowerCase(), name.toLowerCase()) as Record<string, unknown> | undefined;
    return row ? this.rowToDraft(row) : null;
  }

  upsertDraft(input: {
    owner: string;
    name: string;
    title: string;
    description: string;
    tags: string[];
    mcpServers: string[];
    files: StoredFileEntry[];
    autoLearned?: boolean;
  }): DraftSkillRecord {
    const owner = input.owner.toLowerCase();
    const name = input.name.toLowerCase();
    const now = new Date().toISOString();
    const existing = this.getDraft(owner, name);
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

    return this.getDraft(owner, name)!;
  }

  deleteDraft(owner: string, name: string): boolean {
    const res = this.db
      .prepare('DELETE FROM drafts WHERE owner = ? AND name = ?')
      .run(owner.toLowerCase(), name.toLowerCase());
    return Number(res.changes) > 0;
  }

  recordRelease(release: PublishedSkillRelease): PublishedSkillRelease {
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

  updateReleaseSignature(
    name: string,
    version: string,
    sig: { signatureDigest: string; signedBy: string; signedAt: string }
  ): void {
    this.db
      .prepare(
        `UPDATE releases SET signature_digest = ?, signed_by = ?, signed_at = ?
         WHERE name = ? AND version = ?`
      )
      .run(sig.signatureDigest, sig.signedBy, sig.signedAt, name.toLowerCase(), version);
  }

  listCatalog(opts: { query?: string; tag?: string } = {}): CatalogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM releases r2 WHERE r2.name = r.name AND r2.deprecated = 0) AS version_count
         FROM releases r
         WHERE r.deprecated = 0
           AND r.rowid = (
             SELECT r3.rowid FROM releases r3
             WHERE r3.name = r.name AND r3.deprecated = 0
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

  listVersions(name: string): PublishedSkillRelease[] {
    const rows = this.db
      .prepare('SELECT * FROM releases WHERE name = ? ORDER BY published_at DESC, rowid DESC')
      .all(name.toLowerCase()) as Record<string, unknown>[];
    return rows.map((r) => this.rowToRelease(r));
  }

  getRelease(name: string, version?: string): PublishedSkillRelease | null {
    const row = version
      ? (this.db
          .prepare('SELECT * FROM releases WHERE name = ? AND version = ?')
          .get(name.toLowerCase(), version) as Record<string, unknown> | undefined)
      : (this.db
          .prepare('SELECT * FROM releases WHERE name = ? AND deprecated = 0 ORDER BY published_at DESC, rowid DESC LIMIT 1')
          .get(name.toLowerCase()) as Record<string, unknown> | undefined);
    return row ? this.rowToRelease(row) : null;
  }

  getReleaseByDigest(digest: string): PublishedSkillRelease | null {
    const row = this.db
      .prepare('SELECT * FROM releases WHERE digest = ? LIMIT 1')
      .get(digest) as Record<string, unknown> | undefined;
    return row ? this.rowToRelease(row) : null;
  }

  recordPlugin(plugin: PublishedPluginBundle): PublishedPluginBundle {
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

  listPlugins(opts: { query?: string } = {}): PublishedPluginBundle[] {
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

  getPlugin(name: string, version?: string): PublishedPluginBundle | null {
    const row = version
      ? (this.db
          .prepare('SELECT * FROM plugins WHERE name = ? AND version = ?')
          .get(name.toLowerCase(), version) as Record<string, unknown> | undefined)
      : (this.db
          .prepare('SELECT * FROM plugins WHERE name = ? ORDER BY published_at DESC, rowid DESC LIMIT 1')
          .get(name.toLowerCase()) as Record<string, unknown> | undefined);
    return row ? this.rowToPlugin(row) : null;
  }

  getPluginByDigest(digest: string): PublishedPluginBundle | null {
    const row = this.db
      .prepare('SELECT * FROM plugins WHERE digest = ? LIMIT 1')
      .get(digest) as Record<string, unknown> | undefined;
    return row ? this.rowToPlugin(row) : null;
  }

  listMcpOverrides(): McpServerOverride[] {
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

  upsertMcpOverride(o: McpServerOverride): McpServerOverride {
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

  deleteMcpOverride(name: string): boolean {
    const res = this.db.prepare('DELETE FROM mcp_overrides WHERE name = ?').run(name);
    return Number(res.changes) > 0;
  }

  close(): void {
    this.db.close();
  }
}
