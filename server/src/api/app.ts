/**
 * Thin HTTP transport adapter for AgentGear.
 * All visibility, RBAC, audit, and storage invariants live behind AgentGearHubService.
 */
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import type { AuthResolver, CallerIdentity } from '../auth/auth.js';
import { DomainError, ForbiddenError, ValidationError } from '../hub/errors.js';
import type { AgentGearHubService, HubEvent } from '../hub/service.js';
import { buildClaudeHttpMarketplace } from '../marketplace/exporter.js';
import { toOfficialRegistryEntry } from '../mcp/catalog.js';
import { handleMcpJsonRpc } from '../mcp/handler.js';
import type { StoredFileEntry } from '../storage/types.js';
import { buildOpenApiSpec, renderSwaggerUiHtml } from './openapi.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const PUBLIC_CATALOG_GET_PATTERNS: ReadonlyArray<RegExp> = [
  /^\/api\/v1\/mcp-catalog$/,
  /^\/api\/v1\/catalog$/,
  /^\/api\/v1\/analytics$/,
  /^\/api\/v1\/plugins$/,
  /^\/api\/v1\/agents$/,
  /^\/api\/v1\/agents\/[a-z0-9-]+\/agent-card\.json$/,
  /^\/api\/v1\/skills\/[a-z0-9-]+\/evals$/,
  /^\/api\/v1\/graph$/,
  /^\/api\/v1\/skills\/[a-z0-9-]+\/verify$/,
  /^\/api\/v1\/plugins\/[a-z0-9-]+\/verify$/,
  /^\/api\/v1\/skills\/[a-z0-9-]+\/versions$/,
  /^\/api\/v1\/skills\/[a-z0-9-]+\/files\/.+$/,
];

function isPublicCatalogRead(method: string, path: string): boolean {
  return method === 'GET' && PUBLIC_CATALOG_GET_PATTERNS.some((re) => re.test(path));
}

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
    if (total > maxBytes) throw new ValidationError('Request body too large');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ValidationError('Invalid JSON request body');
  }
}

function requireOperator(caller: CallerIdentity | null, message: string): asserts caller is CallerIdentity {
  if (!caller || !caller.canPublish) throw new ForbiddenError(message);
}

function requireAdmin(caller: CallerIdentity | null, message: string): asserts caller is CallerIdentity {
  if (!caller || !caller.isAdmin) throw new ForbiddenError(message);
}

