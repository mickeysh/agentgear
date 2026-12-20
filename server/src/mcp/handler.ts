/**
 * Built-in Streamable HTTP MCP Server (`/mcp`) for zero-CLI integration with
 * Claude Code, Cursor, VS Code (Copilot), Grok Build, and any MCP-capable agent.
 */
import type { CallerIdentity } from '../auth/auth.js';
import type { AgentGearHubService } from '../hub/service.js';
import { listMcpCatalog } from './catalog.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'search_skills',
    description:
      'Search published shared skills and your personal drafts in agentgear. Returns compact metadata (name, title, description, version, digest, tags, mcpServers) for progressive disclosure.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword search across name, title, description, tags, and MCP servers' },
        tag: { type: 'string', description: 'Optional tag filter' },
        includeDrafts: { type: 'boolean', description: 'Include your personal drafts (default: true)' },
      },
    },
  },
  {
    name: 'load_skill',
    description:
      'Load the verified SKILL.md instructions and file list for a skill (checks your personal drafts first unless scope="shared", then verified OCI releases).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Skill name (e.g. "sql-safe-query")' },
        version: { type: 'string', description: 'Optional specific published version' },
        scope: { type: 'string', enum: ['auto', 'shared', 'draft'], description: 'Lookup preference (default: auto)' },
      },
    },
  },
  {
    name: 'read_skill_resource',
    description: 'Read a bundled resource file (e.g. references/policy.md or scripts/check.py) from a multi-file skill.',
    inputSchema: {
      type: 'object',
      required: ['name', 'path'],
      properties: {
        name: { type: 'string', description: 'Skill name' },
        path: { type: 'string', description: 'Relative file path under the skill root (e.g. "references/schema.md")' },
        version: { type: 'string', description: 'Optional published version' },
      },
    },
  },
  {
    name: 'save_skill',
    description:
      'Create or update a personal draft skill in agentgear (validated against agentskills.io and security linted).',
    inputSchema: {
      type: 'object',
      required: ['skillMd'],
      properties: {
        skillMd: { type: 'string', description: 'Full SKILL.md content with YAML frontmatter (name, description)' },
        files: {
          type: 'array',
          description: 'Optional additional files (references/, scripts/, assets/)',
          items: {
            type: 'object',
            required: ['path', 'content'],
            properties: {
              path: { type: 'string' },
              content: { type: 'string' },
              executable: { type: 'boolean' },
            },
          },
        },
        tags: { type: 'array', items: { type: 'string' } },
        mcpServers: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'promote_skill',
    description:
      'Promote one of your personal draft skills to a published, immutable NVIDIA APS OCI artifact in the shared registry (requires publisher role).',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Name of your personal draft skill to promote' },
        version: { type: 'string', description: 'Optional semver tag (auto-incremented if omitted)' },
      },
    },
  },
  {
    name: 'list_plugins',
    description: 'List published APS plugin.v1 multi-skill bundles in agentgear.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword search across plugin name, title, description, and bundled skills' },
      },
    },
  },
  {
    name: 'verify_skill_signature',
    description: 'Cryptographically verify the OCI 1.1 Referrer DSSE signature (APS §13) of a published skill.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Published skill name' },
        version: { type: 'string', description: 'Optional specific version (defaults to latest)' },
      },
    },
  },
  {
    name: 'list_agents',
    description: 'List registered A2A AgentCard AI agents and their linked skills and MCP servers.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword search across agent name, description, skills, and MCP servers' },
      },
    },
  },
  {
    name: 'list_mcp_servers',
    description: 'List MCP servers from the merged AgentGear MCP Catalog (federated Official MCP Registry + UI overrides + custom MCP servers) with their remote URLs, categories, auth, and linked skills.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword search across name, title, description, category, tags, and URL' },
        category: { type: 'string', description: 'Optional category filter (e.g. "observability", "database")' },
      },
    },
  },
];

