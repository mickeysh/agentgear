#!/usr/bin/env node
/**
 * AgentGear CLI entrypoint (`agentgear`).
 */
import color from 'picocolors';
import type { AgentId, InstallScope } from './agents/types.js';
import { runLoginCommand, runLogoutCommand, runWhoamiCommand } from './commands/login.js';
import {
  runInstallCommand,
  runRemoveCommand,
  runSearchCommand,
  runStatusCommand,
  runUpdateCommand,
} from './commands/manage.js';
import { runSetupCommand } from './commands/setup.js';

function printHelp(): void {
  console.log(`
${color.bold(color.cyan('agentgear'))} — Interactive CLI for deploying AgentGear MCP servers, plugins, and skills.

${color.bold('Usage:')}
  agentgear [setup] [--url <hub>] [--token <tok>] [--public] [--sso]
  agentgear login [hub-url] [--token <tok>] [--public] [--sso]
  agentgear logout [hub-url]
  agentgear whoami
  agentgear search [query]
  agentgear install [--mcp <name>] [--plugin <name>] [--skill <name>] [--tag <tag>]
                    [--agent <claude-code,cursor,...>] [--scope global|project]
  agentgear status [--scope global|project]
  agentgear update [--scope global|project]
  agentgear remove [--mcp <key>] [--plugin <name>] [--skill <name>] [--scope global|project]

${color.bold('Environment:')}
  AGENTGEAR_URL         Default AgentGear Hub URL
  AGENTGEAR_TOKEN       Bearer / Service Token for non-interactive authentication
  AGENTGEAR_CONFIG_DIR  Override config directory (default: ~/.config/agentgear)
`);
}

interface ParsedFlags {
  positionals: string[];
  url?: string;
  token?: string;
  publicOnly: boolean;
  sso: boolean;
  scope?: InstallScope;
  tag?: string;
  mcps: string[];
  plugins: string[];
  skills: string[];
  agents: AgentId[];
  help: boolean;
  version: boolean;
}

function parseArgv(argv: readonly string[]): ParsedFlags {
  const out: ParsedFlags = {
    positionals: [],
    publicOnly: false,
    sso: false,
    mcps: [],
    plugins: [],
    skills: [],
    agents: [],
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      out.help = true;
    } else if (arg === '-v' || arg === '--version') {
      out.version = true;
    } else if (arg === '--public') {
      out.publicOnly = true;
    } else if (arg === '--sso') {
      out.sso = true;
    } else if (arg === '--url' && argv[i + 1]) {
      out.url = argv[++i];
    } else if (arg === '--token' && argv[i + 1]) {
      out.token = argv[++i];
    } else if (arg === '--scope' && argv[i + 1]) {
      const s = argv[++i];
      if (s === 'global' || s === 'project') out.scope = s;
    } else if (arg === '--tag' && argv[i + 1]) {
      out.tag = argv[++i];
    } else if (arg === '--mcp' && argv[i + 1]) {
      out.mcps.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--plugin' && argv[i + 1]) {
      out.plugins.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--skill' && argv[i + 1]) {
      out.skills.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--agent' && argv[i + 1]) {
      out.agents.push(
        ...(argv[++i].split(',').map((s) => s.trim()).filter(Boolean) as AgentId[])
      );
    } else if (!arg.startsWith('-')) {
      out.positionals.push(arg);
    }
  }
  return out;
}

function installGearGlyph(): void {
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((
    chunk: string | Uint8Array,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ): boolean => {
    const next =
      typeof chunk === 'string'
        ? chunk.replaceAll('\u25C7', '⚙')
        : chunk;
    if (typeof encodingOrCb === 'function') {
      return origWrite(next, encodingOrCb);
    }
    return origWrite(next, encodingOrCb, cb);
  }) as typeof process.stdout.write;
}

async function main(): Promise<void> {
  installGearGlyph();
  const flags = parseArgv(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    process.exit(0);
  }
  if (flags.version) {
    console.log('0.3.0');
    process.exit(0);
  }

  const cmd = flags.positionals[0] || 'setup';
  let code = 0;

  switch (cmd) {
    case 'setup':
    case 'init':
      code = await runSetupCommand({
        url: flags.url ?? flags.positionals[1],
        token: flags.token,
        publicOnly: flags.publicOnly,
        sso: flags.sso,
      });
      break;
    case 'login':
      code = await runLoginCommand({
        url: flags.url ?? flags.positionals[1],
        token: flags.token,
        publicOnly: flags.publicOnly,
        sso: flags.sso,
      });
      break;
    case 'logout':
      code = await runLogoutCommand(flags.url ?? flags.positionals[1]);
      break;
    case 'whoami':
      code = await runWhoamiCommand();
      break;
    case 'search':
      code = await runSearchCommand(flags.positionals.slice(1).join(' '), {
        url: flags.url,
        token: flags.token,
      });
      break;
    case 'install':
      if (
        flags.mcps.length === 0 &&
        flags.plugins.length === 0 &&
        flags.skills.length === 0 &&
        !flags.tag
      ) {
        code = await runSetupCommand({
          url: flags.url,
          token: flags.token,
          publicOnly: flags.publicOnly,
          sso: flags.sso,
        });
      } else {
        code = await runInstallCommand({
          mcps: flags.mcps,
          plugins: flags.plugins,
          skills: flags.skills,
          agents: flags.agents,
          scope: flags.scope ?? 'global',
          tag: flags.tag,
          url: flags.url,
          token: flags.token,
        });
      }
      break;
    case 'status':
      code = await runStatusCommand(flags.scope);
      break;
    case 'update':
      code = await runUpdateCommand(flags.scope ?? 'global');
      break;
    case 'remove':
    case 'uninstall':
      code = await runRemoveCommand({
        scope: flags.scope ?? 'global',
        mcps: flags.mcps,
        plugins: flags.plugins,
        skills: flags.skills,
      });
      break;
    default:
      console.error(color.red(`Unknown command: ${cmd}`));
      printHelp();
      code = 1;
  }

  process.exit(code);
}

main().catch((err) => {
  console.error(color.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
