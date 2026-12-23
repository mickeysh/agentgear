/**
 * Idempotent, surgical config file editors for JSON, TOML (Codex CLI), and YAML (Hermes Agent).
 * Never clobbers unrelated user settings and accurately reports created / updated / unchanged / removed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { parseDocument } from 'yaml';
import type { AgentId, FileChange, McpServerSpec } from './types.js';

function ensureParentDir(filePath: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

export type JsonEntryFormatter = (srv: McpServerSpec) => Record<string, unknown>;

export function mergeJsonMcpConfig(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  rootKey: string;
  servers: readonly McpServerSpec[];
  formatEntry: JsonEntryFormatter;
}): FileChange {
  const existed = existsSync(opts.filePath);
  let doc: Record<string, unknown> = {};
  let rawBefore = '';

  if (existed) {
    rawBefore = readFileSync(opts.filePath, 'utf8');
    if (rawBefore.trim()) {
      try {
        const parsed = JSON.parse(rawBefore);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          doc = parsed as Record<string, unknown>;
        }
      } catch {
        throw new Error(`Invalid JSON in ${opts.filePath}; refusing to overwrite.`);
      }
    }
  }

  const existingSection =
    doc[opts.rootKey] && typeof doc[opts.rootKey] === 'object' && !Array.isArray(doc[opts.rootKey])
      ? { ...(doc[opts.rootKey] as Record<string, unknown>) }
      : {};

  let changedCount = 0;
  for (const srv of opts.servers) {
    const nextVal = opts.formatEntry(srv);
    if (JSON.stringify(existingSection[srv.key]) !== JSON.stringify(nextVal)) {
      existingSection[srv.key] = nextVal;
      changedCount++;
    }
  }

  if (existed && changedCount === 0) {
    return {
      agentId: opts.agentId,
      agentLabel: opts.agentLabel,
      path: opts.filePath,
      status: 'unchanged',
    };
  }

  doc[opts.rootKey] = existingSection;
  const rawAfter = stableJson(doc);
  if (existed && rawAfter === rawBefore) {
    return {
      agentId: opts.agentId,
      agentLabel: opts.agentLabel,
      path: opts.filePath,
      status: 'unchanged',
    };
  }

  ensureParentDir(opts.filePath);
  writeFileSync(opts.filePath, rawAfter, 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: existed ? 'updated' : 'created',
    detail: `+${changedCount || opts.servers.length} MCP server${(changedCount || opts.servers.length) === 1 ? '' : 's'}`,
  };
}

export function removeJsonMcpKeys(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  rootKey: string;
  keys: readonly string[];
}): FileChange {
  if (!existsSync(opts.filePath)) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  const rawBefore = readFileSync(opts.filePath, 'utf8');
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(rawBefore) as Record<string, unknown>;
  } catch {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  const section =
    doc[opts.rootKey] && typeof doc[opts.rootKey] === 'object' && !Array.isArray(doc[opts.rootKey])
      ? { ...(doc[opts.rootKey] as Record<string, unknown>) }
      : null;
  if (!section) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }

  let removed = 0;
  for (const key of opts.keys) {
    if (key in section) {
      delete section[key];
      removed++;
    }
  }
  if (removed === 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  doc[opts.rootKey] = section;
  writeFileSync(opts.filePath, stableJson(doc), 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: 'removed',
    detail: `-${removed} MCP server${removed === 1 ? '' : 's'}`,
  };
}

export function mergeTomlMcpConfig(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  servers: readonly McpServerSpec[];
}): FileChange {
  const existed = existsSync(opts.filePath);
  let doc: Record<string, unknown> = {};
  if (existed) {
    const raw = readFileSync(opts.filePath, 'utf8');
    if (raw.trim()) {
      doc = parseToml(raw) as Record<string, unknown>;
    }
  }

  const section =
    doc.mcp_servers && typeof doc.mcp_servers === 'object' && !Array.isArray(doc.mcp_servers)
      ? { ...(doc.mcp_servers as Record<string, unknown>) }
      : {};

  let changedCount = 0;
  for (const srv of opts.servers) {
    const nextVal: Record<string, unknown> = { url: srv.url };
    if (srv.headers && Object.keys(srv.headers).length > 0) {
      nextVal.http_headers = srv.headers;
    }
    if (JSON.stringify(section[srv.key]) !== JSON.stringify(nextVal)) {
      section[srv.key] = nextVal;
      changedCount++;
    }
  }

  if (existed && changedCount === 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }

  doc.mcp_servers = section;
  ensureParentDir(opts.filePath);
  writeFileSync(opts.filePath, stringifyToml(doc) + '\n', 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: existed ? 'updated' : 'created',
    detail: `+${changedCount || opts.servers.length} MCP server${(changedCount || opts.servers.length) === 1 ? '' : 's'}`,
  };
}

export function removeTomlMcpKeys(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  keys: readonly string[];
}): FileChange {
  if (!existsSync(opts.filePath)) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  const doc = parseToml(readFileSync(opts.filePath, 'utf8')) as Record<string, unknown>;
  const section =
    doc.mcp_servers && typeof doc.mcp_servers === 'object' && !Array.isArray(doc.mcp_servers)
      ? { ...(doc.mcp_servers as Record<string, unknown>) }
      : null;
  if (!section) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  let removed = 0;
  for (const key of opts.keys) {
    if (key in section) {
      delete section[key];
      removed++;
    }
  }
  if (removed === 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  doc.mcp_servers = section;
  writeFileSync(opts.filePath, stringifyToml(doc) + '\n', 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: 'removed',
    detail: `-${removed} MCP server${removed === 1 ? '' : 's'}`,
  };
}

export function mergeYamlMcpConfig(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  servers: readonly McpServerSpec[];
}): FileChange {
  const existed = existsSync(opts.filePath);
  const rawBefore = existed ? readFileSync(opts.filePath, 'utf8') : '';
  const doc = parseDocument(rawBefore.trim() ? rawBefore : '{}', { uniqueKeys: false });
  if (doc.errors.length > 0) {
    throw new Error(
      `Invalid YAML in ${opts.filePath} (${doc.errors[0].message.split('\n')[0]}); refusing to overwrite.`
    );
  }

  let changedCount = 0;
  for (const srv of opts.servers) {
    const nextVal: Record<string, unknown> = {
      url: srv.url,
      ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
    };
    const existing = doc.getIn(['mcp_servers', srv.key], true);
    const existingJs =
      existing && typeof existing === 'object' && 'toJSON' in existing
        ? (existing as { toJSON: () => unknown }).toJSON()
        : existing;
    if (JSON.stringify(existingJs) !== JSON.stringify(nextVal)) {
      doc.setIn(['mcp_servers', srv.key], nextVal);
      changedCount++;
    }
  }

  if (existed && changedCount === 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }

  ensureParentDir(opts.filePath);
  writeFileSync(opts.filePath, doc.toString(), 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: existed ? 'updated' : 'created',
    detail: `+${changedCount || opts.servers.length} MCP server${(changedCount || opts.servers.length) === 1 ? '' : 's'}`,
  };
}

export function removeYamlMcpKeys(opts: {
  agentId: AgentId;
  agentLabel: string;
  filePath: string;
  keys: readonly string[];
}): FileChange {
  if (!existsSync(opts.filePath)) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  const raw = readFileSync(opts.filePath, 'utf8');
  const doc = parseDocument(raw.trim() ? raw : '{}', { uniqueKeys: false });
  if (doc.errors.length > 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  let removed = 0;
  for (const key of opts.keys) {
    if (doc.hasIn(['mcp_servers', key])) {
      doc.deleteIn(['mcp_servers', key]);
      removed++;
    }
  }
  if (removed === 0) {
    return { agentId: opts.agentId, agentLabel: opts.agentLabel, path: opts.filePath, status: 'unchanged' };
  }
  writeFileSync(opts.filePath, doc.toString(), 'utf8');
  return {
    agentId: opts.agentId,
    agentLabel: opts.agentLabel,
    path: opts.filePath,
    status: 'removed',
    detail: `-${removed} MCP server${removed === 1 ? '' : 's'}`,
  };
}
