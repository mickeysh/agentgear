/**
 * Deterministic POSIX USTAR tar + gzip packer and strict APS §8.3 safe extractor.
 *
 * Security invariants enforced (APS §8.3 & §12):
 * - All regular files MUST live under `payload/` with normalized `/` separators.
 * - Rejects absolute paths, `.` / `..`, empty components, backslashes, NUL bytes, drive prefixes.
 * - Rejects symlinks, hardlinks, FIFOs, character/block devices, and unknown entry types.
 * - Rejects duplicate paths, case-folded collisions, and file/directory conflicts.
 * - Strips setuid/setgid/sticky bits; preserves only POSIX executable bit boolean.
 * - Enforces strict decompression bomb / expanded byte & file count limits.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

export interface TarRegularFile {
  /** Normalized archive path starting with `payload/` */
  path: string;
  content: Buffer;
  executable: boolean;
}

export interface ArchiveLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxFiles: 256,
  maxFileBytes: 5 * 1024 * 1024, // 5 MiB per file
  maxTotalBytes: 25 * 1024 * 1024, // 25 MiB expanded
};

const BLOCK_SIZE = 512;

/** Validate an archive path per APS §8.3. */
export function validateArchivePath(rawPath: string, allowRootDir = false): string {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('Archive path must be a non-empty string');
  }
  if (rawPath.includes('\0')) {
    throw new Error(`Archive path contains NUL byte: ${rawPath}`);
  }
  if (rawPath.includes('\\')) {
    throw new Error(`Archive path must use "/" separators: ${rawPath}`);
  }
  if (/^[a-zA-Z]:/.test(rawPath) || rawPath.startsWith('/')) {
    throw new Error(`Archive path must be relative: ${rawPath}`);
  }
  const trimmed = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  if (allowRootDir && trimmed === 'payload') {
    return 'payload';
  }
  if (!trimmed.startsWith('payload/')) {
    throw new Error(`Archive path must start with "payload/": ${rawPath}`);
  }
  const parts = trimmed.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`Unsafe archive path component in: ${rawPath}`);
    }
  }
  return trimmed;
}

/** Normalize a skill-relative path (e.g. "SKILL.md" or "references/a.md") into "payload/...". */
export function toPayloadPath(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  const prefixed = cleaned.startsWith('payload/') ? cleaned : `payload/${cleaned}`;
  return validateArchivePath(prefixed, false);
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0');
  buf.write(str, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function splitUstarPath(path: string): { name: string; prefix: string } {
  const bytes = Buffer.byteLength(path, 'utf8');
  if (bytes <= 100) {
    return { name: path, prefix: '' };
  }
  // Find a `/` split point where prefix <= 155 bytes and name <= 100 bytes
  let idx = path.indexOf('/');
  while (idx > 0) {
    const prefix = path.slice(0, idx);
    const name = path.slice(idx + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return { name, prefix };
    }
    idx = path.indexOf('/', idx + 1);
  }
  throw new Error(`Archive path exceeds POSIX USTAR length limit (255 bytes): ${path}`);
}

function buildUstarHeader(entryPath: string, size: number, typeFlag: '0' | '5', mode: number): Buffer {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  const { name, prefix } = splitUstarPath(entryPath);
  header.write(name, 0, 100, 'utf8');
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0); // deterministic mtime = 0
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeFlag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefix) {
    header.write(prefix, 345, 155, 'utf8');
  }
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    sum += header[i];
  }
  const chk = sum.toString(8).padStart(6, '0');
  header.write(chk, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/** Pack regular files deterministically into a gzip-compressed POSIX USTAR archive. */
export function packPayloadTarGz(files: readonly TarRegularFile[], limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Buffer {
  if (files.length > limits.maxFiles) {
    throw new Error(`File count (${files.length}) exceeds limit (${limits.maxFiles})`);
  }

  const seenLower = new Set<string>();
  const dirSet = new Set<string>(['payload']);
  let totalBytes = 0;

  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const f of sorted) {
    const validated = validateArchivePath(f.path, false);
    const lower = validated.toLowerCase();
    if (seenLower.has(lower)) {
      throw new Error(`Duplicate or case-colliding archive path: ${validated}`);
    }
    seenLower.add(lower);

    if (f.content.length > limits.maxFileBytes) {
      throw new Error(`File ${validated} (${f.content.length} bytes) exceeds max file size (${limits.maxFileBytes})`);
    }
    totalBytes += f.content.length;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Error(`Total payload size exceeds limit (${limits.maxTotalBytes} bytes)`);
    }

    const parts = validated.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirSet.add(parts.slice(0, i).join('/'));
    }
  }

  // Ensure no file path collides with a directory path
  for (const f of sorted) {
    if (dirSet.has(f.path)) {
      throw new Error(`File/directory path conflict: ${f.path}`);
    }
  }

  const chunks: Buffer[] = [];
  const sortedDirs = [...dirSet].sort();
  for (const dir of sortedDirs) {
    chunks.push(buildUstarHeader(`${dir}/`, 0, '5', 0o755));
  }

  for (const f of sorted) {
    const mode = f.executable ? 0o755 : 0o644;
    chunks.push(buildUstarHeader(f.path, f.content.length, '0', mode));
    chunks.push(f.content);
    const remainder = f.content.length % BLOCK_SIZE;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(BLOCK_SIZE - remainder, 0));
    }
  }

  // Two 512-byte zero blocks mark EOF
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0));

  const tarBuffer = Buffer.concat(chunks);
  // Deterministic gzip (level 6, OS byte zeroed in header for reproducibility)
  const gz = gzipSync(tarBuffer, { level: 6 });
  if (gz.length >= 10) {
    gz[4] = 0;
    gz[5] = 0;
    gz[6] = 0;
    gz[7] = 0;
    gz[9] = 3; // Unix OS
  }
  return gz;
}

