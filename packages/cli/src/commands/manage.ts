/**
 * Management commands: `install` (flag-driven/scriptable), `search`, `status`, `update`, `remove`.
 */
import * as p from '@clack/prompts';
import color from 'picocolors';
import { defaultAgentContext, detectAgents, formatDisplayPath } from '../agents/registry.js';
import type { AgentId, InstallScope, McpServerSpec } from '../agents/types.js';
import { AgentGearHubClient } from '../api/hub-client.js';
import { CliConfigStore } from '../auth/store.js';
import { executeDeploy, executeRemove } from '../installer/deploy.js';
import { loadLockfile } from '../installer/lockfile.js';
import {
  buildAuthHeadersFromEnv,
  buildHubMcpSpec,
  mcpShortKey,
  resolveMcpAuthConfig,
  toMcpServerSpec,
} from '../installer/resolver.js';
import { formatVersioned, formatWrappedField, printFileChanges, signedBadge, visibilityBadge } from '../ui/format.js';
import { isPromptCancelled, searchableMultiSelect } from '../ui/searchable-multiselect.js';

function getActiveClient(overrides?: { url?: string; token?: string }): {
  client: AgentGearHubClient;
  url: string;
} {
  const store = new CliConfigStore();
  const conn = store.resolveActiveConnection(overrides);
  if (!conn.url) {
    throw new Error('No AgentGear hub configured. Run `agentgear setup` or `agentgear login <url>` first.');
  }
  return {
    client: new AgentGearHubClient({ baseUrl: conn.url, token: conn.token, actAs: conn.actAs }),
    url: conn.url,
  };
}

