/**
 * Core types for coding-agent detection and configuration adapters.
 */
export type AgentId =
  | 'claude-code'
  | 'cursor'
  | 'vscode'
  | 'codex'
  | 'hermes'
  | 'gemini-cli'
  | 'antigravity'
  | 'grok';

export type InstallScope = 'global' | 'project';

export interface McpServerSpec {
  /** Short key used in agent MCP config (e.g. "agentgear", "kubernetes"). */
  key: string;
  /** Canonical catalog name (e.g. "com.example/kubernetes"). */
  catalogName: string;
  url: string;
  transport: 'http' | 'sse';
  headers?: Record<string, string>;
}

export interface FileChange {
  agentId: AgentId;
  agentLabel: string;
  path: string;
  status: 'created' | 'updated' | 'unchanged' | 'removed';
  detail?: string;
}

export interface AgentContext {
  homeDir: string;
  cwd: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}

export interface AgentAdapter {
  id: AgentId;
  label: string;
  globalOnly: boolean;
  restartHint?: string;
  detect(ctx: AgentContext): boolean;
  getMcpConfigPath(scope: InstallScope, ctx: AgentContext): string;
  getSkillsDir(scope: InstallScope, ctx: AgentContext): string;
  applyMcpServers(servers: readonly McpServerSpec[], scope: InstallScope, ctx: AgentContext): FileChange;
  removeMcpServers(keys: readonly string[], scope: InstallScope, ctx: AgentContext): FileChange;
}
