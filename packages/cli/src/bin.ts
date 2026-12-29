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
import { runPublishCommand, type BumpKind } from './commands/publish.js';
import { runSetupCommand } from './commands/setup.js';
import { CLI_VERSION, maybePromptForCliUpgrade, runUpgradeCommand } from './commands/upgrade.js';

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
  agentgear publish [path] [-c|--config <agentgear.yaml>] [--bump patch|minor|major]
                    [--version <semver>] [--dry-run] [--draft] [--note <msg>]
                    [--public|--private] [--force]
  agentgear status [--scope global|project]
  agentgear update [--scope global|project]
  agentgear upgrade [--url <hub>] [--yes]
  agentgear remove [--mcp <key>] [--plugin <name>] [--skill <name>] [--scope global|project]

${color.bold('Environment:')}
  AGENTGEAR_URL              Default AgentGear Hub URL
  AGENTGEAR_TOKEN            Bearer / Service Token for non-interactive authentication
  AGENTGEAR_CONFIG_DIR       Override config directory (default: ~/.config/agentgear)
  AGENTGEAR_NO_UPDATE_CHECK  Set to 1 to disable automatic CLI version checks
`);
}

interface ParsedFlags {
  positionals: string[];
  url?: string;
  token?: string;
  configPath?: string;
  skillVersion?: string;
  bump?: BumpKind;
  dryRun: boolean;
  draft: boolean;
  note?: string;
  publicOnly: boolean;
  privateOnly: boolean;
  force: boolean;
  yes: boolean;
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
    dryRun: false,
    draft: false,
    publicOnly: false,
    privateOnly: false,
    force: false,
    yes: false,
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
    } else if (arg === '-v') {
      out.version = true;
    } else if (arg === '--version') {
      if (out.positionals[0] === 'publish' && argv[i + 1] && !argv[i + 1].startsWith('-')) {
        out.skillVersion = argv[++i];
      } else {
        out.version = true;
      }
    } else if (arg === '--public') {
      out.publicOnly = true;
    } else if (arg === '--private') {
      out.privateOnly = true;
    } else if (arg === '--dry-run') {
      out.dryRun = true;
    } else if (arg === '--draft') {
      out.draft = true;
    } else if (arg === '--force' || arg === '--no-skip-existing') {
      out.force = true;
    } else if (arg === '-y' || arg === '--yes') {
      out.yes = true;
    } else if (arg === '--sso') {
      out.sso = true;
    } else if ((arg === '-c' || arg === '--config') && argv[i + 1]) {
      out.configPath = argv[++i];
    } else if (arg === '--bump' && argv[i + 1]) {
      const b = argv[++i];
      if (b === 'patch' || b === 'minor' || b === 'major') out.bump = b;
    } else if (arg === '--note' && argv[i + 1]) {
      out.note = argv[++i];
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
    console.log(CLI_VERSION);
    process.exit(0);
  }

  const cmd = flags.positionals[0] || 'setup';

  if (cmd !== 'upgrade') {
    const upgraded = await maybePromptForCliUpgrade();
    if (upgraded) {
      process.exit(0);
    }
  }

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
    case 'publish':
      code = await runPublishCommand({
        target: flags.positionals[1],
        configPath: flags.configPath,
        url: flags.url,
        token: flags.token,
        version: flags.skillVersion,
        bump: flags.bump,
        dryRun: flags.dryRun,
        draft: flags.draft,
        note: flags.note,
        isPublic: flags.publicOnly ? true : flags.privateOnly ? false : undefined,
        skipExisting: flags.force ? false : undefined,
      });
      break;
    case 'status':
      code = await runStatusCommand(flags.scope);
      break;
    case 'update':
      code = await runUpdateCommand(flags.scope ?? 'global');
      break;
    case 'upgrade':
      code = await runUpgradeCommand({
        url: flags.url ?? flags.positionals[1],
        yes: flags.yes,
      });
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
