# AgentGear

**Vendor-neutral, OCI-native Agent Skills & MCP Hub** implementing the [NVIDIA Agent Package Specification (`agent.package/v1`)](https://github.com/NVIDIA/agent-package-spec) and the [Agent Skills Specification (`agentskills.io`)](https://agentskills.io/specification).

Store immutable, versioned skill packages in any OCI 1.1 registry (Harbor, GHCR, ACR, ECR, Zot) and distribute them across **Claude Code, Cursor, VS Code, Grok Build**, and autonomous runtime agents — with **zero custom client CLI required**.

---

## Features

- **NVIDIA APS v1 (`agent.package/v1`) Packager & Verifier (`@agentgear/core`)**
  - Deterministic POSIX USTAR `.tar.gz` payload under `payload/` (no symlinks, hardlinks, or path traversal).
  - Standard OCI 1.1 Distribution client (`application/vnd.agentpackage.skill.v1`).
  - Built-in secret, dangerous-script, and prompt-injection linter before publish.
  - Content-addressed read-only install store + `agent.package.install/v1` drift verification.
- **Zero-CLI IDE Distribution (`@agentgear/server`)**
  - **Streamable HTTP MCP Server (`/mcp`)** with RFC 9728 OAuth 2.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource`) for Claude Code, Cursor, VS Code, and Grok Build.
  - **Claude Code Native Plugin Marketplace** (`/marketplace/claude/.claude-plugin/marketplace.json` + on-the-fly `.zip` plugin archives).
  - **Official MCP Registry Federation (`MCP_REGISTRY_URL`)** with editable metadata overrides and reverse-linked skills.
  - **Runtime Agent API + SSE** (`/api/v1/catalog`, `/api/v1/drafts`, `/api/v1/events`) with OIDC JWKS, Authorization Code PKCE SSO, and `X-Act-As` service-token delegation.
- **Web Console (`@agentgear/web`)**
  - Home KPI dashboard, Skill Catalog with Markdown viewer & **revision diff compare**, My Drafts & Editor, federated MCP Catalog with sidebar metadata editor, and guided Connect IDEs onboarding.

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

## Connecting Your IDE (Zero CLI)

### Claude Code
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

### VS Code (`.vscode/mcp.json`)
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

### Grok Build
```bash
grok mcp add --transport http agentgear https://<your-agentgear-host>/mcp
```

---

## Configuration (Environment Variables)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8090` | HTTP listen port |
| `DATA_DIR` | `./data` | SQLite database directory (`agentgear.db`) |
| `PUBLIC_URL` | `http://localhost:8090` | External URL used for OIDC callbacks and marketplace links |
| `OCI_REGISTRY` | `localhost:5000` | OCI 1.1 registry hostname |
| `OCI_REPO_PREFIX` | `skills` | OCI repository prefix (`<registry>/<prefix>/<skill-name>`) |
| `OCI_USERNAME` / `OCI_PASSWORD` | — | Registry credentials (robot account recommended) |
| `OCI_INSECURE_HTTP` | `false` | Use HTTP instead of HTTPS for local dev registries |
| `AUTH_MODE` | `dev` | `oidc` (production) or `dev` (local development) |
| `OIDC_ISSUER` | — | OIDC issuer URL (e.g. Keycloak, Okta, Auth0) |
| `OIDC_CLIENT_ID` | `agentgear` | Public PKCE OIDC client ID for browser SSO |
| `PUBLISHER_GROUPS` | `admin,publishers` | Comma-separated OIDC groups allowed to promote drafts to OCI |
| `SERVICE_TOKENS` | — | Comma-separated bearer tokens allowed to use `X-Act-As` |
| `PUBLIC_CATALOG` | `true` | Allow unauthenticated read-only access to published catalog |
| `MCP_REGISTRY_URL` | — | Optional Official MCP Registry base URL to federate |
| `MARKETPLACE_NAME` | `agentgear` | Claude Code marketplace identifier |

---

## Kubernetes / Helm Deployment

A production-ready Helm chart is included under [`deploy/helm/agentgear`](deploy/helm/agentgear):

```bash
helm install agentgear deploy/helm/agentgear \
  --namespace agentgear --create-namespace \
  --set env.PUBLIC_URL=https://agentgear.example.com \
  --set env.OCI_REGISTRY=harbor.example.com \
  --set env.AUTH_MODE=oidc \
  --set env.OIDC_ISSUER=https://idp.example.com/realms/main
```

---

## Architecture

```
packages/core/   Zero-dependency APS v1 packager, tar/gzip, linter, OCI 1.1 client, install store
server/          Node 26 HTTP API, SQLite WAL storage, OIDC PKCE + JWKS auth, /mcp, Claude marketplace
web/             React + Vite dark-mode console (Home, Skills, Drafts, MCP Catalog, Connect IDEs)
scripts/         CLI helpers for bulk publishing & flat-skill migration
deploy/          Dockerfile (node:26-alpine), docker-compose.yml, Helm chart
```

---

## License

Apache-2.0 — see [LICENSE](LICENSE).
