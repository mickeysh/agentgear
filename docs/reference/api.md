# REST, SSE & MCP Tool API Reference

## Streamable HTTP MCP Endpoint (`POST /mcp`)

Protected by OIDC Bearer JWT (advertised via RFC 9728 `/.well-known/oauth-protected-resource`) or Service Token.

| MCP Tool | Description |
|---|---|
| `search_skills` | Search published shared skills and personal drafts |
| `load_skill` | Load verified `SKILL.md` and file list (draft or OCI release) |
| `read_skill_resource` | Read a bundled resource file (`references/`, `scripts/`, `assets/`) |
| `save_skill` | Create or update a security-linted personal draft |
| `promote_skill` | Promote a personal draft to a signed immutable OCI artifact (`operator`/`admin`) |
| `list_plugins` | List published APS `plugin.v1` multi-skill bundles |
| `verify_skill_signature` | Live-verify a skill's OCI 1.1 Referrer Ed25519 DSSE signature |
| `list_agents` | List registered A2A `AgentCard` agents and their linked skills/MCPs |
| `list_mcp_servers` | List MCP servers from the merged catalog (federated + overlays + custom) with URLs, categories, auth, and linked skills |

---

## REST & SSE Endpoints

### Catalog, Skills & Supply Chain
| Method & Path | Access | Description |
|---|---|---|
| `GET /api/v1` | Public | Interactive Swagger UI for exploring and testing all endpoints |
| `GET /api/v1/openapi.json` | Public | OpenAPI 3.1.0 JSON specification (`48` paths) |
| `GET /api/v1/info` | Public | Hub metadata, OCI registry, OIDC login status, signing `keyId` |
| `GET /api/v1/signing-key` | Public | Active Ed25519 public key PEM & `keyId` |
| `GET /api/v1/catalog` | Public* | List published skills (`?q=`, `?tag=`) |
| `GET /api/v1/skills/:name/versions` | Public* | List all immutable OCI versions of a skill |
| `GET /api/v1/skills/:name/files/:path` | Public* | Read verified file (`?version=`) |
| `POST /api/v1/skills/publish` | Operator+ | Build, sign, and push an APS `skill.v1` artifact |
| `POST /api/v1/skills/:name/sign` | Operator+ | Sign an existing release via OCI 1.1 Referrer |
| `GET /api/v1/skills/:name/verify` | Public* | Live cryptographic verification of OCI 1.1 Referrer signatures |
| `GET / POST /api/v1/skills/:name/evals` | Public* / Operator+ | List or attach signed external evaluation attestations |
| `POST /api/v1/skills/:name/deprecate` | Admin | Deprecate a skill (or `/restore` to un-deprecate) |
| `GET / PUT /api/v1/skills/:name/visibility` | Auth / Operator+ | Get or toggle `isPublic` visibility (`false` = Admins & Operators only, `true` = everyone) |

### Plugin Bundles, MCP Catalog, A2A Agents & Graph
| Method & Path | Access | Description |
|---|---|---|
| `GET / POST /api/v1/plugins` | Public* / Operator+ | List or publish signed APS `plugin.v1` multi-skill bundles |
| `GET / PUT /api/v1/plugins/:name/visibility` | Auth / Operator+ | Get or toggle `isPublic` visibility for a plugin bundle |
| `GET /api/v1/plugins/:name/verify` | Public* | Live cryptographic verification of a plugin bundle |
| `GET / POST /api/v1/mcp-catalog` | Public* / Operator+ | List federated + custom MCP servers, or add custom MCP server |
| `GET / PUT /api/v1/mcp-catalog/:name/visibility` | Auth / Operator+ | Get or toggle `isPublic` visibility for an MCP server |
| `PUT / DELETE /api/v1/mcp-catalog/:name` | Operator+ / Admin | Save/reset metadata overlay (or `?custom=1` to delete custom MCP) |
| `GET / POST /api/v1/agents` | Public* / Operator+ | List or register/import A2A `AgentCard` agents |
| `GET / PUT /api/v1/agents/:id/visibility` | Auth / Operator+ | Get or toggle `isPublic` visibility for a registered agent |
| `GET /api/v1/agents/:id/agent-card.json` | Public* | Standard A2A `AgentCard` JSON export |
| `DELETE /api/v1/agents/:id` | Admin | Delete a registered agent |
| `POST /api/v1/bulk/visibility` | Operator+ | Atomically toggle `isPublic` across multiple `skills`, `plugins`, `mcps`, or `agents` |
| `GET /api/v1/graph` | Public* | Resolved BOM dependency graph (`nodes[]`, `edges[]`) |

### Official MCP Registry Marketplace API & Static Icons
| Method & Path | Access | Description |
|---|---|---|
| `GET /v0/health`, `GET /v0.1/health` | Public | Official MCP Registry health probe |
| `GET /v0/servers`, `GET /v0.1/servers` | Public | Merged MCP catalog in Official MCP Registry envelope (`?search=`, `?limit=`) |
| `GET /v0.1/servers/:encodedName/versions` | Public | List versions for a `%2F`-encoded server name (e.g. `com.example%2Fk8s-mcp`) |
| `GET /v0.1/servers/:encodedName/versions/latest` | Public | Latest Official MCP Registry server envelope (used by VS Code MCP Gallery) |
| `GET /icons/*` | Public | Static PNG/SVG MCP icons served from `ICONS_DIR` |

### Drafts, Approvals, Analytics, Audit & Settings
| Method & Path | Access | Description |
|---|---|---|
| `GET / PUT / DELETE /api/v1/drafts` | Auth | Manage personal drafts (`POST /api/v1/drafts/:name/promote`) |
| `GET / POST /api/v1/promotions` | Auth | List or submit Promotion Requests (`/approve`, `/reject` for Operator+) |
| `GET /api/v1/analytics` | Public* | Usage & adoption metrics (`totalEvents`, `topSkills`, `byClient`) |
| `GET /api/v1/audit` | Auth | Filterable audit log (`?limit=`, `?action=`, `?actor=`) |
| `GET / PUT /api/v1/settings` | Operator+ / Admin | View or update runtime RBAC, signing, marketplace & linter settings |
| `POST / DELETE /api/v1/settings/tokens` | Admin | Generate or revoke SHA-256-hashed scoped service tokens |
| `GET /api/v1/events` | Auth | Server-Sent Events (SSE) stream for live publish invalidation |

*\*Public when `PUBLIC_CATALOG=true` (default); requires authentication when disabled.*
