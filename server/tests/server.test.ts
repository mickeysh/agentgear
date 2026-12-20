import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ContentAddressedSkillStore,
  OCI_IMAGE_MANIFEST_MEDIA_TYPE,
  OciRegistryClient,
  sha256Digest,
} from '@agentgear/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadConfig } from '../src/config.js';
import { AuthResolver } from '../src/auth/auth.js';
import { SqliteStorageProvider } from '../src/storage/sqlite.js';
import { AgentGearHubService } from '../src/hub/service.js';
import { handleMcpJsonRpc } from '../src/mcp/handler.js';
import { buildClaudeHttpMarketplace } from '../src/marketplace/exporter.js';
import { createRequestHandler } from '../src/api/app.js';

function createMockOciFetch(): typeof fetch {
  const blobs = new Map<string, Buffer>();
  const manifests = new Map<string, { bytes: Buffer; digest: string }>();
  let seq = 0;

  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init.method || 'GET').toUpperCase();

    const blobMatch = url.pathname.match(/^\/v2\/(.+)\/blobs\/(sha256:[0-9a-f]{64})$/);
    if (blobMatch) {
      const b = blobs.get(blobMatch[2]);
      if (!b) return new Response(null, { status: 404 });
      return new Response(method === 'HEAD' ? null : new Uint8Array(b), {
        status: 200,
        headers: { 'Content-Length': String(b.length), 'Docker-Content-Digest': blobMatch[2] },
      });
    }

    if (method === 'POST' && url.pathname.endsWith('/blobs/uploads/')) {
      return new Response(null, { status: 202, headers: { Location: `/v2/uploads/${++seq}` } });
    }

    if (method === 'PUT' && url.pathname.startsWith('/v2/uploads/')) {
      const digest = url.searchParams.get('digest') || '';
      const body = Buffer.from(init.body as Uint8Array);
      blobs.set(digest, body);
      return new Response(null, { status: 201, headers: { 'Docker-Content-Digest': digest } });
    }

    const refMatch = url.pathname.match(/^\/v2\/(.+)\/referrers\/(sha256:[0-9a-f]{64})$/);
    if (refMatch && method === 'GET') {
      const repo = refMatch[1];
      const subjectDigest = refMatch[2];
      const atFilter = url.searchParams.get('artifactType');
      const items: Array<{ mediaType: string; digest: string; size: number; artifactType?: string }> = [];
      const seen = new Set<string>();
      for (const [k, v] of manifests.entries()) {
        if (!k.startsWith(`${repo}:sha256:`) || seen.has(v.digest)) continue;
        seen.add(v.digest);
        try {
          const parsed = JSON.parse(v.bytes.toString('utf8')) as { subject?: { digest?: string }; artifactType?: string };
          if (parsed.subject?.digest === subjectDigest && (!atFilter || parsed.artifactType === atFilter)) {
            items.push({
              mediaType: OCI_IMAGE_MANIFEST_MEDIA_TYPE,
              digest: v.digest,
              size: v.bytes.length,
              artifactType: parsed.artifactType,
            });
          }
        } catch {
          // ignore
        }
      }
      return new Response(JSON.stringify({ schemaVersion: 2, manifests: items }), {
        status: 200,
        headers: { 'Content-Type': 'application/vnd.oci.image.index.v1+json' },
      });
    }

    const manMatch = url.pathname.match(/^\/v2\/(.+)\/manifests\/(.+)$/);
    if (manMatch) {
      const key = `${manMatch[1]}:${manMatch[2]}`;
      if (method === 'PUT') {
        const body = Buffer.from(init.body as Uint8Array);
        const digest = sha256Digest(body);
        manifests.set(key, { bytes: body, digest });
        manifests.set(`${manMatch[1]}:${digest}`, { bytes: body, digest });
        return new Response(null, { status: 201, headers: { 'Docker-Content-Digest': digest } });
      }
      const found = manifests.get(key);
      if (!found) return new Response(null, { status: 404 });
      return new Response(method === 'HEAD' ? null : new Uint8Array(found.bytes), {
        status: 200,
        headers: { 'Content-Type': OCI_IMAGE_MANIFEST_MEDIA_TYPE, 'Docker-Content-Digest': found.digest },
      });
    }

    return new Response(null, { status: 404 });
  };
}

