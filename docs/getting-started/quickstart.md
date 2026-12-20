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

Deploy the included Helm chart under `deploy/helm/agentgear`:

```bash
helm install agentgear deploy/helm/agentgear \
  --namespace agentgear --create-namespace \
  --set image.repository=ghcr.io/mickeysh/agentgear \
  --set image.tag=0.2.0 \
  --set env.PUBLIC_URL=https://agentgear.example.com \
  --set env.OCI_REGISTRY=harbor.example.com \
  --set env.OCI_REPO_PREFIX=skills \
  --set env.AUTH_MODE=oidc \
  --set env.OIDC_ISSUER=https://idp.example.com/realms/main \
  --set env.OIDC_CLIENT_ID=agentgear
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
