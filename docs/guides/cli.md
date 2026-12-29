# AgentGear CLI

The **AgentGear CLI** (`agentgear`) is a standalone, single-file interactive CLI (Node.js 22+, zero npm install required) that auto-detects coding agents on your workstation and deploys **MCP servers**, **plugin bundles**, and **skills** with surgical, idempotent config edits.

## Install

### Option 1 — 1-Line Installer from Your Hub (Recommended)
Every AgentGear Hub serves the standalone CLI directly at `/cli/agentgear.mjs` and a POSIX installer at `/cli/install.sh` (also available from the **Connect IDEs → AgentGear CLI** tab in the Web UI):

```bash
curl -fsSL https://<your-agentgear-host>/cli/install.sh | sh
```

This installs `agentgear` into `~/.local/bin/agentgear` (override with `AGENTGEAR_INSTALL_DIR`).

### Option 2 — Download from GitHub Releases
Download `agentgear.mjs` from the [latest GitHub Release](https://github.com/mickeysh/agentgear/releases/latest):

```bash
curl -fsSL https://github.com/mickeysh/agentgear/releases/latest/download/agentgear.mjs -o ~/.local/bin/agentgear
chmod +x ~/.local/bin/agentgear
```

### Option 3 — Homebrew (macOS / Linux)
Install using the formula in `Formula/agentgear.rb`:

```bash
brew tap mickeysh/agentgear https://github.com/mickeysh/agentgear.git
brew install mickeysh/agentgear/agentgear
```

---

## Interactive Setup Wizard

```bash
agentgear setup --url https://<your-agentgear-host>
```

1. **Connect & Authenticate:** Choose **Public catalog only** (no sign-in), **Sign in via browser SSO** (OIDC PKCE loopback flow via `/api/v1/auth/cli/start` unlocking `🔒 Internal` items), or **Sign in with API / Service Token**. Credentials are stored per hub in `~/.config/agentgear/credentials.json` (`0600`).
2. **Auto-Detect Coding Agents:** Detects installed agents on your workstation (all start unchecked so you never accidentally touch an unintended IDE). After selecting your target agent(s), optionally confirm whether to also apply to all other detected agents/IDEs.
3. **Searchable Multi-Select for MCPs, Plugins & Skills:** All three catalogs use the same windowed, live-searchable picker (`type to filter`, `↑↓`, `Space` to toggle, `Tab` to filter `All | 🌐 Public | 🔒 Internal | ✓ Selected`, `Ctrl+A` to toggle filtered, `Enter` to confirm) that scales smoothly to 100+ items.
4. **Auth-Aware MCP Configuration:** Inspects each selected MCP server's catalog `authConfig` (`oauth2`, `oauth2-or-bearer`, `bearer`, `api-key`, `custom-headers`, or `none`). For `oauth2-or-bearer` servers, choose between interactive IDE OAuth 2.1 / OIDC sign-in or a PAT / bearer token (pasted once and reused across servers sharing the same gateway host, or read from an environment variable).
5. **Dependency Check & Pre-Apply Plan:** Automatically detects MCP servers recommended by selected plugins/skills, deduplicates skills already covered by a chosen plugin bundle, and prints a **Deployment plan** confirmation before writing any files.

---

## Supported Coding Agents

| Agent | Detection | MCP Config Path (Global / Project) | Skills Path | Scope |
|---|---|---|---|---|
| **Claude Code** | `claude` / `~/.claude` | `~/.claude.json` / `.mcp.json` | `~/.claude/skills/` / `.claude/skills/` | Global & Project |
| **Cursor** | `cursor` / `~/.cursor` | `~/.cursor/mcp.json` / `.cursor/mcp.json` | `~/.agents/skills/` / `.agents/skills/` | Global & Project |
| **Codex CLI** | `codex` / `~/.codex` | `~/.codex/config.toml` (TOML merge) | `~/.agents/skills/` | Global only |
| **Hermes Agent** | `hermes` / `~/.hermes` | `~/.hermes/config.yaml` (YAML merge) | `~/.hermes/skills/` | Global only |
| **Gemini CLI** | `gemini` / `~/.gemini/settings.json` | `~/.gemini/settings.json` / `.gemini/settings.json` | `~/.agents/skills/` / `.agents/skills/` | Global & Project |
| **Antigravity IDE** | `~/.gemini/antigravity` | `~/.gemini/config/mcp_config.json` | `~/.agents/skills/` | Global only |
| **VS Code** | `code` / `~/.vscode` | User `mcp.json` / `.vscode/mcp.json` | `~/.agents/skills/` / `.agents/skills/` | Global & Project |
| **Grok Build** | `grok` / `~/.grok` | `~/.grok/mcp.json` / `mcp.json` | `~/.agents/skills/` / `.agents/skills/` | Global & Project |

All config edits are **idempotent and surgical** — unrelated user keys, servers, and YAML comments are preserved, and every managed item is tracked in `~/.config/agentgear/lock.json` (or `.agentgear/lock.json` for project scope).

---

## CLI Commands

| Command | Description |
|---|---|
| `agentgear` / `agentgear setup` | Full interactive setup wizard (`--url`, `--token`, `--public`, `--sso`) |
| `agentgear login [url]` | Authenticate to a hub and set the active profile |
| `agentgear logout` / `agentgear whoami` | Clear stored credentials or inspect active hub & identity |
| `agentgear search [query]` | Search MCP servers, plugin bundles, and skills from the terminal |
| `agentgear install` | Scriptable non-interactive install (`--mcp`, `--plugin`, `--skill`, `--tag`, `--agent`, `--scope`) |
| `agentgear publish [path]` | Publish one skill, a directory, or an `agentgear.yaml` manifest (auto-drafts for approval if non-publisher) |
| `agentgear status` | Show active hub, detected agents, and managed MCPs/plugins/skills |
| `agentgear update` | Pull newer signed versions for all managed items |
| `agentgear upgrade [--url <hub>] [--yes]` | Check the active hub for a newer CLI version and atomically self-upgrade from `/cli/agentgear.mjs` |
| `agentgear remove` | Surgically remove managed MCP entries, plugins, and skills |

### Publishing Skills (`agentgear publish`)

Publish skills without passing environment variables by reusing your `agentgear login` session, each skill's `SKILL.md` `metadata.version`, and Git remote/commit metadata:

```bash
# Publish a single skill (or bump its patch version in SKILL.md first)
agentgear publish skills/my-skill
agentgear publish skills/my-skill --bump patch

# Publish all changed skills in a directory (skips versions already on the hub)
agentgear publish skills/ --dry-run
agentgear publish skills/

# Publish using an optional repo-root agentgear.yaml manifest
agentgear publish
```

Optional `agentgear.yaml` manifest:

```yaml
hub: https://hub.example.com
skillsDir: skills
skipExisting: true
defaultVisibility: private
```

If your account does not have direct publisher permissions (`canPublish: false`), or when `--draft` is passed, `agentgear publish` automatically uploads the skill as a personal draft and opens a promotion request in the Hub approval queue (attach context with `--note "..."`).

### Self-Upgrading (`agentgear upgrade`)

On interactive runs, `agentgear` automatically checks the active hub's `/api/v1/info` (cached for 6 hours, 2s timeout, skipped in CI/non-TTY) and prompts to upgrade when a newer version is available. You can also upgrade on demand:

```bash
agentgear upgrade
agentgear upgrade --yes
```

### Environment Variables

* `AGENTGEAR_URL` — Default Hub URL
* `AGENTGEAR_TOKEN` — Bearer / Service Token for non-interactive & CI usage
* `AGENTGEAR_CONFIG_DIR` — Override config/lockfile directory (default: `~/.config/agentgear`)
* `AGENTGEAR_NO_UPDATE_CHECK` — Set to `1` to disable automatic CLI version checks
