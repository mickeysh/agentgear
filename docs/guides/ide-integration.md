# Zero-CLI IDE Integration

AgentGear requires **zero custom client CLI** on developer machines — every supported IDE connects using its built-in **Streamable HTTP MCP** transport (with OAuth 2.1 + PKCE SSO) or native plugin marketplace.

!!! tip "Want automated multi-IDE setup?"
    If you prefer a single interactive wizard that auto-detects all installed coding agents (Claude Code, Cursor, Codex CLI, Hermes Agent, Gemini CLI, Antigravity IDE, VS Code, Grok Build) and deploys MCPs, plugin bundles, and skills in one step, see the **[AgentGear CLI Guide](cli.md)**.

=== "Claude Code"

    Connect live MCP (search, load, draft, promote, verify signatures):
    ```bash
    claude mcp add --transport http agentgear https://<your-agentgear-host>/mcp
    ```

    Optional — register the native Plugin Marketplace to install individual public skills or multi-skill `plugin.v1` bundles (each `.zip` archive automatically includes `.mcp.json` for declared MCP servers):
    ```bash
    claude plugin marketplace add https://<your-agentgear-host>/marketplace/claude/.claude-plugin/marketplace.json
    claude plugin install <skill-or-bundle>@agentgear
    ```

=== "Cursor"

    Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (workspace):
    ```json
    {
      "mcpServers": {
        "agentgear": {
          "url": "https://<your-agentgear-host>/mcp"
        }
      }
    }
    ```
    Open **Cursor Settings → MCP**, toggle **agentgear** on, and click **Authenticate** to complete OIDC SSO.

=== "VS Code"

    Add to `.vscode/mcp.json`:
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

    Enable 1-click MCP gallery installs directly from AgentGear in VS Code `settings.json` (serves federated, overridden, and custom MCP servers via `/v0.1/servers`):
    ```json
    {
      "chat.mcp.gallery.enabled": true,
      "chat.mcp.gallery.serviceUrl": "https://<your-agentgear-host>"
    }
    ```

=== "Grok Build"

    Register in one command:
    ```bash
    grok mcp add --transport http agentgear https://<your-agentgear-host>/mcp
    ```
    Or add the `mcpServers` JSON snippet shown under the **Cursor** tab to `mcp.json`.

=== "ORAS / Runtime Agents"

    Pull any immutable APS v1 artifact directly from your OCI registry:
    ```bash
    oras pull <oci-registry>/<prefix>/<skill-name>:<version>
    ```

    Or subscribe to live publish events via SSE from autonomous agents:
    ```bash
    curl -sS https://<your-agentgear-host>/api/v1/catalog
    curl -N -H "Authorization: Bearer <service-token>" https://<your-agentgear-host>/api/v1/events
    ```
