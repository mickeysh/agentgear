/**
 * Pure Node HTTP router for agentgear:
 * - GET  /healthz
 * - GET  /api/v1/me
 * - GET  /api/v1/catalog
 * - GET  /api/v1/skills/:name/versions
 * - GET  /api/v1/skills/:name/files/*
 * - POST /api/v1/skills/publish
 * - GET/PUT/DELETE /api/v1/drafts[/:name]
 * - POST /api/v1/drafts/:name/promote
 * - GET  /api/v1/events (SSE)
 * - POST /mcp (Streamable HTTP MCP Server)
 * - GET  /marketplace/claude/.claude-plugin/marketplace.json
 * - GET  /marketplace/archives/:digest.tar.gz
 */
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import type { AuthResolver } from '../auth/auth.js';
import type { AgentGearHubService, HubEvent } from '../hub/service.js';
import { buildClaudeHttpMarketplace } from '../marketplace/exporter.js';
import { listMcpCatalog, toOfficialRegistryEntry } from '../mcp/catalog.js';
import { handleMcpJsonRpc } from '../mcp/handler.js';
import { buildOpenApiSpec, renderSwaggerUiHtml } from './openapi.js';
import type { StoredFileEntry } from '../storage/types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body)),
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 10 * 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('Request body too large');
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