function ok(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function err(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolText(text: string, isError = false) {
  return { content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) };
}

export async function handleMcpJsonRpc(
  body: JsonRpcRequest,
  caller: CallerIdentity,
  hub: AgentGearHubService
): Promise<unknown> {
  const { id, method, params = {} } = body;

  if (method === 'initialize') {
    return ok(id, {
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'agentgear', version: '0.2.0' },
    });
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    return ok(id, {});
  }

  if (method === 'tools/list') {
    return ok(id, { tools: MCP_TOOLS });
  }

  if (method !== 'tools/call') {
    return err(id, -32601, `Method not found: ${String(method)}`);
  }

  const toolName = String(params.name || '');
  const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;

  try {
    if (toolName === 'search_skills') {
      const query = typeof args.query === 'string' ? args.query : undefined;
      const tag = typeof args.tag === 'string' ? args.tag : undefined;
      const includeDrafts = args.includeDrafts !== false;
      hub.recordUsage({ eventType: 'search_skills', client: 'mcp', actor: caller.username });

      const shared = (await hub.listCatalog({ query, tag }, caller)).map((c) => ({
        scope: 'shared',
        name: c.name,
        title: c.title,
        description: c.description,
        version: c.latestVersion,
        digest: c.digest,
        tags: c.tags,
        mcpServers: c.mcpServers,
        ...(c.allowedGroups && c.allowedGroups.length > 0 ? { allowedGroups: c.allowedGroups } : {}),
      }));

      const qLower = query?.trim().toLowerCase();
      const drafts = includeDrafts
        ? (await hub.listDrafts(caller.username))
            .filter((d) => {
              if (tag && !d.tags.includes(tag.toLowerCase())) return false;
              if (!qLower) return true;
              return `${d.name} ${d.title} ${d.description} ${d.tags.join(' ')}`.toLowerCase().includes(qLower);
            })
            .map((d) => ({
              scope: 'draft',
              name: d.name,
              title: d.title,
              description: d.description,
              revision: d.revision,
              tags: d.tags,
              mcpServers: d.mcpServers,
            }))
        : [];

      return ok(id, toolText(JSON.stringify({ shared, drafts }, null, 2)));
    }

    if (toolName === 'load_skill') {
      const name = String(args.name || '').trim().toLowerCase();
      const scope = String(args.scope || 'auto');
      const version = typeof args.version === 'string' ? args.version : undefined;
      if (!name) return ok(id, toolText('Missing required argument: name', true));

      if (scope === 'draft' || (scope === 'auto' && !version)) {
        const draft = await hub.getDraft(caller.username, name);
        if (draft) {
          const skillMd = draft.files.find((f) => f.path === 'SKILL.md')?.content || '';
          return ok(
            id,
            toolText(
              JSON.stringify(
                {
                  scope: 'draft',
                  name: draft.name,
                  revision: draft.revision,
                  files: draft.files.map((f) => f.path),
                  skillMd,
                },
                null,
                2
              )
            )
          );
        }
        if (scope === 'draft') return ok(id, toolText(`Draft skill "${name}" not found`, true));
      }

      if (!(await hub.canAccessSkill(name, caller))) {
        return ok(id, toolText(`Forbidden: skill "${name}" is restricted to specific groups`, true));
      }
      const loaded = await hub.readPublishedSkillFile(name, 'SKILL.md', version);
      if (!loaded) return ok(id, toolText(`Published skill "${name}" not found`, true));
      hub.recordUsage({ eventType: 'load_skill', skillName: loaded.release.name, client: 'mcp', actor: caller.username });

      return ok(
        id,
        toolText(
          JSON.stringify(
            {
              scope: 'shared',
              name: loaded.release.name,
              version: loaded.release.version,
              digest: loaded.release.digest,
              ociRef: loaded.release.ociRef,
              mcpServers: loaded.release.mcpServers,
              files: loaded.files,
              skillMd: loaded.content.toString('utf8'),
            },
            null,
            2
          )
        )
      );
    }

    if (toolName === 'read_skill_resource') {
      const name = String(args.name || '').trim().toLowerCase();
      const relPath = String(args.path || '').trim();
      const version = typeof args.version === 'string' ? args.version : undefined;
      if (!name || !relPath) return ok(id, toolText('Missing required arguments: name, path', true));

      if (!version) {
        const draft = await hub.getDraft(caller.username, name);
        const draftFile = draft?.files.find((f) => f.path === relPath);
        if (draftFile) return ok(id, toolText(draftFile.content));
      }

      if (!(await hub.canAccessSkill(name, caller))) {
        return ok(id, toolText(`Forbidden: skill "${name}" is restricted to specific groups`, true));
      }
      const loaded = await hub.readPublishedSkillFile(name, relPath, version);
      if (!loaded) return ok(id, toolText(`Resource "${relPath}" not found in skill "${name}"`, true));
      return ok(id, toolText(loaded.content.toString('utf8')));
    }

    if (toolName === 'save_skill') {
      const skillMd = typeof args.skillMd === 'string' ? args.skillMd : '';
      if (!skillMd.trim()) return ok(id, toolText('Missing required argument: skillMd', true));

      const extraFiles = Array.isArray(args.files)
        ? (args.files as Array<{ path: string; content: string; executable?: boolean }>).map((f) => ({
            path: String(f.path),
            content: String(f.content),
            encoding: 'utf8' as const,
            ...(f.executable ? { executable: true } : {}),
          }))
        : [];

      const saved = await hub.upsertDraft({
        owner: caller.username,
        files: [{ path: 'SKILL.md', content: skillMd, encoding: 'utf8' }, ...extraFiles],
        tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
        mcpServers: Array.isArray(args.mcpServers) ? args.mcpServers.map(String) : undefined,
      });

      return ok(
        id,
        toolText(JSON.stringify({ saved: true, name: saved.name, revision: saved.revision, scope: 'draft' }, null, 2))
      );
    }

    if (toolName === 'promote_skill') {
      if (!caller.canPublish) {
        return ok(id, toolText('Forbidden: promoting skills requires publisher role', true));
      }
      const name = String(args.name || '').trim().toLowerCase();
      const version = typeof args.version === 'string' ? args.version : undefined;
      if (!name) return ok(id, toolText('Missing required argument: name', true));

      const release = await hub.promoteDraft({
        owner: caller.username,
        name,
        version,
        publishedBy: caller.username,
      });
      return ok(id, toolText(JSON.stringify({ promoted: true, release }, null, 2)));
    }

    if (toolName === 'list_plugins') {
      const query = typeof args.query === 'string' ? args.query : undefined;
      return ok(id, toolText(JSON.stringify({ plugins: await hub.listPlugins({ query }, caller) }, null, 2)));
    }

    if (toolName === 'verify_skill_signature') {
      const name = String(args.name || '').trim().toLowerCase();
      const version = typeof args.version === 'string' ? args.version : undefined;
      if (!name) return ok(id, toolText('Missing required argument: name', true));
      if (!(await hub.canAccessSkill(name, caller))) {
        return ok(id, toolText(`Forbidden: skill "${name}" is restricted to specific groups`, true));
      }
      const report = await hub.verifySkillRelease(name, version);
      return ok(id, toolText(JSON.stringify(report, null, 2)));
    }

    if (toolName === 'list_agents') {
      const query = typeof args.query === 'string' ? args.query : undefined;
      return ok(id, toolText(JSON.stringify({ agents: await hub.listAgents({ query }) }, null, 2)));
    }

    if (toolName === 'list_mcp_servers') {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const category = typeof args.category === 'string' ? args.category.trim().toLowerCase() : '';
      const { servers } = await listMcpCatalog({ registryUrl: hub.cfg.mcpRegistryUrl, storage: hub.storage });
      const filtered = servers.filter((s) => {
        if (category && (s.category || '').toLowerCase() !== category) return false;
        if (query) {
          const hay = `${s.name} ${s.title} ${s.description} ${s.category || ''} ${s.remoteUrl || ''} ${s.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });
      return ok(
        id,
        toolText(
          JSON.stringify(
            {
              count: filtered.length,
              servers: filtered.map((s) => ({
                name: s.name,
                title: s.title,
                description: s.description,
                version: s.version,
                remoteUrl: s.remoteUrl,
                transport: s.transport,
                category: s.category,
                owner: s.owner,
                auth: s.auth,
                tags: s.tags,
                linkedSkills: s.linkedSkills,
              })),
            },
            null,
            2
          )
        )
      );
    }

    return err(id, -32601, `Unknown tool: ${toolName}`);
  } catch (e) {
    return ok(id, toolText((e as Error).message, true));
  }
}
