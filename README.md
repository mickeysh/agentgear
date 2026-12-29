<p align="center">
  <img src="docs/assets/banner.png" alt="AgentGear — Open-Source OCI Hub for AI Agent Skills, Plugins, MCP & A2A Agents" width="100%" />
</p>

# AgentGear

[![Release](https://img.shields.io/github/v/release/mickeysh/agentgear?color=38bdf8)](https://github.com/mickeysh/agentgear/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/mickeysh/agentgear/ci.yml?label=CI)](https://github.com/mickeysh/agentgear/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/Node.js-26-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-38bdf8)](https://mickeysh.github.io/agentgear/)

**Vendor-neutral, OCI-native Agent Skills, Plugins, MCP & A2A Agent Hub** implementing the [NVIDIA Agent Package Specification (`agent.package/v1`)](https://github.com/NVIDIA/agent-package-spec), the [Agent Skills Specification (`agentskills.io`)](https://agentskills.io/specification), the [Official MCP Registry](https://github.com/modelcontextprotocol/registry), and [A2A AgentCard](https://github.com/google-a2a/A2A).

Store immutable, cryptographically signed skill and multi-skill plugin packages in any OCI 1.1 registry (Harbor, GHCR, ACR, ECR, Zot) and distribute them across **Claude Code, Cursor, Codex CLI, Hermes Agent, Gemini CLI, Antigravity IDE, VS Code, Grok Build**, and autonomous runtime agents — via **zero-CLI Streamable HTTP MCP** or the optional single-file **AgentGear CLI**.

---

## Key Features

### Packaging & Supply-Chain Security (`@agentgear/core`)
- **NVIDIA APS v1 (`skill.v1` & `plugin.v1`):** Deterministic POSIX USTAR `.tar.gz` packager and fail-closed extractor (rejects symlinks, hardlinks, path traversal, and decompression bombs) with full SHA-256 file inventory verification.
- **APS §13 Cryptographic Signing & OCI 1.1 Referrers:** Zero-dependency Ed25519 **DSSE v1** in-toto approval and external evaluation attestations pushed as standard OCI 1.1 Referrers (`application/vnd.agentpackage.signature.v1`, `application/vnd.agentpackage.eval.v1`) with live cryptographic verification.
- **Security Linter:** Blocks leaked secrets, dangerous shell patterns (`curl | bash`), and prompt-injection payloads before publish.
- **Content-Addressed Install Store:** Read-only local materialization with `agent.package.install/v1` drift detection.

### Zero-CLI IDE Distribution & Governance (`@agentgear/server`)
- **Built-in Streamable HTTP MCP Server (`/mcp`):** RFC 9728 OAuth 2.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource`) for **Claude Code, Cursor, VS Code, and Grok Build** exposing `search_skills`, `load_skill`, `read_skill_resource`, `save_skill`, `promote_skill`, `list_plugins`, `verify_skill_signature`, `list_agents`, and `list_mcp_servers`.
- **Claude Code Native Plugin Marketplace:** Serves `/.claude-plugin/marketplace.json` + on-the-fly `.zip` archives for both individual skills and multi-skill `plugin.v1` bundles, automatically bundling `.mcp.json` inside each `.zip` archive for declared MCP servers.
- **Official MCP Registry Marketplace API & Federation:** Serves the standard Official MCP Registry REST API (`/v0/servers`, `/v0.1/servers`, `/v0.1/servers/:encodedName/versions[/latest]`, `/icons/*`) directly from AgentGear — merging federated upstream servers (`MCP_REGISTRY_URL`), live UI metadata overlays, and hub-registered custom MCP servers so IDEs like VS Code can point `chat.mcp.gallery.serviceUrl` straight at AgentGear.
- **Pluggable Storage (SQLite WAL or Shared PostgreSQL):** Zero-dependency `node:sqlite` WAL by default, or set `DATABASE_URL` to use PostgreSQL (isolated in schema `agentgear`) so AgentGear and a bundled Official MCP Registry share a single database. Includes [`scripts/migrate-sqlite-to-pg.mjs`](scripts/migrate-sqlite-to-pg.mjs).
- **A2A `AgentCard` Registry:** Register AI agents manually or 1-click import from `/.well-known/agent-card.json`, link their consumed skills & MCP servers, and serve standard `agent-card.json` exports.
- **Enterprise Auth, 3-Tier RBAC & Governance:**
  - Generic OIDC JWKS + Authorization Code PKCE browser SSO (`HttpOnly` signed session cookie) + UI-managed SHA-256-hashed scoped service tokens (`X-Act-As`).
  - **3-Tier RBAC (`admin`, `operator`, `viewer`)** with OIDC group mapping and instant per-user role overrides.
  - **Public vs Internal Visibility & Bulk Actions:** Every skill, plugin bundle, MCP server, and A2A agent defaults to **Internal** (`admin` & `operator` only) and can be toggled **Public** (open to everyone) individually or in bulk (`POST /api/v1/bulk/visibility`), enforced consistently across REST API, Web UI, `/mcp`, Official MCP Registry (`/v0.1/servers`), and Claude Marketplace.
  - **Promotion Approval Workflow**, **Audit Log**, **Skill Usage & Adoption Analytics**, **External Eval Attestations**, and Admin **Skill Deprecation**.

### Interactive Multi-Agent CLI (`@agentgear/cli`)
- **Single-File Zero-Dep Distribution:** Bundled into a standalone `agentgear.mjs` executable (Node 22+, served directly by every hub at `/cli/agentgear.mjs` + `/cli/install.sh` and attached to GitHub Releases).
- **Workstation Auto-Detection & Surgical Config Merging:** Detects and idempotently configures **Claude Code**, **Cursor**, **Codex CLI** (TOML), **Hermes Agent** (comment-preserving YAML), **Gemini CLI**, **Antigravity IDE**, **VS Code**, and **Grok Build** without clobbering unrelated user settings.
- **Public & Authenticated Access:** Supports anonymous Public catalog access, Browser OIDC SSO loopback login (`/api/v1/auth/cli/start`), and API / Service Tokens (`0600` credential store).
- **Windowed Searchable Multi-Select & Auth-Aware MCP Setup:** Live type-to-filter, `Tab` visibility filters (`All | 🌐 Public | 🔒 Internal | ✓ Selected`), plugin-to-skill deduplication, automatic MCP dependency recommendations, per-server auth configuration (`oauth2`, `oauth2-or-bearer` with per-host PAT reuse, `bearer`, `api-key`, `custom-headers`), pre-apply deployment plan confirmation, and lockfile-backed `status` / `update` / `remove`.
- **Zero-Env-Var Skill Publishing & Self-Upgrade:** `agentgear publish` reads `agentgear.yaml`, `SKILL.md` `metadata.version`, Git provenance, and stored credentials (with `--bump`, `--dry-run`, `skipExisting`, and automatic draft + promotion approval fallback for non-publishers). `agentgear upgrade` and automatic hub version checks keep workstation CLIs current from `/cli/agentgear.mjs`.

### Web Console (`@agentgear/web`)
- **Home KPI Dashboard** (Published Skills, Signed Skills, Plugin Bundles, MCP Servers, Drafts, OCI Registry).
- **Uniform 2-Part Catalog Tiles & Collapsible Tag Filters:** Clean top-header tiles with hover multi-select checkboxes, sticky **Bulk Action Bar** (Make Public/Internal, Bundle into Plugin, Sign Selected, Admin Deprecate/Delete), and 2-row collapsible **Filter by Tag** bars across Skills, Plugin Bundles, MCP Catalog, and A2A Agents.
- **Skill Catalog & Inspector:** Highlighted Markdown playbook viewer, revision history & **Diff Compare**, live OCI 1.1 Referrer signature verification, and external eval records.
- **Plugin Bundles, MCP Catalog & A2A Agents:** Compact tile views with opaque right-hand overlay drawers for inspecting, editing, and creating artifacts.
- **Interactive Relationship Dependency Graph:** Interactive pan/zoom SVG topology flowing Right → Left (**A2A Agents → Plugin Bundles → Published Skills → MCP Servers**) with **Clustered Overview**, **Expand-on-Click** groups, **Focus / Ego Mode**, **Barycenter Y-ordering**, and strict directed path highlighting.
- **Guided Connect IDEs Onboarding** & **Settings / RBAC / Service Tokens** console.

---

## Quick Start (Local Development)

Requires **Node.js 26+** (uses built-in `node:sqlite`).

```bash
npm install
npm run build
npm test
```

Run locally with Docker Compose (starts AgentGear + local OCI registry):

```bash
docker compose -f deploy/docker-compose.yml up --build
```

Open `http://localhost:8090`.

---

## Connecting Your IDE

### Option A — AgentGear CLI (Fastest, Multi-Agent)
Install the standalone CLI directly from your hub (or download `agentgear.mjs` from [GitHub Releases](https://github.com/mickeysh/agentgear/releases/latest)):

```bash
curl -fsSL https://<your-agentgear-host>/cli/install.sh | sh
agentgear setup --url https://<your-agentgear-host>
```

### Option B — Direct Zero-CLI IDE Setup

#### Claude Code
```bash
claude mcp add --transport http agentgear https://<your-agentgear-host>/mcp
claude plugin marketplace add https://<your-agentgear-host>/marketplace/claude/.claude-plugin/marketplace.json
```

### Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "agentgear": {
      "url": "https://<your-agentgear-host>/mcp"
    }
  }
}
```

### VS Code (`.vscode/mcp.json` & MCP Gallery)
```json
{
  "servers": {
    "agentgear": {
      "type": "http",
      "url": "https://<your-agentgear-host>/mcp"
    }
  }
}
```
Enable 1-click MCP installs directly from AgentGear in VS Code `settings.json`:
```json
{
  "chat.mcp.gallery.enabled": true,
  "chat.mcp.gallery.serviceUrl": "https://<your-agentgear-host>"
}
```

### Grok Build
```bash
grok mcp add --transport http agentgear https://<your-agentgear-host>/mcp
```

---

## Configuration (Environment Variables)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8090` | HTTP listen port |
| `DATA_DIR` | `./data` | SQLite DB & auto-generated Ed25519 signing key directory |
| `DATABASE_URL` | — | Optional PostgreSQL connection string (uses isolated `agentgear` schema; defaults to SQLite when unset) |
| `ICONS_DIR` | — | Optional directory of static PNG/SVG MCP icons served at `GET /icons/*` |
| `PUBLIC_URL` | `http://localhost:8090` | External URL used for OIDC callbacks and marketplace links |
| `OCI_REGISTRY` | `localhost:5000` | OCI 1.1 registry hostname |
| `OCI_REPO_PREFIX` | `skills` | OCI repository prefix (`<registry>/<prefix>/<skill-name>`) |
| `OCI_USERNAME` / `OCI_PASSWORD` | — | Registry credentials (robot account recommended) |
| `OCI_INSECURE_HTTP` | `false` | Use HTTP instead of HTTPS for local dev registries |
| `AUTH_MODE` | `dev` | `oidc` (production) or `dev` (local development) |
| `OIDC_ISSUER` | — | OIDC issuer URL (e.g. Keycloak, Okta, Auth0) |
| `OIDC_CLIENT_ID` | `agentgear` | Public PKCE OIDC client ID for browser SSO |
| `ADMIN_GROUPS` | `admin` | Comma-separated OIDC groups granted `admin` role |
| `OPERATOR_GROUPS` | `admin,operators,publishers` | Comma-separated OIDC groups granted `operator` role |
| `SERVICE_TOKENS` | — | Comma-separated bootstrap bearer tokens allowed to use `X-Act-As` |
| `SIGNING_PRIVATE_KEY` | — | Optional Ed25519/ECDSA PEM private key (auto-generated if omitted) |
| `PUBLIC_CATALOG` | `true` | Allow unauthenticated read-only access to published catalogs |
| `MCP_REGISTRY_URL` | — | Optional Official MCP Registry base URL to federate |
| `MARKETPLACE_NAME` | `agentgear` | Claude Code marketplace identifier |

---

## Kubernetes / Helm Deployment

A unified Helm chart is included under [`deploy/helm/agentgear`](deploy/helm/agentgear) supporting three Official MCP Registry deployment modes (`none`, `external`, or `bundled` with a shared PostgreSQL database):

```bash
# Standalone (SQLite) or connecting to an existing Official MCP Registry (mode=external)
helm install agentgear deploy/helm/agentgear \
  --namespace agentgear --create-namespace \
  --set config.publicUrl=https://agentgear.example.com \
  --set config.ociRegistry=harbor.example.com \
  --set config.authMode=oidc \
  --set config.oidcIssuer=https://idp.example.com/realms/main \
  --set mcpRegistry.mode=external \
  --set mcpRegistry.externalUrl=https://registry.example.com

# Unified all-in-one deployment (AgentGear + bundled Official MCP Registry + shared PostgreSQL)
helm install agentgear deploy/helm/agentgear \
  --namespace agentgear --create-namespace \
  --set config.publicUrl=https://agentgear.example.com \
  --set config.ociRegistry=harbor.example.com \
  --set config.authMode=oidc \
  --set config.oidcIssuer=https://idp.example.com/realms/main \
  --set mcpRegistry.mode=bundled \
  --set existingSecret=agentgear-secrets
```

---

## Architecture

```
packages/core/   Zero-dependency APS v1 skill/plugin packager, Ed25519 DSSE signing, linter, OCI 1.1 client
packages/cli/    Interactive multi-agent CLI (@agentgear/cli) + standalone single-file agentgear.mjs bundler
server/          Node 26 HTTP API, SQLite WAL / PostgreSQL storage, OIDC PKCE + CLI loopback SSO + RBAC, /mcp, /v0.1/servers, /cli/*, Claude marketplace
web/             React + Vite console (Home, Skills, Bundles, MCPs, A2A Agents, Dependency Graph, Connect IDEs, Settings)
scripts/         CLI helpers for bulk publishing, flat-skill migration, and SQLite -> PostgreSQL migration
deploy/          Dockerfile (node:26-alpine), docker-compose.yml, unified Helm chart (optional bundled MCP Registry & Postgres)
```

---

## License

Apache-2.0 — see [LICENSE](LICENSE).
