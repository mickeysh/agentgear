/**
 * Seam tests for unified HTTP routing (publicCatalog=false vs true),
 * visibility isolation (including linkedSkills non-leakage on public MCPs),
 * and instance-scoped MCP registry federation via injected fetchImpl.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { ContentAddressedSkillStore, OciRegistryClient } from '@agentgear/core';
import { createRequestHandler } from '../src/api/app.js';
import { AuthResolver } from '../src/auth/auth.js';
import { loadConfig } from '../src/config.js';
import { AgentGearHubService } from '../src/hub/service.js';
import { SqliteStorageProvider } from '../src/storage/sqlite.js';

function createMockOciFetch(): typeof fetch {
  const blobs = new Map<string, Buffer>();
  const manifests = new Map<string, { body: Buffer; contentType: string }>();
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method || 'GET').toUpperCase();
    const path = url.pathname;
    if (method === 'POST' && path.endsWith('/blobs/uploads/')) {
      return new Response(null, { status: 202, headers: { Location: `${path}u1` } });
    }
    if (method === 'PUT' && path.includes('/blobs/uploads/')) {
      const digest = url.searchParams.get('digest')!;
      blobs.set(digest, Buffer.from(init?.body as Uint8Array));
      return new Response(null, { status: 201, headers: { 'Docker-Content-Digest': digest } });
    }
    if (method === 'HEAD' && path.includes('/blobs/')) {
      const digest = path.split('/blobs/')[1]!;
      return new Response(null, { status: blobs.has(digest) ? 200 : 404 });
    }
    if (method === 'GET' && path.includes('/blobs/')) {
      const digest = path.split('/blobs/')[1]!;
      const data = blobs.get(digest);
      return data ? new Response(new Uint8Array(data), { status: 200 }) : new Response(null, { status: 404 });
    }
    if (method === 'PUT' && path.includes('/manifests/')) {
      const body = Buffer.from(init?.body as Uint8Array);
      const { createHash } = await import('node:crypto');
      const digest = `sha256:${createHash('sha256').update(body).digest('hex')}`;
      const ct = (init?.headers as Record<string, string>)?.['Content-Type'] || 'application/vnd.oci.image.manifest.v1+json';
      manifests.set(path, { body, contentType: ct });
      manifests.set(path.replace(/\/manifests\/[^/]+$/, `/manifests/${digest}`), { body, contentType: ct });
      return new Response(null, { status: 201, headers: { 'Docker-Content-Digest': digest } });
    }
    if (method === 'GET' && path.includes('/manifests/')) {
      const found = manifests.get(path);
      return found
        ? new Response(new Uint8Array(found.body), { status: 200, headers: { 'Content-Type': found.contentType } })
        : new Response(null, { status: 404 });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

async function invoke(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
  const req = Readable.from(payload.length > 0 ? [payload] : []) as unknown as IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = { host: 'hub.local', ...headers };

  let statusCode = 200;
  const chunks: Buffer[] = [];
  const res = {
    setHeader() {},
    writeHead(code: number) {
      statusCode = code;
      return this;
    },
    write(c: Buffer | string) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      return true;
    },
    end(c?: Buffer | string) {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      return this;
    },
  } as unknown as ServerResponse;

  await handler(req, res);
  const raw = Buffer.concat(chunks).toString('utf8');
  return { status: statusCode, json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
}

test('Visibility & routing seam: publicCatalog=false blocks anonymous reads, linkedSkills never leaks internal skills', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agentgear-vis-'));
  try {
    const cfg = loadConfig({
      DATA_DIR: tmp,
      SQLITE_PATH: ':memory:',
      OCI_REGISTRY: 'registry.local',
      OCI_REPO_PREFIX: 'skills',
      MCP_REGISTRY_URL: 'https://registry.test',
      AUTH_MODE: 'oidc',
      PUBLIC_CATALOG: 'true',
      SERVICE_TOKENS: 'svc-secret',
      ADMIN_GROUPS: 'admins',
      OPERATOR_GROUPS: 'operators',
    });

    const registryFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('https://registry.test/v0/servers')) {
        return new Response(
          JSON.stringify({
            servers: [
              {
                server: {
                  name: 'com.example/db-mcp',
                  title: 'DB MCP',
                  description: 'Database server',
                  version: '1.0.0',
                  remotes: [{ type: 'streamable-http', url: 'https://db-mcp.test/mcp' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const storage = new SqliteStorageProvider(':memory:');
    await storage.init();
    const oci = new OciRegistryClient({ insecureHttp: true, fetchImpl: createMockOciFetch() });
    const store = new ContentAddressedSkillStore(join(tmp, 'store'));
    const hub = new AgentGearHubService(cfg, storage, oci, store, { fetchImpl: registryFetch });
    const auth = new AuthResolver(cfg, storage);
    const handler = createRequestHandler({ hub, auth });

    const adminHdr = { authorization: 'Bearer svc-secret', 'x-act-as': 'alice', 'x-act-as-groups': 'admins' };
    const viewerHdr = { authorization: 'Bearer svc-secret', 'x-act-as': 'bob', 'x-act-as-groups': 'viewers' };

    // Publish one internal skill linked to com.example/db-mcp, and make com.example/db-mcp public
    const pubRes = await invoke(handler, 'POST', '/api/v1/skills/publish', adminHdr, {
      version: '1.0.0',
      isPublic: false,
      mcpServers: ['com.example/db-mcp'],
      files: [
        {
          path: 'SKILL.md',
          content: '---\nname: secret-db-runbook\ndescription: Internal DB runbook\n---\n# Secret\n',
        },
      ],
    });
    assert.equal(pubRes.status, 201);

    const visRes = await invoke(
      handler,
      'PUT',
      '/api/v1/mcp-catalog/com.example%2Fdb-mcp/visibility',
      adminHdr,
      { isPublic: true }
    );
    assert.equal(visRes.status, 200);

    // 1. Viewer & anonymous see the public MCP, but linkedSkills MUST NOT leak the internal skill name!
    const viewerMcp = await invoke(handler, 'GET', '/api/v1/mcp-catalog', viewerHdr);
    assert.equal(viewerMcp.status, 200);
    const vServers = viewerMcp.json.servers as Array<{ name: string; linkedSkills: string[] }>;
    assert.equal(vServers.length, 1);
    assert.deepEqual(vServers[0]!.linkedSkills, []);

    // Admin sees the linked internal skill
    const adminMcp = await invoke(handler, 'GET', '/api/v1/mcp-catalog', adminHdr);
    const aServers = adminMcp.json.servers as Array<{ name: string; linkedSkills: string[] }>;
    assert.deepEqual(aServers[0]!.linkedSkills, ['secret-db-runbook']);

    // 2. Viewer gets 403 Forbidden on internal skill versions/evals/files
    const viewerVers = await invoke(handler, 'GET', '/api/v1/skills/secret-db-runbook/versions', viewerHdr);
    assert.equal(viewerVers.status, 403);
    assert.equal(viewerVers.json.code, 'FORBIDDEN');

    // 3. Flip publicCatalog=false -> anonymous gets 401 on /api/v1/catalog and /api/v1/mcp-catalog
    await invoke(handler, 'PUT', '/api/v1/settings', adminHdr, { publicCatalog: false });
    const anonCatalog = await invoke(handler, 'GET', '/api/v1/catalog');
    assert.equal(anonCatalog.status, 401);
    const anonMcp = await invoke(handler, 'GET', '/api/v1/mcp-catalog');
    assert.equal(anonMcp.status, 401);

    // Authenticated viewer still gets 200 when publicCatalog=false
    const authViewerCatalog = await invoke(handler, 'GET', '/api/v1/catalog', viewerHdr);
    assert.equal(authViewerCatalog.status, 200);

    await storage.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
