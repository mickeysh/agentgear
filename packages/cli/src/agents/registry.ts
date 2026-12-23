/**
 * Built-in coding agent adapters with workstation auto-detection and surgical config writers.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  mergeJsonMcpConfig,
  mergeTomlMcpConfig,
  mergeYamlMcpConfig,
  removeJsonMcpKeys,
  removeTomlMcpKeys,
  removeYamlMcpKeys,
} from './formats.js';
import type { AgentAdapter, AgentContext, AgentId, InstallScope, McpServerSpec } from './types.js';

export function defaultAgentContext(overrides?: Partial<AgentContext>): AgentContext {
  return {
    homeDir: overrides?.homeDir ?? homedir(),
    cwd: overrides?.cwd ?? process.cwd(),
    platform: overrides?.platform ?? process.platform,
    env: overrides?.env ?? process.env,
  };
}

function commandOnPath(bin: string, ctx: AgentContext): boolean {
  const pathVal = ctx.env.PATH || '';
  const exts = ctx.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathVal.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      if (existsSync(join(dir, `${bin}${ext}`))) return true;
    }
  }
  return false;
}

function formatStandardHttpMcp(srv: McpServerSpec): Record<string, unknown> {
  return {
    type: srv.transport === 'sse' ? 'sse' : 'http',
    url: srv.url,
    ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
  };
}

function formatUrlOnlyMcp(srv: McpServerSpec): Record<string, unknown> {
  return {
    url: srv.url,
    ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
  };
}

function formatGeminiMcp(srv: McpServerSpec): Record<string, unknown> {
  return {
    httpUrl: srv.url,
    ...(srv.headers && Object.keys(srv.headers).length > 0 ? { headers: srv.headers } : {}),
  };
}

function vscodeUserMcpPath(ctx: AgentContext): string {
  if (ctx.platform === 'darwin') {
    return join(ctx.homeDir, 'Library', 'Application Support', 'Code', 'User', 'mcp.json');
  }
  if (ctx.platform === 'win32') {
    return join(ctx.env.APPDATA || join(ctx.homeDir, 'AppData', 'Roaming'), 'Code', 'User', 'mcp.json');
  }
  return join(ctx.homeDir, '.config', 'Code', 'User', 'mcp.json');
}

export const AGENT_ADAPTERS: readonly AgentAdapter[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    globalOnly: false,
    detect: (ctx) =>
      commandOnPath('claude', ctx) ||
      existsSync(join(ctx.homeDir, '.claude')) ||
      existsSync(join(ctx.homeDir, '.claude.json')),
    getMcpConfigPath: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.mcp.json') : join(ctx.homeDir, '.claude.json'),
    getSkillsDir: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.claude', 'skills') : join(ctx.homeDir, '.claude', 'skills'),
    applyMcpServers: (servers, scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'claude-code',
        agentLabel: 'Claude Code',
        filePath: scope === 'project' ? join(ctx.cwd, '.mcp.json') : join(ctx.homeDir, '.claude.json'),
        rootKey: 'mcpServers',
        servers,
        formatEntry: formatStandardHttpMcp,
      }),
    removeMcpServers: (keys, scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'claude-code',
        agentLabel: 'Claude Code',
        filePath: scope === 'project' ? join(ctx.cwd, '.mcp.json') : join(ctx.homeDir, '.claude.json'),
        rootKey: 'mcpServers',
        keys,
      }),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    globalOnly: false,
    restartHint: 'Restart Cursor for MCP changes to take effect.',
    detect: (ctx) =>
      commandOnPath('cursor', ctx) ||
      existsSync(join(ctx.homeDir, '.cursor')) ||
      (ctx.platform === 'darwin' && existsSync('/Applications/Cursor.app')),
    getMcpConfigPath: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.cursor', 'mcp.json') : join(ctx.homeDir, '.cursor', 'mcp.json'),
    getSkillsDir: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.agents', 'skills') : join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'cursor',
        agentLabel: 'Cursor',
        filePath:
          scope === 'project' ? join(ctx.cwd, '.cursor', 'mcp.json') : join(ctx.homeDir, '.cursor', 'mcp.json'),
        rootKey: 'mcpServers',
        servers,
        formatEntry: formatUrlOnlyMcp,
      }),
    removeMcpServers: (keys, scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'cursor',
        agentLabel: 'Cursor',
        filePath:
          scope === 'project' ? join(ctx.cwd, '.cursor', 'mcp.json') : join(ctx.homeDir, '.cursor', 'mcp.json'),
        rootKey: 'mcpServers',
        keys,
      }),
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    globalOnly: true,
    detect: (ctx) => commandOnPath('codex', ctx) || existsSync(join(ctx.homeDir, '.codex')),
    getMcpConfigPath: (_scope, ctx) => join(ctx.homeDir, '.codex', 'config.toml'),
    getSkillsDir: (_scope, ctx) => join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, _scope, ctx) =>
      mergeTomlMcpConfig({
        agentId: 'codex',
        agentLabel: 'Codex CLI',
        filePath: join(ctx.homeDir, '.codex', 'config.toml'),
        servers,
      }),
    removeMcpServers: (keys, _scope, ctx) =>
      removeTomlMcpKeys({
        agentId: 'codex',
        agentLabel: 'Codex CLI',
        filePath: join(ctx.homeDir, '.codex', 'config.toml'),
        keys,
      }),
  },
  {
    id: 'hermes',
    label: 'Hermes Agent',
    globalOnly: true,
    restartHint: 'Start a new Hermes session for MCP changes to take effect.',
    detect: (ctx) => commandOnPath('hermes', ctx) || existsSync(join(ctx.homeDir, '.hermes')),
    getMcpConfigPath: (_scope, ctx) => join(ctx.homeDir, '.hermes', 'config.yaml'),
    getSkillsDir: (_scope, ctx) => join(ctx.homeDir, '.hermes', 'skills'),
    applyMcpServers: (servers, _scope, ctx) =>
      mergeYamlMcpConfig({
        agentId: 'hermes',
        agentLabel: 'Hermes Agent',
        filePath: join(ctx.homeDir, '.hermes', 'config.yaml'),
        servers,
      }),
    removeMcpServers: (keys, _scope, ctx) =>
      removeYamlMcpKeys({
        agentId: 'hermes',
        agentLabel: 'Hermes Agent',
        filePath: join(ctx.homeDir, '.hermes', 'config.yaml'),
        keys,
      }),
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    globalOnly: false,
    detect: (ctx) => commandOnPath('gemini', ctx) || existsSync(join(ctx.homeDir, '.gemini', 'settings.json')),
    getMcpConfigPath: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.gemini', 'settings.json') : join(ctx.homeDir, '.gemini', 'settings.json'),
    getSkillsDir: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.agents', 'skills') : join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'gemini-cli',
        agentLabel: 'Gemini CLI',
        filePath:
          scope === 'project'
            ? join(ctx.cwd, '.gemini', 'settings.json')
            : join(ctx.homeDir, '.gemini', 'settings.json'),
        rootKey: 'mcpServers',
        servers,
        formatEntry: formatGeminiMcp,
      }),
    removeMcpServers: (keys, scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'gemini-cli',
        agentLabel: 'Gemini CLI',
        filePath:
          scope === 'project'
            ? join(ctx.cwd, '.gemini', 'settings.json')
            : join(ctx.homeDir, '.gemini', 'settings.json'),
        rootKey: 'mcpServers',
        keys,
      }),
  },
  {
    id: 'antigravity',
    label: 'Antigravity IDE',
    globalOnly: true,
    restartHint: 'Restart Antigravity for MCP changes to take effect.',
    detect: (ctx) =>
      existsSync(join(ctx.homeDir, '.gemini', 'antigravity')) ||
      existsSync(join(ctx.homeDir, '.gemini', 'config', 'mcp_config.json')),
    getMcpConfigPath: (_scope, ctx) => join(ctx.homeDir, '.gemini', 'config', 'mcp_config.json'),
    getSkillsDir: (_scope, ctx) => join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, _scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'antigravity',
        agentLabel: 'Antigravity IDE',
        filePath: join(ctx.homeDir, '.gemini', 'config', 'mcp_config.json'),
        rootKey: 'mcpServers',
        servers,
        formatEntry: formatUrlOnlyMcp,
      }),
    removeMcpServers: (keys, _scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'antigravity',
        agentLabel: 'Antigravity IDE',
        filePath: join(ctx.homeDir, '.gemini', 'config', 'mcp_config.json'),
        rootKey: 'mcpServers',
        keys,
      }),
  },
  {
    id: 'vscode',
    label: 'VS Code',
    globalOnly: false,
    detect: (ctx) =>
      commandOnPath('code', ctx) ||
      existsSync(join(ctx.homeDir, '.vscode')) ||
      (ctx.platform === 'darwin' && existsSync('/Applications/Visual Studio Code.app')),
    getMcpConfigPath: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.vscode', 'mcp.json') : vscodeUserMcpPath(ctx),
    getSkillsDir: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.agents', 'skills') : join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'vscode',
        agentLabel: 'VS Code',
        filePath: scope === 'project' ? join(ctx.cwd, '.vscode', 'mcp.json') : vscodeUserMcpPath(ctx),
        rootKey: 'servers',
        servers,
        formatEntry: formatStandardHttpMcp,
      }),
    removeMcpServers: (keys, scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'vscode',
        agentLabel: 'VS Code',
        filePath: scope === 'project' ? join(ctx.cwd, '.vscode', 'mcp.json') : vscodeUserMcpPath(ctx),
        rootKey: 'servers',
        keys,
      }),
  },
  {
    id: 'grok',
    label: 'Grok Build',
    globalOnly: false,
    detect: (ctx) => commandOnPath('grok', ctx) || existsSync(join(ctx.homeDir, '.grok')),
    getMcpConfigPath: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, 'mcp.json') : join(ctx.homeDir, '.grok', 'mcp.json'),
    getSkillsDir: (scope, ctx) =>
      scope === 'project' ? join(ctx.cwd, '.agents', 'skills') : join(ctx.homeDir, '.agents', 'skills'),
    applyMcpServers: (servers, scope, ctx) =>
      mergeJsonMcpConfig({
        agentId: 'grok',
        agentLabel: 'Grok Build',
        filePath: scope === 'project' ? join(ctx.cwd, 'mcp.json') : join(ctx.homeDir, '.grok', 'mcp.json'),
        rootKey: 'mcpServers',
        servers,
        formatEntry: formatUrlOnlyMcp,
      }),
    removeMcpServers: (keys, scope, ctx) =>
      removeJsonMcpKeys({
        agentId: 'grok',
        agentLabel: 'Grok Build',
        filePath: scope === 'project' ? join(ctx.cwd, 'mcp.json') : join(ctx.homeDir, '.grok', 'mcp.json'),
        rootKey: 'mcpServers',
        keys,
      }),
  },
];

export function getAgentAdapter(id: AgentId): AgentAdapter {
  const found = AGENT_ADAPTERS.find((a) => a.id === id);
  if (!found) throw new Error(`Unknown coding agent: ${id}`);
  return found;
}

export function detectAgents(ctx: AgentContext = defaultAgentContext()): Array<{
  adapter: AgentAdapter;
  detected: boolean;
}> {
  return AGENT_ADAPTERS.map((adapter) => ({
    adapter,
    detected: adapter.detect(ctx),
  }));
}

export function resolveEffectiveScope(adapter: AgentAdapter, requested: InstallScope): InstallScope {
  return adapter.globalOnly ? 'global' : requested;
}

export function formatDisplayPath(fullPath: string, ctx: AgentContext = defaultAgentContext()): string {
  if (fullPath.startsWith(ctx.homeDir + '/') || fullPath === ctx.homeDir) {
    return '~' + fullPath.slice(ctx.homeDir.length);
  }
  if (fullPath.startsWith(ctx.cwd + '/')) {
    return './' + fullPath.slice(ctx.cwd.length + 1);
  }
  return fullPath;
}