const SAMPLE_SKILL_MD = `---
name: k8s-pod-triage
description: Diagnose CrashLoopBackOff, OOMKilled, and ImagePullBackOff pods safely
license: Apache-2.0
metadata:
  title: Kubernetes Pod Triage
  tags: kubernetes,triage,ops
---

## Steps
1. Check pod events and termination state.
2. Fetch previous container logs if restarted.
`;

test('MCP server + Hub service end-to-end: save_skill -> promote_skill -> search/load/read -> IDE marketplaces', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'agentgear-srv-'));
  const mirrorDir = join(tmpDir, 'marketplace-mirror');

  try {
    const cfg = loadConfig({
      DATA_DIR: tmpDir,
      SQLITE_PATH: ':memory:',
      STORE_DIR: join(tmpDir, 'store'),
      OCI_REGISTRY: 'harbor.test.local',
      OCI_REPO_PREFIX: 'skills',
      OCI_INSECURE_HTTP: 'true',
      PUBLIC_URL: 'https://agentgear.test.local',
      MARKETPLACE_MIRROR_DIR: mirrorDir,
    });

    const storage = new SqliteStorageProvider(':memory:');
    await storage.init();
    const oci = new OciRegistryClient({
      insecureHttp: true,
      allowedRegistries: ['harbor.test.local'],
      fetchImpl: createMockOciFetch(),
    });
    const store = new ContentAddressedSkillStore(cfg.storeDir);
    const hub = new AgentGearHubService(cfg, storage, oci, store);

    const regularUser = { username: 'alice', groups: ['users'], role: 'viewer' as const, isAdmin: false, canPublish: false, authType: 'dev' as const };
    const publisher = { username: 'alice', groups: ['publishers'], role: 'operator' as const, isAdmin: false, canPublish: true, authType: 'dev' as const };

    // 1. MCP initialize & tools/list
    const initResp = (await handleMcpJsonRpc({ id: 1, method: 'initialize' }, regularUser, hub)) as {
      result: { serverInfo: { name: string } };
    };
    assert.equal(initResp.result.serverInfo.name, 'agentgear');

    const toolsResp = (await handleMcpJsonRpc({ id: 2, method: 'tools/list' }, regularUser, hub)) as {
      result: { tools: Array<{ name: string }> };
    };
    assert.equal(toolsResp.result.tools.length, 9);

    // 2. Regular user saves a multi-file personal draft via MCP
    const saveResp = (await handleMcpJsonRpc(
      {
        id: 3,
        method: 'tools/call',
        params: {
          name: 'save_skill',
          arguments: {
            skillMd: SAMPLE_SKILL_MD,
            files: [{ path: 'references/exit-codes.md', content: '137 = OOMKilled\n' }],
            mcpServers: ['com.example/k8s-mcp'],
          },
        },
      },
      regularUser,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    const savedPayload = JSON.parse(saveResp.result.content[0].text);
    assert.equal(savedPayload.saved, true);
    assert.equal(savedPayload.name, 'k8s-pod-triage');

    // 3. Regular user cannot promote (RBAC enforced)
    const deniedResp = (await handleMcpJsonRpc(
      { id: 4, method: 'tools/call', params: { name: 'promote_skill', arguments: { name: 'k8s-pod-triage' } } },
      regularUser,
      hub
    )) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    assert.equal(deniedResp.result.isError, true);
    assert.match(deniedResp.result.content[0].text, /Forbidden/);

    // 4. Publisher promotes draft -> immutable APS OCI artifact in Harbor + Git Marketplace Mirror
    const promoteResp = (await handleMcpJsonRpc(
      {
        id: 5,
        method: 'tools/call',
        params: { name: 'promote_skill', arguments: { name: 'k8s-pod-triage', version: '1.0.0' } },
      },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    const promoted = JSON.parse(promoteResp.result.content[0].text);
    assert.equal(promoted.promoted, true);
    assert.equal(promoted.release.version, '1.0.0');
    assert.match(promoted.release.digest, /^sha256:[0-9a-f]{64}$/);

    // 5. Search, load, and read bundled resource via MCP (as operator/publisher since newly published skills default to Internal)
    const searchResp = (await handleMcpJsonRpc(
      { id: 6, method: 'tools/call', params: { name: 'search_skills', arguments: { query: 'OOMKilled' } } },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    const searchData = JSON.parse(searchResp.result.content[0].text);
    assert.equal(searchData.shared.length, 1);
    assert.deepEqual(searchData.shared[0].mcpServers, ['com.example/k8s-mcp']);

    const resResp = (await handleMcpJsonRpc(
      {
        id: 7,
        method: 'tools/call',
        params: { name: 'read_skill_resource', arguments: { name: 'k8s-pod-triage', path: 'references/exit-codes.md', version: '1.0.0' } },
      },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    assert.equal(resResp.result.content[0].text, '137 = OOMKilled\n');

    // 6. Verify HTTP Claude Code Marketplace + Multi-IDE Git Mirror (Claude, Cursor, Grok, VS Code)
    const claudeHttp = buildClaudeHttpMarketplace({
      publicUrl: cfg.publicUrl,
      marketplaceName: cfg.marketplaceName,
      marketplaceOwner: cfg.marketplaceOwner,
      catalog: await hub.listCatalog(),
      getArchiveSha256: (d) => hub.getCachedArchiveByDigest(d)?.sha256 ?? null,
    });
    assert.equal(claudeHttp.plugins.length, 1);
    assert.equal(claudeHttp.plugins[0].name, 'k8s-pod-triage');

    for (const meta of ['.claude-plugin/marketplace.json', '.cursor-plugin/marketplace.json', '.grok-plugin/marketplace.json']) {
      assert.equal(existsSync(join(mirrorDir, meta)), true, `missing ${meta}`);
      const parsed = JSON.parse(readFileSync(join(mirrorDir, meta), 'utf8'));
      // Internal skills are omitted from the unauthenticated static mirror until made public
      assert.equal(parsed.plugins.length, 0);
    }

    // 7. Verify APS §13 Ed25519 DSSE signature via OCI 1.1 Referrers & MCP verify_skill_signature
    assert.ok(promoted.release.signatureDigest, 'promoted skill should be auto-signed');
    const verifyResp = (await handleMcpJsonRpc(
      { id: 8, method: 'tools/call', params: { name: 'verify_skill_signature', arguments: { name: 'k8s-pod-triage' } } },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    const verifyData = JSON.parse(verifyResp.result.content[0].text);
    assert.equal(verifyData.verified, true);
    assert.equal(verifyData.signatures[0].signer, 'alice');

    // 8. Publish APS §10 plugin.v1 multi-skill bundle, verify its signature, and build its Claude .zip archive
    const plugin = await hub.publishPlugin({
      name: 'k8s-ops-pack',
      title: 'Kubernetes Ops Pack',
      description: 'Triage skills bundled for cluster ops',
      skills: ['k8s-pod-triage'],
      publishedBy: 'alice',
    });
    assert.equal(plugin.name, 'k8s-ops-pack');
    assert.ok(plugin.signatureDigest, 'plugin bundle should be auto-signed');
    const pluginVerify = await hub.verifyPluginRelease('k8s-ops-pack');
    assert.equal(pluginVerify.verified, true);

    const pluginZip = await hub.getOrBuildArchiveByDigest(plugin.digest);
    assert.ok(pluginZip && pluginZip.zip.length > 100);

    const listPluginsResp = (await handleMcpJsonRpc(
      { id: 9, method: 'tools/call', params: { name: 'list_plugins', arguments: {} } },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    assert.equal(JSON.parse(listPluginsResp.result.content[0].text).plugins.length, 1);

    // 9. Verify Official MCP Registry Marketplace API (/v0.1/servers & %2F-encoded versions/latest)
    await storage.upsertCustomMcpServer({
      name: 'com.example/k8s-mcp',
      title: 'Kubernetes MCP',
      description: 'Cluster operations via MCP',
      version: '1.2.3',
      remoteUrl: 'https://k8s-mcp.example.com/mcp',
      transport: 'streamable-http',
      category: 'Infrastructure',
      tags: ['k8s'],
      createdBy: 'alice',
    });
    const auth = new AuthResolver(cfg, storage);
    const handler = createRequestHandler({ hub, auth });
    const callHandler = async (urlPath: string): Promise<{ status: number; json: unknown }> => {
      let status = 200;
      const chunks: Buffer[] = [];
      const req = { method: 'GET', url: urlPath, headers: {} } as IncomingMessage;
      const res = {
        writeHead(code: number) {
          status = code;
          return this;
        },
        setHeader() {
          return this;
        },
        end(body?: string | Buffer) {
          if (body) chunks.push(Buffer.isBuffer(body) ? body : Buffer.from(body));
        },
      } as unknown as ServerResponse;
      await handler(req, res);
      return { status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
    };

    const listRes = await callHandler('/v0.1/servers');
    assert.equal(listRes.status, 200);
    const listJson = listRes.json as { servers: Array<{ server: { name: string; version: string } }>; metadata: { count: number } };
    assert.equal(listJson.metadata.count, 1);
    assert.equal(listJson.servers[0].server.name, 'com.example/k8s-mcp');

    const verRes = await callHandler('/v0.1/servers/com.example%2Fk8s-mcp/versions/latest');
    assert.equal(verRes.status, 200);
    const verJson = verRes.json as { server: { name: string; version: string }; _meta: Record<string, { isLatest: boolean }> };
    assert.equal(verJson.server.version, '1.2.3');
    assert.equal(verJson._meta['io.modelcontextprotocol.registry/official'].isLatest, true);

    // 9b. Verify list_mcp_servers tool on /mcp & auto-bundled .mcp.json in Claude plugin .zip archive
    const listMcpResp = (await handleMcpJsonRpc(
      { id: 10, method: 'tools/call', params: { name: 'list_mcp_servers', arguments: { query: 'k8s' } } },
      publisher,
      hub
    )) as { result: { content: Array<{ text: string }> } };
    const listMcpData = JSON.parse(listMcpResp.result.content[0].text);
    assert.equal(listMcpData.count, 1);
    assert.equal(listMcpData.servers[0].name, 'com.example/k8s-mcp');

    const skillZipWithMcp = await hub.getOrBuildArchiveByDigest(promoted.release.digest);
    assert.ok(skillZipWithMcp && skillZipWithMcp.zip.toString('utf8').includes('.mcp.json'));

    // 10. Verify Swagger UI (/api/v1) and OpenAPI 3.1 spec (/api/v1/openapi.json)
    const specRes = await callHandler('/api/v1/openapi.json');
    assert.equal(specRes.status, 200);
    const specJson = specRes.json as { openapi: string; paths: Record<string, unknown> };
    assert.equal(specJson.openapi, '3.1.0');
    assert.ok(specJson.paths['/api/v1/catalog']);
    assert.ok(specJson.paths['/v0.1/servers']);

    let swaggerStatus = 0;
    const swaggerChunks: Buffer[] = [];
    await handler(
      { method: 'GET', url: '/api/v1', headers: {} } as IncomingMessage,
      {
        writeHead(code: number) {
          swaggerStatus = code;
          return this;
        },
        setHeader() {
          return this;
        },
        end(body?: string | Buffer) {
          if (body) swaggerChunks.push(Buffer.isBuffer(body) ? body : Buffer.from(body));
        },
      } as unknown as ServerResponse
    );
    assert.equal(swaggerStatus, 200);
    assert.match(Buffer.concat(swaggerChunks).toString('utf8'), /SwaggerUIBundle/);

    // 11. Verify Public vs Internal visibility (default = Admins & Operators only; isPublic=true = everyone)
    const callWithHeaders = async (urlPath: string, opts?: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
      let status = 0;
      const chunks: Buffer[] = [];
      const payload = opts?.body !== undefined ? Buffer.from(JSON.stringify(opts.body), 'utf8') : null;
      const req = {
        method: opts?.method || 'GET',
        url: urlPath,
        headers: { ...(opts?.headers || {}) },
        [Symbol.asyncIterator]: async function* () {
          if (payload) yield payload;
        },
      } as unknown as IncomingMessage;
      const res = {
        writeHead(code: number) {
          status = code;
          return this;
        },
        setHeader() {
          return this;
        },
        end(body?: string | Buffer) {
          if (body) chunks.push(Buffer.isBuffer(body) ? body : Buffer.from(body));
        },
      } as unknown as ServerResponse;
      await handler(req, res);
      const raw = Buffer.concat(chunks).toString('utf8');
      let json: unknown = null;
      try {
        json = JSON.parse(raw);
      } catch {
        // binary/html
      }
      return { status, json, raw };
    };

    // By default (isPublic=false): viewer cannot see skill, plugin, or MCP server
    const viewerCatDefault = await callWithHeaders('/api/v1/catalog', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerCatDefault.json as { skills: unknown[] }).skills.length, 0);

    const viewerFileDefault = await callWithHeaders('/api/v1/skills/k8s-pod-triage/files/SKILL.md', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal(viewerFileDefault.status, 403);

    const viewerMktDefault = await callWithHeaders('/marketplace/claude/.claude-plugin/marketplace.json', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerMktDefault.json as { plugins: unknown[] }).plugins.length, 0);

    const viewerZipDefault = await callWithHeaders(`/marketplace/archives/${encodeURIComponent(promoted.release.digest)}.zip`, {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal(viewerZipDefault.status, 403);

    const viewerRegDefault = await callWithHeaders('/v0.1/servers', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerRegDefault.json as { servers: unknown[] }).servers.length, 0);

    const mcpDenied = (await handleMcpJsonRpc(
      { id: 11, method: 'tools/call', params: { name: 'load_skill', arguments: { name: 'k8s-pod-triage', scope: 'shared' } } },
      { username: 'bob', groups: ['viewer'], role: 'viewer', isAdmin: false, canPublish: false, authType: 'dev' },
      hub
    )) as { result: { isError?: boolean; content: Array<{ text: string }> } };
    assert.equal(mcpDenied.result.isError, true);
    assert.match(mcpDenied.result.content[0].text, /Forbidden/);

    // Operator CAN see internal skills and MCPs by default
    const opCat = await callWithHeaders('/api/v1/catalog', {
      headers: { 'x-dev-user': 'op1', 'x-dev-role': 'publishers' },
    });
    assert.equal((opCat.json as { skills: Array<{ name: string; isPublic: boolean }> }).skills.length, 1);
    assert.equal((opCat.json as { skills: Array<{ name: string; isPublic: boolean }> }).skills[0].isPublic, false);

    // Operator marks skill + MCP server as public -> viewer can now view, read, and download
    const makeSkillPub = await callWithHeaders('/api/v1/skills/k8s-pod-triage/visibility', {
      method: 'PUT',
      headers: { 'x-dev-user': 'op1', 'x-dev-role': 'publishers' },
      body: { isPublic: true },
    });
    assert.equal(makeSkillPub.status, 200);
    assert.equal((makeSkillPub.json as { isPublic: boolean }).isPublic, true);

    const makeMcpPub = await callWithHeaders(`/api/v1/mcp-catalog/${encodeURIComponent('com.example/k8s-mcp')}/visibility`, {
      method: 'PUT',
      headers: { 'x-dev-user': 'op1', 'x-dev-role': 'publishers' },
      body: { isPublic: true },
    });
    assert.equal(makeMcpPub.status, 200);

    const viewerCatPub = await callWithHeaders('/api/v1/catalog', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerCatPub.json as { skills: unknown[] }).skills.length, 1);

    const viewerFilePub = await callWithHeaders('/api/v1/skills/k8s-pod-triage/files/SKILL.md', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal(viewerFilePub.status, 200);

    const viewerZipPub = await callWithHeaders(`/marketplace/archives/${encodeURIComponent(promoted.release.digest)}.zip`, {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal(viewerZipPub.status, 200);

    const viewerRegPub = await callWithHeaders('/v0.1/servers', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerRegPub.json as { servers: unknown[] }).servers.length, 1);

    // Toggle back to internal -> viewer denied again
    const makeSkillInt = await callWithHeaders('/api/v1/skills/k8s-pod-triage/visibility', {
      method: 'PUT',
      headers: { 'x-dev-user': 'op1', 'x-dev-role': 'publishers' },
      body: { isPublic: false },
    });
    assert.equal(makeSkillInt.status, 200);
    const viewerCatAfter = await callWithHeaders('/api/v1/catalog', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerCatAfter.json as { skills: unknown[] }).skills.length, 0);

    // Bulk visibility endpoint toggles multiple items atomically
    const bulkPub = await callWithHeaders('/api/v1/bulk/visibility', {
      method: 'POST',
      headers: { 'x-dev-user': 'op1', 'x-dev-role': 'publishers' },
      body: { kind: 'skills', ids: ['k8s-pod-triage'], isPublic: true },
    });
    assert.equal(bulkPub.status, 200);
    assert.equal((bulkPub.json as { updated: number; isPublic: boolean }).updated, 1);
    const viewerCatBulk = await callWithHeaders('/api/v1/catalog', {
      headers: { 'x-dev-user': 'bob', 'x-dev-role': 'viewer' },
    });
    assert.equal((viewerCatBulk.json as { skills: unknown[] }).skills.length, 1);

    await storage.close();
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
