<p align="center">
  <img src="assets/banner.png" alt="AgentGear" style="border-radius: 10px; width: 100%;" />
</p>

# AgentGear

[![Release](https://img.shields.io/github/v/release/mickeysh/agentgear?color=38bdf8)](https://github.com/mickeysh/agentgear/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/mickeysh/agentgear/ci.yml?label=CI)](https://github.com/mickeysh/agentgear/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](https://github.com/mickeysh/agentgear/blob/main/LICENSE)

**Vendor-neutral, OCI-native Hub for AI Agent Skills, Multi-Skill Plugin Bundles, MCP Servers, and A2A Agents.**

AgentGear implements four open standards under one lightweight control plane:

- **[NVIDIA Agent Package Specification (`agent.package/v1`)](https://github.com/NVIDIA/agent-package-spec)** — immutable `skill.v1` and `plugin.v1` OCI 1.1 artifacts with SHA-256 file inventories and OCI 1.1 Referrer attestations.
- **[Agent Skills Specification (`agentskills.io`)](https://agentskills.io/specification)** — portable `SKILL.md` playbooks with YAML frontmatter, references, scripts, and assets.
- **[Official MCP Registry](https://github.com/modelcontextprotocol/registry)** — expose `/v0/servers` & `/v0.1/servers` natively (merging federated upstream servers, live UI overlays, and custom MCPs) and optionally deploy the Official MCP Registry bundled in the same Helm chart and PostgreSQL database.
- **[A2A `AgentCard`](https://github.com/google-a2a/A2A)** — import and serve `/.well-known/agent-card.json` records for autonomous agents.

---

## Architecture

```mermaid
flowchart LR
  subgraph Consumers["Zero-CLI Consumers"]
    CC["Claude Code<br/>(/mcp + /plugin)"]
    CU["Cursor & Grok Build<br/>(Streamable HTTP /mcp)"]
    VS["VS Code<br/>(/mcp + Gallery)"]
    RA["Runtime Agents<br/>(REST + SSE)"]
  end

  subgraph Hub["AgentGear Server (Node 26)"]
    API["REST / SSE / Web UI<br/>+ /v0.1/servers & /icons/*"]
    MCP["Built-in /mcp Server<br/>(OAuth 2.1 + PKCE)"]
    MKT["Claude HTTP Marketplace<br/>(.zip archives)"]
    SIGN["Ed25519 DSSE Signer<br/>(APS §13)"]
    DB[("SQLite WAL or PostgreSQL<br/>Drafts · RBAC · Audit · Evals")]
  end

  subgraph Infra["Open Standards Backends"]
    OCI[("OCI 1.1 Registry<br/>Harbor / GHCR / Zot")]
    REG["Official MCP Registry<br/>(/v0/servers)"]
    IDP["OIDC IdP<br/>(Keycloak / Okta / Auth0)"]
  end

  CC & CU & VS --> MCP
  CC --> MKT
  RA --> API
  Hub <--> OCI
  Hub --> REG
  Hub --> IDP
```

## Why AgentGear?

| Problem | How AgentGear Solves It |
|---|---|
| Skills scattered across repos and local `~/.claude` folders | Centralized immutable OCI 1.1 artifacts with revision history & diff compare |
| Custom client CLIs to install on every developer laptop | **Zero custom client CLI** — native Streamable HTTP `/mcp` + Claude `/plugin` marketplace |
| No authenticity or integrity guarantees | Deterministic tar/gz + SHA-256 inventory + **Ed25519 DSSE v1 OCI 1.1 Referrer** signatures |
| Unclear blast radius between agents, skills, and MCPs | Interactive Right → Left **Dependency Graph** (`Agents → Bundles → Skills → MCPs`) |
| No enterprise governance for shared playbooks | Generic OIDC SSO, **3-tier RBAC** (`admin` / `operator` / `viewer`), Promotion Approvals, Audit Log, Usage Analytics |

Ready to launch? Head to the [Quickstart](getting-started/quickstart.md).
