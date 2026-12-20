/**
 * OpenAPI 3.1.0 specification & interactive Swagger UI served at `/api/v1` and `/api/v1/openapi.json`.
 */

export function buildOpenApiSpec(publicUrl: string): Record<string, unknown> {
  const baseUrl = publicUrl.replace(/\/+$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'AgentGear API',
      version: '0.2.0',
      description:
        'Vendor-neutral, OCI-native Hub for AI Agent Skills (`agent.package/v1`, `agentskills.io`), Multi-Skill Plugin Bundles (`plugin.v1`), Official MCP Registry (`/v0.1/servers`), and A2A `AgentCard` agents.',
      license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    },
    servers: [{ url: baseUrl, description: 'Current AgentGear instance' }],
    tags: [
      { name: 'Discovery', description: 'Health, hub metadata, OAuth metadata, and signing keys' },
      { name: 'Skills', description: 'Published immutable OCI skill releases, versions, signing, verification, and evals' },
      { name: 'Plugins', description: 'Multi-skill APS plugin.v1 bundles' },
      { name: 'MCP Catalog', description: 'Federated + custom MCP servers and metadata overlays' },
      { name: 'Official MCP Registry', description: 'Standard Official MCP Registry REST API (/v0, /v0.1) & static icons' },
      { name: 'A2A Agents & Graph', description: 'A2A AgentCard registry and resolved BOM dependency graph' },
      { name: 'Drafts & Promotions', description: 'Personal skill drafts and promotion approval workflow' },
      { name: 'Governance & Settings', description: 'Analytics, audit logs, runtime RBAC/linter settings, and service tokens' },
      { name: 'MCP & Marketplaces', description: 'Built-in Streamable HTTP /mcp server and Claude Code HTTP Marketplace' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT or Service Token',
          description: 'OIDC Bearer JWT or AgentGear Service Token (supports optional X-Act-As header)',
        },
        SessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'ag_session',
          description: 'HttpOnly OIDC PKCE browser session cookie',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'string' } },
          required: ['error'],
        },
        StoredFileEntry: {
          type: 'object',
          required: ['path', 'content'],
          properties: {
            path: { type: 'string', example: 'SKILL.md' },
            content: { type: 'string' },
            encoding: { type: 'string', enum: ['utf8', 'base64'], default: 'utf8' },
            executable: { type: 'boolean' },
          },
        },
      },
    },
    paths: {
      '/healthz': {
        get: {
          tags: ['Discovery'],
          summary: 'Liveness & readiness health check',
          responses: { '200': { description: 'Healthy' } },
        },
      },
      '/.well-known/oauth-protected-resource': {
        get: {
          tags: ['Discovery'],
          summary: 'RFC 9728 OAuth 2.1 Protected Resource Metadata for MCP clients',
          responses: { '200': { description: 'Protected resource metadata JSON' } },
        },
      },
      '/api/v1/info': {
        get: {
          tags: ['Discovery'],
          summary: 'Public Hub metadata, OCI registry, OIDC login status, and signing keyId',
          responses: { '200': { description: 'Hub info JSON' } },
        },
      },
      '/api/v1/signing-key': {
        get: {
          tags: ['Discovery'],
          summary: 'Active Ed25519 public key PEM & keyId for APS §13 verification',
          responses: { '200': { description: 'Signing key info' } },
        },
      },
      '/api/v1/me': {
        get: {
          tags: ['Governance & Settings'],
          summary: 'Current authenticated caller identity and resolved RBAC role',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Caller identity' }, '401': { description: 'Unauthorized' } },
        },
      },
      '/api/v1/catalog': {
        get: {
          tags: ['Skills'],
          summary: 'List published skills (latest version per skill)',
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Keyword search' },
            { name: 'tag', in: 'query', schema: { type: 'string' }, description: 'Tag filter' },
          ],
          responses: { '200': { description: 'Published skill catalog' } },
        },
      },
      '/api/v1/skills/publish': {
        post: {
          tags: ['Skills'],
          summary: 'Build, security-lint, sign, and publish an immutable APS skill.v1 OCI artifact',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['version', 'files'],
                  properties: {
                    version: { type: 'string', example: '1.0.0' },
                    files: { type: 'array', items: { $ref: '#/components/schemas/StoredFileEntry' } },
                    origin: { type: 'string', enum: ['git', 'runtime'] },
                    tags: { type: 'array', items: { type: 'string' } },
                    mcpServers: { type: 'array', items: { type: 'string' } },
                    isPublic: { type: 'boolean', description: 'When true, visible to everyone; when false (default), restricted to admins and operators' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Published release' }, '403': { description: 'Operator or admin role required' } },
        },
      },
      '/api/v1/skills/{name}/visibility': {
        get: {
          tags: ['Skills'],
          summary: 'Get visibility (isPublic) for a skill',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Visibility status' }, '403': { description: 'Forbidden' }, '404': { description: 'Skill not found' } },
        },
        put: {
          tags: ['Skills'],
          summary: 'Set visibility for a skill (isPublic: true = everyone, false = admins & operators only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['isPublic'],
                  properties: { isPublic: { type: 'boolean' } },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated visibility' }, '403': { description: 'Operator or admin role required' }, '404': { description: 'Skill not found' } },
        },
      },
      '/api/v1/skills/{name}/versions': {
        get: {
          tags: ['Skills'],
          summary: 'List all immutable OCI versions of a published skill',
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Version list' } },
        },
      },
      '/api/v1/skills/{name}/files/{path}': {
        get: {
          tags: ['Skills'],
          summary: 'Read a verified file (e.g. SKILL.md) from a published skill',
          parameters: [
            { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'path', in: 'path', required: true, schema: { type: 'string', default: 'SKILL.md' } },
            { name: 'version', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Release metadata, file list, and content' }, '404': { description: 'Not found' } },
        },
      },
      '/api/v1/skills/{name}/sign': {
        post: {
          tags: ['Skills'],
          summary: 'Sign an existing skill release and push an OCI 1.1 Referrer DSSE signature',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Signature digest and metadata' } },
        },
      },
      '/api/v1/skills/{name}/verify': {
        get: {
          tags: ['Skills'],
          summary: 'Cryptographically verify OCI 1.1 Referrer signatures for a skill',
          parameters: [
            { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'version', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Signature verification report' } },
        },
      },
      '/api/v1/skills/{name}/evals': {
        get: {
          tags: ['Skills'],
          summary: 'List external evaluation records for a skill',
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Evaluation records' } },
        },
        post: {
          tags: ['Skills'],
          summary: 'Attach a signed external evaluation attestation (APS §13) to a skill',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['provider', 'benchmark'],
                  properties: {
                    category: { type: 'string', default: 'safety' },
                    provider: { type: 'string' },
                    benchmark: { type: 'string' },
                    score: { type: 'number' },
                    passed: { type: 'boolean', default: true },
                    summary: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Evaluation attached' } },
        },
      },
      '/api/v1/skills/{name}/deprecate': {
        post: {
          tags: ['Skills'],
          summary: 'Deprecate a published skill (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Skill deprecated' } },
        },
      },
      '/api/v1/skills/{name}/restore': {
        post: {
          tags: ['Skills'],
          summary: 'Restore a deprecated skill (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Skill restored' } },
        },
      },
      '/api/v1/plugins': {
        get: {
          tags: ['Plugins'],
          summary: 'List published APS plugin.v1 multi-skill bundles',
          parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
          responses: { '200': { description: 'Plugin bundles' } },
        },
        post: {
          tags: ['Plugins'],
          summary: 'Publish a signed APS plugin.v1 multi-skill bundle',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name', 'description', 'skills'],
                  properties: {
                    name: { type: 'string' },
                    title: { type: 'string' },
                    description: { type: 'string' },
                    version: { type: 'string' },
                    skills: { type: 'array', items: { type: 'string' } },
                    tags: { type: 'array', items: { type: 'string' } },
                    isPublic: { type: 'boolean', description: 'When true, visible to everyone; when false (default), restricted to admins and operators' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Published plugin bundle' } },
        },
      },
      '/api/v1/plugins/{name}/visibility': {
        get: {
          tags: ['Plugins'],
          summary: 'Get visibility (isPublic) for a plugin bundle',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Visibility status' }, '403': { description: 'Forbidden' }, '404': { description: 'Plugin not found' } },
        },
        put: {
          tags: ['Plugins'],
          summary: 'Set visibility for a plugin bundle (isPublic: true = everyone, false = admins & operators only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['isPublic'],
                  properties: { isPublic: { type: 'boolean' } },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated visibility' }, '403': { description: 'Operator or admin role required' }, '404': { description: 'Plugin not found' } },
        },
      },
      '/api/v1/mcp-catalog/{name}/visibility': {
        get: {
          tags: ['MCP Catalog'],
          summary: 'Get visibility (isPublic) for an MCP server',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Visibility status' }, '403': { description: 'Forbidden' } },
        },
        put: {
          tags: ['MCP Catalog'],
          summary: 'Set visibility for an MCP server (isPublic: true = everyone, false = admins & operators only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['isPublic'],
                  properties: { isPublic: { type: 'boolean' } },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated visibility' }, '403': { description: 'Operator or admin role required' } },
        },
      },
      '/api/v1/agents/{id}/visibility': {
        get: {
          tags: ['Agents'],
          summary: 'Get visibility (isPublic) for a registered A2A agent',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Visibility status' }, '403': { description: 'Forbidden' }, '404': { description: 'Agent not found' } },
        },
        put: {
          tags: ['Agents'],
          summary: 'Set visibility for an A2A agent (isPublic: true = everyone, false = admins & operators only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['isPublic'],
                  properties: { isPublic: { type: 'boolean' } },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated visibility' }, '403': { description: 'Operator or admin role required' }, '404': { description: 'Agent not found' } },
        },
      },
      '/api/v1/bulk/visibility': {
        post: {
          tags: ['Governance'],
          summary: 'Bulk-update Public/Internal visibility for multiple skills, plugins, MCP servers, or agents',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['kind', 'ids', 'isPublic'],
                  properties: {
                    kind: { type: 'string', enum: ['skills', 'plugins', 'mcps', 'agents'] },
                    ids: { type: 'array', items: { type: 'string' } },
                    isPublic: { type: 'boolean' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Bulk visibility update result' }, '403': { description: 'Operator or admin role required' } },
        },
      },
      '/api/v1/plugins/{name}/verify': {
        get: {
          tags: ['Plugins'],
          summary: 'Verify OCI 1.1 Referrer signatures for a plugin bundle',
          parameters: [
            { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'version', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Verification report' } },
        },
      },
      '/api/v1/mcp-catalog': {
        get: {
          tags: ['MCP Catalog'],
          summary: 'List merged MCP catalog (federated registry + UI overlays + custom MCP servers)',
          responses: { '200': { description: 'MCP catalog servers' } },
        },
        post: {
          tags: ['MCP Catalog'],
          summary: 'Register a custom Streamable HTTP or SSE MCP server in AgentGear',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name', 'remoteUrl'],
                  properties: {
                    name: { type: 'string', example: 'com.example/my-mcp' },
                    title: { type: 'string' },
                    description: { type: 'string' },
                    version: { type: 'string', default: '1.0.0' },
                    remoteUrl: { type: 'string', example: 'https://my-mcp.example.com/mcp' },
                    transport: { type: 'string', default: 'streamable-http' },
                    category: { type: 'string' },
                    owner: { type: 'string' },
                    iconUrl: { type: 'string' },
                    tags: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Custom MCP server created' } },
        },
      },
      '/api/v1/mcp-catalog/{name}': {
        put: {
          tags: ['MCP Catalog'],
          summary: 'Create or update metadata overlay for an MCP server',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Override saved' } },
        },
        delete: {
          tags: ['MCP Catalog'],
          summary: 'Reset metadata overlay (or delete custom MCP server with ?custom=1)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [
            { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'custom', in: 'query', schema: { type: 'string', enum: ['1'] } },
          ],
          responses: { '200': { description: 'Deleted' } },
        },
      },
      '/v0.1/health': {
        get: {
          tags: ['Official MCP Registry'],
          summary: 'Official MCP Registry health endpoint (also served at /v0/health)',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/v0.1/servers': {
        get: {
          tags: ['Official MCP Registry'],
          summary: 'List all MCP servers in Official MCP Registry v0.1 envelope format (also /v0/servers)',
          parameters: [
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } },
          ],
          responses: { '200': { description: 'Official MCP Registry server list' } },
        },
      },
      '/v0.1/servers/{encodedName}/versions': {
        get: {
          tags: ['Official MCP Registry'],
          summary: 'List versions for a %2F-encoded MCP server name',
          parameters: [{ name: 'encodedName', in: 'path', required: true, schema: { type: 'string', example: 'com.example%2Fk8s-mcp' } }],
          responses: { '200': { description: 'Version envelopes' }, '404': { description: 'Not found' } },
        },
      },
      '/v0.1/servers/{encodedName}/versions/latest': {
        get: {
          tags: ['Official MCP Registry'],
          summary: 'Get latest Official MCP Registry server envelope (used by VS Code MCP Gallery)',
          parameters: [{ name: 'encodedName', in: 'path', required: true, schema: { type: 'string', example: 'com.example%2Fk8s-mcp' } }],
          responses: { '200': { description: 'Latest server envelope' }, '404': { description: 'Not found' } },
        },
      },
      '/icons/{file}': {
        get: {
          tags: ['Official MCP Registry'],
          summary: 'Serve static PNG/SVG MCP server icon from ICONS_DIR',
          parameters: [{ name: 'file', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Icon image bytes' }, '404': { description: 'Not found' } },
        },
      },
      '/api/v1/agents': {
        get: {
          tags: ['A2A Agents & Graph'],
          summary: 'List registered A2A AgentCard AI agents',
          parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
          responses: { '200': { description: 'Registered agents' } },
        },
        post: {
          tags: ['A2A Agents & Graph'],
          summary: 'Register an A2A agent manually or import from /.well-known/agent-card.json',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '201': { description: 'Registered agent' } },
        },
      },
      '/api/v1/agents/{id}/agent-card.json': {
        get: {
          tags: ['A2A Agents & Graph'],
          summary: 'Standard A2A AgentCard JSON export',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'AgentCard JSON' }, '404': { description: 'Not found' } },
        },
      },
      '/api/v1/agents/{id}': {
        delete: {
          tags: ['A2A Agents & Graph'],
          summary: 'Delete a registered A2A agent (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Deleted' } },
        },
      },
      '/api/v1/graph': {
        get: {
          tags: ['A2A Agents & Graph'],
          summary: 'Resolved BOM dependency graph (A2A Agents -> Plugin Bundles -> Skills -> MCP Servers)',
          responses: { '200': { description: 'Graph nodes and edges' } },
        },
      },
      '/api/v1/drafts': {
        get: {
          tags: ['Drafts & Promotions'],
          summary: 'List caller personal skill drafts',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Draft list' } },
        },
        put: {
          tags: ['Drafts & Promotions'],
          summary: 'Create or update a security-linted personal draft skill',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Saved draft' } },
        },
      },
      '/api/v1/drafts/{name}': {
        get: {
          tags: ['Drafts & Promotions'],
          summary: 'Get a personal draft by name',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Draft' }, '404': { description: 'Not found' } },
        },
        delete: {
          tags: ['Drafts & Promotions'],
          summary: 'Delete a personal draft',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Deleted' } },
        },
      },
      '/api/v1/drafts/{name}/promote': {
        post: {
          tags: ['Drafts & Promotions'],
          summary: 'Promote a personal draft to a signed immutable OCI skill release',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '201': { description: 'Published release' } },
        },
      },
      '/api/v1/promotions': {
        get: {
          tags: ['Drafts & Promotions'],
          summary: 'List promotion approval requests',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected'] } }],
          responses: { '200': { description: 'Promotion requests' } },
        },
        post: {
          tags: ['Drafts & Promotions'],
          summary: 'Submit a personal draft for promotion review',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '201': { description: 'Promotion request created' } },
        },
      },
      '/api/v1/promotions/{id}/approve': {
        post: {
          tags: ['Drafts & Promotions'],
          summary: 'Approve a pending promotion request and publish its OCI artifact',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Approved and published' } },
        },
      },
      '/api/v1/promotions/{id}/reject': {
        post: {
          tags: ['Drafts & Promotions'],
          summary: 'Reject a pending promotion request',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Rejected' } },
        },
      },
      '/api/v1/analytics': {
        get: {
          tags: ['Governance & Settings'],
          summary: 'Usage and adoption analytics summary',
          responses: { '200': { description: 'Analytics summary' } },
        },
      },
      '/api/v1/audit': {
        get: {
          tags: ['Governance & Settings'],
          summary: 'Filterable audit log',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } },
            { name: 'action', in: 'query', schema: { type: 'string' } },
            { name: 'actor', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Audit log entries' } },
        },
      },
      '/api/v1/settings': {
        get: {
          tags: ['Governance & Settings'],
          summary: 'View runtime RBAC, signing, marketplace, and linter settings (operator/admin)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Hub settings' } },
        },
        put: {
          tags: ['Governance & Settings'],
          summary: 'Update runtime Hub settings (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Updated settings' } },
        },
      },
      '/api/v1/settings/sign-all': {
        post: {
          tags: ['Governance & Settings'],
          summary: 'Batch-sign all unsigned published skills (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'Batch signing report' } },
        },
      },
      '/api/v1/settings/tokens': {
        post: {
          tags: ['Governance & Settings'],
          summary: 'Create a scoped SHA-256-hashed service token (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '201': { description: 'Created token (plaintext returned once)' } },
        },
      },
      '/api/v1/settings/tokens/{id}': {
        delete: {
          tags: ['Governance & Settings'],
          summary: 'Revoke a service token (admin only)',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Revoked' } },
        },
      },
      '/api/v1/events': {
        get: {
          tags: ['Governance & Settings'],
          summary: 'Server-Sent Events (SSE) stream for live publish invalidation',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'text/event-stream' } },
        },
      },
      '/mcp': {
        post: {
          tags: ['MCP & Marketplaces'],
          summary: 'Built-in Streamable HTTP MCP JSON-RPC 2.0 endpoint',
          security: [{ BearerAuth: [] }, { SessionCookie: [] }],
          responses: { '200': { description: 'JSON-RPC 2.0 response' } },
        },
      },
      '/marketplace/claude/.claude-plugin/marketplace.json': {
        get: {
          tags: ['MCP & Marketplaces'],
          summary: 'Live HTTP Claude Code Plugin Marketplace manifest',
          responses: { '200': { description: 'Marketplace JSON' } },
        },
      },
      '/marketplace/archives/{digest}.zip': {
        get: {
          tags: ['MCP & Marketplaces'],
          summary: 'Download verified Claude-compatible .zip archive for a skill or plugin digest',
          parameters: [{ name: 'digest', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'application/zip' }, '404': { description: 'Not found' } },
        },
      },
    },
  };
}

