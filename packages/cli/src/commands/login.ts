/**
 * `agentgear login`, `agentgear logout`, `agentgear whoami`, and shared hub connection flow.
 */
import * as p from '@clack/prompts';
import color from 'picocolors';
import { AgentGearHubClient, HubApiError, type CallerInfo, type HubInfo } from '../api/hub-client.js';
import { runBrowserSsoLogin } from '../auth/sso.js';
import { CliConfigStore, normalizeHubUrl } from '../auth/store.js';

export interface ConnectedHub {
  client: AgentGearHubClient;
  info: HubInfo;
  caller: CallerInfo | null;
  accessMode: 'public' | 'sso' | 'token';
}

export async function interactiveConnectHub(opts?: {
  store?: CliConfigStore;
  hubUrl?: string;
  token?: string;
  publicOnly?: boolean;
  sso?: boolean;
}): Promise<ConnectedHub | null> {
  const store = opts?.store ?? new CliConfigStore();
  const active = store.resolveActiveConnection({ url: opts?.hubUrl, token: opts?.token });

  let hubUrl = opts?.hubUrl || active.url || '';
  if (!hubUrl) {
    const entered = await p.text({
      message: 'AgentGear Hub URL',
      placeholder: 'https://agentgear.example.com',
      validate(val) {
        if (!val || !val.trim()) return 'Please enter a Hub URL';
        try {
          new URL(normalizeHubUrl(val));
          return undefined;
        } catch {
          return 'Enter a valid URL (e.g. https://agentgear.example.com)';
        }
      },
    });
    if (p.isCancel(entered)) return null;
    hubUrl = normalizeHubUrl(String(entered));
  } else {
    hubUrl = normalizeHubUrl(hubUrl);
  }

  const spin = p.spinner();
  spin.start(`Connecting to ${hubUrl}...`);
  const probeClient = new AgentGearHubClient({ baseUrl: hubUrl, token: active.token, actAs: active.actAs });
  let info: HubInfo;
  try {
    info = await probeClient.getInfo();
  } catch (err) {
    spin.stop('Connection failed');
    p.log.error(`Could not reach ${hubUrl}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }

  // Check if existing token is already valid
  let existingCaller: CallerInfo | null = null;
  if (active.token && !opts?.publicOnly && !opts?.sso) {
    try {
      const me = await probeClient.getMe();
      existingCaller = me.caller;
    } catch {
      existingCaller = null;
    }
  }
  spin.stop(
    `Connected to ${color.cyan(hubUrl)} ${color.dim(`(auth=${info.authMode}, publicCatalog=${info.publicCatalog})`)}`
  );

  // If explicit token was provided and works, save and return immediately
  if (opts?.token && existingCaller) {
    store.setHubProfile({
      url: hubUrl,
      accessMode: 'token',
      marketplaceName: info.marketplaceName,
      credential: {
        token: opts.token,
        username: existingCaller.username,
        role: existingCaller.role,
        authMode: 'token',
        savedAt: new Date().toISOString(),
      },
    });
    p.log.success(`Authenticated as ${color.bold(existingCaller.username)} (${existingCaller.role})`);
    return { client: probeClient, info, caller: existingCaller, accessMode: 'token' };
  }

  // If explicit public-only requested
  if (opts?.publicOnly) {
    if (!info.publicCatalog) {
      p.log.error('This hub has publicCatalog=false; authentication is required.');
      return null;
    }
    const pubClient = new AgentGearHubClient({ baseUrl: hubUrl });
    store.setHubProfile({ url: hubUrl, accessMode: 'public', marketplaceName: info.marketplaceName });
    return { client: pubClient, info, caller: null, accessMode: 'public' };
  }

  // If we already have a valid saved session and user wasn't explicitly re-logging in
  if (existingCaller && !opts?.sso) {
    p.log.success(
      `Using saved session for ${color.bold(existingCaller.username)} ${color.dim(`(role: ${existingCaller.role})`)}`
    );
    return {
      client: probeClient,
      info,
      caller: existingCaller,
      accessMode: active.accessMode === 'token' ? 'token' : 'sso',
    };
  }

  // Choose access mode interactively
  type ModeChoice = 'public' | 'sso' | 'token';
  let chosenMode: ModeChoice;
  if (opts?.sso) {
    chosenMode = 'sso';
  } else {
    const modeOptions: Array<{ value: ModeChoice; label: string; hint?: string }> = [];
    if (info.publicCatalog) {
      modeOptions.push({
        value: 'public',
        label: 'Public catalog only',
        hint: 'no sign-in · 🌐 Public items only',
      });
    }
    if (info.oidcLoginEnabled || info.authMode === 'dev') {
      modeOptions.push({
        value: 'sso',
        label: 'Sign in via browser SSO',
        hint: 'unlocks 🔒 Internal skills, plugins & MCPs',
      });
    }
    modeOptions.push({
      value: 'token',
      label: 'Sign in with API / Service Token',
      hint: 'paste a token from Settings → Service Tokens',
    });

    const picked = await p.select({
      message: 'Access mode',
      options: modeOptions,
      initialValue: info.oidcLoginEnabled ? 'sso' : info.publicCatalog ? 'public' : 'token',
    });
    if (p.isCancel(picked)) return null;
    chosenMode = picked as ModeChoice;
  }

  if (chosenMode === 'public') {
    const pubClient = new AgentGearHubClient({ baseUrl: hubUrl });
    store.setHubProfile({ url: hubUrl, accessMode: 'public', marketplaceName: info.marketplaceName });
    return { client: pubClient, info, caller: null, accessMode: 'public' };
  }

  if (chosenMode === 'sso') {
    const ssoSpin = p.spinner();
    ssoSpin.start('Opening browser for SSO login...');
    try {
      const result = await runBrowserSsoLogin({
        hubUrl,
        onAuthUrl(url) {
          ssoSpin.message(`Waiting for browser sign-in... (${color.dim(url)})`);
        },
      });
      const authedClient = new AgentGearHubClient({ baseUrl: hubUrl, token: result.token });
      const { caller } = await authedClient.getMe();
      store.setHubProfile({
        url: hubUrl,
        accessMode: 'sso',
        marketplaceName: info.marketplaceName,
        credential: {
          token: result.token,
          username: caller.username,
          role: caller.role,
          authMode: 'sso',
          savedAt: new Date().toISOString(),
        },
      });
      ssoSpin.stop(
        `Signed in as ${color.bold(caller.username)} ${color.dim(`(role: ${caller.role})`)}`
      );
      return { client: authedClient, info, caller, accessMode: 'sso' };
    } catch (err) {
      ssoSpin.stop('SSO login failed');
      p.log.error(err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  // Token login
  const tokenVal = await p.password({
    message: 'Enter AgentGear API / Service Token',
    validate(val) {
      if (!val || !val.trim()) return 'Token cannot be empty';
      return undefined;
    },
  });
  if (p.isCancel(tokenVal)) return null;
  const tok = String(tokenVal).trim();
  const tokClient = new AgentGearHubClient({ baseUrl: hubUrl, token: tok, actAs: active.actAs });
  const verifySpin = p.spinner();
  verifySpin.start('Verifying token...');
  try {
    const { caller } = await tokClient.getMe();
    store.setHubProfile({
      url: hubUrl,
      accessMode: 'token',
      marketplaceName: info.marketplaceName,
      credential: {
        token: tok,
        username: caller.username,
        role: caller.role,
        authMode: 'token',
        savedAt: new Date().toISOString(),
      },
    });
    verifySpin.stop(`Signed in as ${color.bold(caller.username)} ${color.dim(`(role: ${caller.role})`)}`);
    return { client: tokClient, info, caller, accessMode: 'token' };
  } catch (err) {
    verifySpin.stop('Token verification failed');
    const msg = err instanceof HubApiError ? `${err.status}: ${err.message}` : String(err);
    p.log.error(msg);
    return null;
  }
}

export async function runLoginCommand(args: {
  url?: string;
  token?: string;
  publicOnly?: boolean;
  sso?: boolean;
}): Promise<number> {
  p.intro(color.bgCyan(color.black(' AgentGear Login ')));
  const connected = await interactiveConnectHub({
    hubUrl: args.url,
    token: args.token,
    publicOnly: args.publicOnly,
    sso: args.sso,
  });
  if (!connected) {
    p.cancel('Login cancelled.');
    return 1;
  }
  p.outro(`Active hub set to ${color.cyan(connected.client.baseUrl)}`);
  return 0;
}

export async function runLogoutCommand(url?: string): Promise<number> {
  const store = new CliConfigStore();
  store.clearCredential(url);
  p.log.success('Cleared stored AgentGear credentials.');
  return 0;
}

export async function runWhoamiCommand(): Promise<number> {
  const store = new CliConfigStore();
  const conn = store.resolveActiveConnection();
  if (!conn.url) {
    p.log.warn('No active AgentGear hub configured. Run `agentgear setup` or `agentgear login <url>`.');
    return 1;
  }
  const client = new AgentGearHubClient({ baseUrl: conn.url, token: conn.token, actAs: conn.actAs });
  try {
    const info = await client.getInfo();
    p.log.info(`Hub: ${color.cyan(conn.url)} ${color.dim(`(v${info.version}, auth=${info.authMode})`)}`);
    if (!conn.token) {
      p.log.info(`Mode: ${color.green('Public (anonymous)')}`);
      return 0;
    }
    const { caller } = await client.getMe();
    p.log.success(
      `Signed in as ${color.bold(caller.username)} ${color.dim(`(role: ${caller.role}, mode: ${conn.accessMode})`)}`
    );
    return 0;
  } catch (err) {
    p.log.error(`Failed to reach hub: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}
