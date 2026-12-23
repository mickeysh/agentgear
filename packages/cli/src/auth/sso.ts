/**
 * Browser OIDC SSO login via temporary 127.0.0.1 loopback callback server.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface SsoLoginResult {
  token: string;
  username?: string;
  role?: string;
}

function openBrowserUrl(url: string): boolean {
  try {
    const platform = process.platform;
    const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

const SUCCESS_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>AgentGear CLI — Signed In</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #10151c; color: #e6edf3; display: grid; place-items: center; min-height: 100vh; margin: 0; }
      .card { background: #171e28; border: 1px solid #2c394b; border-radius: 12px; padding: 28px 36px; max-width: 440px; text-align: center; }
      h1 { margin: 0 0 8px; font-size: 20px; color: #38bdf8; }
      p { margin: 0; color: #9fb0c3; font-size: 14px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Signed in to AgentGear CLI</h1>
      <p>Authentication succeeded. You can close this browser tab and return to your terminal.</p>
    </div>
  </body>
</html>`;

export async function runBrowserSsoLogin(opts: {
  hubUrl: string;
  timeoutMs?: number;
  openBrowser?: boolean;
  onAuthUrl?: (authUrl: string) => void;
}): Promise<SsoLoginResult> {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const expectedState = randomBytes(16).toString('base64url');

  return new Promise<SsoLoginResult>((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (err: Error | null, result?: SsoLoginResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      if (err) rejectPromise(err);
      else resolvePromise(result!);
    };

    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const returnedState = reqUrl.searchParams.get('state') || '';
      const token = reqUrl.searchParams.get('token') || '';
      const errorParam = reqUrl.searchParams.get('error') || '';
      const username = reqUrl.searchParams.get('username') || undefined;
      const role = reqUrl.searchParams.get('role') || undefined;

      if (errorParam) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Authentication failed: ${errorParam}`);
        finish(new Error(`SSO login failed: ${errorParam}`));
        return;
      }

      if (!token || returnedState !== expectedState) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid or mismatched login state. Please retry from your terminal.');
        finish(new Error('Invalid or mismatched SSO callback state'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(SUCCESS_HTML);
      finish(null, { token, username, role });
    });

    const timer = setTimeout(() => {
      finish(new Error('Timed out waiting for browser SSO login'));
    }, timeoutMs);

    server.on('error', (err) => finish(err));

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
      const startUrl = new URL(`${opts.hubUrl.replace(/\/+$/, '')}/api/v1/auth/cli/start`);
      startUrl.searchParams.set('redirect_uri', redirectUri);
      startUrl.searchParams.set('state', expectedState);
      const authUrl = startUrl.toString();

      opts.onAuthUrl?.(authUrl);
      if (opts.openBrowser !== false) {
        openBrowserUrl(authUrl);
      }
    });
  });
}