export function createRequestHandler(opts: {
  hub: AgentGearHubService;
  auth: AuthResolver;
  webDistDir?: string;
  cliBundlePath?: string;
}): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { hub, auth, webDistDir, cliBundlePath } = opts;

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const path = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      // CORS for browser UI & MCP clients
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Act-As, X-Act-As-Groups, X-Dev-User, X-Dev-Role');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      if (method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (method === 'GET' && path === '/healthz') {
        sendJson(res, 200, { ok: true, service: 'agentgear', version: '0.3.2' });
        return;
      }

      // Downloadable standalone AgentGear CLI bundle & 1-line POSIX installer
      if (method === 'GET' && path === '/cli/agentgear.mjs') {
        if (!cliBundlePath) {
          sendJson(res, 404, { error: 'CLI bundle not available on this server' });
          return;
        }
        try {
          const data = await readFile(cliBundlePath);
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Content-Disposition': 'attachment; filename="agentgear.mjs"',
            'Content-Length': String(data.length),
            'Cache-Control': 'public, max-age=300',
          });
          res.end(data);
        } catch {
          sendJson(res, 404, { error: 'CLI bundle not built' });
        }
        return;
      }

      if (method === 'GET' && path === '/cli/install.sh') {
        const base = hub.cfg.publicUrl.replace(/\/+$/, '');
        const script = [
          '#!/usr/bin/env sh',
          'set -eu',
          '',
          'if ! command -v node >/dev/null 2>&1; then',
          '  echo "Error: Node.js (>= 22) is required to run agentgear." >&2',
          '  exit 1',
          'fi',
          '',
          'INSTALL_DIR="${AGENTGEAR_INSTALL_DIR:-$HOME/.local/bin}"',
          'mkdir -p "$INSTALL_DIR"',
          'TARGET="$INSTALL_DIR/agentgear"',
          '',
          `echo "Downloading AgentGear CLI from ${base}/cli/agentgear.mjs..."`,
          `curl -fsSL "${base}/cli/agentgear.mjs" -o "$TARGET"`,
          'chmod +x "$TARGET"',
          '',
          'echo "Installed agentgear -> $TARGET"',
          'case ":$PATH:" in',
          '  *":$INSTALL_DIR:"*) ;;',
          '  *)',
          '    echo ""',
          '    echo "Note: $INSTALL_DIR is not currently on your PATH. Add it with:"',
          '    echo "  export PATH=\\"$INSTALL_DIR:\\$PATH\\""',
          '    ;;',
          'esac',
          'echo ""',
          `echo "Next: run 'agentgear setup --url ${base}'"`,
          '',
        ].join('\n');
        res.writeHead(200, {
          'Content-Type': 'text/x-shellscript; charset=utf-8',
          'Content-Length': String(Buffer.byteLength(script)),
          'Cache-Control': 'public, max-age=300',
        });
        res.end(script);
        return;
      }

      // RFC 9728 OAuth 2.1 Protected Resource Metadata for MCP clients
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
      if (method === 'GET' && (path === '/v0/health' || path === '/v0.1/health')) {
        sendJson(res, 200, { status: 'ok', service: 'agentgear' });
        return;
      }

      if (method === 'GET' && (path === '/v0/servers' || path === '/v0.1/servers')) {
        const caller = await auth.resolve(req);
        const { servers } = await hub.listMcpCatalog(caller);
        const search = (url.searchParams.get('search') || '').trim().toLowerCase();
        const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100));
        const filtered = search
          ? servers.filter((s) =>
              `${s.name} ${s.title} ${s.description} ${s.category || ''} ${s.tags.join(' ')}`.toLowerCase().includes(search)
            )
          : servers;
        const page = filtered.slice(0, limit).map(toOfficialRegistryEntry);
        sendJson(res, 200, { servers: page, metadata: { count: page.length } });
        return;
      }

      const regVerMatch = path.match(/^\/v0(?:\.1)?\/servers\/([^/]+)\/versions(?:\/([^/]+))?$/);
      if (method === 'GET' && regVerMatch) {
        const caller = await auth.resolve(req);
        const serverName = decodeURIComponent(regVerMatch[1]);
        const reqVersion = regVerMatch[2] ? decodeURIComponent(regVerMatch[2]) : null;
        const { servers } = await hub.listMcpCatalog(caller);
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

      // Live HTTP Claude Code Marketplace
      if (method === 'GET' && path === '/marketplace/claude/.claude-plugin/marketplace.json') {
        const caller = await auth.resolve(req);
        const catalog = await hub.listCatalog({}, caller);
        const shaMap = new Map<string, string>();
        for (const item of catalog) {
          const arch = await hub.getOrBuildArchiveByDigest(item.digest, caller).catch(() => null);
          if (arch) shaMap.set(item.digest, arch.sha256);
        }
        const pluginBundles = await hub.listPlugins({}, caller);
        for (const b of pluginBundles) {
          const entry = await hub.getOrBuildArchiveByDigest(b.digest, caller).catch(() => null);
          if (entry) shaMap.set(b.digest, entry.sha256);
        }
        sendJson(
          res,
          200,
          buildClaudeHttpMarketplace({
            publicUrl: hub.cfg.publicUrl,
            marketplaceName: hub.cfg.marketplaceName,
            marketplaceOwner: hub.cfg.marketplaceOwner,
            catalog,
            pluginBundles,
            getArchiveSha256: (digest) => shaMap.get(digest) ?? null,
          })
        );
        return;
      }

      const archiveMatch = path.match(/^\/marketplace\/archives\/(.+)\.zip$/);
      if (method === 'GET' && archiveMatch) {
        const digest = decodeURIComponent(archiveMatch[1]);
        const caller = await auth.resolve(req);
        const cached = await hub.getOrBuildArchiveByDigest(digest, caller);
        if (!cached) {
          sendJson(res, 404, { error: 'Archive not found' });
          return;
        }
        hub.recordUsage({ eventType: 'archive_download', skillName: digest, client: 'claude-marketplace' });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': String(cached.zip.length),
          'X-Content-SHA256': cached.sha256,
        });
        res.end(cached.zip);
        return;
      }

      // Browser OIDC PKCE login / CLI loopback login / callback / logout
      if (method === 'GET' && path === '/api/v1/auth/login') {
        await auth.startOidcLogin(res);
        return;
      }
      if (method === 'GET' && path === '/api/v1/auth/cli/start') {
        const cliRedirectUri = url.searchParams.get('redirect_uri') || '';
        const cliState = url.searchParams.get('state') || '';
        await auth.startOidcLogin(res, { cliRedirectUri, cliState });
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

      // Public metadata endpoints
      const runtimeSettings = await hub.getRuntimeSettings();
      if (method === 'GET' && path === '/api/v1/info') {
        sendJson(res, 200, {
          service: 'agentgear',
          version: '0.3.2',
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

      // Unified API & MCP router (single route table; publicCatalog controls anonymous catalog GETs)
      if (path.startsWith('/api/') || path === '/mcp') {
        const caller = await auth.resolve(req);
        if (!caller && !(runtimeSettings.publicCatalog && isPublicCatalogRead(method, path))) {
          if (path === '/mcp' && hub.cfg.oidcIssuer) {
            res.setHeader(
              'WWW-Authenticate',
              `Bearer resource_metadata="${hub.cfg.publicUrl}/.well-known/oauth-protected-resource"`
            );
          }
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }

        // ---- Public-optional read routes (single implementation for publicCatalog=true/false) ----

        if (method === 'GET' && path === '/api/v1/mcp-catalog') {
          sendJson(res, 200, await hub.listMcpCatalog(caller));
          return;
        }

        if (method === 'GET' && path === '/api/v1/catalog') {
          const query = url.searchParams.get('q') || undefined;
          const tag = url.searchParams.get('tag') || undefined;
          sendJson(res, 200, { skills: await hub.listCatalog({ query, tag }, caller) });
          return;
        }

        if (method === 'GET' && path === '/api/v1/analytics') {
          sendJson(res, 200, await hub.getUsageAnalytics());
          return;
        }

        if (method === 'GET' && path === '/api/v1/plugins') {
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { plugins: await hub.listPlugins({ query }, caller) });
          return;
        }

        if (method === 'GET' && path === '/api/v1/agents') {
          const query = url.searchParams.get('q') || undefined;
          sendJson(res, 200, { agents: await hub.listAgents({ query }, caller) });
          return;
        }

        const cardMatch = path.match(/^\/api\/v1\/agents\/([a-z0-9-]+)\/agent-card\.json$/);
        if (method === 'GET' && cardMatch) {
          const ag = await hub.getAgent(cardMatch[1], caller);
          sendJson(res, ag ? 200 : 404, ag ? ag.agentCard : { error: 'Agent not found' });
          return;
        }

        if (method === 'GET' && path === '/api/v1/graph') {
          sendJson(res, 200, await hub.buildDependencyGraph(undefined, caller));
          return;
        }

        const verifySkillMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/verify$/);
        if (method === 'GET' && verifySkillMatch) {
          const version = url.searchParams.get('version') || undefined;
          sendJson(res, 200, await hub.verifySkillRelease(verifySkillMatch[1], version, caller));
          return;
        }

        const verifyPluginMatch = path.match(/^\/api\/v1\/plugins\/([a-z0-9-]+)\/verify$/);
        if (method === 'GET' && verifyPluginMatch) {
          const version = url.searchParams.get('version') || undefined;
          sendJson(res, 200, await hub.verifyPluginRelease(verifyPluginMatch[1], version, caller));
          return;
        }

        const versionsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/versions$/);
        if (method === 'GET' && versionsMatch) {
          sendJson(res, 200, { name: versionsMatch[1], versions: await hub.listVersions(versionsMatch[1], caller) });
          return;
        }

        const fileMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/files\/(.+)$/);
        if (method === 'GET' && fileMatch) {
          const version = url.searchParams.get('version') || undefined;
          const relPath = decodeURIComponent(fileMatch[2]);
          const loaded = await hub.readPublishedSkillFile(fileMatch[1], relPath, version, caller);
          if (!loaded) {
            sendJson(res, 404, { error: 'Skill or file not found' });
            return;
          }
          if (relPath === 'SKILL.md') {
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

        const skillEvalsMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/evals$/);
        if (method === 'GET' && skillEvalsMatch) {
          sendJson(res, 200, { evals: await hub.listSkillEvals(skillEvalsMatch[1], caller) });
          return;
        }

        // ---- Authenticated routes (caller guaranteed non-null below) ----
        if (!caller) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }

        if (method === 'POST' && path === '/mcp') {
          const body = await readJsonBody(req);
          sendJson(res, 200, await handleMcpJsonRpc(body, caller, hub));
          return;
        }

        if (method === 'GET' && path === '/api/v1/me') {
          sendJson(res, 200, { caller, ociRegistry: hub.cfg.ociRegistry, ociRepoPrefix: hub.cfg.ociRepoPrefix });
          return;
        }

        if (method === 'POST' && path === '/api/v1/bulk/visibility') {
          requireOperator(caller, 'Bulk visibility updates require operator or admin role');
          const body = await readJsonBody(req);
          const kind = body.kind;
          if (kind !== 'skills' && kind !== 'plugins' && kind !== 'mcps' && kind !== 'agents') {
            throw new ValidationError('kind must be one of: skills, plugins, mcps, agents');
          }
          const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : [];
          if (ids.length === 0) throw new ValidationError('ids[] must contain at least one item');
          sendJson(
            res,
            200,
            await hub.setBulkEntityVisibility({
              kind,
              ids,
              isPublic: Boolean(body.isPublic),
              actor: caller.username,
              actorRole: caller.role,
            })
          );
          return;
        }

        if (method === 'POST' && path === '/api/v1/mcp-catalog') {
          requireOperator(caller, 'Adding MCP servers requires operator or admin role');
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : name.split('/').pop() || name;
          const remoteUrl = typeof body.remoteUrl === 'string' ? body.remoteUrl.trim() : '';
          const saved = await hub.upsertCustomMcpServer({
            name,
            title,
            description: typeof body.description === 'string' ? body.description : undefined,
            version: typeof body.version === 'string' ? body.version : undefined,
            remoteUrl,
            transport: typeof body.transport === 'string' ? body.transport : undefined,
            category: typeof body.category === 'string' ? body.category : undefined,
            owner: typeof body.owner === 'string' ? body.owner : undefined,
            auth: typeof body.auth === 'string' ? body.auth : undefined,
            authConfig: body.authConfig && typeof body.authConfig === 'object' ? (body.authConfig as import('../storage/types.js').McpAuthConfig) : undefined,
            iconUrl: typeof body.iconUrl === 'string' ? body.iconUrl : undefined,
            websiteUrl: typeof body.websiteUrl === 'string' ? body.websiteUrl : undefined,
            tags: Array.isArray(body.tags) ? body.tags.map(String).filter(Boolean) : [],
            isPublic: typeof body.isPublic === 'boolean' ? body.isPublic : undefined,
            actor: caller.username,
            actorRole: caller.role,
          });
          sendJson(res, 201, { server: saved });
          return;
        }

        const mcpVisMatch = path.match(/^\/api\/v1\/mcp-catalog\/(.+)\/visibility$/);
        if (mcpVisMatch) {
          const serverName = decodeURIComponent(mcpVisMatch[1]);
          if (method === 'GET') {
            if (!caller.canPublish && !(await hub.canAccessMcp(serverName, caller))) {
              throw new ForbiddenError('MCP server is restricted to operators and admins');
            }
            sendJson(res, 200, { name: serverName, isPublic: await hub.isEntityPublic('mcps', serverName) });
            return;
          }
          if (method === 'PUT') {
            requireOperator(caller, 'Updating MCP visibility requires operator or admin role');
            const body = await readJsonBody(req);
            const saved = await hub.setEntityVisibility({
              kind: 'mcps',
              id: serverName,
              isPublic: Boolean(body.isPublic),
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
            requireOperator(caller, 'Editing MCP catalog metadata requires publisher role');
            const body = await readJsonBody(req);
            const saved = await hub.upsertMcpOverride({
              name: serverName,
              title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : undefined,
              description: typeof body.description === 'string' ? body.description.trim() : undefined,
              category: typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined,
              owner: typeof body.owner === 'string' && body.owner.trim() ? body.owner.trim() : undefined,
              auth: typeof body.auth === 'string' && body.auth.trim() ? body.auth.trim() : undefined,
              authConfig: body.authConfig && typeof body.authConfig === 'object' ? (body.authConfig as import('../storage/types.js').McpAuthConfig) : undefined,
              tags: Array.isArray(body.tags) ? body.tags.map(String).filter(Boolean) : undefined,
              notes: typeof body.notes === 'string' ? body.notes.trim() : undefined,
              actor: caller.username,
              actorRole: caller.role,
            });
            sendJson(res, 200, { override: saved });
            return;
          }
          if (method === 'DELETE') {
            if (url.searchParams.get('custom') === '1') {
              requireAdmin(caller, 'Deleting custom MCP servers requires admin role');
              const deleted = await hub.deleteCustomMcpServer(serverName, caller.username, caller.role);
              sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Custom MCP server not found' });
              return;
            }
            requireOperator(caller, 'Resetting MCP catalog metadata requires operator or admin role');
            const deleted = await hub.deleteMcpOverride(serverName, caller.username, caller.role);
            sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Override not found' });
            return;
          }
        }

        if (method === 'POST' && path === '/api/v1/plugins') {
          requireOperator(caller, 'Publishing plugin bundles requires publisher role');
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
          const title = typeof body.title === 'string' ? body.title.trim() : name;
          const description = typeof body.description === 'string' ? body.description.trim() : '';
          const skills = Array.isArray(body.skills) ? body.skills.map(String).filter(Boolean) : [];
          if (!name || !description || skills.length === 0) {
            throw new ValidationError('name, description, and skills[] are required');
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
            const plugin = await hub.getPlugin(pluginName, undefined, caller);
            if (!plugin) {
              sendJson(res, 404, { error: 'Plugin bundle not found' });
              return;
            }
            sendJson(res, 200, { name: pluginName, isPublic: await hub.isEntityPublic('plugins', pluginName) });
            return;
          }
          if (method === 'PUT') {
            requireOperator(caller, 'Updating plugin visibility requires operator or admin role');
            const plugin = await hub.getPlugin(pluginName, undefined, caller);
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
            const release = await hub.getRelease(skillName, undefined, caller);
            if (!release) {
              sendJson(res, 404, { error: 'Skill not found' });
              return;
            }
            sendJson(res, 200, { name: skillName, isPublic: await hub.isEntityPublic('skills', skillName) });
            return;
          }
          if (method === 'PUT') {
            requireOperator(caller, 'Updating skill visibility requires operator or admin role');
            const release = await hub.getRelease(skillName, undefined, caller);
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

        const signSkillMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/sign$/);
        if (method === 'POST' && signSkillMatch) {
          requireOperator(caller, 'Signing skills requires publisher role');
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          const version = typeof body.version === 'string' ? body.version.trim() : undefined;
          sendJson(res, 200, await hub.signSkillRelease({ name: signSkillMatch[1], version, signer: caller.username }));
          return;
        }

        if (method === 'POST' && path === '/api/v1/skills/publish') {
          requireOperator(caller, 'Publishing shared skills requires publisher role');
          const body = await readJsonBody(req);
          const files = Array.isArray(body.files) ? (body.files as StoredFileEntry[]) : [];
          const version = typeof body.version === 'string' ? body.version.trim() : '';
          if (!version || files.length === 0) throw new ValidationError('version and files[] are required');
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
          requireOperator(caller, 'Promoting drafts requires publisher role');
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

        if (method === 'GET' && path === '/api/v1/audit') {
          const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100;
          const action = url.searchParams.get('action') || undefined;
          const actor = caller.canPublish ? url.searchParams.get('actor') || undefined : caller.username;
          sendJson(res, 200, { logs: await hub.listAuditLogs({ limit, action, actor }) });
          return;
        }

        if (method === 'GET' && path === '/api/v1/settings') {
          requireOperator(caller, 'Viewing hub settings requires operator or admin role');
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
          requireAdmin(caller, 'Updating hub settings requires admin role');
          const body = await readJsonBody(req);
          sendJson(res, 200, { settings: await hub.updateRuntimeSettings(body as Record<string, unknown>, caller.username) });
          return;
        }

        if (method === 'POST' && path === '/api/v1/settings/sign-all') {
          requireAdmin(caller, 'Batch signing requires admin role');
          const result = await hub.signAllUnsignedSkills(caller.username);
          await hub.governance.recordAudit({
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
          requireAdmin(caller, 'Creating service tokens requires admin role');
          const body = await readJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const role = body.role === 'admin' || body.role === 'operator' || body.role === 'viewer' ? body.role : 'operator';
          if (!name) throw new ValidationError('Token name is required');
          sendJson(res, 201, await hub.createServiceToken({ name, role, createdBy: caller.username }));
          return;
        }

        const tokenDelMatch = path.match(/^\/api\/v1\/settings\/tokens\/([a-zA-Z0-9_-]+)$/);
        if (method === 'DELETE' && tokenDelMatch) {
          requireAdmin(caller, 'Revoking service tokens requires admin role');
          const deleted = await hub.revokeServiceToken(tokenDelMatch[1], caller.username);
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Token not found' });
          return;
        }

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
          if (!skillName) throw new ValidationError('skillName is required');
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
          requireOperator(caller, 'Approving promotions requires operator or admin role');
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          sendJson(
            res,
            200,
            await hub.approvePromotionRequest({
              id: Number.parseInt(promoApproveMatch[1], 10),
              reviewer: caller.username,
              reviewerRole: caller.role,
              version: typeof body.version === 'string' ? body.version : undefined,
              reviewNote: typeof body.reviewNote === 'string' ? body.reviewNote : undefined,
            })
          );
          return;
        }

        const promoRejectMatch = path.match(/^\/api\/v1\/promotions\/(\d+)\/reject$/);
        if (method === 'POST' && promoRejectMatch) {
          requireOperator(caller, 'Rejecting promotions requires operator or admin role');
          const body = await readJsonBody(req).catch(() => ({} as Record<string, unknown>));
          sendJson(
            res,
            200,
            {
              request: await hub.rejectPromotionRequest({
                id: Number.parseInt(promoRejectMatch[1], 10),
                reviewer: caller.username,
                reviewerRole: caller.role,
                reviewNote: typeof body.reviewNote === 'string' ? body.reviewNote : undefined,
              }),
            }
          );
          return;
        }

        if (method === 'POST' && path === '/api/v1/agents') {
          requireOperator(caller, 'Registering agents requires operator or admin role');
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
            const ag = await hub.getAgent(agentId, caller);
            if (!ag) {
              sendJson(res, 404, { error: 'Agent not found' });
              return;
            }
            sendJson(res, 200, { id: agentId, isPublic: Boolean(ag.isPublic) });
            return;
          }
          if (method === 'PUT') {
            requireOperator(caller, 'Updating agent visibility requires operator or admin role');
            const ag = await hub.getAgent(agentId, caller);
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
          requireAdmin(caller, 'Deleting agents requires admin role');
          const deleted = await hub.deleteAgent(agentDelMatch[1], caller.username, caller.role);
          sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true } : { error: 'Agent not found' });
          return;
        }

        if (method === 'POST' && skillEvalsMatch) {
          requireOperator(caller, 'Attaching evaluation records requires operator or admin role');
          const body = await readJsonBody(req);
          const category = typeof body.category === 'string' ? body.category.trim() : 'safety';
          const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
          const benchmark = typeof body.benchmark === 'string' ? body.benchmark.trim() : '';
          if (!provider || !benchmark) throw new ValidationError('provider and benchmark are required');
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

        const depMatch = path.match(/^\/api\/v1\/skills\/([a-z0-9-]+)\/(deprecate|restore)$/);
        if (method === 'POST' && depMatch) {
          requireAdmin(caller, 'Deprecating or restoring skills requires admin role');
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
      if (err instanceof DomainError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      const msg = (err as Error).message || 'Internal error';
      const status = /Invalid SKILL\.md|failed security lint|Unsafe archive/i.test(msg) ? 400 : 500;
      sendJson(res, status, { error: msg });
    }
  };
}
