# MCP Federation, A2A Agents & Dependency Graph

## Official MCP Registry Federation + Custom MCPs

- Set `MCP_REGISTRY_URL` to federate any [Official MCP Registry](https://github.com/modelcontextprotocol/registry) (`/v0/servers`).
- **Metadata Overlays:** Operators and admins can enrich titles, descriptions, categories, owners, tags, and operational notes in the right-hand MCP drawer without modifying upstream registry manifests.
- **Custom MCP Servers:** Click **+ Add MCP Server** on **MCP Catalog** (`POST /api/v1/mcp-catalog`) to register custom Streamable HTTP or SSE MCP servers directly in AgentGear.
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
