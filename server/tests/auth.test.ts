/**
 * AuthResolver unit tests using injected fetchImpl for OIDC discovery & JWKS verification,
 * plus service tokens, X-Act-As group forwarding, and DB token hashes.
 */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import test from 'node:test';
import { AuthResolver, isValidLoopbackCallbackUri } from '../src/auth/auth.js';
import { loadConfig } from '../src/config.js';
import { SqliteStorageProvider } from '../src/storage/sqlite.js';

function makeReq(headers: Record<string, string>): IncomingMessage {
  return { headers } as unknown as IncomingMessage;
}

function makeSignedJwt(
  payload: Record<string, unknown>,
  privateKeyPem: string,
  kid = 'test-key-1'
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = cryptoSign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKeyPem).toString('base64url');
  return `${header}.${body}.${sig}`;
}

test('AuthResolver: OIDC JWT verification via injected fetchImpl, service tokens, and X-Act-As RBAC', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key-1', alg: 'RS256' };
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const issuer = 'https://idp.example.test/realms/demo';
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return new Response(
        JSON.stringify({
          authorization_endpoint: `${issuer}/auth`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/certs`,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === `${issuer}/certs`) {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('not found', { status: 404 });
  };

  const storage = new SqliteStorageProvider(':memory:');
  await storage.init();

  const cfg = loadConfig({
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: issuer,
    OIDC_AUDIENCE: 'agentgear',
    ADMIN_GROUPS: 'admins',
    OPERATOR_GROUPS: 'operators',
    SERVICE_TOKENS: 'env-svc-token-secret',
  });

  const auth = new AuthResolver(cfg, storage, { fetchImpl });

  try {
    // 1. Valid OIDC JWT (operator group)
    const now = Math.floor(Date.now() / 1000);
    const validJwt = makeSignedJwt(
      { iss: issuer, aud: 'agentgear', exp: now + 300, preferred_username: 'bob', groups: ['operators'] },
      privatePem
    );
    const bob = await auth.resolve(makeReq({ authorization: `Bearer ${validJwt}` }));
    assert.equal(bob?.username, 'bob');
    assert.equal(bob?.role, 'operator');
    assert.equal(bob?.canPublish, true);
    assert.equal(bob?.isAdmin, false);

    // 2. Expired JWT rejected
    const expiredJwt = makeSignedJwt(
      { iss: issuer, aud: 'agentgear', exp: now - 10, preferred_username: 'bob', groups: ['admins'] },
      privatePem
    );
    assert.equal(await auth.resolve(makeReq({ authorization: `Bearer ${expiredJwt}` })), null);

    // 3. Wrong audience rejected
    const wrongAudJwt = makeSignedJwt(
      { iss: issuer, aud: 'other-app', exp: now + 300, preferred_username: 'bob', groups: ['admins'] },
      privatePem
    );
    assert.equal(await auth.resolve(makeReq({ authorization: `Bearer ${wrongAudJwt}` })), null);

    // 4. Service token + X-Act-As + X-Act-As-Groups
    const actedViewer = await auth.resolve(
      makeReq({
        authorization: 'Bearer env-svc-token-secret',
        'x-act-as': 'carol',
        'x-act-as-groups': 'readers',
      })
    );
    assert.equal(actedViewer?.username, 'carol');
    assert.equal(actedViewer?.role, 'viewer');
    assert.equal(actedViewer?.canPublish, false);

    const actedAdmin = await auth.resolve(
      makeReq({
        authorization: 'Bearer env-svc-token-secret',
        'x-act-as': 'alice',
        'x-act-as-groups': 'admins',
      })
    );
    assert.equal(actedAdmin?.role, 'admin');
    assert.equal(actedAdmin?.isAdmin, true);

    // 5. DB-stored SHA-256 service token
    const dbPlaintext = 'ag_svc_test_token_value';
    await storage.createServiceToken({
      id: 'tok_test',
      name: 'ci-runner',
      tokenHash: createHash('sha256').update(dbPlaintext, 'utf8').digest('hex'),
      role: 'operator',
      createdBy: 'alice',
    });
    const svcCaller = await auth.resolve(makeReq({ authorization: `Bearer ${dbPlaintext}` }));
    assert.equal(svcCaller?.username, 'svc:ci-runner');
    assert.equal(svcCaller?.role, 'operator');
    assert.equal(svcCaller?.canPublish, true);

    // 6. CLI loopback callback validation & signed CLI token (`ag_cli_...`)
    assert.equal(isValidLoopbackCallbackUri('http://127.0.0.1:41234/callback'), true);
    assert.equal(isValidLoopbackCallbackUri('http://localhost:8765/callback'), true);
    assert.equal(isValidLoopbackCallbackUri('https://evil.example.com/callback'), false);
    assert.equal(isValidLoopbackCallbackUri('http://127.0.0.1:80/callback'), false);
    assert.equal(isValidLoopbackCallbackUri('http://127.0.0.1:41234/other'), false);

    const cliTok = auth.mintCliToken('dana', ['operators'], 300);
    assert.equal(cliTok.startsWith('ag_cli_'), true);
    const cliCaller = await auth.resolve(makeReq({ authorization: `Bearer ${cliTok}` }));
    assert.equal(cliCaller?.username, 'dana');
    assert.equal(cliCaller?.role, 'operator');
    assert.equal(cliCaller?.canPublish, true);

    const expiredCliTok = auth.mintCliToken('dana', ['admins'], -10);
    assert.equal(await auth.resolve(makeReq({ authorization: `Bearer ${expiredCliTok}` })), null);
  } finally {
    await storage.close();
  }
});
