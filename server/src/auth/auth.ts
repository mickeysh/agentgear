/**
 * Generic OIDC (JWKS RS256/ES256 + Browser Authorization Code PKCE + HttpOnly session cookie)
 * + Service Token (`X-Act-As`) + Dev Mode authentication & RBAC.
 */
import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
  type JsonWebKey,
} from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentGearConfig } from '../config.js';
import type { CallerRole, HubRuntimeSettings, StorageProvider } from '../storage/types.js';

export interface CallerIdentity {
  username: string;
  groups: string[];
  role: CallerRole;
  isAdmin: boolean;
  canPublish: boolean;
  authType: 'oidc' | 'service' | 'dev';
}

/**
 * Returns true if the caller is permitted to view/download/use a resource.
 * - `isPublic === true` => open to everyone (including viewers and anonymous callers).
 * - `isPublic !== true` (default) => restricted to admins and operators (`caller.canPublish`).
 */
export function canAccessVisibility(
  caller: CallerIdentity | null | undefined,
  isPublic?: boolean
): boolean {
  if (isPublic) return true;
  if (!caller) return false;
  return caller.canPublish;
}

interface JwksKey extends JsonWebKey {
  kid?: string;
  kty: string;
  alg?: string;
}

interface OidcDiscoveryDoc {
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

const SESSION_COOKIE = 'ag_session';
const OIDC_TX_COOKIE = 'ag_oidc_tx';
const SESSION_TTL_SEC = 12 * 3600;
const CLI_TOKEN_PREFIX = 'ag_cli_';
const CLI_TOKEN_TTL_SEC = 24 * 3600;

export function isValidLoopbackCallbackUri(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return false;
    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') return false;
    if (parsed.username || parsed.password || parsed.hash) return false;
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return false;
    if (parsed.pathname !== '/callback') return false;
    return true;
  } catch {
    return false;
  }
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export class AuthResolver {
  private discoveryCache: { doc: OidcDiscoveryDoc; expiresAt: number } | null = null;
  private jwksCache: { keys: JwksKey[]; expiresAt: number } | null = null;
  private readonly sessionKey: Buffer;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly cfg: AgentGearConfig,
    private readonly storage?: StorageProvider,
    opts: { fetchImpl?: typeof fetch } = {}
  ) {
    const seed = cfg.sessionSecret || cfg.serviceTokens[0] || randomBytes(32).toString('hex');
    this.sessionKey = createHash('sha256').update(`agentgear-session:${seed}`).digest();
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private signPayload(obj: unknown): string {
    const data = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.sessionKey).update(data).digest('base64url');
    return `${data}.${sig}`;
  }

