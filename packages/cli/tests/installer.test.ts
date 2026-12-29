/**
 * Tests for ZIP archive verification/extraction, dependency resolution,
 * searchable multi-select filtering/viewport, and end-to-end deploy + remove.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AgentGearHubClient } from '../src/api/hub-client.js';
import { parseMarketplaceArchive } from '../src/installer/archive.js';
import { executeDeploy, executeRemove } from '../src/installer/deploy.js';
import { loadLockfile } from '../src/installer/lockfile.js';
import {
  buildAuthHeadersFromEnv,
  buildHubMcpSpec,
  collectPluginCoveredSkills,
  findRecommendedMcpServers,
  resolveMcpAuthConfig,
  toMcpServerSpec,
} from '../src/installer/resolver.js';
import { computeViewport, filterSearchableItems } from '../src/ui/searchable-multiselect.js';

/** Minimal valid STORE-mode ZIP builder for self-contained tests. */
function makeTestZip(files: Array<{ path: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.path, 'utf8');
    const dataBuf = Buffer.from(f.content, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('parseMarketplaceArchive verifies SHA-256, extracts skills & .mcp.json, rejects path traversal', () => {
  const zip = makeTestZip([
    { path: '.claude-plugin/plugin.json', content: '{"name":"sre-pack"}' },
    { path: '.mcp.json', content: JSON.stringify({ mcpServers: { prom: { type: 'http', url: 'https://prom.test/mcp' } } }) },
    { path: 'skills/k8s-triage/SKILL.md', content: '# K8s Triage\nCheck pods.' },
  ]);
  const sha = createHash('sha256').update(zip).digest('hex');

  const parsed = parseMarketplaceArchive(zip, sha);
  assert.equal(parsed.skills.size, 1);
  assert.equal(parsed.skills.get('k8s-triage')?.[0].relPath, 'SKILL.md');
  assert.equal(parsed.mcpServers.prom.url, 'https://prom.test/mcp');

  assert.throws(() => parseMarketplaceArchive(zip, 'deadbeef'), /SHA-256 mismatch/);

  const evilZip = makeTestZip([{ path: '../escape.txt', content: 'nope' }]);
  assert.throws(() => parseMarketplaceArchive(evilZip), /Path traversal/);
});

test('searchable multi-select filtering & viewport windowing scales to 100+ items', () => {
  const items = Array.from({ length: 120 }, (_, i) => ({
    value: `skill-${i}`,
    label: `skill-${i}`,
    hint: i % 3 === 0 ? 'k8s diagnostics' : 'general utility',
    visibility: (i % 2 === 0 ? 'public' : 'internal') as 'public' | 'internal',
  }));
  const selected = new Set(['skill-0', 'skill-3']);

  const k8sPublic = filterSearchableItems(items, 'k8s', 'public', selected);
  assert.equal(k8sPublic.length, 20);
  assert.equal(filterSearchableItems(items, '', 'selected', selected).length, 2);

  const vp = computeViewport(120, 50, 10);
  assert.equal(vp.end - vp.start, 10);
  assert.equal(vp.above, 45);
  assert.equal(vp.below, 65);
});

test('dependency resolver expands plugin coverage and finds missing recommended MCP servers', () => {
  const plugins = [
    {
      name: 'sre-kit',
      version: '1.0.0',
      digest: 'sha256:aaa',
      ociRef: 'reg/sre-kit:1.0.0',
      description: 'SRE',
      tags: [],
      skills: [{ name: 'k8s-triage' }, { name: 'pod-logs' }],
      mcpServers: ['io.k8s/kubernetes'],
    },
  ];
  const covered = collectPluginCoveredSkills(plugins);
  assert.equal(covered.get('k8s-triage'), 'sre-kit');
  assert.equal(covered.get('pod-logs'), 'sre-kit');

  const recommended = findRecommendedMcpServers({
    selectedPlugins: plugins,
    selectedSkills: [],
    selectedMcpNames: new Set(),
    allMcpServers: [
      {
        name: 'io.k8s/kubernetes',
        title: 'Kubernetes',
        description: 'K8s',
        version: '1.0.0',
        remoteUrl: 'https://k8s.test/mcp',
        transport: 'http',
        tags: [],
        linkedSkills: ['k8s-triage'],
      },
    ],
  });
  assert.equal(recommended.length, 1);
  assert.equal(recommended[0].name, 'io.k8s/kubernetes');
});

test('executeDeploy and executeRemove work end-to-end across multiple agents with shared skill dir deduplication', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentgear-cli-deploy-'));
  const homeDir = join(dir, 'home');
  const cwd = join(dir, 'repo');
  const configDir = join(dir, 'config');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });

  const skillZip = makeTestZip([
    { path: 'skills/sql-safe/SKILL.md', content: '# SQL Safe\nUse read-only queries.' },
  ]);
  const skillSha = createHash('sha256').update(skillZip).digest('hex');

  const client = new AgentGearHubClient({
    baseUrl: 'https://hub.example.test',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/marketplace/archives/')) {
        return new Response(new Uint8Array(skillZip), {
          status: 200,
          headers: { 'Content-Type': 'application/zip', 'X-Content-SHA256': skillSha },
        });
      }
      return new Response('not found', { status: 404 });
    },
  });

  try {
    const ctx = { homeDir, cwd, platform: 'linux' as const, env: { PATH: '' } };
    const result = await executeDeploy({
      client,
      agents: ['claude-code', 'cursor', 'codex'],
      scope: 'global',
      mcpServers: [buildHubMcpSpec('https://hub.example.test')],
      plugins: [],
      skills: [
        {
          name: 'sql-safe',
          version: '1.0.0',
          digest: 'sha256:skill123',
          ociRef: 'reg/sql-safe:1.0.0',
          description: 'Safe SQL',
          tags: ['sql'],
          mcpServers: [],
          isPublic: true,
        },
      ],
      ctx,
      configDir,
    });

    assert.deepEqual(result.installedSkills, ['sql-safe']);
    assert.deepEqual(result.installedMcps, ['agentgear']);
    assert.equal(existsSync(join(homeDir, '.claude', 'skills', 'sql-safe', 'SKILL.md')), true);
    assert.equal(existsSync(join(homeDir, '.agents', 'skills', 'sql-safe', 'SKILL.md')), true);
    assert.equal(readFileSync(join(homeDir, '.agents', 'skills', 'sql-safe', 'SKILL.md'), 'utf8'), '# SQL Safe\nUse read-only queries.');

    // Codex shares ~/.agents/skills with Cursor, so its skill change is marked unchanged/shared
    const codexSkillChange = result.changes.find((c) => c.agentId === 'codex' && c.path.endsWith('skills'));
    assert.equal(codexSkillChange?.status, 'unchanged');
    assert.match(codexSkillChange?.detail || '', /shared with Cursor/);

    const lock = loadLockfile('global', { configDir, cwd });
    assert.equal(lock?.skills['sql-safe']?.version, '1.0.0');
    assert.equal(lock?.mcpServers['agentgear']?.url, 'https://hub.example.test/mcp');

    // Clean removal
    const removed = executeRemove({
      scope: 'global',
      mcpKeys: ['agentgear'],
      skillNames: ['sql-safe'],
      ctx,
      configDir,
    });
    assert.ok(removed.changes.length >= 2);
    assert.equal(existsSync(join(homeDir, '.claude', 'skills', 'sql-safe')), false);
    assert.equal(existsSync(join(homeDir, '.agents', 'skills', 'sql-safe')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveMcpAuthConfig and buildAuthHeadersFromEnv resolve structured and legacy MCP auth options', () => {
  assert.equal(resolveMcpAuthConfig({ auth: 'OAuth 2.1 (OIDC)' }).type, 'oauth2');
  assert.equal(resolveMcpAuthConfig({ auth: 'OAuth 2.1 or PAT' }).type, 'oauth2-or-bearer');
  assert.equal(resolveMcpAuthConfig({ auth: 'Bearer Token' }).type, 'bearer');
  assert.equal(resolveMcpAuthConfig({ auth: 'API-Key' }).type, 'api-key');
  assert.equal(resolveMcpAuthConfig({ auth: 'None' }).type, 'none');

  const bearerCfg = resolveMcpAuthConfig({
    authConfig: { type: 'bearer', headerName: 'Authorization', headerPrefix: 'Bearer ', envVar: 'SVC_TOKEN' },
  });
  const ok = buildAuthHeadersFromEnv(bearerCfg, { SVC_TOKEN: 'tok-123' });
  assert.deepEqual(ok.headers, { Authorization: 'Bearer tok-123' });
  assert.deepEqual(ok.missingEnvVars, []);

  const missing = buildAuthHeadersFromEnv(bearerCfg, {});
  assert.deepEqual(missing.headers, {});
  assert.deepEqual(missing.missingEnvVars, ['SVC_TOKEN']);

  const customCfg = resolveMcpAuthConfig({
    authConfig: {
      type: 'custom-headers',
      headers: [
        { name: 'X-Tenant-ID', envVar: 'TENANT_ID', secret: false },
        { name: 'X-API-Key', envVar: 'API_KEY', secret: true },
      ],
    },
  });
  const customRes = buildAuthHeadersFromEnv(customCfg, { TENANT_ID: 'acme', API_KEY: 'k-9' });
  assert.deepEqual(customRes.headers, { 'X-Tenant-ID': 'acme', 'X-API-Key': 'k-9' });

  const spec = toMcpServerSpec(
    {
      name: 'com.example/svc',
      title: 'Svc',
      description: 'Svc',
      version: '1.0.0',
      remoteUrl: 'https://svc.example/mcp',
      transport: 'streamable-http',
      tags: [],
      linkedSkills: [],
    },
    customRes.headers
  );
  assert.deepEqual(spec.headers, { 'X-Tenant-ID': 'acme', 'X-API-Key': 'k-9' });
});
