import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { readFileOnce } from './security';

export type ArchiveLimits = { archiveBytes: number; entries: number; entryBytes: number; totalBytes: number; compressionRatio: number };
export const PROJECT_ARCHIVE_LIMITS: ArchiveLimits = { archiveBytes: 128 * 1024 * 1024, entries: 256, entryBytes: 100 * 1024 * 1024, totalBytes: 128 * 1024 * 1024, compressionRatio: 100 };
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;

export type CheckedEntry = { name: string; nameBytes: Buffer; flags: number; method: number; crc: number; compressed: number; uncompressed: number; localOffset: number; dataOffset: number; external: number; madeBy: number; isDirectory: boolean };

function fail(reason: string): never { throw new Error(`Arşiv güvenlik denetimi başarısız: ${reason}`); }
function ensureRange(buffer: Buffer, offset: number, length: number, boundary = buffer.length): void {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > boundary || offset + length > buffer.length) fail('kayıt sınırları geçersiz.');
}
function validName(nameBytes: Buffer): { name: string; canonical: string; isDirectory: boolean } {
  const name = nameBytes.toString('utf8');
  if (!Buffer.from(name, 'utf8').equals(nameBytes) || !name || name.includes('\\') || name.startsWith('/') || /^[a-z]:/i.test(name) || name.startsWith('//')) fail('arşiv yolu geçersiz.');
  const isDirectory = name.endsWith('/');
  const components = (isDirectory ? name.slice(0, -1) : name).split('/');
  if (components.some((component) => !component || component === '.' || component === '..' || component.includes(':'))) fail('arşiv yolu geçersiz.');
  return { name, isDirectory, canonical: components.join('/').normalize('NFC').toLocaleLowerCase('en-US') };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

export function readProjectArchiveEntry(buffer: Buffer, entry: CheckedEntry, maxOutputBytes = PROJECT_ARCHIVE_LIMITS.entryBytes): Buffer {
  if (entry.isDirectory || entry.uncompressed > maxOutputBytes) fail('arşiv girdisi boyut sınırını aşıyor.');
  const compressed = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressed);
  let data: Buffer;
  try {
    data = entry.method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: maxOutputBytes });
  } catch { return fail('arşiv girdisi güvenli biçimde açılamadı.'); }
  if (data.length !== entry.uncompressed || crc32(data) !== entry.crc) fail('arşiv girdisinin boyutu veya CRC doğrulaması başarısız.');
  return data;
}

function findEndRecord(buffer: Buffer): { offset: number; entries: number; centralOffset: number; centralSize: number } {
  if (buffer.length < 22) fail('ZIP son kaydı eksik.');
  const first = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= first; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== EOCD) continue;
    const commentSize = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentSize !== buffer.length) continue;
    ensureRange(buffer, offset, 22);
    const disk = buffer.readUInt16LE(offset + 4), centralDisk = buffer.readUInt16LE(offset + 6);
    const diskEntries = buffer.readUInt16LE(offset + 8), entries = buffer.readUInt16LE(offset + 10);
    const centralSize = buffer.readUInt32LE(offset + 12), centralOffset = buffer.readUInt32LE(offset + 16);
    if (disk !== 0 || centralDisk !== 0 || diskEntries !== entries) fail('çok diskli arşiv desteklenmiyor.');
    if (entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) fail('ZIP64 desteklenmiyor.');
    if (centralOffset + centralSize !== offset) fail('merkez dizin sınırı geçersiz.');
    return { offset, entries, centralOffset, centralSize };
  }
  return fail('ZIP son kaydı bulunamadı.');
}

