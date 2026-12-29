# MCP Federation, A2A Agents & Dependency Graph

## Official MCP Registry Marketplace API & Federation

- **Native Official MCP Registry API:** AgentGear exposes `/v0/servers`, `/v0.1/servers`, `/v0.1/servers/:encodedName/versions`, `/v0.1/servers/:encodedName/versions/latest`, `/v0.1/health`, and static `/icons/*` directly.
- **Unified Merged Catalog:** Responses automatically merge federated upstream servers (`MCP_REGISTRY_URL`), live UI metadata overlays, and hub-registered custom MCP servers — so VS Code (`chat.mcp.gallery.serviceUrl`) and other clients see one consistent catalog from AgentGear.
- **Flexible Deployment (`mcpRegistry.mode`):** Run standalone (`none`), connect to an existing registry (`external`), or deploy the Official MCP Registry bundled inside the AgentGear Helm chart sharing one PostgreSQL database (`bundled`).
- **Metadata Overlays & Structured Auth (`authConfig`):** Operators and admins can enrich titles, descriptions, categories, owners, tags, operational notes, and structured authentication metadata (`type`: `none`, `oauth2`, `oauth2-or-bearer`, `bearer`, `api-key`, `custom-headers`, plus `headerName`, `headerPrefix`, `envVar`, `instructions`, and `headers[]`) via the Web UI or `PUT /api/v1/mcp-catalog/:name` without modifying upstream registry manifests. The AgentGear CLI reads `authConfig` during `setup` and `install` to prompt for the right credentials or inject headers automatically.
- **Custom MCP Servers:** Click **+ Add MCP Server** on **MCP Catalog** (`POST /api/v1/mcp-catalog`) to register custom Streamable HTTP or SSE MCP servers with structured auth type selection directly in AgentGear.
- **Reverse Skill Links:** Skills declaring `metadata.mcp_servers` are automatically cross-linked to their MCP servers.

---

## A2A `AgentCard` Registry

Manage autonomous AI agents alongside the skills and MCP servers they consume:

- Click **+ Register / Import Agent** on **A2A Agents** (`POST /api/v1/agents`) to:
  - **1-click import** from any `/.well-known/agent-card.json` endpoint, or
  - **Register manually** and link consumed Skills and MCP servers.
- Every registered agent is served at `GET /api/v1/agents/<id>/agent-card.json` and discoverable via the `list_agents` MCP tool.

---

## Interactive Dependency Graph (BOM)

Open **Dependency Graph** to explore the full Right → Left bill-of-materials flow:

`A2A Agents (Orange) → Plugin Bundles (Pink) → Published Skills (Cyan) → MCP Servers (Green)`

- **Clustered Overview (Default):** Collapses Skills by Plugin Bundle and MCP Servers by Category with weighted edges (`×N`) so the graph scales cleanly to hundreds of artifacts.
- **Expand-on-Click:** Click any dashed `GROUP` node to expand just that group inline.
- **Focus / Ego Mode:** Select any single Agent, Bundle, Skill, or MCP from the **Focus** dropdown to isolate its exact directed route.
- **Strict Directed Path Highlighting:** Hovering or clicking any node highlights only its true upstream and downstream route, dimming sibling branches.
