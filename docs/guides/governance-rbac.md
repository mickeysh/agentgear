# RBAC, Approvals & Governance

## 3-Tier Role-Based Access Control

AgentGear maps OIDC groups (`ADMIN_GROUPS`, `OPERATOR_GROUPS`) and per-user overrides into three roles:

| Capability | `viewer` | `operator` | `admin` |
|---|:---:|:---:|:---:|
| Browse **Public** Skills, Plugin Bundles, MCP Catalog, A2A Agents, Dependency Graph | ✓ | ✓ | ✓ |
| Browse & use **Internal** (non-public) Skills, Plugin Bundles, MCP Servers, A2A Agents | — | ✓ | ✓ |
| Create / edit / delete own personal drafts & submit Promotion Requests | ✓ | ✓ | ✓ |
| Promote drafts to OCI, sign releases, create `plugin.v1` bundles, toggle Public/Internal visibility (single or bulk), edit MCP metadata, register A2A Agents, attach Evals, review Promotions | — | ✓ | ✓ |
| Deprecate/restore skills, delete custom MCPs/agents, edit Settings & RBAC, generate/revoke Service Tokens, Batch-Sign All | — | — | ✓ |

Per-user role overrides configured in **Settings** take effect immediately without requiring users to re-authenticate.

---

## Public vs Internal Visibility & Bulk Actions

Every Skill, Plugin Bundle, MCP Server, and A2A Agent has a simple two-state visibility model:

- **Internal (`isPublic: false`, default):** Visible, downloadable, and usable only by **`admin`** and **`operator`** roles. Viewers and anonymous callers cannot see them and receive `403` on direct access.
- **Public (`isPublic: true`):** Open to everyone (viewers, anonymous callers, Official MCP Registry `/v0.1/servers`, and Claude Code Marketplace).
- **Bundle inheritance:** A public plugin bundle still requires all of its bundled skills to be public before viewers or anonymous callers can access or download it.

Operators and Admins can toggle visibility on individual inspector drawers or select multiple cards (combined with tag/MCP/category filters) and use the sticky **Bulk Action Bar** (`POST /api/v1/bulk/visibility`).

---

## Promotion Approval Workflow

1. A `viewer` authors a personal draft in **My Drafts & Editor** (or via `/mcp` `save_skill`) and clicks **Request Promotion**.
2. `operator` and `admin` reviewers see the pending request under **Approvals**, inspect the rendered `SKILL.md` playbook, and click **Approve & Publish** (automatically pushing & signing the OCI artifact) or **Reject** with a review note.

---

## Audit Log & Usage Analytics

- **Audit Log (`GET /api/v1/audit`):** Records every draft save, skill publish/sign/deprecation, plugin bundle publish, MCP metadata edit, agent registration, eval attachment, promotion decision, settings update, and token creation/revocation.
- **Usage Analytics (`GET /api/v1/analytics`):** Tracks MCP `search_skills` / `load_skill` calls, Claude Code marketplace `.zip` downloads, and skill reads — surfaced on **Activity & Usage** and as usage count chips on Skill Catalog cards.

---

## Scoped Service Tokens

Admins can generate named, role-scoped service tokens (`ag_svc_...`) directly from **Settings → Service Tokens** for runtime agents and CI pipelines. Only the SHA-256 hash is stored in the database; the plaintext token is displayed once on creation and can be revoked immediately. When using `SERVICE_TOKENS` with `X-Act-As: <username>`, forward the user's groups in `X-Act-As-Groups` so AgentGear resolves that user's role accurately.