export function createRequestHandler(deps: {
  hub: AgentGearHubService;
  auth: AuthResolver;
  webDistDir?: string;
}) {
  const { hub, auth, webDistDir } = deps;

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method || 'GET').toUpperCase();
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.pathname;

    try {
      // Health check (unauthenticated)
      if (method === 'GET' && path === '/healthz') {
        sendJson(res, 200, { ok: true, service: 'agentgear', version: '0.1.0' });
        return;
      }

      // RFC 9728 OAuth 2.1 Protected Resource Metadata for MCP clients (Claude Code, Cursor, VS Code, Grok Build)
      if (
        method === 'GET' &&
        (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')
      ) {
        sendJson(res, 200, {
          resource: `${hub.cfg.publicUrl}/mcp`,
          authorization_servers: hub.cfg.oidcIssuer ? [hub.cfg.oidcIssuer] : [],
          bearer_methods_supported: ['header'],
          scopes_supported: ['openid', 'profile', 'email'],
        });
        return;
      }

      // Static MCP server icons (when ICONS_DIR is mounted)
      if (method === 'GET' && path.startsWith('/icons/') && hub.cfg.iconsDir) {
        const rel = decodeURIComponent(path.slice('/icons/'.length)).replace(/^\/+/, '');
        const iconsRoot = resolve(hub.cfg.iconsDir);
        const candidate = resolve(iconsRoot, rel);
        if (candidate.startsWith(iconsRoot + sep) && !candidate.endsWith('/')) {
          try {
            const data = await readFile(candidate);
            const mime = MIME_TYPES[extname(candidate).toLowerCase()] || 'application/octet-stream';
            res.writeHead(200, {
              'Content-Type': mime,
              'Content-Length': String(data.length),
              'Cache-Control': 'public, max-age=3600',
            });
            res.end(data);
            return;
          } catch {
            // Fall through to 404
          }
        }
        sendJson(res, 404, { error: 'Icon not found' });
        return;
      }

      // Official MCP Registry Marketplace API (/v0/* and /v0.1/*)
      // Serves merged view: federated registry + live UI overrides + hub-registered custom MCPs
      if (method === 'GET' && (path === '/v0/health' || path === '/v0.1/health')) {
        sendJson(res, 200, { status: 'ok', service: 'agentgear' });
        return;
      }

      if (method === 'GET' && (path === '/v0/servers' || path === '/v0.1/servers')) {
        const caller = await auth.resolve(req);
        const { servers } = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller });
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100));
        const filtered = search
          ? servers.filter((s) =>
              `${s.name} ${s.title} ${s.description} ${s.category || ''} ${s.tags.join(' ')}`.toLowerCase().includes(search)
            )
          : servers;
        const page = filtered.slice(0, limit).map(toOfficialRegistryEntry);
        sendJson(res, 200, {
          servers: page,
          metadata: { count: page.length },
        });
        return;
      }

      const regVerMatch = path.match(/^\/v0(?:\.1)?\/servers\/([^/]+)\/versions(?:\/([^/]+))?$/);
      if (method === 'GET' && regVerMatch) {
        const caller = await auth.resolve(req);
        const serverName = decodeURIComponent(regVerMatch[1]);
        const reqVersion = regVerMatch[2] ? decodeURIComponent(regVerMatch[2]) : null;
        const { servers } = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller });
        const found = servers.find((s) => s.name === serverName);
        if (!found) {
          sendJson(res, 404, { error: `MCP server "${serverName}" not found` });
          return;
        }
        const entry = toOfficialRegistryEntry(found);
        if (!reqVersion) {
          sendJson(res, 200, { servers: [entry], metadata: { count: 1 } });
          return;
        }
        if (reqVersion !== 'latest' && reqVersion !== found.version) {
          sendJson(res, 404, { error: `Version "${reqVersion}" not found for "${serverName}"` });
          return;
        }
        sendJson(res, 200, entry);
        return;
      }

      // Live HTTP Claude Code Marketplace (unauthenticated or bearer-optional)
      if (method === 'GET' && path === '/marketplace/claude/.claude-plugin/marketplace.json') {
        const caller = await auth.resolve(req);
        const catalog = await hub.listCatalog({}, caller);
        const shaMap = new Map<string, string>();
        for (const item of catalog) {
          const arch = await hub.getOrBuildArchiveByDigest(item.digest).catch(() => null);
          if (arch) shaMap.set(item.digest, arch.sha256);
        }
        const pluginBundles = await hub.listPlugins({}, caller);
        for (const b of pluginBundles) {
          const entry = await hub.getOrBuildArchiveByDigest(b.digest).catch(() => null);
          if (entry) shaMap.set(b.digest, entry.sha256);
        }
        const manifest = buildClaudeHttpMarketplace({
          publicUrl: hub.cfg.publicUrl,
          marketplaceName: hub.cfg.marketplaceName,
          marketplaceOwner: hub.cfg.marketplaceOwner,
          catalog,
          pluginBundles,
          getArchiveSha256: (digest) => shaMap.get(digest) ?? null,
        });
        sendJson(res, 200, manifest);
        return;
      }

      const archiveMatch = path.match(/^\/marketplace\/archives\/(.+)\.zip$/);
      if (method === 'GET' && archiveMatch) {
        const digest = decodeURIComponent(archiveMatch[1]);
        const caller = await auth.resolve(req);
        const skillRelease = await hub.storage.getReleaseByDigest(digest);
        const pluginRelease = skillRelease ? null : await hub.storage.getPluginByDigest(digest);
        if (skillRelease && !(await hub.canAccessSkill(skillRelease.name, caller))) {
          sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
          return;
        }
        if (pluginRelease && !(await hub.canAccessPlugin(pluginRelease, caller))) {
          sendJson(res, 403, { error: 'Forbidden: plugin bundle is restricted to operators and admins' });
          return;
        }
        const cached = await hub.getOrBuildArchiveByDigest(digest);
        if (!cached) {
          sendJson(res, 404, { error: 'Archive not found' });
          return;
        }
        const releaseForArchive = skillRelease || pluginRelease;
        if (releaseForArchive) {
          hub.recordUsage({
            eventType: 'archive_download',
            skillName: releaseForArchive.name,
            client: 'claude-marketplace',
          });
        }
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': String(cached.zip.length),
          'X-Content-SHA256': cached.sha256,
        });
        res.end(cached.zip);
        return;
      }

      // Browser OIDC PKCE login / callback / logout
      if (method === 'GET' && path === '/api/v1/auth/login') {
        await auth.startOidcLogin(res);
        return;
      }
      if (method === 'GET' && path === '/api/v1/auth/callback') {
        await auth.handleOidcCallback(req, res, url);
        return;
      }
      if (method === 'POST' && path === '/api/v1/auth/logout') {
        auth.handleLogout(res);
        return;
      }

      // Interactive Swagger UI & OpenAPI 3.1 spec
      if (method === 'GET' && (path === '/api/v1' || path === '/api/v1/')) {
        const html = renderSwaggerUiHtml('/api/v1/openapi.json');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': String(Buffer.byteLength(html)),
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && path === '/api/v1/openapi.json') {
        sendJson(res, 200, buildOpenApiSpec(hub.cfg.publicUrl));
        return;
      }

      // Public read-only catalog & info endpoints (when runtime publicCatalog=true, default)
      const runtimeSettings = await hub.getRuntimeSettings();
      if (method === 'GET' && path === '/api/v1/info') {
        sendJson(res, 200, {
          service: 'agentgear',
          version: '0.2.0',
          publicUrl: hub.cfg.publicUrl,
          ociRegistry: hub.cfg.ociRegistry,
          ociRepoPrefix: hub.cfg.ociRepoPrefix,
          authMode: hub.cfg.authMode,
          oidcIssuer: hub.cfg.oidcIssuer || null,
          oidcLoginEnabled: Boolean(hub.cfg.oidcIssuer && hub.cfg.oidcClientId),
          marketplaceName: runtimeSettings.marketplaceName,
          mcpRegistryUrl: hub.cfg.mcpRegistryUrl || null,
          publicCatalog: runtimeSettings.publicCatalog,
          signingKeyId: hub.signingKeyId,
        });
        return;
      }

      if (method === 'GET' && path === '/api/v1/signing-key') {
        sendJson(res, 200, hub.getSigningKeyInfo());
        return;
      }

      if (runtimeSettings.publicCatalog && method === 'GET' && path === '/api/v1/mcp-catalog') {
        const caller = await auth.resolve(req);
        const result = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller });
        sendJson(res, 200, result);
        return;
      }

      if (runtimeSettings.publicCatalog && method === 'GET') {
        if (path === '/api/v1/catalog') {
          const caller = await auth.resolve(req);
          const query = url.searchParams.get('q') || undefined;
          const tag = url.searchParams.get('tag') || undefined;
          sendJson(res, 200, { skills: await hub.listCatalog({ query, tag }, caller) });
          return;
        }
        if (path === '/api/v1/analytics') {
          sendJson(res, 200, await hub.getUsageAnalytics());
          return;
        }
        if (path === '/api/v1/plugins') {
          const caller = await auth.resolve(req);
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { plugins: await hub.listPlugins({ query }, caller) });
          return;
        }
        if (path === '/api/v1/agents') {
          const caller = await auth.resolve(req);
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { agents: await hub.listAgents({ query }, caller) });
          return;
        }
        const cardMatch = path.match(/^\/api\/v1\/agents\/([a-z0-9-]+)\/agent-card\.json$/);
        if (cardMatch) {
          const caller = await auth.resolve(req);
          if (!(await hub.canAccessAgent(cardMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: agent is restricted to operators and admins' });
            return;
          }
          const ag = await hub.getAgent(cardMatch[1]);
          sendJson(res, ag ? 200 : 404, ag ? ag.agentCard : { error: 'Agent not found' });
          return;
        }
        const evalsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/evals$/);
        if (evalsMatch) {
          const caller = await auth.resolve(req);
          if (!(await hub.canAccessSkill(evalsMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          sendJson(res, 200, { evals: await hub.listSkillEvals(evalsMatch[1]) });
          return;
        }
        if (path === '/api/v1/graph') {
          const caller = await auth.resolve(req);
          const mcpRes = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller }).catch(() => ({ servers: [] }));
          sendJson(res, 200, await hub.buildDependencyGraph(mcpRes.servers, caller));
          return;
        }
        const verifySkillMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/verify$/);
        if (verifySkillMatch) {
          const caller = await auth.resolve(req);
          if (!(await hub.canAccessSkill(verifySkillMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          const version = url.searchParams.get('version') || undefined;
          const report = await hub.verifySkillRelease(verifySkillMatch[1], version);
          sendJson(res, 200, report);
          return;
        }
        const verifyPluginMatch = path.match(/^\/api\/v1\/plugins\/([a-z0-9-]+)\/verify$/);
        if (verifyPluginMatch) {
          const caller = await auth.resolve(req);
          const version = url.searchParams.get('version') || undefined;
          const plugin = await hub.storage.getPlugin(verifyPluginMatch[1], version);
          if (plugin && !(await hub.canAccessPlugin(plugin, caller))) {
            sendJson(res, 403, { error: 'Forbidden: plugin bundle is restricted to operators and admins' });
            return;
          }
          const report = await hub.verifyPluginRelease(verifyPluginMatch[1], version);
          sendJson(res, 200, report);
          return;
        }
        const versionsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/versions$/);
        if (versionsMatch) {
          const caller = await auth.resolve(req);
          if (!(await hub.canAccessSkill(versionsMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          sendJson(res, 200, { name: versionsMatch[1], versions: await hub.listVersions(versionsMatch[1]) });
          return;
        }
        const fileMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/files\/(.+)$/);
        if (fileMatch) {
          const caller = await auth.resolve(req);
          if (!(await hub.canAccessSkill(fileMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          const version = url.searchParams.get('version') || undefined;
          const loaded = await hub.readPublishedSkillFile(fileMatch[1], decodeURIComponent(fileMatch[2]), version);
          if (!loaded) {
            sendJson(res, 404, { error: 'Skill or file not found' });
            return;
          }
          if (decodeURIComponent(fileMatch[2]) === 'SKILL.md') {
            hub.recordUsage({ eventType: 'skill_read', skillName: fileMatch[1], client: 'web-or-api' });
          }
          const isPublic = await hub.isEntityPublic('skills', fileMatch[1]);
          sendJson(res, 200, {
            release: { ...loaded.release, isPublic },
            files: loaded.files,
            content: loaded.content.toString('utf8'),
          });
          return;
        }
      }

      // Authenticated API & MCP endpoints
      if (path.startsWith('/api/') || path === '/mcp') {
        const caller = await auth.resolve(req);
        if (!caller) {
          if (path === '/mcp' && hub.cfg.oidcIssuer) {
            res.setHeader(
              'WWW-Authenticate',
              `Bearer resource_metadata="${hub.cfg.publicUrl}/.well-known/oauth-protected-resource"`
            );
          }
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }

        // Built-in Streamable HTTP MCP Server
        if (method === 'POST' && path === '/mcp') {
          const body = await readJsonBody(req);
          const rpcResp = await handleMcpJsonRpc(body, caller, hub);
          sendJson(res, 200, rpcResp);
          return;
        }

        if (method === 'GET' && path === '/api/v1/me') {
          sendJson(res, 200, { caller, ociRegistry: hub.cfg.ociRegistry, ociRepoPrefix: hub.cfg.ociRepoPrefix });
          return;
        }

        if (method === 'POST' && path === '/api/v1/bulk/visibility') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Bulk visibility updates require operator or admin role' });
            return;
          }
          const body = await readJsonBody(req);
          const kind = body.kind;
          if (kind !== 'skills' && kind !== 'plugins' && kind !== 'mcps' && kind !== 'agents') {
            sendJson(res, 400, { error: 'kind must be one of: skills, plugins, mcps, agents' });
            return;
          }
          const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : [];
          if (ids.length === 0) {
            sendJson(res, 400, { error: 'ids[] must contain at least one item' });
            return;
          }
          const result = await hub.setBulkEntityVisibility({
            kind,
            ids,
            isPublic: Boolean(body.isPublic),
            actor: caller.username,
            actorRole: caller.role,
          });
          sendJson(res, 200, result);
          return;
        }

        if (method === 'GET' && path === '/api/v1/mcp-catalog') {
          const result = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller });
          sendJson(res, 200, result);
          return;
        }

        if (method === 'POST' && path === '/api/v1/mcp-catalog') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Adding MCP servers requires operator or admin role' });
            return;
          }
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : name.split('/').pop() || name;
          const remoteUrl = typeof body.remoteUrl === 'string' ? body.remoteUrl.trim() : '';
          if (!name || !remoteUrl) {
            sendJson(res, 400, { error: 'name and remoteUrl are required' });
            return;
          }
          const saved = await hub.storage.upsertCustomMcpServer({
            name,
            title,
            description: typeof body.description === 'string' ? body.description.trim() : '',
            version: typeof body.version === 'string' && body.version.trim() ? body.version.trim() : '1.0.0',
            remoteUrl,
            transport: typeof body.transport === 'string' && body.transport.trim() ? body.transport.trim() : 'streamable-http',
            ...(typeof body.category === 'string' && body.category.trim() ? { category: body.category.trim() } : {}),
            ...(typeof body.owner === 'string' && body.owner.trim() ? { owner: body.owner.trim() } : {}),
            ...(typeof body.auth === 'string' && body.auth.trim() ? { auth: body.auth.trim() } : {}),
            ...(typeof body.iconUrl === 'string' && body.iconUrl.trim() ? { iconUrl: body.iconUrl.trim() } : {}),
            ...(typeof body.websiteUrl === 'string' && body.websiteUrl.trim() ? { websiteUrl: body.websiteUrl.trim() } : {}),
            tags: Array.isArray(body.tags) ? body.tags.map(String).filter(Boolean) : [],
            createdBy: caller.username,
          });
          const isPublic =
            typeof body.isPublic === 'boolean'
              ? await hub.setEntityVisibility({
                  kind: 'mcps',
                  id: saved.name,
                  isPublic: body.isPublic,
                  actor: caller.username,
                  actorRole: caller.role,
                })
              : await hub.isEntityPublic('mcps', saved.name);
          await hub.storage.recordAudit({
            actor: caller.username,
            actorRole: caller.role,
            action: 'mcp.server_added',
            targetType: 'mcp_server',
            targetId: saved.name,
            details: { remoteUrl: saved.remoteUrl, isPublic },
          });
          sendJson(res, 201, { server: { ...saved, isPublic } });
          return;
        }

        const mcpVisMatch = path.match(/^\/api\/v1\/mcp-catalog\/(.+)\/visibility$/);
        if (mcpVisMatch) {
          const serverName = decodeURIComponent(mcpVisMatch[1]);
          if (method === 'GET') {
            if (!caller.canPublish && !(await hub.canAccessMcp(serverName, caller))) {
              sendJson(res, 403, { error: 'Forbidden: MCP server is restricted to operators and admins' });
              return;
            }
            sendJson(res, 200, { name: serverName, isPublic: await hub.isEntityPublic('mcps', serverName) });
            return;
          }
          if (method === 'PUT') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Updating MCP visibility requires operator or admin role' });
              return;
            }
            const body = await readJsonBody(req);
            const isPublic = Boolean(body.isPublic);
            const saved = await hub.setEntityVisibility({
              kind: 'mcps',
              id: serverName,
              isPublic,
              actor: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 200, { name: serverName, isPublic: saved });
            return;
          }
        }

        const mcpOverrideMatch = path.match(/^\/api\/v1\/mcp-catalog\/(.+)$/);
        if (mcpOverrideMatch) {
          const serverName = decodeURIComponent(mcpOverrideMatch[1]);
          if (method === 'PUT') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Editing MCP catalog metadata requires publisher role' });
              return;
            }
            const body = await readJsonBody(req);
            const saved = await hub.storage.upsertMcpOverride({
              name: serverName,
              ...(typeof body.title === 'string' && body.title.trim() ? { title: body.title.trim() } : {}),
              ...(typeof body.description === 'string' ? { description: body.description.trim() } : {}),
              ...(typeof body.category === 'string' && body.category.trim() ? { category: body.category.trim() } : {}),
              ...(typeof body.owner === 'string' && body.owner.trim() ? { owner: body.owner.trim() } : {}),
              ...(Array.isArray(body.tags) ? { tags: body.tags.map(String).filter(Boolean) } : {}),
              ...(typeof body.notes === 'string' ? { notes: body.notes.trim() } : {}),
              updatedBy: caller.username,
              updatedAt: new Date().toISOString(),
            });
            await hub.storage.recordAudit({
              actor: caller.username,
              actorRole: caller.role,
              action: 'mcp.override_saved',
              targetType: 'mcp_server',
              targetId: serverName,
            });
            sendJson(res, 200, { override: saved });
            return;
          }
          if (method === 'DELETE') {
            if (url.searchParams.get('custom') === '1') {
              if (!caller.isAdmin) {
                sendJson(res, 403, { error: 'Deleting custom MCP servers requires admin role' });
                return;
              }
              const deleted = await hub.storage.deleteCustomMcpServer(serverName);
              if (deleted) {
                await hub.storage.recordAudit({
                  actor: caller.username,
                  actorRole: caller.role,
                  action: 'mcp.server_deleted',
                  targetType: 'mcp_server',
                  targetId: serverName,
                });
              }
              sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Custom MCP server not found' });
              return;
            }
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Resetting MCP catalog metadata requires operator or admin role' });
              return;
            }
            const deleted = await hub.storage.deleteMcpOverride(serverName);
            if (deleted) {
              await hub.storage.recordAudit({
                actor: caller.username,
                actorRole: caller.role,
                action: 'mcp.override_reset',
                targetType: 'mcp_server',
                targetId: serverName,
              });
            }
            sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Override not found' });
            return;
          }
        }

        if (method === 'GET' && path === '/api/v1/catalog') {
          const query = url.searchParams.get('q') || undefined;
          const tag = url.searchParams.get('tag') || undefined;
          sendJson(res, 200, { skills: await hub.listCatalog({ query, tag }, caller) });
          return;
        }

        if (method === 'GET' && path === '/api/v1/plugins') {
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { plugins: await hub.listPlugins({ query }, caller) });
          return;
        }

        if (method === 'POST' && path === '/api/v1/plugins') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Publishing plugin bundles requires publisher role' });
            return;
          }
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
          const title = typeof body.title === 'string' ? body.title.trim() : name;
          const description = typeof body.description === 'string' ? body.description.trim() : '';
          const skills = Array.isArray(body.skills) ? body.skills.map(String).filter(Boolean) : [];
          if (!name || !description || skills.length === 0) {
            sendJson(res, 400, { error: 'name, description, and skills[] are required' });
            return;
          }
          const plugin = await hub.publishPlugin({
            name,
            title,
            description,
            version: typeof body.version === 'string' ? body.version.trim() : undefined,
            skills,
            tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
            isPublic: typeof body.isPublic === 'boolean' ? body.isPublic : undefined,
            publishedBy: caller.username,
          });
          sendJson(res, 201, { plugin });
          return;
        }

        const pluginVisMatch = path.match(/^\/api\/v1\/plugins\/([a-z0-9-]+)\/visibility$/);
        if (pluginVisMatch) {
          const pluginName = pluginVisMatch[1];
          if (method === 'GET') {
            const plugin = await hub.storage.getPlugin(pluginName);
            if (!plugin) {
              sendJson(res, 404, { error: 'Plugin bundle not found' });
              return;
            }
            if (!caller.canPublish && !(await hub.canAccessPlugin(plugin, caller))) {
              sendJson(res, 403, { error: 'Forbidden: plugin bundle is restricted to operators and admins' });
              return;
            }
            sendJson(res, 200, { name: pluginName, isPublic: await hub.isEntityPublic('plugins', pluginName) });
            return;
          }
          if (method === 'PUT') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Updating plugin visibility requires operator or admin role' });
              return;
            }
            const plugin = await hub.storage.getPlugin(pluginName);
            if (!plugin) {
              sendJson(res, 404, { error: 'Plugin bundle not found' });
              return;
            }
            const body = await readJsonBody(req);
            const saved = await hub.setEntityVisibility({
              kind: 'plugins',
              id: pluginName,
              isPublic: Boolean(body.isPublic),
              actor: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 200, { name: pluginName, isPublic: saved });
            return;
          }
        }

        const skillVisMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/visibility$/);
        if (skillVisMatch) {
          const skillName = skillVisMatch[1];
          if (method === 'GET') {
            const release = await hub.storage.getRelease(skillName);
            if (!release) {
              sendJson(res, 404, { error: 'Skill not found' });
              return;
            }
            if (!caller.canPublish && !(await hub.canAccessSkill(skillName, caller))) {
              sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
              return;
            }
            sendJson(res, 200, { name: skillName, isPublic: await hub.isEntityPublic('skills', skillName) });
            return;
          }
          if (method === 'PUT') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Updating skill visibility requires operator or admin role' });
              return;
            }
            const release = await hub.storage.getRelease(skillName);
            if (!release) {
              sendJson(res, 404, { error: 'Skill not found' });
              return;
            }
            const body = await readJsonBody(req);
            const saved = await hub.setEntityVisibility({
              kind: 'skills',
              id: skillName,
              isPublic: Boolean(body.isPublic),
              actor: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 200, { name: skillName, isPublic: saved });
            return;
          }
        }

        const verifyPluginMatch = path.match(/^\/api\/v1\/plugins\/([a-z0-9-]+)\/verify$/);
        if (method === 'GET' && verifyPluginMatch) {
          const version = url.searchParams.get('version') || undefined;
          const plugin = await hub.storage.getPlugin(verifyPluginMatch[1], version);
          if (plugin && !(await hub.canAccessPlugin(plugin, caller))) {
            sendJson(res, 403, { error: 'Forbidden: plugin bundle is restricted to operators and admins' });
            return;
          }
          const report = await hub.verifyPluginRelease(verifyPluginMatch[1], version);
          sendJson(res, 200, report);
          return;
        }

        const verifySkillMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/verify$/);
        if (method === 'GET' && verifySkillMatch) {
          if (!(await hub.canAccessSkill(verifySkillMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          const version = url.searchParams.get('version') || undefined;
          const report = await hub.verifySkillRelease(verifySkillMatch[1], version);
          sendJson(res, 200, report);
          return;
        }

        const signSkillMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/sign$/);
        if (method === 'POST' && signSkillMatch) {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Signing skills requires publisher role' });
            return;
          }
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          const version = typeof body.version === 'string' ? body.version.trim() : undefined;
          const result = await hub.signSkillRelease({
            name: signSkillMatch[1],
            version,
            signer: caller.username,
          });
          sendJson(res, 200, result);
          return;
        }

        const versionsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/versions$/);
        if (method === 'GET' && versionsMatch) {
          if (!(await hub.canAccessSkill(versionsMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          sendJson(res, 200, { name: versionsMatch[1], versions: await hub.listVersions(versionsMatch[1]) });
          return;
        }

        const fileMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/files\/(.+)$/);
        if (method === 'GET' && fileMatch) {
          if (!(await hub.canAccessSkill(fileMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
            return;
          }
          const version = url.searchParams.get('version') || undefined;
          const loaded = await hub.readPublishedSkillFile(fileMatch[1], decodeURIComponent(fileMatch[2]), version);
          if (!loaded) {
            sendJson(res, 404, { error: 'Skill or file not found' });
            return;
          }
          if (decodeURIComponent(fileMatch[2]) === 'SKILL.md') {
            hub.recordUsage({ eventType: 'skill_read', skillName: fileMatch[1], client: 'web-or-api' });
          }
          const isPublic = await hub.isEntityPublic('skills', fileMatch[1]);
          sendJson(res, 200, {
            release: { ...loaded.release, isPublic },
            files: loaded.files,
            content: loaded.content.toString('utf8'),
          });
          return;
        }

        if (method === 'POST' && path === '/api/v1/skills/publish') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Publishing shared skills requires publisher role' });
            return;
          }
          const body = await readJsonBody(req);
          const files = Array.isArray(body.files) ? (body.files as StoredFileEntry[]) : [];
          const version = typeof body.version === 'string' ? body.version.trim() : '';
          if (!version || files.length === 0) {
            sendJson(res, 400, { error: 'version and files[] are required' });
            return;
          }
          const release = await hub.publishSkill({
            files,
            version,
            publishedBy: caller.username,
            origin: body.origin === 'git' ? 'git' : 'runtime',
            sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
            sourceRevision: typeof body.sourceRevision === 'string' ? body.sourceRevision : undefined,
            tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
            mcpServers: Array.isArray(body.mcpServers) ? body.mcpServers.map(String) : undefined,
            isPublic: typeof body.isPublic === 'boolean' ? body.isPublic : undefined,
          });
          sendJson(res, 201, { release });
          return;
        }

        if (method === 'GET' && path === '/api/v1/drafts') {
          sendJson(res, 200, { drafts: await hub.listDrafts(caller.username) });
          return;
        }

        if ((method === 'POST' || method === 'PUT') && path === '/api/v1/drafts') {
          const body = await readJsonBody(req);
          const files = Array.isArray(body.files) ? (body.files as StoredFileEntry[]) : [];
          const draft = await hub.upsertDraft({
            owner: caller.username,
            files,
            tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
            mcpServers: Array.isArray(body.mcpServers) ? body.mcpServers.map(String) : undefined,
            autoLearned: Boolean(body.autoLearned),
          });
          sendJson(res, 200, { draft });
          return;
        }

        const promoteMatch = path.match(/^\/api\/v1\/drafts\/([a-z0-9-]+)\/promote$/);
        if (method === 'POST' && promoteMatch) {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Promoting drafts requires publisher role' });
            return;
          }
          const body = await readJsonBody(req);
          const version = typeof body.version === 'string' ? body.version : undefined;
          const release = await hub.promoteDraft({
            owner: caller.username,
            name: promoteMatch[1],
            version,
            publishedBy: caller.username,
          });
          sendJson(res, 201, { release });
          return;
        }

        const draftItemMatch = path.match(/^\/api\/v1\/drafts\/([a-z0-9-]+)$/);
        if (draftItemMatch) {
          if (method === 'GET') {
            const draft = await hub.getDraft(caller.username, draftItemMatch[1]);
            sendJson(res, draft ? 200 : 404, draft ? { draft } : { error: 'Draft not found' });
            return;
          }
          if (method === 'DELETE') {
            const deleted = await hub.deleteDraft(caller.username, draftItemMatch[1]);
            sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Draft not found' });
            return;
          }
        }

        if (method === 'GET' && path === '/api/v1/analytics') {
          sendJson(res, 200, await hub.getUsageAnalytics());
          return;
        }

        if (method === 'GET' && path === '/api/v1/audit') {
          const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100;
          const action = url.searchParams.get('action') || undefined;
          const actor = caller.canPublish ? url.searchParams.get('actor') || undefined : caller.username;
          sendJson(res, 200, { logs: await hub.listAuditLogs({ limit, action, actor }) });
          return;
        }

        // Settings & Service Token management (read: operator/admin, write: admin only)
        if (method === 'GET' && path === '/api/v1/settings') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Viewing hub settings requires operator or admin role' });
            return;
          }
          sendJson(res, 200, {
            settings: await hub.getRuntimeSettings(),
            signingKey: hub.getSigningKeyInfo(),
            serviceTokens: caller.isAdmin ? await hub.listServiceTokens() : [],
            envInfo: {
              ociRegistry: hub.cfg.ociRegistry,
              ociRepoPrefix: hub.cfg.ociRepoPrefix,
              mcpRegistryUrl: hub.cfg.mcpRegistryUrl || null,
              oidcIssuer: hub.cfg.oidcIssuer || null,
              authMode: hub.cfg.authMode,
            },
          });
          return;
        }

        if (method === 'PUT' && path === '/api/v1/settings') {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Updating hub settings requires admin role' });
            return;
          }
          const body = await readJsonBody(req);
          const updated = await hub.updateRuntimeSettings(body as Record<string, unknown>, caller.username);
          sendJson(res, 200, { settings: updated });
          return;
        }

        if (method === 'POST' && path === '/api/v1/settings/sign-all') {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Batch signing requires admin role' });
            return;
          }
          const result = await hub.signAllUnsignedSkills(caller.username);
          await hub.storage.recordAudit({
            actor: caller.username,
            actorRole: caller.role,
            action: 'skill.batch_signed',
            targetType: 'catalog',
            targetId: 'all',
            details: result,
          });
          sendJson(res, 200, result);
          return;
        }

        if (method === 'POST' && path === '/api/v1/settings/tokens') {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Creating service tokens requires admin role' });
            return;
          }
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const role = body.role === 'admin' || body.role === 'operator' || body.role === 'viewer' ? body.role : 'operator';
          if (!name) {
            sendJson(res, 400, { error: 'Token name is required' });
            return;
          }
          const created = await hub.createServiceToken({ name, role, createdBy: caller.username });
          sendJson(res, 201, created);
          return;
        }

        const tokenDelMatch = path.match(/^\/api\/v1\/settings\/tokens\/([a-zA-Z0-9_-]+)$/);
        if (method === 'DELETE' && tokenDelMatch) {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Revoking service tokens requires admin role' });
            return;
          }
          const deleted = await hub.revokeServiceToken(tokenDelMatch[1], caller.username);
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Token not found' });
          return;
        }

        // Promotion / Approval Workflow
        if (method === 'GET' && path === '/api/v1/promotions') {
          const statusFilter = url.searchParams.get('status') as 'pending' | 'approved' | 'rejected' | null;
          const items = await hub.listPromotionRequests({
            ...(statusFilter ? { status: statusFilter } : {}),
            ...(!caller.canPublish ? { owner: caller.username } : {}),
          });
          const enriched = await Promise.all(
            items.map(async (item) => {
              const draft = item.status === 'pending' ? await hub.getDraft(item.owner, item.skillName) : null;
              return {
                ...item,
                draftSkillMd: draft?.files.find((f) => f.path === 'SKILL.md')?.content ?? null,
                draftTitle: draft?.title ?? item.skillName,
                draftDescription: draft?.description ?? '',
              };
            })
          );
          sendJson(res, 200, { requests: enriched });
          return;
        }

        if (method === 'POST' && path === '/api/v1/promotions') {
          const body = await readJsonBody(req);
          const skillName = typeof body.skillName === 'string' ? body.skillName.trim().toLowerCase() : '';
          if (!skillName) {
            sendJson(res, 400, { error: 'skillName is required' });
            return;
          }
          const created = await hub.requestPromotion({
            owner: caller.username,
            skillName,
            requestedVersion: typeof body.requestedVersion === 'string' ? body.requestedVersion : undefined,
            note: typeof body.note === 'string' ? body.note : undefined,
            actorRole: caller.role,
          });
          sendJson(res, 201, { request: created });
          return;
        }

        const promoApproveMatch = path.match(/^\/api\/v1\/promotions\/(\d+)\/approve$/);
        if (method === 'POST' && promoApproveMatch) {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Approving promotions requires operator or admin role' });
            return;
          }
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          const result = await hub.approvePromotionRequest({
            id: Number.parseInt(promoApproveMatch[1], 10),
            reviewer: caller.username,
            reviewerRole: caller.role,
            version: typeof body.version === 'string' ? body.version : undefined,
            reviewNote: typeof body.reviewNote === 'string' ? body.reviewNote : undefined,
          });
          sendJson(res, 200, result);
          return;
        }

        const promoRejectMatch = path.match(/^\/api\/v1\/promotions\/(\d+)\/reject$/);
        if (method === 'POST' && promoRejectMatch) {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Rejecting promotions requires operator or admin role' });
            return;
          }
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          const updated = await hub.rejectPromotionRequest({
            id: Number.parseInt(promoRejectMatch[1], 10),
            reviewer: caller.username,
            reviewerRole: caller.role,
            reviewNote: typeof body.reviewNote === 'string' ? body.reviewNote : undefined,
          });
          sendJson(res, 200, { request: updated });
          return;
        }

        if (method === 'GET' && path === '/api/v1/agents') {
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { agents: await hub.listAgents({ query }, caller) });
          return;
        }

        if (method === 'POST' && path === '/api/v1/agents') {
          if (!caller.canPublish) {
            sendJson(res, 403, { error: 'Registering agents requires operator or admin role' });
            return;
          }
          const body = await readJsonBody(req);
          const agent = await hub.registerAgent({
            id: typeof body.id === 'string' ? body.id : undefined,
            name: typeof body.name === 'string' ? body.name : undefined,
            version: typeof body.version === 'string' ? body.version : undefined,
            description: typeof body.description === 'string' ? body.description : undefined,
            url: typeof body.url === 'string' ? body.url : undefined,
            importUrl: typeof body.importUrl === 'string' ? body.importUrl : undefined,
            skills: Array.isArray(body.skills) ? body.skills.map(String) : undefined,
            mcpServers: Array.isArray(body.mcpServers) ? body.mcpServers.map(String) : undefined,
            tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
            owner: typeof body.owner === 'string' ? body.owner : undefined,
            isPublic: typeof body.isPublic === 'boolean' ? body.isPublic : undefined,
            registeredBy: caller.username,
            actorRole: caller.role,
          });
          sendJson(res, 201, { agent });
          return;
        }

        const agentVisMatch = path.match(/^\/api\/v1\/agents\/([a-z0-9-]+)\/visibility$/);
        if (agentVisMatch) {
          const agentId = agentVisMatch[1];
          if (method === 'GET') {
            const ag = await hub.getAgent(agentId);
            if (!ag) {
              sendJson(res, 404, { error: 'Agent not found' });
              return;
            }
            if (!caller.canPublish && !(await hub.canAccessAgent(agentId, caller))) {
              sendJson(res, 403, { error: 'Forbidden: agent is restricted to operators and admins' });
              return;
            }
            sendJson(res, 200, { id: agentId, isPublic: Boolean(ag.isPublic) });
            return;
          }
          if (method === 'PUT') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Updating agent visibility requires operator or admin role' });
              return;
            }
            const ag = await hub.getAgent(agentId);
            if (!ag) {
              sendJson(res, 404, { error: 'Agent not found' });
              return;
            }
            const body = await readJsonBody(req);
            const saved = await hub.setEntityVisibility({
              kind: 'agents',
              id: agentId,
              isPublic: Boolean(body.isPublic),
              actor: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 200, { id: agentId, isPublic: saved });
            return;
          }
        }

        const agentDelMatch = path.match(/^\/api\/v1\/agents\/([a-z0-9-]+)$/);
        if (method === 'DELETE' && agentDelMatch) {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Deleting agents requires admin role' });
            return;
          }
          const deleted = await hub.deleteAgent(agentDelMatch[1], caller.username, caller.role);
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Agent not found' });
          return;
        }

        const authCardMatch = path.match(/^\/api\/v1\/agents\/([a-z0-9-]+)\/agent-card\.json$/);
        if (method === 'GET' && authCardMatch) {
          if (!(await hub.canAccessAgent(authCardMatch[1], caller))) {
            sendJson(res, 403, { error: 'Forbidden: agent is restricted to operators and admins' });
            return;
          }
          const ag = await hub.getAgent(authCardMatch[1]);
          sendJson(res, ag ? 200 : 404, ag ? ag.agentCard : { error: 'Agent not found' });
          return;
        }

        if (method === 'GET' && path === '/api/v1/graph') {
          const mcpRes = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage, caller }).catch(() => ({ servers: [] }));
          sendJson(res, 200, await hub.buildDependencyGraph(mcpRes.servers, caller));
          return;
        }

        const skillEvalsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/evals$/);
        if (skillEvalsMatch) {
          if (method === 'GET') {
            if (!(await hub.canAccessSkill(skillEvalsMatch[1], caller))) {
              sendJson(res, 403, { error: 'Forbidden: skill is restricted to operators and admins' });
              return;
            }
            sendJson(res, 200, { evals: await hub.listSkillEvals(skillEvalsMatch[1]) });
            return;
          }
          if (method === 'POST') {
            if (!caller.canPublish) {
              sendJson(res, 403, { error: 'Attaching evaluation records requires operator or admin role' });
              return;
            }
            const body = await readJsonBody(req);
            const category = typeof body.category === 'string' ? body.category.trim() : 'safety';
            const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
            const benchmark = typeof body.benchmark === 'string' ? body.benchmark.trim() : '';
            if (!provider || !benchmark) {
              sendJson(res, 400, { error: 'provider and benchmark are required' });
              return;
            }
            const evalRec = await hub.attachSkillEval({
              name: skillEvalsMatch[1],
              version: typeof body.version === 'string' ? body.version : undefined,
              category,
              provider,
              benchmark,
              score: typeof body.score === 'number' ? body.score : body.score != null && body.score !== '' ? Number(body.score) : undefined,
              passed: body.passed !== false,
              summary: typeof body.summary === 'string' ? body.summary.trim() : undefined,
              submittedBy: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 201, { eval: evalRec });
            return;
          }
        }

        const depMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/(deprecate|restore)$/);
        if (method === 'POST' && depMatch) {
          if (!caller.isAdmin) {
            sendJson(res, 403, { error: 'Deprecating or restoring skills requires admin role' });
            return;
          }
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          const deprecated = depMatch[2] === 'deprecate';
          const updated = await hub.deprecateSkill({
            name: depMatch[1],
            version: typeof body.version === 'string' ? body.version : undefined,
            deprecated,
            actor: caller.username,
            actorRole: caller.role,
            reason: typeof body.reason === 'string' ? body.reason : undefined,
          });
          sendJson(res, updated > 0 ? 200 : 404, updated > 0 ? { updated, deprecated } : { error: 'Skill not found' });
          return;
        }

        // Server-Sent Events for live consumer cache invalidation
        if (method === 'GET' && path === '/api/v1/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
          const onEvent = (ev: HubEvent) => {
            res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
          };
          hub.events.on('hub', onEvent);
          req.on('close', () => hub.events.off('hub', onEvent));
          return;
        }

        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      // Static Web UI serving (if built)
      if (webDistDir) {
        const webRoot = resolve(webDistDir);
        const safePath = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
        const candidate = resolve(webRoot, safePath);
        let filePath: string | null = null;
        let data: Buffer | null = null;

        if (candidate.startsWith(webRoot + sep) && !candidate.endsWith('/')) {
          try {
            data = await readFile(candidate);
            filePath = candidate;
          } catch {
            // Fall back to SPA index.html
          }
        }

        if (!data) {
          const indexPath = join(webRoot, 'index.html');
          try {
            data = await readFile(indexPath);
            filePath = indexPath;
          } catch {
            // Web UI not built or missing index.html
          }
        }

        if (data && filePath) {
          const mime = MIME_TYPES[extname(filePath)] || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': mime, 'Content-Length': String(data.length) });
          res.end(data);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const msg = (err as Error).message || 'Internal error';
      const status =
        /Invalid SKILL\.md|failed security lint|required|not found|Unsafe archive/i.test(msg) ? 400 : 500;
      sendJson(res, status, { error: msg });
    }
  };
}
