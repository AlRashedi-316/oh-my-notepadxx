import { Unzip, UnzipInflate } from 'fflate';
import {
  checkImportAbort, importLimits, importWorkspaceSources, validateWorkspacePath,
  type DirectoryWorkspace, type ImportOptions,
} from './directory-workspace';

export const MAX_REPOSITORY_ZIP_BYTES = 64 * 1024 * 1024;
export const MAX_ZIP_EXPANSION_RATIO = 200;
interface ZipEntry { name: string; path: string; size: number; compressed: number; crc: number; directory: boolean }

/** ZIP envelope validation is a trust boundary, not a replacement inflater. fflate decodes data. */
function inspectZip(bytes: Uint8Array, options: ImportOptions): Map<string, ZipEntry> {
  const limits = importLimits(options);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || bytes.length > MAX_REPOSITORY_ZIP_BYTES) throw new Error('ZIP size limit exceeded or invalid archive');
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) { end = i; break; }
  }
  if (end < 0) throw new Error('Missing ZIP central directory');
  const count = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  const length = view.getUint32(end + 12, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count || count === 65535 || start === 0xffffffff || length === 0xffffffff) throw new Error('Multidisk and ZIP64 archives are unsupported');
  if (count > limits.maxEntries || start + length !== end) throw new Error('ZIP directory limit or invalid bounds');
  const entries = new Map<string, ZipEntry>();
  const paths = new Set<string>();
  const ranges: Array<[number, number]> = [];
  let expanded = 0;
  let cursor = start;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('Invalid ZIP directory entry');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const offset = view.getUint32(cursor + 42, true);
    if (cursor + 46 + nameLength + extraLength + commentLength > end) throw new Error('Truncated ZIP entry');
    if (flags & ~0x080e || flags & 1 || (method !== 0 && method !== 8) || view.getUint16(cursor + 34, true)) throw new Error('Encrypted or unsupported ZIP compression/flags');
    const mode = view.getUint32(cursor + 38, true) >>> 16;
    if ((mode & 0o170000) === 0o120000 || ((mode & 0o170000) && ![0o100000, 0o40000].includes(mode & 0o170000))) throw new Error('ZIP symlinks/special files are unsupported');
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    if (!(flags & 0x800) && nameBytes.some(byte => byte > 127)) throw new Error('ZIP filenames must use UTF-8 or ASCII');
    const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    const directory = name.endsWith('/') || (mode & 0o170000) === 0o40000;
    const path = validateWorkspacePath(directory && name.endsWith('/') ? name.slice(0, -1) : name);
    if (path.split('/').length > limits.maxDepth || paths.has(path)) throw new Error(`Duplicate/deep ZIP path: ${path}`);
    paths.add(path);
    expanded += size;
    if (size > limits.maxFileBytes || expanded > limits.maxTotalBytes || (size > 1024 * 1024 && size > compressed * MAX_ZIP_EXPANSION_RATIO)) throw new Error('ZIP expansion limit exceeded');
    if (directory && size !== 0) throw new Error('ZIP directory contains data');
    if (offset + 30 > start || view.getUint32(offset, true) !== 0x04034b50) throw new Error('Invalid ZIP local header');
    const localNameLength = view.getUint16(offset + 26, true);
    const dataStart = offset + 30 + localNameLength + view.getUint16(offset + 28, true);
    if (dataStart + compressed > start || view.getUint16(offset + 6, true) !== flags || view.getUint16(offset + 8, true) !== method ||
        new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 30, offset + 30 + localNameLength)) !== name) throw new Error('ZIP local/central headers disagree');
    if (!(flags & 8) && (view.getUint32(offset + 18, true) !== compressed || view.getUint32(offset + 22, true) !== size || view.getUint32(offset + 14, true) !== crc)) throw new Error('ZIP local sizes/checksum disagree');
    ranges.push([offset, dataStart + compressed]);
    entries.set(name, { name, path, size, compressed, crc, directory });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end) throw new Error('Unexpected ZIP directory data');
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((range, index) => index > 0 && range[0] < ranges[index - 1][1])) throw new Error('Overlapping ZIP entries');
  for (const entry of entries.values()) {
    const parts = entry.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      if (entries.has(parent)) throw new Error(`ZIP file/directory collision: ${parent}`);
    }
  }
  return entries;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ -1) >>> 0;
}

/** Full ZIP, including dotfiles, not `git archive` (which omits Git metadata). */
export async function importRepositoryArchive(
  input: Blob | Uint8Array, name = 'Repository ZIP', options: ImportOptions = {},
): Promise<DirectoryWorkspace> {
  checkImportAbort(options.signal);
  if ((input instanceof Uint8Array ? input.length : input.size) > MAX_REPOSITORY_ZIP_BYTES) throw new Error('ZIP compressed size limit exceeded');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
  const entries = inspectZip(bytes, options);
  const decoded = new Map<string, Uint8Array>();
  const seen = new Set<string>();
  const streams: Array<{ terminate(): void }> = [];
  let actualTotal = 0;
  const unzip = new Unzip(file => {
    const entry = entries.get(file.name);
    if (!entry || seen.has(file.name)) throw new Error('Unexpected/duplicate ZIP local entry');
    seen.add(file.name);
    streams.push(file);
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, data, final) => {
      if (error) throw error;
      size += data.length;
      actualTotal += data.length;
      if (size > entry.size || actualTotal > importLimits(options).maxTotalBytes) throw new Error('ZIP expansion exceeds declared bounds');
      chunks.push(data);
      if (final) {
        if (size !== entry.size) throw new Error('ZIP expanded size mismatch');
        const output = new Uint8Array(size);
        let position = 0;
        for (const chunk of chunks) { output.set(chunk, position); position += chunk.length; }
        if (crc32(output) !== entry.crc) throw new Error('ZIP CRC mismatch');
        decoded.set(file.name, output);
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  try {
    // Small chunks bound inflater allocation even if a hostile header understates its size.
    for (let offset = 0; offset < bytes.length; offset += 1024) {
      checkImportAbort(options.signal);
      unzip.push(bytes.subarray(offset, offset + 1024), offset + 1024 >= bytes.length);
      if (offset % 65536 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    if (seen.size !== entries.size || decoded.size !== entries.size) throw new Error('Incomplete ZIP payload');
  } finally { streams.forEach(stream => stream.terminate()); }
  // Accept the common ZIP layout `repo/.git/...`, while retaining all relative paths.
  const roots = new Set([...entries.values()].map(entry => entry.path.split('/')[0]));
  const root = roots.size === 1 ? [...roots][0] : undefined;
  const strip = root && root !== '.git' && [...entries.values()].every(entry => entry.path.startsWith(`${root}/`) || (entry.directory && entry.path === root)) ? `${root}/` : '';
  const directories: string[] = [];
  const sources = [];
  for (const entry of entries.values()) {
    if (strip && entry.path === root) continue;
    const path = strip ? entry.path.slice(strip.length) : entry.path;
    if (entry.directory) directories.push(path);
    else sources.push({ path, size: entry.size, read: async () => decoded.get(entry.name)! });
  }
  return importWorkspaceSources(strip ? root! : name, 'zip', sources, directories, options);
}