export async function runSearchCommand(query: string, opts?: { url?: string; token?: string }): Promise<number> {
  try {
    const { client } = getActiveClient(opts);
    const q = query.trim().toLowerCase();
    const [mcpRes, plugins, skills] = await Promise.all([
      client.listMcpCatalog().catch(() => ({ servers: [] })),
      client.listPlugins(q || undefined).catch(() => []),
      client.listSkills(q || undefined).catch(() => []),
    ]);

    const mcps = (mcpRes.servers ?? []).filter(
      (s) =>
        !q ||
        `${s.name} ${s.title} ${s.description} ${s.category || ''} ${(s.tags || []).join(' ')}`
          .toLowerCase()
          .includes(q)
    );

    if (mcps.length > 0) {
      console.log(color.bold(color.green(`\nMCP Servers (${mcps.length})`)));
      for (const m of mcps) {
        console.log(
          `  ${color.bold(m.name)}  ${visibilityBadge(m.isPublic)}  ${color.dim(m.transport || 'http')}  ${color.dim(
            (m.description || '').slice(0, 72)
          )}`
        );
      }
    }
    if (plugins.length > 0) {
      console.log(color.bold(color.magenta(`\nPlugin Bundles (${plugins.length})`)));
      for (const pl of plugins) {
        console.log(
          `  ${color.bold(pl.name)} v${pl.version}  ${signedBadge(pl.signed)}  ${visibilityBadge(pl.isPublic)}  ${color.dim(
            (pl.description || '').slice(0, 72)
          )}`
        );
      }
    }
    if (skills.length > 0) {
      console.log(color.bold(color.cyan(`\nSkills (${skills.length})`)));
      for (const sk of skills) {
        console.log(
          `  ${color.bold(sk.name)} v${sk.version}  ${signedBadge(sk.signed)}  ${visibilityBadge(sk.isPublic)}  ${color.dim(
            (sk.description || '').slice(0, 72)
          )}`
        );
      }
    }
    if (mcps.length === 0 && plugins.length === 0 && skills.length === 0) {
      console.log(color.dim(`No items matched "${query}".`));
    }
    return 0;
  } catch (err) {
    p.log.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

export async function runStatusCommand(scopeArg?: InstallScope): Promise<number> {
  const ctx = defaultAgentContext();
  const store = new CliConfigStore();
  const conn = store.resolveActiveConnection();

  p.intro(color.bgCyan(color.black(' AgentGear Status ')));
  p.log.info(
    conn.url
      ? `Active Hub: ${color.cyan(conn.url)} ${color.dim(`(mode: ${conn.accessMode})`)}`
      : color.yellow('No active hub configured')
  );

  const detected = detectAgents(ctx);
  const foundLabels = detected.filter((d) => d.detected).map((d) => d.adapter.label);
  p.log.info(`Detected Agents: ${foundLabels.length > 0 ? foundLabels.join(', ') : color.dim('none')}`);

  const scopes: InstallScope[] = scopeArg ? [scopeArg] : ['global', 'project'];
  let foundAny = false;
  for (const sc of scopes) {
    const lock = loadLockfile(sc, { cwd: ctx.cwd });
    if (!lock) continue;
    foundAny = true;
    const mcpCount = Object.keys(lock.mcpServers).length;
    const pluginCount = Object.keys(lock.plugins).length;
    const skillCount = Object.keys(lock.skills).length;
    const lines: string[] = [
      `Hub: ${lock.hubUrl}`,
      ...formatWrappedField('Agents', lock.agents),
      ...formatWrappedField(`MCP Servers (${mcpCount})`, Object.keys(lock.mcpServers)),
      ...formatWrappedField(
        `Plugins (${pluginCount})`,
        Object.values(lock.plugins).map((pl) => formatVersioned(pl.name, pl.version))
      ),
      ...formatWrappedField(
        `Skills (${skillCount})`,
        Object.values(lock.skills).map((sk) => formatVersioned(sk.name, sk.version))
      ),
    ];
    p.note(lines.join('\n'), `Managed (${sc})`);
  }

  if (!foundAny) {
    p.log.warn('No AgentGear installations tracked yet. Run `agentgear setup` to get started.');
  }
  p.outro('');
  return 0;
}

export async function runInstallCommand(args: {
  mcps: string[];
  plugins: string[];
  skills: string[];
  agents: AgentId[];
  scope: InstallScope;
  tag?: string;
  url?: string;
  token?: string;
}): Promise<number> {
  const ctx = defaultAgentContext();
  try {
    const { client } = getActiveClient({ url: args.url, token: args.token });
    const targetAgents: AgentId[] =
      args.agents.length > 0
        ? args.agents
        : detectAgents(ctx)
            .filter((d) => d.detected)
            .map((d) => d.adapter.id);

    if (targetAgents.length === 0) {
      p.log.error('No coding agents detected or specified. Pass --agent claude-code,cursor,...');
      return 1;
    }

    const [mcpRes, allPlugins, allSkills] = await Promise.all([
      client.listMcpCatalog().catch(() => ({ servers: [] })),
      client.listPlugins().catch(() => []),
      client.listSkills(undefined, args.tag).catch(() => []),
    ]);

    const mcpSpecs: McpServerSpec[] = [];
    for (const ref of args.mcps) {
      if (ref === 'agentgear' || ref === 'hub') {
        mcpSpecs.push(buildHubMcpSpec(client.baseUrl));
        continue;
      }
      const match = (mcpRes.servers ?? []).find(
        (s) => s.name === ref || mcpShortKey(s.name) === mcpShortKey(ref)
      );
      if (!match || !match.remoteUrl) {
        p.log.warn(`MCP server "${ref}" not found in catalog (or requires authentication).`);
        continue;
      }
      const authCfg = resolveMcpAuthConfig(match);
      const { headers, missingEnvVars } = buildAuthHeadersFromEnv(authCfg);
      if (missingEnvVars.length > 0) {
        p.log.warn(
          `MCP "${match.name}" (${authCfg.type}) recommends env var${missingEnvVars.length > 1 ? 's' : ''} ${missingEnvVars.join(', ')} (not set; configure headers manually or run \`agentgear setup\`).`
        );
      }
      mcpSpecs.push(toMcpServerSpec(match, headers));
    }

    const pluginSet = new Set(args.plugins);
    const selectedPlugins = allPlugins.filter((pl) => pluginSet.has(pl.name));

    const skillSet = new Set(args.skills);
    const selectedSkills = args.tag
      ? allSkills.filter((sk) => !sk.deprecated)
      : allSkills.filter((sk) => skillSet.has(sk.name));

    if (mcpSpecs.length === 0 && selectedPlugins.length === 0 && selectedSkills.length === 0) {
      p.log.warn('No matching MCP servers, plugins, or skills found to install.');
      return 1;
    }

    const result = await executeDeploy({
      client,
      agents: targetAgents,
      scope: args.scope,
      mcpServers: mcpSpecs,
      plugins: selectedPlugins,
      skills: selectedSkills,
      ctx,
    });

    printFileChanges(result.changes, result.restartHints, ctx);
    p.log.success(
      `Installed ${result.installedMcps.length} MCPs, ${result.installedPlugins.length} plugins, ${result.installedSkills.length} skills.`
    );
    return 0;
  } catch (err) {
    p.log.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

export async function runUpdateCommand(scope: InstallScope = 'global'): Promise<number> {
  const ctx = defaultAgentContext();
  const lock = loadLockfile(scope, { cwd: ctx.cwd });
  if (!lock) {
    p.log.warn(`No ${scope} AgentGear lockfile found. Run \`agentgear setup\` first.`);
    return 1;
  }

  try {
    const { client } = getActiveClient({ url: lock.hubUrl });
    const spin = p.spinner();
    spin.start('Checking hub for newer versions...');
    const [allPlugins, allSkills] = await Promise.all([
      client.listPlugins().catch(() => []),
      client.listSkills().catch(() => []),
    ]);

    const pluginsToUpdate = allPlugins.filter(
      (pl) => lock.plugins[pl.name] && lock.plugins[pl.name].digest !== pl.digest
    );
    const skillsToUpdate = allSkills.filter(
      (sk) => lock.skills[sk.name] && !lock.skills[sk.name].sourcePlugin && lock.skills[sk.name].digest !== sk.digest
    );

    if (pluginsToUpdate.length === 0 && skillsToUpdate.length === 0) {
      spin.stop('Everything is already up to date.');
      return 0;
    }

    spin.message(
      `Updating ${pluginsToUpdate.length} plugin(s) and ${skillsToUpdate.length} skill(s)...`
    );
    const res = await executeDeploy({
      client,
      agents: lock.agents,
      scope,
      mcpServers: [],
      plugins: pluginsToUpdate,
      skills: skillsToUpdate,
      ctx,
    });
    spin.stop('Update complete.');
    printFileChanges(res.changes, res.restartHints, ctx);
    return 0;
  } catch (err) {
    p.log.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

export async function runRemoveCommand(opts: {
  scope: InstallScope;
  mcps?: string[];
  plugins?: string[];
  skills?: string[];
}): Promise<number> {
  const ctx = defaultAgentContext();
  const lock = loadLockfile(opts.scope, { cwd: ctx.cwd });
  if (!lock) {
    p.log.warn(`No ${opts.scope} AgentGear lockfile found.`);
    return 1;
  }

  let mcpKeys = opts.mcps ?? [];
  let pluginNames = opts.plugins ?? [];
  let skillNames = opts.skills ?? [];

  if (mcpKeys.length === 0 && pluginNames.length === 0 && skillNames.length === 0) {
    const items = [
      ...Object.keys(lock.mcpServers).map((k) => ({
        value: `mcp:${k}`,
        label: `MCP: ${k}`,
        hint: lock.mcpServers[k].url,
      })),
      ...Object.keys(lock.plugins).map((k) => ({
        value: `plugin:${k}`,
        label: `Plugin: ${formatVersioned(k, lock.plugins[k].version)}`,
        hint: `${lock.plugins[k].skills.length} skills`,
      })),
      ...Object.keys(lock.skills).map((k) => {
        const paths = lock.skills[k].paths;
        const pathSummary =
          paths.length <= 1
            ? paths.map((pth) => formatDisplayPath(pth, ctx)).join('')
            : `${formatDisplayPath(paths[0], ctx)} +${paths.length - 1} more`;
        return {
          value: `skill:${k}`,
          label: `Skill: ${formatVersioned(k, lock.skills[k].version)}`,
          hint: pathSummary,
        };
      }),
    ];

    if (items.length === 0) {
      p.log.info('No managed items to remove.');
      return 0;
    }

    const picked = await searchableMultiSelect({
      message: `Select ${opts.scope} items to remove`,
      options: items,
      showVisibilityTabs: false,
    });
    if (isPromptCancelled(picked) || picked.length === 0) {
      p.cancel('Remove cancelled.');
      return 0;
    }

    mcpKeys = picked.filter((v) => v.startsWith('mcp:')).map((v) => v.slice(4));
    pluginNames = picked.filter((v) => v.startsWith('plugin:')).map((v) => v.slice(7));
    skillNames = picked.filter((v) => v.startsWith('skill:')).map((v) => v.slice(6));
  }

  const res = executeRemove({
    scope: opts.scope,
    mcpKeys,
    pluginNames,
    skillNames,
    ctx,
  });
  printFileChanges(res.changes, [], ctx);
  p.log.success(`Removed ${res.changes.length} managed target${res.changes.length === 1 ? '' : 's'}.`);
  return 0;
}