  private verifySignedPayload<T>(token: string): T | null {
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const data = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = createHmac('sha256', this.sessionKey).update(data).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  private isSecure(): boolean {
    return this.cfg.publicUrl.startsWith('https://');
  }

  private cookieAttrs(maxAgeSec: number): string {
    return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${this.isSecure() ? '; Secure' : ''}`;
  }

  private isServiceToken(token: string): boolean {
    const tBuf = Buffer.from(token, 'utf8');
    for (const candidate of this.cfg.serviceTokens) {
      const cBuf = Buffer.from(candidate, 'utf8');
      if (tBuf.length === cBuf.length && timingSafeEqual(tBuf, cBuf)) {
        return true;
      }
    }
    return false;
  }

  private async findDbServiceToken(token: string) {
    if (!this.storage) return null;
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    const found = await this.storage.findServiceTokenByHash(hash);
    if (found) await this.storage.touchServiceToken(found.id);
    return found;
  }

  async resolveRole(username: string, groups: readonly string[]): Promise<CallerRole> {
    const saved = (await this.storage?.getSetting<Partial<HubRuntimeSettings>>('runtime')) || {};
    const userOverrides = saved.userRoleOverrides || {};
    const uLower = username.toLowerCase();
    if (userOverrides[uLower]) return userOverrides[uLower];

    const adminGroups = saved.adminGroups ?? this.cfg.adminGroups;
    const operatorGroups = saved.operatorGroups ?? this.cfg.operatorGroups;
    const lower = new Set(groups.map((g) => g.toLowerCase()));
    if (adminGroups.some((g) => lower.has(g))) return 'admin';
    if (operatorGroups.some((g) => lower.has(g))) return 'operator';
    return 'viewer';
  }

  private async buildIdentity(username: string, groups: string[], authType: CallerIdentity['authType'], explicitRole?: CallerRole): Promise<CallerIdentity> {
    const role = explicitRole ?? (await this.resolveRole(username, groups));
    return {
      username,
      groups,
      role,
      isAdmin: role === 'admin',
      canPublish: role === 'admin' || role === 'operator',
      authType,
    };
  }

  private async getDiscovery(): Promise<OidcDiscoveryDoc> {
    if (this.discoveryCache && this.discoveryCache.expiresAt > Date.now()) {
      return this.discoveryCache.doc;
    }
    if (!this.cfg.oidcIssuer) {
      throw new Error('OIDC_ISSUER is not configured');
    }
    const discoveryUrl = `${this.cfg.oidcIssuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
    const discRes = await this.fetchImpl(discoveryUrl, { signal: AbortSignal.timeout(10_000) });
    if (!discRes.ok) throw new Error(`OIDC discovery failed (${discRes.status})`);
    const doc = (await discRes.json()) as OidcDiscoveryDoc;
    if (!doc.jwks_uri || !doc.authorization_endpoint || !doc.token_endpoint) {
      throw new Error('OIDC discovery missing required endpoints');
    }
    this.discoveryCache = { doc, expiresAt: Date.now() + 10 * 60_000 };
    return doc;
  }

  private async fetchJwks(): Promise<JwksKey[]> {
    if (this.jwksCache && this.jwksCache.expiresAt > Date.now()) {
      return this.jwksCache.keys;
    }
    const disc = await this.getDiscovery();
    const jwksRes = await this.fetchImpl(disc.jwks_uri, { signal: AbortSignal.timeout(10_000) });
    if (!jwksRes.ok) throw new Error(`OIDC JWKS fetch failed (${jwksRes.status})`);
    const jwks = (await jwksRes.json()) as { keys?: JwksKey[] };
    const keys = jwks.keys || [];
    this.jwksCache = { keys, expiresAt: Date.now() + 10 * 60_000 };
    return keys;
  }

  async verifyOidcJwt(token: string, skipAudienceCheck = false): Promise<CallerIdentity | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      iss?: string;
      aud?: string | string[];
      exp?: number;
      preferred_username?: string;
      email?: string;
      sub?: string;
      groups?: string[];
      realm_access?: { roles?: string[] };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < nowSec) return null;
    if (this.cfg.oidcIssuer && payload.iss && payload.iss.replace(/\/+$/, '') !== this.cfg.oidcIssuer.replace(/\/+$/, '')) {
      return null;
    }
    if (!skipAudienceCheck && this.cfg.oidcAudience) {
      const auds = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
      if (!auds.includes(this.cfg.oidcAudience)) return null;
    }

    const keys = await this.fetchJwks();
    const jwk = (header.kid ? keys.find((k) => k.kid === header.kid) : keys[0]) ?? null;
    if (!jwk) return null;

    const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
    const alg = header.alg === 'ES256' ? 'sha256' : 'RSA-SHA256';
    const data = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const sig = Buffer.from(sigB64, 'base64url');
    const valid = cryptoVerify(alg, data, pubKey, sig);
    if (!valid) return null;

    const username = (payload.preferred_username || payload.email || payload.sub || 'unknown').toLowerCase();
    const groups = [
      ...(Array.isArray(payload.groups) ? payload.groups : []),
      ...(Array.isArray(payload.realm_access?.roles) ? payload.realm_access.roles : []),
    ];

    return this.buildIdentity(username, groups, 'oidc');
  }

  /** Mint an HMAC-signed CLI Bearer token (`ag_cli_...`). */
  mintCliToken(username: string, groups: string[], ttlSec = CLI_TOKEN_TTL_SEC): string {
    return `${CLI_TOKEN_PREFIX}${this.signPayload({
      kind: 'cli',
      username,
      groups,
      exp: Math.floor(Date.now() / 1000) + ttlSec,
    })}`;
  }

