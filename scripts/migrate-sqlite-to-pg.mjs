#!/usr/bin/env node
/**
 * Idempotent one-time migration script: SQLite (/data/agentgear.db) -> PostgreSQL (schema `agentgear`).
 *
 * Usage:
 *   SQLITE_PATH=/data/agentgear.db DATABASE_URL=postgres://user:pass@host:5432/db node scripts/migrate-sqlite-to-pg.mjs
 *
 * Safe to run multiple times (uses ON CONFLICT DO NOTHING / DO UPDATE).
 * Never prints DATABASE_URL or credentials.
 */
import { DatabaseSync } from 'node:sqlite';
import { PostgresStorageProvider } from '../server/dist/src/storage/postgres.js';
import { Pool } from 'pg';

const sqlitePath = process.env.SQLITE_PATH || '/data/agentgear.db';
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('ERROR: DATABASE_URL environment variable is required');
  process.exit(1);
}

async function main() {
  // 1. Ensure target schema and tables exist via PostgresStorageProvider.init()
  const pgStorage = new PostgresStorageProvider(databaseUrl);
  await pgStorage.init();
  await pgStorage.close();

  const sqlite = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
  const pool = new Pool({ connectionString: databaseUrl });

  const tables = [
    {
      name: 'drafts',
      cols: ['owner', 'name', 'title', 'description', 'tags_json', 'mcp_servers_json', 'files_json', 'auto_learned', 'revision', 'created_at', 'updated_at'],
      boolCols: new Set(['auto_learned']),
      conflict: '(owner, name)',
    },
    {
      name: 'releases',
      cols: [
        'name', 'version', 'digest', 'oci_ref', 'title', 'description', 'license',
        'tags_json', 'mcp_servers_json', 'origin', 'published_by', 'source_url', 'source_revision',
        'config_digest', 'layer_digest', 'file_count', 'published_at', 'deprecated',
        'signature_digest', 'signed_by', 'signed_at',
      ],
      boolCols: new Set(['deprecated']),
      conflict: '(name, version)',
    },
    {
      name: 'mcp_overrides',
      cols: ['name', 'title', 'description', 'category', 'owner', 'tags_json', 'notes', 'updated_by', 'updated_at'],
      boolCols: new Set(),
      conflict: '(name)',
    },
    {
      name: 'plugins',
      cols: [
        'name', 'version', 'digest', 'oci_ref', 'title', 'description',
        'skills_json', 'mcp_servers_json', 'tags_json', 'published_by',
        'config_digest', 'layer_digest', 'published_at', 'signature_digest', 'signed_by', 'signed_at',
      ],
      boolCols: new Set(),
      conflict: '(name, version)',
    },
    {
      name: 'hub_settings',
      cols: ['key', 'value_json', 'updated_by', 'updated_at'],
      boolCols: new Set(),
      conflict: '(key)',
    },
    {
      name: 'service_tokens',
      cols: ['id', 'name', 'token_hash', 'role', 'created_by', 'created_at', 'last_used_at'],
      boolCols: new Set(),
      conflict: '(id)',
    },
    {
      name: 'audit_logs',
      cols: ['id', 'actor', 'actor_role', 'action', 'target_type', 'target_id', 'details_json', 'created_at'],
      boolCols: new Set(),
      conflict: '(id)',
      serialCol: 'id',
    },
    {
      name: 'usage_events',
      cols: ['id', 'event_type', 'skill_name', 'client', 'actor', 'created_at'],
      boolCols: new Set(),
      conflict: '(id)',
      serialCol: 'id',
    },
    {
      name: 'promotion_requests',
      cols: ['id', 'owner', 'skill_name', 'requested_version', 'note', 'status', 'reviewer', 'review_note', 'created_at', 'reviewed_at'],
      boolCols: new Set(),
      conflict: '(id)',
      serialCol: 'id',
    },
    {
      name: 'agents',
      cols: [
        'id', 'name', 'version', 'description', 'url', 'agent_card_json',
        'skills_json', 'mcp_servers_json', 'tags_json', 'status', 'owner',
        'registered_by', 'created_at', 'updated_at',
      ],
      boolCols: new Set(),
      conflict: '(id)',
    },
    {
      name: 'eval_records',
      cols: [
        'id', 'target_type', 'target_name', 'target_version', 'category', 'provider',
        'benchmark', 'score', 'passed', 'summary', 'referrer_digest', 'submitted_by', 'created_at',
      ],
      boolCols: new Set(['passed']),
      conflict: '(id)',
      serialCol: 'id',
    },
    {
      name: 'custom_mcp_servers',
      cols: [
        'name', 'title', 'description', 'version', 'remote_url', 'transport',
        'category', 'owner', 'auth', 'icon_url', 'website_url', 'tags_json',
        'created_by', 'created_at', 'updated_at',
      ],
      boolCols: new Set(),
      conflict: '(name)',
    },
  ];

  const client = await pool.connect();
  try {
    for (const t of tables) {
      let rows = [];
      try {
        rows = sqlite.prepare(`SELECT * FROM ${t.name}`).all();
      } catch {
        console.log(`[migrate] skipping missing sqlite table: ${t.name}`);
        continue;
      }

      let inserted = 0;
      const placeholders = t.cols.map((_, i) => `$${i + 1}`).join(', ');
      const sql = `INSERT INTO agentgear.${t.name} (${t.cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT ${t.conflict} DO NOTHING`;

      for (const row of rows) {
        const vals = t.cols.map((c) => {
          const v = row[c];
          if (v === undefined || v === null) return null;
          if (t.boolCols.has(c)) return Boolean(v);
          return v;
        });
        const res = await client.query(sql, vals);
        inserted += res.rowCount ?? 0;
      }

      if (t.serialCol) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence('agentgear.${t.name}', '${t.serialCol}'), COALESCE((SELECT MAX(${t.serialCol}) FROM agentgear.${t.name}), 1), true)`
        );
      }

      const pgCountRes = await client.query(`SELECT COUNT(*)::int AS c FROM agentgear.${t.name}`);
      const pgCount = pgCountRes.rows[0]?.c ?? 0;
      console.log(`[migrate] ${t.name.padEnd(20)} sqlite=${rows.length} inserted=${inserted} pg_total=${pgCount}`);
    }
  } finally {
    client.release();
    await pool.end();
    sqlite.close();
  }
}

main().catch((err) => {
  console.error('[migrate] failed:', err);
  process.exit(1);
});