function readCString(buf: Buffer, offset: number, length: number): string {
  let end = offset;
  const max = offset + length;
  while (end < max && buf[end] !== 0) end++;
  return buf.subarray(offset, end).toString('utf8');
}

function readOctal(buf: Buffer, offset: number, length: number): number {
  const raw = readCString(buf, offset, length).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) {
    throw new Error(`Invalid octal field in tar header: "${raw}"`);
  }
  return Number.parseInt(raw, 8);
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
  for (let i = 0; i < BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

function verifyHeaderChecksum(buf: Buffer, offset: number): void {
  const declared = readOctal(buf, offset + 148, 8);
  let unsignedSum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    const byte = i >= 148 && i < 156 ? 0x20 : buf[offset + i];
    unsignedSum += byte;
  }
  if (unsignedSum !== declared) {
    throw new Error(`Tar header checksum mismatch (declared=${declared}, computed=${unsignedSum})`);
  }
}

/**
 * Safely unpack a gzip-compressed tar payload into memory, enforcing all APS §8.3 rules.
 */
export function unpackPayloadTarGz(gzBytes: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): TarRegularFile[] {
  let tarBuf: Buffer;
  try {
    // Cap expanded tar size (data + headers overhead)
    const maxExpandedTar = limits.maxTotalBytes + limits.maxFiles * 4096 + 65536;
    tarBuf = gunzipSync(gzBytes, { maxOutputLength: maxExpandedTar });
  } catch (err) {
    throw new Error(`Failed to decompress payload gzip (corrupt or exceeds resource limits): ${(err as Error).message}`);
  }

  if (tarBuf.length % BLOCK_SIZE !== 0) {
    throw new Error(`Invalid tar stream length (${tarBuf.length} is not a multiple of 512)`);
  }

  const files: TarRegularFile[] = [];
  const seenFilesLower = new Set<string>();
  const seenDirsLower = new Set<string>();
  let totalBytes = 0;
  let offset = 0;
  let paxPathOverride: string | null = null;

  while (offset + BLOCK_SIZE <= tarBuf.length) {
    if (isZeroBlock(tarBuf, offset)) {
      break;
    }

    verifyHeaderChecksum(tarBuf, offset);

    const name = readCString(tarBuf, offset, 100);
    const mode = readOctal(tarBuf, offset + 100, 8);
    const size = readOctal(tarBuf, offset + 124, 12);
    const typeFlag = String.fromCharCode(tarBuf[offset + 156] || 0x30);
    const prefix = readCString(tarBuf, offset + 345, 155);

    const dataStart = offset + BLOCK_SIZE;
    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    if (dataStart + paddedSize > tarBuf.length) {
      throw new Error('Truncated tar archive entry');
    }

    // Handle PAX extended header (`x`) strictly for long `path` only
    if (typeFlag === 'x') {
      const paxRaw = tarBuf.subarray(dataStart, dataStart + size).toString('utf8');
      for (const line of paxRaw.split('\n')) {
        const sp = line.indexOf(' ');
        if (sp <= 0) continue;
        const kv = line.slice(sp + 1);
        if (kv.startsWith('path=')) {
          paxPathOverride = kv.slice('path='.length);
        }
      }
      offset = dataStart + paddedSize;
      continue;
    }

    if (typeFlag === 'g') {
      offset = dataStart + paddedSize;
      continue;
    }

    const rawPath = paxPathOverride ?? (prefix ? `${prefix}/${name}` : name);
    paxPathOverride = null;

    // Reject symlinks ('2'), hardlinks ('1'), char/block devices ('3','4'), FIFOs ('6'), etc.
    if (typeFlag === '5') {
      const dirPath = validateArchivePath(rawPath, true);
      const lower = dirPath.toLowerCase();
      if (seenFilesLower.has(lower)) {
        throw new Error(`Directory collides with existing file: ${dirPath}`);
      }
      seenDirsLower.add(lower);
      offset = dataStart + paddedSize;
      continue;
    }

    if (typeFlag !== '0' && typeFlag !== '\0') {
      throw new Error(`Disallowed tar entry type "${typeFlag}" for path "${rawPath}" (APS §8.3 forbids links/devices/FIFOs)`);
    }

    const filePath = validateArchivePath(rawPath, false);
    const lower = filePath.toLowerCase();
    if (seenFilesLower.has(lower)) {
      throw new Error(`Duplicate or case-colliding file in archive: ${filePath}`);
    }
    if (seenDirsLower.has(lower)) {
      throw new Error(`File collides with existing directory: ${filePath}`);
    }
    seenFilesLower.add(lower);

    if (files.length + 1 > limits.maxFiles) {
      throw new Error(`Archive file count exceeds limit (${limits.maxFiles})`);
    }
    if (size > limits.maxFileBytes) {
      throw new Error(`Archive file "${filePath}" (${size} bytes) exceeds limit (${limits.maxFileBytes})`);
    }
    totalBytes += size;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Error(`Archive total expanded size exceeds limit (${limits.maxTotalBytes})`);
    }

    // Check setuid/setgid bits are NOT honored; only POSIX executable bits (0o111)
    const executable = (mode & 0o111) !== 0;
    const content = Buffer.from(tarBuf.subarray(dataStart, dataStart + size));
    files.push({ path: filePath, content, executable });

    offset = dataStart + paddedSize;
  }

  return files;
}
