/**
 * Zero-dependency safe ZIP reader & skill extractor for AgentGear marketplace archives.
 * Supports STORE (method 0) and DEFLATE (method 8), verifies SHA-256, and guards against path traversal.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  path: string;
  content: Buffer;
  executable: boolean;
}

export interface ExtractedArchive {
  /** Map of skillName -> list of files relative to that skill's root (e.g. "SKILL.md", "scripts/run.sh"). */
  skills: Map<string, Array<{ relPath: string; content: Buffer; executable: boolean }>>;
  /** Optional `.mcp.json` servers bundled inside the archive. */
  mcpServers: Record<string, { type?: string; url?: string; headers?: Record<string, string> }>;
  sha256: string;
}

function assertSafeRelPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error(`Unsafe archive path: "${raw}"`);
  }
  const parts = cleaned.split('/');
  if (parts.some((p) => p === '..' || p === '.')) {
    throw new Error(`Path traversal detected in archive entry: "${raw}"`);
  }
  return cleaned;
}

export function readZipEntries(zip: Buffer): ZipEntry[] {
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end of the buffer
  const minEocdOffset = Math.max(0, zip.length - 65_557);
  let eocdOffset = -1;
  for (let i = zip.length - 22; i >= minEocdOffset; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: missing End of Central Directory record');
  }

  const totalEntries = zip.readUInt16LE(eocdOffset + 10);
  const cdOffset = zip.readUInt32LE(eocdOffset + 16);

  const entries: ZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > zip.length || zip.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: malformed Central Directory header');
    }
    const method = zip.readUInt16LE(cursor + 10);
    const compSize = zip.readUInt32LE(cursor + 20);
    const nameLen = zip.readUInt16LE(cursor + 28);
    const extraLen = zip.readUInt16LE(cursor + 30);
    const commentLen = zip.readUInt16LE(cursor + 32);
    const extAttrs = zip.readUInt32LE(cursor + 38);
    const localHeaderOffset = zip.readUInt32LE(cursor + 42);
    const entryName = zip.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/')) continue;

    if (localHeaderOffset + 30 > zip.length || zip.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: bad local file header for "${entryName}"`);
    }
    const localNameLen = zip.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawData = zip.subarray(dataStart, dataStart + compSize);

    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(rawData);
    } else if (method === 8) {
      content = inflateRawSync(rawData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${entryName}"`);
    }

    const unixMode = (extAttrs >>> 16) & 0o777;
    const executable = Boolean(unixMode & 0o111);
    entries.push({
      path: assertSafeRelPath(entryName),
      content,
      executable,
    });
  }

  return entries;
}

export function parseMarketplaceArchive(zip: Buffer, expectedSha256?: string | null): ExtractedArchive {
  const sha256 = createHash('sha256').update(zip).digest('hex');
  if (expectedSha256 && expectedSha256.toLowerCase() !== sha256.toLowerCase()) {
    throw new Error(`Archive SHA-256 mismatch: expected ${expectedSha256}, got ${sha256}`);
  }

  const entries = readZipEntries(zip);
  const skills = new Map<string, Array<{ relPath: string; content: Buffer; executable: boolean }>>();
  let mcpServers: Record<string, { type?: string; url?: string; headers?: Record<string, string> }> = {};

  for (const entry of entries) {
    if (entry.path === '.mcp.json') {
      try {
        const parsed = JSON.parse(entry.content.toString('utf8')) as {
          mcpServers?: Record<string, { type?: string; url?: string; headers?: Record<string, string> }>;
        };
        if (parsed.mcpServers && typeof parsed.mcpServers === 'object') {
          mcpServers = parsed.mcpServers;
        }
      } catch {
        // ignore malformed optional .mcp.json
      }
      continue;
    }

    if (entry.path.startsWith('skills/')) {
      const rest = entry.path.slice('skills/'.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) continue;
      const skillName = rest.slice(0, slash);
      const relPath = rest.slice(slash + 1);
      if (!relPath) continue;
      const list = skills.get(skillName) ?? [];
      list.push({ relPath, content: entry.content, executable: entry.executable });
      skills.set(skillName, list);
    }
  }

  return { skills, mcpServers, sha256 };
}

export function installSkillFilesToDir(
  skillsRootDir: string,
  skillName: string,
  files: ReadonlyArray<{ relPath: string; content: Buffer; executable: boolean }>
): { targetDir: string; fileCount: number } {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(skillName)) {
    throw new Error(`Invalid skill name: "${skillName}"`);
  }
  const rootAbs = resolve(skillsRootDir);
  const targetDir = resolve(rootAbs, skillName);
  if (!targetDir.startsWith(rootAbs + sep)) {
    throw new Error(`Refusing to write outside skills directory: ${targetDir}`);
  }

  if (existsSync(targetDir)) {
    rmSync(targetDir, { recursive: true, force: true });
  }
  mkdirSync(targetDir, { recursive: true });

  for (const file of files) {
    const safeRel = assertSafeRelPath(normalize(file.relPath));
    const dest = resolve(targetDir, safeRel);
    if (!dest.startsWith(targetDir + sep)) {
      throw new Error(`Refusing to extract file outside skill directory: ${dest}`);
    }
    const parent = dirname(dest);
    if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
    writeFileSync(dest, file.content);
    if (file.executable) {
      try {
        chmodSync(dest, 0o755);
      } catch {
        // ignore chmod on Windows
      }
    }
  }

  return { targetDir, fileCount: files.length };
}
