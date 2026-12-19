import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentAddressedSkillStore, OciRegistryClient } from '@agentgear/core';
import { loadConfig } from './config.js';
import { AuthResolver } from './auth/auth.js';
import { SqliteStorageProvider } from './storage/sqlite.js';
import { AgentGearHubService } from './hub/service.js';
import { createRequestHandler } from './api/app.js';

const cfg = loadConfig();
const storage = new SqliteStorageProvider(cfg.sqlitePath);
const oci = new OciRegistryClient({
  insecureHttp: cfg.ociInsecureHttp,
  allowedRegistries: cfg.allowedRegistries,
  auth:
    cfg.ociUsername && cfg.ociPassword !== undefined
      ? { username: cfg.ociUsername, password: cfg.ociPassword }
      : undefined,
});
const store = new ContentAddressedSkillStore(cfg.storeDir);
const hub = new AgentGearHubService(cfg, storage, oci, store);
const auth = new AuthResolver(cfg, storage);

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDistDir = resolve(__dirname, '../../../web/dist');

const handler = createRequestHandler({ hub, auth, webDistDir });
const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(cfg.port, cfg.host, () => {
  console.log(
    `[agentgear] listening on http://${cfg.host}:${cfg.port} (oci=${cfg.ociRegistry}/${cfg.ociRepoPrefix}, auth=${cfg.authMode})`
  );
});

const shutdown = () => {
  server.close(() => {
    storage.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
