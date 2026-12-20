# Quickstart

AgentGear requires **Node.js 26+** (uses built-in `node:sqlite`, zero native database drivers) or Docker.

## Option 1: Docker Compose (Fastest)

Starts AgentGear alongside a local OCI 1.1 registry on `http://localhost:8090`:

```bash
git clone https://github.com/mickeysh/agentgear.git
cd agentgear
docker compose -f deploy/docker-compose.yml up --build
```

Open `http://localhost:8090` in your browser. In local `dev` mode you are automatically signed in as an `admin`.

---

## Option 2: Run from Source (Node 26+)

```bash
npm install
npm run build
npm test
```

Start the server against a local OCI registry:

```bash
AUTH_MODE=dev \
OCI_REGISTRY=localhost:5000 \
OCI_INSECURE_HTTP=true \
npm start -w @agentgear/server
```

---

## Option 3: Kubernetes / Helm

Deploy the unified Helm chart under `deploy/helm/agentgear`. Choose your Official MCP Registry integration mode via `mcpRegistry.mode`:

- `none` *(default)* — standalone AgentGear with SQLite (or Postgres if `postgres.enabled=true`).
- `external` — federate an existing Official MCP Registry at `mcpRegistry.externalUrl`.
- `bundled` — deploy AgentGear + Official MCP Registry + a single shared PostgreSQL database (`public` schema for MCP Registry, `agentgear` schema for AgentGear).

=== "Standalone / External Registry"

    ```bash
    helm install agentgear deploy/helm/agentgear \
      --namespace agentgear --create-namespace \
      --set config.publicUrl=https://agentgear.example.com \
      --set config.ociRegistry=harbor.example.com \
      --set config.ociRepoPrefix=skills \
      --set config.authMode=oidc \
      --set config.oidcIssuer=https://idp.example.com/realms/main \
      --set mcpRegistry.mode=external \
      --set mcpRegistry.externalUrl=https://registry.example.com
    ```

=== "Unified Bundled Registry + Shared Postgres"

    ```bash
    helm install agentgear deploy/helm/agentgear \
      --namespace agentgear --create-namespace \
      --set config.publicUrl=https://agentgear.example.com \
      --set config.ociRegistry=harbor.example.com \
      --set config.ociRepoPrefix=skills \
      --set config.authMode=oidc \
      --set config.oidcIssuer=https://idp.example.com/realms/main \
      --set mcpRegistry.mode=bundled \
      --set mcpRegistry.bundled.seedConfigMap=mcp-registry-seed \
      --set config.iconsConfigMap=agentgear-icons \
      --set existingSecret=agentgear-secrets
    ```

!!! tip "Migrating SQLite → PostgreSQL"
    If you previously ran AgentGear with SQLite and later switch to `DATABASE_URL`, run the idempotent migration script to copy all 12 tables with zero data loss:
    ```bash
    SQLITE_PATH=/data/agentgear.db DATABASE_URL=postgres://... node scripts/migrate-sqlite-to-pg.mjs
    ```

!!! tip "Internal CA Certificates"
    If your OCI registry uses a private CA, mount the CA certificate and set `NODE_EXTRA_CA_CERTS=/etc/ca/ca.crt` on the AgentGear pod.

---

## Bulk-Publish Existing Skills

Import a directory of `SKILL.md` folders into your OCI registry using the bundled helper script:

```bash
AGENTGEAR_URL=https://agentgear.example.com \
AGENTGEAR_TOKEN=<service-token> \
node scripts/publish-dir.mjs ./my-skills 1.0.0
```
