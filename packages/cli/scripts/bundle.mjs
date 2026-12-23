/**
 * Bundles @agentgear/cli into a single standalone zero-dependency ESM file (dist/agentgear.mjs)
 * so users can download and run `agentgear` directly from any AgentGear Hub without npm.
 */
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliRoot = resolve(__dirname, '..');
const entry = resolve(cliRoot, 'src/bin.ts');
const outfile = resolve(cliRoot, 'dist/agentgear.mjs');

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minify: false,
  banner: {
    js: [
      "import { createRequire as __agCreateRequire } from 'node:module';",
      'const require = __agCreateRequire(import.meta.url);',
    ].join('\n'),
  },
});

// Ensure clean single shebang at line 1 and executable permissions
const raw = readFileSync(outfile, 'utf8');
const cleaned = '#!/usr/bin/env node\n' + raw.replace(/^#!.*\n/gm, '');
writeFileSync(outfile, cleaned, { mode: 0o755 });
chmodSync(outfile, 0o755);
console.log(`Bundled standalone CLI -> ${outfile} (${(Buffer.byteLength(cleaned) / 1024).toFixed(1)} KB)`);
