# APS v1 Skills & Plugin Bundles

AgentGear implements the **[NVIDIA Agent Package Specification (`agent.package/v1`)](https://github.com/NVIDIA/agent-package-spec)** for both single Skills and multi-skill Plugin Bundles.

## 1. Skill Artifacts (`application/vnd.agentpackage.skill.v1`)

Every skill contains a `SKILL.md` file conforming to [`agentskills.io`](https://agentskills.io/specification) plus optional supporting files (`references/`, `scripts/`, `assets/`):

```markdown
---
name: sql-safe-query
description: Schema-first SQL queries with explicit limits and time windows
license: Apache-2.0
metadata:
  title: Safe SQL Queries
  tags: sql,database,audit
  mcp_servers: io.example/db-mcp
---

## Rules
1. Always inspect table schemas before querying.
2. Include an explicit `LIMIT` on every exploratory query.
```

### OCI Layout
- **Manifest `artifactType`:** `application/vnd.agentpackage.skill.v1`
- **Config `mediaType`:** `application/vnd.agentpackage.config.v1+json` (`schemaVersion: "agent.package/v1"`, `payload.root: "payload"`, sorted SHA-256 `files[]` inventory, `extensions["io.agentgear.meta.v1"]`)
- **Layer `mediaType`:** `application/vnd.agentpackage.skill.payload.v1.tar+gzip` (deterministic POSIX USTAR tar under `payload/`)

### Security Invariants Enforced on Pack & Extract
- Rejects symlinks, hardlinks, FIFOs, devices, absolute paths, `..` traversal, backslashes, NUL bytes, duplicate paths, and case-folded collisions.
- Enforces file count and expanded byte limits (decompression bomb protection).
- Built-in security linter blocks leaked secrets, `curl | bash` patterns, and prompt-injection strings before publish.

---

## 2. Multi-Skill Plugin Bundles (`application/vnd.agentpackage.plugin.v1`)

Group related published skills into a single self-contained, immutable OCI artifact (APS §10):

- **Manifest `artifactType`:** `application/vnd.agentpackage.plugin.v1`
- **Layer `mediaType`:** `application/vnd.agentpackage.plugin.payload.v1.tar+gzip`
- **Payload tree:**
  ```text
  payload/
    plugin.json
    mcp.json            # optional, auto-collected from bundled skills
    skills/
      <skill-a>/SKILL.md
      <skill-b>/SKILL.md
  ```
- **Zero-CLI Install:** Every published `plugin.v1` bundle is automatically exported to the Claude Code HTTP Marketplace as a multi-skill `.zip` archive (`claude plugin install <bundle>@<marketplace>`).