export function renderSwaggerUiHtml(specUrl = '/api/v1/openapi.json'): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AgentGear API — Swagger UI</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
  <style>
    body { margin: 0; background: #10151c; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .ag-swagger-bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 24px; background: #171e28; border-bottom: 1px solid #2c394b; }
    .ag-swagger-bar a { color: #38bdf8; text-decoration: none; font-size: 13px; font-weight: 500; }
    .ag-swagger-bar .title { font-weight: 700; font-size: 15px; color: #f8fafc; letter-spacing: 0.01em; }
    .ag-swagger-bar .links { display: flex; gap: 18px; align-items: center; }
    #swagger-ui { background: #ffffff; min-height: calc(100vh - 49px); }
    .swagger-ui .topbar { display: none; }
  </style>
</head>
<body>
  <div class="ag-swagger-bar">
    <span class="title">AgentGear REST &amp; MCP Registry API (OpenAPI 3.1)</span>
    <div class="links">
      <a href="${specUrl}" target="_blank" rel="noreferrer">openapi.json</a>
      <a href="/">← Back to AgentGear Console</a>
    </div>
  </div>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: ${JSON.stringify(specUrl)},
      dom_id: '#swagger-ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis],
      layout: 'BaseLayout',
      withCredentials: true,
      persistAuthorization: true,
    });
  </script>
</body>
</html>
`;
}