export function validateProjectArchiveBuffer(buffer: Buffer, limits: ArchiveLimits = PROJECT_ARCHIVE_LIMITS): CheckedEntry[] {
  if (!Buffer.isBuffer(buffer) || buffer.length > limits.archiveBytes) fail('sıkıştırılmış arşiv boyutu sınırı aşıldı.');
  const end = findEndRecord(buffer);
  if (end.entries > limits.entries) fail('arşivde çok fazla girdi var.');
  ensureRange(buffer, end.centralOffset, end.centralSize, end.offset);
  const entries: CheckedEntry[] = [];
  const names = new Set<string>();
  let position = end.centralOffset, total = 0;
  for (let index = 0; index < end.entries; index += 1) {
    ensureRange(buffer, position, 46, end.offset);
    if (buffer.readUInt32LE(position) !== CENTRAL) fail('merkez dizin kaydı bozuk.');
    const madeBy = buffer.readUInt16LE(position + 4), flags = buffer.readUInt16LE(position + 8), method = buffer.readUInt16LE(position + 10);
    const crc = buffer.readUInt32LE(position + 16), compressed = buffer.readUInt32LE(position + 20), uncompressed = buffer.readUInt32LE(position + 24);
    const nameLength = buffer.readUInt16LE(position + 28), extraLength = buffer.readUInt16LE(position + 30), commentLength = buffer.readUInt16LE(position + 32);
    const diskStart = buffer.readUInt16LE(position + 34), external = buffer.readUInt32LE(position + 38), localOffset = buffer.readUInt32LE(position + 42);
    const recordSize = 46 + nameLength + extraLength + commentLength;
    ensureRange(buffer, position, recordSize, end.centralOffset + end.centralSize);
    if (diskStart !== 0 || flags & ~0x080e || (method !== 0 && method !== 8)) fail('girdi bayrakları veya sıkıştırma yöntemi desteklenmiyor.');
    if (compressed === 0xffffffff || uncompressed === 0xffffffff || localOffset === 0xffffffff) fail('ZIP64 girdisi desteklenmiyor.');
    const nameBytes = buffer.subarray(position + 46, position + 46 + nameLength);
    const parsed = validName(nameBytes);
    if (names.has(parsed.canonical)) fail('yinelenen veya eşdeğer arşiv yolu var.');
    names.add(parsed.canonical);
    const host = madeBy >>> 8, mode = external >>> 16, fileType = mode & 0xf000;
    if ((external & 0x400) !== 0) fail('Windows reparse-point girdisi reddedildi.');
    if (host === 3 && fileType !== 0 && fileType !== 0x8000 && fileType !== 0x4000) fail('sembolik bağlantı veya özel dosya girdisi reddedildi.');
    if (fileType === 0xa000) fail('sembolik bağlantı girdisi reddedildi.');
    const isDirectory = parsed.isDirectory || (external & 0x10) !== 0 || fileType === 0x4000;
    if (isDirectory && (compressed !== 0 || uncompressed !== 0)) fail('dizin girdisi veri içeremez.');
    if (uncompressed > limits.entryBytes) fail('tek girdi boyutu sınırı aşıldı.');
    total += uncompressed;
    if (total > limits.totalBytes) fail('toplam açılmış boyut sınırı aşıldı.');
    if (uncompressed > 0 && (compressed === 0 || uncompressed / compressed > limits.compressionRatio)) fail('sıkıştırma oranı sınırı aşıldı.');
    if (method === 0 && compressed !== uncompressed) fail('saklanan girdinin boyutları uyuşmuyor.');
    entries.push({ name: parsed.name, nameBytes: Buffer.from(nameBytes), flags, method, crc, compressed, uncompressed, localOffset, dataOffset: 0, external, madeBy, isDirectory });
    position += recordSize;
  }
  if (position !== end.centralOffset + end.centralSize) fail('merkez dizinde beklenmeyen veri var.');
  const ranges: Array<[number, number]> = [];
  for (const entry of entries) {
    ensureRange(buffer, entry.localOffset, 30, end.centralOffset);
    const offset = entry.localOffset;
    if (buffer.readUInt32LE(offset) !== LOCAL) fail('yerel girdi başlığı bozuk.');
    const flags = buffer.readUInt16LE(offset + 6), method = buffer.readUInt16LE(offset + 8);
    const crc = buffer.readUInt32LE(offset + 14), compressed = buffer.readUInt32LE(offset + 18), uncompressed = buffer.readUInt32LE(offset + 22);
    const nameLength = buffer.readUInt16LE(offset + 26), extraLength = buffer.readUInt16LE(offset + 28);
    const headerSize = 30 + nameLength + extraLength;
    ensureRange(buffer, offset, headerSize, end.centralOffset);
    const localName = buffer.subarray(offset + 30, offset + 30 + nameLength);
    if (!localName.equals(entry.nameBytes) || flags !== entry.flags || method !== entry.method) fail('yerel ve merkez başlıkları uyuşmuyor.');
    if ((flags & 8) === 0 && (crc !== entry.crc || compressed !== entry.compressed || uncompressed !== entry.uncompressed)) fail('yerel ve merkez boyutları uyuşmuyor.');
    if ((flags & 8) !== 0 && ((crc !== 0 && crc !== entry.crc) || (compressed !== 0 && compressed !== entry.compressed) || (uncompressed !== 0 && uncompressed !== entry.uncompressed))) fail('veri tanımlayıcısı başlıkları uyuşmuyor.');
    const dataStart = offset + headerSize, dataEnd = dataStart + entry.compressed;
    entry.dataOffset = dataStart;
    ensureRange(buffer, dataStart, entry.compressed, end.centralOffset);
    let rangeEnd = dataEnd;
    if (flags & 8) {
      ensureRange(buffer, dataEnd, 12, end.centralOffset);
      const hasSignature = buffer.readUInt32LE(dataEnd) === DESCRIPTOR;
      const descriptorStart = dataEnd + (hasSignature ? 4 : 0);
      ensureRange(buffer, descriptorStart, 12, end.centralOffset);
      if (buffer.readUInt32LE(descriptorStart) !== entry.crc || buffer.readUInt32LE(descriptorStart + 4) !== entry.compressed || buffer.readUInt32LE(descriptorStart + 8) !== entry.uncompressed) fail('veri tanımlayıcısı geçersiz.');
      rangeEnd = descriptorStart + 12;
    }
    ranges.push([offset, rangeEnd]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i += 1) if (ranges[i][0] < ranges[i - 1][1]) fail('yerel girdiler çakışıyor.');
  if (!entries.some((entry) => entry.name === 'project.json' && !entry.isDirectory)) fail('project.json girdisi eksik.');
  if (entries.filter((entry) => entry.name === 'project.json' && !entry.isDirectory).length !== 1) fail('project.json yineleniyor.');
  return entries;
}

export function readProjectJsonFromArchiveBuffer(buffer: Buffer, limits: ArchiveLimits = PROJECT_ARCHIVE_LIMITS): unknown {
  const validatedEntries = validateProjectArchiveBuffer(buffer, limits);
  const expected = validatedEntries.find((entry) => entry.name === 'project.json')!;
  const data = readProjectArchiveEntry(buffer, expected, Math.min(limits.entryBytes, 5 * 1024 * 1024));
  if (!data.length) fail('project.json girdisi boş.');
  return JSON.parse(data.toString('utf8'));
}

export function readProjectAssetFromArchiveBuffer(buffer: Buffer, assetId: string, expectedSize: number, expectedSha256: string, limits: ArchiveLimits = PROJECT_ARCHIVE_LIMITS): Buffer {
  if (!/^[a-f0-9]{64}$/.test(assetId) || expectedSha256 !== assetId || !Number.isSafeInteger(expectedSize) || expectedSize < 12 || expectedSize > 100 * 1024 * 1024) fail('Proje model varlığı referansı geçersiz.');
  const entryName = `models/${assetId}.glb`;
  const entries = validateProjectArchiveBuffer(buffer, limits);
  const entry = entries.find((candidate) => candidate.name === entryName && !candidate.isDirectory);
  if (!entry || entry.uncompressed !== expectedSize) fail('Proje model dosyası eksik veya boyutu uyuşmuyor.');
  const bytes = readProjectArchiveEntry(buffer, entry, Math.min(limits.entryBytes, 100 * 1024 * 1024));
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length) fail('Proje model GLB dosyası bozuk.');
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256) fail('Proje model SHA-256 doğrulaması başarısız.');
  return bytes;
}

export function readProjectJsonFile(filePath: string): unknown {
  return readProjectJsonFromArchiveBuffer(readFileOnce(filePath, PROJECT_ARCHIVE_LIMITS.archiveBytes));
}
