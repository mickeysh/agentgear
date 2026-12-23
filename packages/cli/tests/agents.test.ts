/**
 * Unit tests for coding agent detection and idempotent JSON / TOML / YAML config adapters.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { detectAgents, getAgentAdapter } from '../src/agents/registry.js';
import type { AgentContext, McpServerSpec } from '../src/agents/types.js';

function makeTempCtx(): { dir: string; ctx: AgentContext } {
  const dir = mkdtempSync(join(tmpdir(), 'agentgear-cli-agents-'));
  const homeDir = join(dir, 'home');
  const cwd = join(dir, 'repo');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  return {
    dir,
    ctx: { homeDir, cwd, platform: 'linux', env: { PATH: '' } },
  };
}

const SAMPLE_SERVERS: McpServerSpec[] = [
  { key: 'agentgear', catalogName: 'agentgear/hub', url: 'https://hub.example.test/mcp', transport: 'http' },
  { key: 'kubernetes', catalogName: 'io.k8s/kubernetes', url: 'https://k8s.example.test/mcp', transport: 'http' },
];

test('Agent detection finds installed agent config dirs', () => {
  const { dir, ctx } = makeTempCtx();
  try {
    mkdirSync(join(ctx.homeDir, '.claude'), { recursive: true });
    mkdirSync(join(ctx.homeDir, '.codex'), { recursive: true });
    mkdirSync(join(ctx.homeDir, '.hermes'), { recursive: true });

    const detected = detectAgents(ctx);
    const byId = new Map(detected.map((d) => [d.adapter.id, d.detected]));
    assert.equal(byId.get('claude-code'), true);
    assert.equal(byId.get('codex'), true);
    assert.equal(byId.get('hermes'), true);
    assert.equal(byId.get('cursor'), false);
    assert.equal(byId.get('vscode'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('JSON adapters (Claude Code, Cursor, VS Code, Gemini, Antigravity) merge idempotently without clobbering', () => {
  const { dir, ctx } = makeTempCtx();
  try {
    // Seed existing Claude config with unrelated keys & servers
    const claudePath = join(ctx.homeDir, '.claude.json');
    writeFileSync(
      claudePath,
      JSON.stringify({ theme: 'dark', mcpServers: { existing: { type: 'http', url: 'https://keep.me/mcp' } } }, null, 2)
    );

    const claude = getAgentAdapter('claude-code');
    const first = claude.applyMcpServers(SAMPLE_SERVERS, 'global', ctx);
    assert.equal(first.status, 'updated');

    const second = claude.applyMcpServers(SAMPLE_SERVERS, 'global', ctx);
    assert.equal(second.status, 'unchanged');

    const parsed = JSON.parse(readFileSync(claudePath, 'utf8'));
    assert.equal(parsed.theme, 'dark');
    assert.equal(parsed.mcpServers.existing.url, 'https://keep.me/mcp');
    assert.equal(parsed.mcpServers.agentgear.url, 'https://hub.example.test/mcp');
    assert.equal(parsed.mcpServers.kubernetes.type, 'http');

    // Remove only kubernetes; existing & agentgear remain intact
    const removed = claude.removeMcpServers(['kubernetes'], 'global', ctx);
    assert.equal(removed.status, 'removed');
    const afterRemove = JSON.parse(readFileSync(claudePath, 'utf8'));
    assert.equal(afterRemove.mcpServers.kubernetes, undefined);
    assert.equal(afterRemove.mcpServers.existing.url, 'https://keep.me/mcp');
    assert.equal(afterRemove.mcpServers.agentgear.url, 'https://hub.example.test/mcp');

    // VS Code uses rootKey "servers"
    const vscode = getAgentAdapter('vscode');
    const vsRes = vscode.applyMcpServers(SAMPLE_SERVERS, 'project', ctx);
    assert.equal(vsRes.status, 'created');
    const vsParsed = JSON.parse(readFileSync(join(ctx.cwd, '.vscode', 'mcp.json'), 'utf8'));
    assert.equal(vsParsed.servers.agentgear.type, 'http');
    assert.equal(vsParsed.servers.agentgear.url, 'https://hub.example.test/mcp');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('TOML adapter (Codex CLI) and YAML adapter (Hermes Agent) merge & remove cleanly', () => {
  const { dir, ctx } = makeTempCtx();
  try {
    // Codex TOML
    const codexDir = join(ctx.homeDir, '.codex');
    mkdirSync(codexDir, { recursive: true });
    const codexPath = join(codexDir, 'config.toml');
    writeFileSync(codexPath, 'model = "gpt-5"\n\n[mcp_servers.keep]\nurl = "https://keep.test/mcp"\n');

    const codex = getAgentAdapter('codex');
    assert.equal(codex.applyMcpServers(SAMPLE_SERVERS, 'global', ctx).status, 'updated');
    assert.equal(codex.applyMcpServers(SAMPLE_SERVERS, 'global', ctx).status, 'unchanged');
    const tomlOut = readFileSync(codexPath, 'utf8');
    assert.match(tomlOut, /model = "gpt-5"/);
    assert.match(tomlOut, /https:\/\/keep\.test\/mcp/);
    assert.match(tomlOut, /https:\/\/hub\.example\.test\/mcp/);

    assert.equal(codex.removeMcpServers(['kubernetes'], 'global', ctx).status, 'removed');
    assert.doesNotMatch(readFileSync(codexPath, 'utf8'), /k8s\.example\.test/);

    // Hermes YAML (including duplicate keys allowed by PyYAML)
    const hermesDir = join(ctx.homeDir, '.hermes');
    mkdirSync(hermesDir, { recursive: true });
    const hermesPath = join(hermesDir, 'config.yaml');
    writeFileSync(
      hermesPath,
      '# Keep this comment\nmodel: default\ncli:\n  color: true\ncli:\n  color: false\nmcp_servers:\n  keep:\n    url: https://keep.test/mcp\n'
    );

    const hermes = getAgentAdapter('hermes');
    assert.equal(hermes.applyMcpServers(SAMPLE_SERVERS, 'global', ctx).status, 'updated');
    assert.equal(hermes.applyMcpServers(SAMPLE_SERVERS, 'global', ctx).status, 'unchanged');
    const yamlOut = readFileSync(hermesPath, 'utf8');
    assert.match(yamlOut, /# Keep this comment/);
    assert.match(yamlOut, /https:\/\/hub\.example\.test\/mcp/);

    assert.equal(hermes.removeMcpServers(['agentgear'], 'global', ctx).status, 'removed');
    assert.doesNotMatch(readFileSync(hermesPath, 'utf8'), /hub\.example\.test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
