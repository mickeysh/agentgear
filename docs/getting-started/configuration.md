# Configuration & OIDC

AgentGear is configured entirely via environment variables (with runtime overrides editable by `admin` users in the **Settings** UI).

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8090` | HTTP listen port |
| `HOST` | `0.0.0.0` | HTTP bind address |
| `PUBLIC_URL` | `http://localhost:8090` | External base URL used for OIDC callbacks, RFC 9728 metadata, and marketplace links |
| `DATA_DIR` | `./data` | Persistent directory for `agentgear.db` (SQLite WAL), local store, and auto-generated Ed25519 signing keys |
| `DATABASE_URL` | — | Optional PostgreSQL connection string (`postgres://...`). When set, AgentGear uses `PostgresStorageProvider` isolated in schema `agentgear` (safe to share one DB with Official MCP Registry's `public` schema). Defaults to SQLite WAL when unset. |
| `ICONS_DIR` | — | Optional directory of static PNG/SVG MCP server icons served at `GET /icons/*` with `Cache-Control: public, max-age=3600` |
| `OCI_REGISTRY` | `localhost:5000` | OCI 1.1 registry hostname (Harbor, GHCR, ACR, ECR, Zot) |
| `OCI_REPO_PREFIX` | `skills` | Repository prefix (`<registry>/<prefix>/<skill-name>`) |
| `OCI_USERNAME` / `OCI_PASSWORD` | — | Registry credentials (robot account recommended) |
| `OCI_INSECURE_HTTP` | `false` | Allow plain HTTP to local dev registries |
| `ALLOWED_REGISTRIES` | `$OCI_REGISTRY` | Comma-separated registry host allowlist enforced during pulls (APS §13) |
| `AUTH_MODE` | `dev` | `oidc` for production SSO + JWTs, or `dev` for local development |
| `OIDC_ISSUER` | — | OIDC issuer URL (e.g. `https://idp.example.com/realms/main`) |
| `OIDC_CLIENT_ID` | `agentgear` | Public PKCE OIDC client ID for browser SSO |
| `OIDC_CLIENT_SECRET` | — | Optional confidential client secret (omit for public PKCE clients) |
| `OIDC_AUDIENCE` | — | Optional expected JWT `aud` claim |
| `SESSION_SECRET` | *(auto)* | Secret used to HMAC-sign browser `HttpOnly` session cookies |
| `ADMIN_GROUPS` | `admin` | Comma-separated OIDC groups granted the `admin` role |
| `OPERATOR_GROUPS` | `admin,operators,publishers` | Comma-separated OIDC groups granted the `operator` role |
| `SERVICE_TOKENS` | — | Comma-separated bootstrap service tokens allowed to use `X-Act-As` |
| `SIGNING_PRIVATE_KEY` | *(auto)* | Optional Ed25519/ECDSA PEM private key (auto-generated in `DATA_DIR/signing-key.pem` if omitted) |
| `TRUSTED_PUBLIC_KEYS` | — | Optional additional trusted PEM public keys for signature verification |
| `PUBLIC_CATALOG` | `true` | Allow unauthenticated read-only browsing of published catalogs |
| `MCP_REGISTRY_URL` | — | Optional Official MCP Registry base URL (`/v0/servers`) to federate |
| `MARKETPLACE_NAME` | `agentgear` | Claude Code marketplace identifier |
| `MARKETPLACE_OWNER` | `Platform Engineering` | Marketplace owner name |

---

## OIDC Provider Setup (Keycloak / Okta / Auth0)

### 1. Browser SSO Client (PKCE)
Create a **public** OIDC client with:

- **Client ID:** `agentgear`
- **PKCE:** `S256` enabled
- **Valid Redirect URI:** `https://<your-agentgear-host>/api/v1/auth/callback`
- **Group Claims:** Include a `groups` claim (or Keycloak `realm_access.roles`) in the ID/access token so AgentGear maps users to `admin`, `operator`, or `viewer`.

### 2. IDE OAuth 2.1 Dynamic Client Registration (DCR)
AgentGear exposes RFC 9728 Protected Resource Metadata at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`.

If your OIDC provider enforces a **Trusted Hosts** policy for anonymous DCR (like Keycloak), allowlist your IDE callback domains:

- `localhost`, `127.0.0.1`
- `claude.ai`
- `cursor.com`, `*.cursor.com`
- `grok.com`, `*.grok.com`, `x.ai`, `*.x.ai`
- `code.visualstudio.com`, `vscode.dev`, `insiders.vscode.dev`
