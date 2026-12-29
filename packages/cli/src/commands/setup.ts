/**
 * Interactive SpannerCG-style setup wizard (`agentgear` / `agentgear setup`).
 */
import * as p from '@clack/prompts';
import { basename } from 'node:path';
import color from 'picocolors';
import { defaultAgentContext, detectAgents } from '../agents/registry.js';
import type { AgentId, InstallScope, McpServerSpec } from '../agents/types.js';
import { extractPluginSkillNames, type CatalogPlugin, type CatalogSkill, type McpCatalogServer } from '../api/hub-client.js';
import { executeDeploy } from '../installer/deploy.js';
import { loadLockfile } from '../installer/lockfile.js';
import {
  buildHubMcpSpec,
  collectPluginCoveredSkills,
  findRecommendedMcpServers,
  resolveMcpAuthConfig,
  toMcpServerSpec,
} from '../installer/resolver.js';
import { formatVersioned, formatWrappedField, printFileChanges, signedBadge, visibilityBadge } from '../ui/format.js';
import {
  isPromptCancelled,
  searchableMultiSelect,
  type SearchableOption,
} from '../ui/searchable-multiselect.js';
import { interactiveConnectHub } from './login.js';

export interface SetupArgs {
  url?: string;
  token?: string;
  publicOnly?: boolean;
  sso?: boolean;
}

const HUB_MCP_SENTINEL = '__agentgear_hub_mcp__';