  /** Begin browser OIDC Authorization Code + PKCE (S256) login redirect (web or CLI loopback). */
  async startOidcLogin(res: ServerResponse, opts?: { cliRedirectUri?: string; cliState?: string }): Promise<void> {
    if (opts?.cliRedirectUri && !isValidLoopbackCallbackUri(opts.cliRedirectUri)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid CLI redirect_uri: must be http://127.0.0.1:<port>/callback or http://localhost:<port>/callback' }));
      return;
    }

    // In local dev mode, immediately mint a CLI token and redirect back to the CLI loopback server
    if (opts?.cliRedirectUri && this.cfg.authMode !== 'oidc') {
      const identity = await this.buildIdentity('dev-user', ['admin'], 'dev');
      const token = this.mintCliToken(identity.username, identity.groups);
      const target = new URL(opts.cliRedirectUri);
      target.searchParams.set('token', token);
      if (opts.cliState) target.searchParams.set('state', opts.cliState);
      target.searchParams.set('username', identity.username);
      target.searchParams.set('role', identity.role);
      res.writeHead(302, { Location: target.toString() });
      res.end();
      return;
    }

    if (!this.cfg.oidcIssuer || !this.cfg.oidcClientId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'OIDC browser login is not configured (set OIDC_ISSUER and OIDC_CLIENT_ID)' }));
      return;
    }
    const disc = await this.getDiscovery();
    const state = randomBytes(16).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = `${this.cfg.publicUrl}/api/v1/auth/callback`;

    const txCookie = this.signPayload({
      state,
      verifier,
      exp: Math.floor(Date.now() / 1000) + 600,
      ...(opts?.cliRedirectUri ? { cliRedirectUri: opts.cliRedirectUri, cliState: opts.cliState || '' } : {}),
    });
    const authUrl = new URL(disc.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', this.cfg.oidcClientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', 'openid profile email');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    res.setHeader('Set-Cookie', `${OIDC_TX_COOKIE}=${encodeURIComponent(txCookie)}; ${this.cookieAttrs(600)}`);
    res.writeHead(302, { Location: authUrl.toString() });
    res.end();
  }

  /** Complete browser OIDC PKCE callback, verify token via JWKS, and issue HttpOnly session cookie or CLI redirect. */
  async handleOidcCallback(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    const cookies = parseCookies(req);
    const tx = cookies[OIDC_TX_COOKIE]
      ? this.verifySignedPayload<{
          state: string;
          verifier: string;
          exp: number;
          cliRedirectUri?: string;
          cliState?: string;
        }>(cookies[OIDC_TX_COOKIE])
      : null;

    if (!code || !tx || tx.state !== state || tx.exp < Math.floor(Date.now() / 1000)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid or expired OIDC login state. Please try signing in again.');
      return;
    }

    const disc = await this.getDiscovery();
    const redirectUri = `${this.cfg.publicUrl}/api/v1/auth/callback`;
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.cfg.oidcClientId || '',
      code,
      redirect_uri: redirectUri,
      code_verifier: tx.verifier,
    });
    if (this.cfg.oidcClientSecret) {
      form.set('client_secret', this.cfg.oidcClientSecret);
    }

    const tokenRes = await this.fetchImpl(disc.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => '');
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`OIDC token exchange failed (${tokenRes.status}): ${txt.slice(0, 200)}`);
      return;
    }

    const tokens = (await tokenRes.json()) as { id_token?: string; access_token?: string };
    const jwt = tokens.id_token || tokens.access_token;
    const identity = jwt ? await this.verifyOidcJwt(jwt, true) : null;
    if (!identity) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('OIDC token verification failed.');
      return;
    }

    if (tx.cliRedirectUri && isValidLoopbackCallbackUri(tx.cliRedirectUri)) {
      const cliToken = this.mintCliToken(identity.username, identity.groups);
      const target = new URL(tx.cliRedirectUri);
      target.searchParams.set('token', cliToken);
      if (tx.cliState) target.searchParams.set('state', tx.cliState);
      target.searchParams.set('username', identity.username);
      target.searchParams.set('role', identity.role);
      res.setHeader('Set-Cookie', `${OIDC_TX_COOKIE}=; ${this.cookieAttrs(0)}`);
      res.writeHead(302, { Location: target.toString() });
      res.end();
      return;
    }

    const sessionVal = this.signPayload({
      username: identity.username,
      groups: identity.groups,
      canPublish: identity.canPublish,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
    });

    res.setHeader('Set-Cookie', [
      `${OIDC_TX_COOKIE}=; ${this.cookieAttrs(0)}`,
      `${SESSION_COOKIE}=${encodeURIComponent(sessionVal)}; ${this.cookieAttrs(SESSION_TTL_SEC)}`,
    ]);
    res.writeHead(302, { Location: '/' });
    res.end();
  }

  handleLogout(res: ServerResponse): void {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; ${this.cookieAttrs(0)}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  }

  async resolve(req: IncomingMessage): Promise<CallerIdentity | null> {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    // 1. Service token (env SERVICE_TOKENS or UI-created SQLite tokens) + X-Act-As
    if (bearer && this.isServiceToken(bearer)) {
      const rawActAs = String(req.headers['x-act-as'] || '').trim().toLowerCase();
      const actAs = rawActAs || 'service';
      const hasGroupsHeader = req.headers['x-act-as-groups'] !== undefined;
      const rawGroups = hasGroupsHeader
        ? String(req.headers['x-act-as-groups'])
        : rawActAs
          ? ''
          : 'admin';
      const groups = rawGroups
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return this.buildIdentity(actAs, groups, 'service');
    }
    if (bearer) {
      const dbTok = await this.findDbServiceToken(bearer);
      if (dbTok) {
        const actAs = String(req.headers['x-act-as'] || `svc:${dbTok.name}`).trim().toLowerCase();
        return this.buildIdentity(actAs, [dbTok.role], 'service', dbTok.role);
      }
    }

    // 1b. Signed CLI session token (`ag_cli_...`) issued by /api/v1/auth/cli/start
    if (bearer.startsWith(CLI_TOKEN_PREFIX)) {
      const rawToken = bearer.slice(CLI_TOKEN_PREFIX.length);
      const cliSess = this.verifySignedPayload<{
        kind?: string;
        username?: string;
        groups?: string[];
        exp?: number;
      }>(rawToken);
      if (
        cliSess &&
        cliSess.kind === 'cli' &&
        cliSess.username &&
        Array.isArray(cliSess.groups) &&
        typeof cliSess.exp === 'number' &&
        cliSess.exp > Math.floor(Date.now() / 1000)
      ) {
        return this.buildIdentity(
          cliSess.username,
          cliSess.groups,
          this.cfg.authMode === 'oidc' ? 'oidc' : 'dev'
        );
      }
      return null;
    }

    // 2. OIDC Bearer JWT or HttpOnly browser session cookie
    if (this.cfg.authMode === 'oidc') {
      if (bearer) {
        try {
          return await this.verifyOidcJwt(bearer);
        } catch {
          return null;
        }
      }
      const cookies = parseCookies(req);
      if (cookies[SESSION_COOKIE]) {
        const sess = this.verifySignedPayload<{
          username: string;
          groups: string[];
          canPublish: boolean;
          exp: number;
        }>(cookies[SESSION_COOKIE]);
        if (sess && sess.exp > Math.floor(Date.now() / 1000)) {
          return this.buildIdentity(sess.username, sess.groups, 'oidc');
        }
      }
      return null;
    }

    // 3. Local dev mode (default for local quickstart & unit tests)
    const devUser = String(req.headers['x-dev-user'] || 'dev-user').trim().toLowerCase();
    const devRole = String(req.headers['x-dev-role'] || 'admin').trim().toLowerCase();
    const groups = devRole.split(',').map((s) => s.trim()).filter(Boolean);
    return this.buildIdentity(devUser || 'dev-user', groups, 'dev');
  }
}