export async function runSetupCommand(args: SetupArgs = {}): Promise<number> {
  const ctx = defaultAgentContext();
  p.intro(color.bgCyan(color.black(' AgentGear CLI v0.3.3 ')));

  // 1. Connect to Hub (public or authenticated)
  const connected = await interactiveConnectHub({
    hubUrl: args.url,
    token: args.token,
    publicOnly: args.publicOnly,
    sso: args.sso,
  });
  if (!connected) {
    p.cancel('Setup cancelled.');
    return 1;
  }

  // 2. Detect installed coding agents (start unchecked so users never accidentally modify unintended agents)
  const detected = detectAgents(ctx);
  const agentOptions: SearchableOption<AgentId>[] = detected.map(({ adapter, detected: isFound }) => ({
    value: adapter.id,
    label: adapter.label,
    badge: isFound ? color.green('(detected)') : color.dim('(not detected)'),
    hint: adapter.globalOnly ? 'global only' : 'global or project',
    searchText: `${adapter.id} ${adapter.label} ${isFound ? 'detected' : ''}`,
  }));

  const selectedAgentsRaw = await searchableMultiSelect<AgentId>({
    message: 'Which coding agents should AgentGear configure?',
    options: agentOptions,
    initialValues: [],
    required: true,
    showVisibilityTabs: false,
  });
  if (isPromptCancelled(selectedAgentsRaw)) {
    p.cancel('Setup cancelled.');
    return 1;
  }
  let selectedAgents = [...selectedAgentsRaw];

  // 2b. Offer to also configure all other detected agents/IDEs on this workstation
  const otherDetected = detected.filter(
    (d) => d.detected && !selectedAgents.includes(d.adapter.id)
  );
  if (otherDetected.length > 0) {
    const otherNames = otherDetected.map((d) => d.adapter.label).join(', ');
    const configureAllOthers = await p.confirm({
      message: `Also configure all ${otherDetected.length} other detected agent${otherDetected.length === 1 ? '' : 's'}/IDEs? ${color.dim(`(${otherNames})`)}`,
      active: 'Yes, update all detected',
      inactive: `No, only ${selectedAgents.map((id) => detected.find((d) => d.adapter.id === id)?.adapter.label || id).join(', ')}`,
      initialValue: false,
    });
    if (p.isCancel(configureAllOthers)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    if (configureAllOthers) {
      selectedAgents = [...selectedAgents, ...otherDetected.map((d) => d.adapter.id)];
    }
  }

  // 3. Scope selection (only if at least one selected agent supports project scope)
  const anyProjectCapable = selectedAgents.some(
    (id) => !detected.find((d) => d.adapter.id === id)?.adapter.globalOnly
  );
  let scope: InstallScope = 'global';
  if (anyProjectCapable) {
    const scopeRaw = await p.select({
      message: 'Apply agent configs to all your projects, or just this one?',
      options: [
        { value: 'global' as const, label: 'All projects (global)' },
        { value: 'project' as const, label: `Current project only (./${basename(ctx.cwd)})` },
      ],
      initialValue: 'global' as const,
    });
    if (p.isCancel(scopeRaw)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    scope = scopeRaw as InstallScope;
  }

  // 4. Fetch catalog from Hub in parallel
  const fetchSpin = p.spinner();
  fetchSpin.start('Fetching catalog from AgentGear Hub...');
  let mcpServers: McpCatalogServer[] = [];
  let plugins: CatalogPlugin[] = [];
  let skills: CatalogSkill[] = [];
  try {
    const [mcpRes, pluginRes, skillRes] = await Promise.all([
      connected.client.listMcpCatalog().catch(() => ({ servers: [] })),
      connected.client.listPlugins().catch(() => []),
      connected.client.listSkills().catch(() => []),
    ]);
    mcpServers = mcpRes.servers ?? [];
    plugins = pluginRes;
    skills = skillRes.filter((s) => !s.deprecated);
    fetchSpin.stop(
      `Catalog loaded: ${color.green(`${mcpServers.length} MCPs`)}, ${color.magenta(
        `${plugins.length} plugins`
      )}, ${color.cyan(`${skills.length} skills`)}`
    );
  } catch (err) {
    fetchSpin.stop('Failed to load catalog');
    p.log.error(err instanceof Error ? err.message : String(err));
    return 1;
  }

  const existingLock = loadLockfile(scope, { cwd: ctx.cwd });

  // 5. Choose which artifact categories to deploy
  type Category = 'mcp' | 'plugins' | 'skills';
  const pubMcpCount = mcpServers.filter((m) => m.isPublic).length;
  const intMcpCount = mcpServers.length - pubMcpCount;
  const pubSkillCount = skills.filter((s) => s.isPublic).length;
  const intSkillCount = skills.length - pubSkillCount;

  const categoriesRaw = await p.multiselect({
    message: 'What would you like to deploy?',
    options: [
      {
        value: 'mcp' as Category,
        label: 'MCP Servers',
        hint: `${mcpServers.length + 1} available (Hub MCP + ${pubMcpCount} 🌐 Public, ${intMcpCount} 🔒 Internal)`,
      },
      ...(plugins.length > 0
        ? [
            {
              value: 'plugins' as Category,
              label: 'Plugin Bundles',
              hint: `${plugins.length} available`,
            },
          ]
        : []),
      ...(skills.length > 0
        ? [
            {
              value: 'skills' as Category,
              label: 'Individual Skills',
              hint: `${skills.length} available (${pubSkillCount} 🌐 Public, ${intSkillCount} 🔒 Internal)`,
            },
          ]
        : []),
    ],
    initialValues: (['mcp', ...(plugins.length > 0 ? ['plugins'] : []), ...(skills.length > 0 ? ['skills'] : [])] as Category[]),
    required: true,
  });
  if (p.isCancel(categoriesRaw)) {
    p.cancel('Setup cancelled.');
    return 1;
  }
  const categories = new Set(categoriesRaw as Category[]);

  // 6. Searchable multi-select for MCP Servers
  const chosenMcpNames = new Set<string>();
  let includeHubMcp = false;
  if (categories.has('mcp')) {
    const mcpOptions: SearchableOption<string>[] = [
      {
        value: HUB_MCP_SENTINEL,
        label: 'agentgear (Hub MCP)',
        badge: `${color.cyan('http')}  ${visibilityBadge(true)}`,
        hint: 'Live skill, plugin, MCP & agent search from this hub',
        searchText: 'agentgear hub mcp search_skills load_skill list_plugins list_mcp_servers',
        visibility: 'public',
      },
      ...mcpServers
        .filter((s) => Boolean(s.remoteUrl))
        .map((s): SearchableOption<string> => {
          const short = s.name.split('/').pop() || s.name;
          const installed = existingLock?.mcpServers[short] ? color.dim(' (installed)') : '';
          const linked =
            s.linkedSkills?.length > 0 ? ` · ${s.linkedSkills.length} skill${s.linkedSkills.length === 1 ? '' : 's'}` : '';
          return {
            value: s.name,
            label: `${s.title || short}${installed}`,
            badge: `${color.dim(s.transport || 'http')}  ${visibilityBadge(s.isPublic)}`,
            hint: `${(s.description || s.name).slice(0, 60)}${linked}`,
            searchText: `${s.name} ${s.title} ${s.category || ''} ${(s.tags || []).join(' ')} ${(s.linkedSkills || []).join(' ')}`,
            visibility: s.isPublic ? 'public' : 'internal',
          };
        }),
    ];

    const pickedMcps = await searchableMultiSelect({
      message: 'Select MCP servers to configure',
      options: mcpOptions,
      initialValues: [HUB_MCP_SENTINEL],
      showVisibilityTabs: true,
    });
    if (isPromptCancelled(pickedMcps)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    for (const id of pickedMcps) {
      if (id === HUB_MCP_SENTINEL) includeHubMcp = true;
      else chosenMcpNames.add(id);
    }
  }

  // 7. Searchable multi-select for Plugin Bundles
  let chosenPlugins: CatalogPlugin[] = [];
  if (categories.has('plugins') && plugins.length > 0) {
    const pluginOptions: SearchableOption<string>[] = plugins.map((pl) => {
      const skillNames = extractPluginSkillNames(pl);
      const installed = existingLock?.plugins[pl.name]
        ? color.dim(` (installed v${existingLock.plugins[pl.name].version})`)
        : '';
      const mcpCount = pl.mcpServers?.length || 0;
      const summary = `${skillNames.length} skill${skillNames.length === 1 ? '' : 's'}${
        mcpCount > 0 ? ` + ${mcpCount} MCP${mcpCount === 1 ? '' : 's'}` : ''
      }`;
      return {
        value: pl.name,
        label: `${pl.name} v${pl.version}${installed}`,
        badge: `${signedBadge(pl.signed)}  ${visibilityBadge(pl.isPublic)}`,
        hint: `${summary} · ${(pl.description || '').slice(0, 50)}`,
        searchText: `${pl.name} ${pl.description} ${(pl.tags || []).join(' ')} ${skillNames.join(' ')}`,
        visibility: pl.isPublic ? 'public' : 'internal',
      };
    });

    const pickedPluginNames = await searchableMultiSelect({
      message: 'Select plugin bundles to install',
      options: pluginOptions,
      showVisibilityTabs: true,
    });
    if (isPromptCancelled(pickedPluginNames)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    const pickedSet = new Set(pickedPluginNames);
    chosenPlugins = plugins.filter((pl) => pickedSet.has(pl.name));
  }

  // 8. Searchable multi-select for Individual Skills (with plugin deduplication!)
  let chosenSkills: CatalogSkill[] = [];
  if (categories.has('skills') && skills.length > 0) {
    const coveredByPlugin = collectPluginCoveredSkills(chosenPlugins);
    const skillOptions: SearchableOption<string>[] = skills.map((sk) => {
      const pluginOwner = coveredByPlugin.get(sk.name);
      const installed = existingLock?.skills[sk.name]
        ? existingLock.skills[sk.name].version !== sk.version
          ? color.yellow(` (update ${existingLock.skills[sk.name].version} → ${sk.version})`)
          : color.dim(` (installed v${sk.version})`)
        : '';
      return {
        value: sk.name,
        label: `${sk.name} v${sk.version}${installed}`,
        badge: `${signedBadge(sk.signed)}  ${visibilityBadge(sk.isPublic)}`,
        hint: (sk.description || '').slice(0, 60),
        searchText: `${sk.name} ${sk.description} ${(sk.tags || []).join(' ')} ${(sk.mcpServers || []).join(' ')}`,
        visibility: sk.isPublic ? 'public' : 'internal',
        disabled: Boolean(pluginOwner),
        disabledReason: pluginOwner ? `included in plugin: ${pluginOwner}` : undefined,
      };
    });

    const pickedSkillNames = await searchableMultiSelect({
      message: 'Select individual skills to install',
      options: skillOptions,
      showVisibilityTabs: true,
    });
    if (isPromptCancelled(pickedSkillNames)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    const pickedSet = new Set(pickedSkillNames);
    chosenSkills = skills.filter((sk) => pickedSet.has(sk.name));
  }

  // 9. Dependency check for recommended MCP servers
  const recommendedMcps = findRecommendedMcpServers({
    selectedPlugins: chosenPlugins,
    selectedSkills: chosenSkills,
    selectedMcpNames: chosenMcpNames,
    allMcpServers: mcpServers,
  });
  if (recommendedMcps.length > 0) {
    const names = recommendedMcps.map((m) => m.title || m.name).join(', ');
    const addRec = await p.confirm({
      message: `Selected skills/plugins recommend MCP server${recommendedMcps.length === 1 ? '' : 's'}: ${color.cyan(names)}. Configure automatically?`,
      initialValue: true,
    });
    if (p.isCancel(addRec)) {
      p.cancel('Setup cancelled.');
      return 1;
    }
    if (addRec) {
      for (const m of recommendedMcps) chosenMcpNames.add(m.name);
    }
  }

  // Assemble final McpServerSpec list (with auth-type-aware prompting per catalog metadata)
  const finalMcpSpecs: McpServerSpec[] = [];
  if (includeHubMcp) {
    finalMcpSpecs.push(buildHubMcpSpec(connected.client.baseUrl));
  }
  const byName = new Map(mcpServers.map((s) => [s.name, s]));
  const cachedHostTokens = new Map<string, string>();
  for (const name of chosenMcpNames) {
    const found = byName.get(name);
    if (!found?.remoteUrl) continue;
    const authCfg = resolveMcpAuthConfig(found);
    if (authCfg.type === 'oauth2') {
      p.log.info(
        `${color.cyan(found.title || found.name)}: uses OAuth 2.1 / OIDC — your IDE will prompt to sign in on first use.${
          authCfg.instructions ? ` ${color.dim(authCfg.instructions)}` : ''
        }`
      );
      finalMcpSpecs.push(toMcpServerSpec(found));
      continue;
    }

    let extraHeaders: Record<string, string> | undefined;
    if (authCfg.type === 'bearer' || authCfg.type === 'oauth2-or-bearer' || authCfg.type === 'api-key') {
      const isBearer = authCfg.type === 'bearer' || authCfg.type === 'oauth2-or-bearer';
      const headerName = authCfg.headerName?.trim() || (isBearer ? 'Authorization' : 'X-API-Key');
      const prefix = authCfg.headerPrefix !== undefined ? authCfg.headerPrefix : isBearer ? 'Bearer ' : '';
      const envVal = authCfg.envVar ? process.env[authCfg.envVar]?.trim() : undefined;
      let hostKey = '';
      try {
        hostKey = `${new URL(found.remoteUrl).host}:${headerName}`;
      } catch {
        hostKey = `${found.name}:${headerName}`;
      }
      const reusedToken = cachedHostTokens.get(hostKey);
      if (authCfg.instructions) {
        p.log.info(`${color.cyan(found.title || found.name)}: ${authCfg.instructions}`);
      }
      const modeOptions: Array<{ value: string; label: string; hint?: string }> = [
        ...(authCfg.type === 'oauth2-or-bearer'
          ? [{ value: 'oauth2', label: 'OAuth 2.1 / OIDC (interactive browser sign-in in IDE)' }]
          : []),
        ...(reusedToken
          ? [{ value: 'reuse', label: `Reuse PAT/token already entered for ${hostKey.split(':')[0]}` }]
          : []),
        ...(envVal && authCfg.envVar
          ? [{ value: 'env-value', label: `Use $${authCfg.envVar} from current environment`, hint: 'detected' }]
          : []),
        { value: 'paste', label: `Enter ${authCfg.type === 'api-key' ? 'API key' : 'PAT / bearer token'} now` },
        ...(authCfg.envVar
          ? [{ value: 'env-ref', label: `Reference \${${authCfg.envVar}} placeholder in config` }]
          : []),
        ...(authCfg.type !== 'oauth2-or-bearer'
          ? [{ value: 'skip', label: 'Skip (configure credentials later)' }]
          : []),
      ];
      const mode = await p.select({
        message: `Configure ${authCfg.type} auth for ${color.cyan(found.title || found.name)} (${headerName})`,
        options: modeOptions,
      });
      if (p.isCancel(mode)) {
        p.cancel('Setup cancelled.');
        return 1;
      }
      if (mode === 'reuse' && reusedToken) {
        extraHeaders = { [headerName]: `${prefix}${reusedToken}` };
      } else if (mode === 'env-value' && envVal) {
        extraHeaders = { [headerName]: `${prefix}${envVal}` };
      } else if (mode === 'env-ref' && authCfg.envVar) {
        extraHeaders = { [headerName]: `${prefix}\${${authCfg.envVar}}` };
      } else if (mode === 'paste') {
        const secret = await p.password({
          message: `Paste ${authCfg.type === 'api-key' ? 'API key' : 'PAT / bearer token'} for ${found.title || found.name}`,
        });
        if (p.isCancel(secret)) {
          p.cancel('Setup cancelled.');
          return 1;
        }
        const trimmed = String(secret).trim();
        if (trimmed) {
          cachedHostTokens.set(hostKey, trimmed);
          extraHeaders = { [headerName]: `${prefix}${trimmed}` };
        }
      }
    } else if (authCfg.type === 'custom-headers' && authCfg.headers && authCfg.headers.length > 0) {
      if (authCfg.instructions) {
        p.log.info(`${color.cyan(found.title || found.name)}: ${authCfg.instructions}`);
      }
      const collected: Record<string, string> = {};
      for (const h of authCfg.headers) {
        const envVal = h.envVar ? process.env[h.envVar]?.trim() : undefined;
        if (envVal) {
          collected[h.name] = envVal;
          continue;
        }
        const ans =
          h.secret === false
            ? await p.text({
                message: `Header ${h.name} for ${found.title || found.name}${h.description ? ` (${h.description})` : ''}`,
                placeholder: h.envVar ? `\${${h.envVar}}` : 'leave blank to skip',
              })
            : await p.password({
                message: `Header ${h.name} for ${found.title || found.name}${h.description ? ` (${h.description})` : ''}`,
              });
        if (p.isCancel(ans)) {
          p.cancel('Setup cancelled.');
          return 1;
        }
        if (String(ans).trim()) collected[h.name] = String(ans).trim();
      }
      if (Object.keys(collected).length > 0) extraHeaders = collected;
    }

    finalMcpSpecs.push(toMcpServerSpec(found, extraHeaders));
  }

  if (finalMcpSpecs.length === 0 && chosenPlugins.length === 0 && chosenSkills.length === 0) {
    p.outro('Nothing selected — no changes made.');
    return 0;
  }

  // 10. Pre-apply confirmation summary so users always see exact target agents & items before any files are written
  const selectedAgentLabels = selectedAgents.map(
    (id) => detected.find((d) => d.adapter.id === id)?.adapter.label || id
  );
  const planLines = [
    ...formatWrappedField(`Agents (${selectedAgentLabels.length})`, selectedAgentLabels),
    `Scope: ${scope}`,
    ...formatWrappedField(
      `MCP Servers (${finalMcpSpecs.length})`,
      finalMcpSpecs.map((m) => m.key)
    ),
    ...formatWrappedField(
      `Plugins (${chosenPlugins.length})`,
      chosenPlugins.map((pl) => formatVersioned(pl.name, pl.version))
    ),
    ...formatWrappedField(
      `Skills (${chosenSkills.length})`,
      chosenSkills.map((sk) => formatVersioned(sk.name, sk.version))
    ),
  ];
  p.note(planLines.join('\n'), 'Deployment plan');

  const confirmApply = await p.confirm({
    message: 'Apply these changes?',
    initialValue: true,
  });
  if (p.isCancel(confirmApply) || !confirmApply) {
    p.cancel('Setup cancelled — no files were modified.');
    return 0;
  }

  // 11. Execute deployment
  const deploySpin = p.spinner();
  deploySpin.start('Applying configuration & installing verified packages...');
  try {
    const result = await executeDeploy({
      client: connected.client,
      agents: selectedAgents,
      scope,
      mcpServers: finalMcpSpecs,
      plugins: chosenPlugins,
      skills: chosenSkills,
      ctx,
      onProgress(msg) {
        deploySpin.message(msg);
      },
    });
    deploySpin.stop(
      `Deployed ${color.green(`${result.installedMcps.length} MCPs`)}, ${color.magenta(
        `${result.installedPlugins.length} plugins`
      )}, ${color.cyan(`${result.installedSkills.length} skills`)}`
    );

    printFileChanges(result.changes, result.restartHints, ctx);

    p.note(
      [
        `• Run ${color.cyan('agentgear status')} to inspect installed items & drift`,
        `• Run ${color.cyan('agentgear update')} to pull newer signed versions`,
        `• Run ${color.cyan('agentgear remove')} to cleanly uninstall managed items`,
      ].join('\n'),
      'Next steps'
    );
    p.outro('Done');
    return 0;
  } catch (err) {
    deploySpin.stop('Deployment failed');
    p.log.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
