import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertContainedFile, assertImageSignature, assertPayloadSize, assertRegularFile, assertSafeDestination, isAllowedRendererUrl, isWithin, SourceAuthorization, validateGlbHeader, validateProcessArguments, validateProject } from '../electron/security';
import { deflateRawSync } from 'node:zlib';
import AdmZip from 'adm-zip';
import { PROJECT_ARCHIVE_LIMITS, readProjectJsonFromArchiveBuffer, readProjectJsonFile, validateProjectArchiveBuffer, type ArchiveLimits } from '../electron/project-archive';
import { isTrustedIpcSender } from '../electron/security';

const temporaryDirectories: string[] = [];
function tempDirectory() { const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-security-')); temporaryDirectories.push(directory); return directory; }
afterEach(() => { for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

type ZipFixtureEntry = { name: string; data?: Buffer; method?: 0 | 8; external?: number; declaredSize?: number };
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function zipFixture(entries: ZipFixtureEntry[]): Buffer {
  const localParts: Buffer[] = []; const centralParts: Buffer[] = []; let localOffset = 0;
  for (const item of entries) {
    const name = Buffer.from(item.name, 'utf8'); const data = item.data ?? Buffer.from('{}'); const method = item.method ?? 0;
    const compressed = method === 8 ? deflateRawSync(data) : data; const crc = crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(item.declaredSize ?? data.length, 22); local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(item.declaredSize ?? data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(item.external ?? ((0x8000 << 16) >>> 0), 38); central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name); localOffset += local.length + name.length + compressed.length;
  }
  const centralData = Buffer.concat(centralParts); const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(centralData.length, 12); eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralData, eocd]);
}
const tinyLimits: ArchiveLimits = { archiveBytes: 4096, entries: 8, entryBytes: 64, totalBytes: 100, compressionRatio: 10 };

describe('Electron security boundaries', () => {
  it('rejects malformed project fields and out-of-range crop values', () => {
    expect(() => validateProject({ metadata: { name: 'x', createdAt: '', updatedAt: '' }, sources: [], generationMode: 'shell' })).toThrow();
    expect(() => validateProject({ metadata: { name: 'x', createdAt: '', updatedAt: '' }, sources: [], focus: { left: -1 } })).toThrow();
    expect(() => validateProject({ metadata: { name: 'x', createdAt: '', updatedAt: '' }, sources: [], uvResolution: 4096 })).toThrow(/UV atlas çözünürlüğü/);
    expect(() => validateProject({ metadata: { name: 'x', createdAt: '', updatedAt: '' }, sources: [], uvResolution: 1024 })).not.toThrow();
  });

  it('rejects oversized payloads', () => expect(() => assertPayloadSize({ data: 'x'.repeat(100) }, 32)).toThrow());

  it('blocks traversal outside the permitted storage root', () => {
    const root = tempDirectory(); const outside = path.join(path.dirname(root), `outside-${path.basename(root)}.glb`);
    fs.writeFileSync(outside, 'test');
    expect(isWithin(root, path.join(root, '..', 'elsewhere'))).toBe(false);
    expect(() => assertContainedFile(root, outside, new Set(['.glb']), 'Model')).toThrow();
    fs.rmSync(outside, { force: true });
  });

  it('accepts only regular files with supported extensions and safe export targets', () => {
    const root = tempDirectory(); const text = path.join(root, 'model.exe'); fs.writeFileSync(text, 'x');
    expect(() => assertRegularFile(text, new Set(['.glb']), 'Model')).toThrow();
    expect(() => assertSafeDestination(path.join(root, 'bad.exe'), new Set(['.glb', '.obj']), 'Export')).toThrow();
    expect(assertSafeDestination(path.join(root, 'model.glb'), new Set(['.glb']), 'Export')).toBe(path.join(root, 'model.glb'));
  });

  it('checks common image file signatures instead of trusting the suffix', () => {
    const root = tempDirectory(); const image = path.join(root, 'photo.png');
    fs.writeFileSync(image, Buffer.from('not actually a png'));
    expect(() => assertImageSignature(image)).toThrow();
    fs.writeFileSync(image, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(() => assertImageSignature(image)).not.toThrow();
  });

  it('validates the GLB magic, version, and declared length', () => {
    const root = tempDirectory(); const glb = path.join(root, 'model.glb'); const bytes = Buffer.alloc(12);
    bytes.write('glTF', 0, 'ascii'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(12, 8); fs.writeFileSync(glb, bytes);
    expect(() => validateGlbHeader(glb)).not.toThrow();
    fs.writeFileSync(glb, Buffer.from('not-glb'));
    expect(() => validateGlbHeader(glb)).toThrow();
  });

  it('rejects malformed or oversized child-process arguments', () => {
    expect(() => validateProcessArguments(['ok', 4])).toThrow();
    expect(() => validateProcessArguments(['bad\0arg'])).toThrow();
    expect(() => validateProcessArguments(['x'.repeat(40 * 1024)])).toThrow();
    expect(() => validateProcessArguments(Array.from({ length: 33 }, () => 'x'))).toThrow();
    expect(() => validateProcessArguments(['safe path; harmless text'])).not.toThrow();
  });

  it('allows only the application renderer URL', () => {
    expect(isAllowedRendererUrl('http://127.0.0.1:5173/', true, 'C:/app/index.html')).toBe(true);
    expect(isAllowedRendererUrl('http://localhost:5173/', true, 'C:/app/index.html')).toBe(false);
    expect(isAllowedRendererUrl('http://localhost:5174/', true, 'C:/app/index.html')).toBe(false);
    expect(isAllowedRendererUrl('https://evil.example/', true, 'C:/app/index.html')).toBe(false);
    expect(isTrustedIpcSender('http://127.0.0.1:5173/', true, true, 'C:/app/index.html')).toBe(true);
    expect(isTrustedIpcSender('http://127.0.0.1:5173/', false, true, 'C:/app/index.html')).toBe(false);
    expect(isTrustedIpcSender('https://evil.example/', true, true, 'C:/app/index.html')).toBe(false);
  });

  it('does not authorize source paths merely because imported project metadata names them', () => {
    const directory = tempDirectory(); const source = path.join(directory, 'private.png'); fs.writeFileSync(source, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const access = new SourceAuthorization();
    const imported = readProjectJsonFromArchiveBuffer(zipFixture([{ name: 'project.json', data: Buffer.from(JSON.stringify({ metadata: { name: 'Imported', createdAt: '', updatedAt: '' }, sources: [source] })) }]), { ...tinyLimits, entryBytes: 1024, totalBytes: 2048 }) as { sources: string[] };
    expect(imported.sources).toContain(source);
    expect(access.isAuthorized(fs.realpathSync(source))).toBe(false);
    access.authorizeDialogSelection(fs.realpathSync(source));
    expect(access.isAuthorized(fs.realpathSync(source))).toBe(true);
  });

  it('applies compressed-size and entry-count limits before archive parsing', () => {
    const data = zipFixture([{ name: 'project.json' }, { name: 'readme.txt' }]);
    expect(() => validateProjectArchiveBuffer(data, { ...tinyLimits, archiveBytes: data.length - 1 })).toThrow(/boyutu sınırı/);
    expect(() => validateProjectArchiveBuffer(data, { ...tinyLimits, entries: 1 })).toThrow(/çok fazla girdi/);
  });

  it('rejects oversized archive files before reading their contents', () => {
    const file = path.join(tempDirectory(), 'large.my3d'); const fd = fs.openSync(file, 'w');
    try { fs.ftruncateSync(fd, PROJECT_ARCHIVE_LIMITS.archiveBytes + 1); } finally { fs.closeSync(fd); }
    expect(() => readProjectJsonFile(file)).toThrow(/sınırın dışında/);
  });

  it('reads the existing AdmZip project container format', () => {
    const zip = new AdmZip(); const project = { metadata: { name: 'Chair', createdAt: '', updatedAt: '' }, sources: [] };
    zip.addFile('project.json', Buffer.from(JSON.stringify(project)));
    zip.addFile('models/.keep', Buffer.alloc(0));
    expect(readProjectJsonFromArchiveBuffer(zip.toBuffer())).toEqual(project);
  });

  it('enforces per-entry and aggregate uncompressed limits', () => {
    const data = zipFixture([{ name: 'project.json', data: Buffer.from('12345') }, { name: 'readme.txt', data: Buffer.from('12345') }]);
    expect(() => validateProjectArchiveBuffer(data, { ...tinyLimits, entryBytes: 4 })).toThrow(/tek girdi/);
    expect(() => validateProjectArchiveBuffer(data, { ...tinyLimits, totalBytes: 8 })).toThrow(/toplam açılmış/);
  });

  it('rejects high compression ratios and malformed archives', () => {
    const compressed = zipFixture([{ name: 'project.json', method: 8, data: Buffer.from('A'.repeat(512)) }]);
    expect(() => validateProjectArchiveBuffer(compressed, { ...tinyLimits, entryBytes: 1024, totalBytes: 1024, compressionRatio: 2 })).toThrow(/sıkıştırma oranı/);
    expect(() => validateProjectArchiveBuffer(Buffer.from('not a zip'), tinyLimits)).toThrow();
  });

  it('caps real decompression output even when ZIP metadata declares zero bytes', () => {
    const bomb = zipFixture([{ name: 'project.json', method: 8, data: Buffer.from('B'.repeat(512)), declaredSize: 0 }]);
    expect(() => readProjectJsonFromArchiveBuffer(bomb, { ...tinyLimits, entryBytes: 1024, totalBytes: 1024 })).toThrow();
  });

  it.each(['../project.json', '/project.json', 'C:/project.json', 'folder\\project.json'])('rejects unsafe ZIP entry path %s', (name) => {
    expect(() => validateProjectArchiveBuffer(zipFixture([{ name }]), tinyLimits)).toThrow(/yolu geçersiz/);
  });

  it('rejects duplicate critical entries and symbolic-link records', () => {
    expect(() => validateProjectArchiveBuffer(zipFixture([{ name: 'project.json' }, { name: 'project.json' }]), tinyLimits)).toThrow(/yinelenen/);
    expect(() => validateProjectArchiveBuffer(zipFixture([{ name: 'project.json' }, { name: 'link', external: 0xa1ff0000 >>> 0 }]), tinyLimits)).toThrow(/sembolik bağlantı/);
  });

  it('rejects filesystem junction or symlink escapes when the platform permits creation', (context) => {
    const root = tempDirectory(); const outside = tempDirectory(); const model = path.join(outside, 'external.glb'); fs.writeFileSync(model, 'model');
    const junction = path.join(root, 'linked');
    try { fs.symlinkSync(outside, junction, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) { if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) return context.skip(); throw error; }
    expect(() => assertContainedFile(root, path.join(junction, 'external.glb'), new Set(['.glb']), 'Model')).toThrow();
    const target = path.join(root, 'destination.glb'); fs.writeFileSync(target, 'existing');
    const destinationLink = path.join(root, 'linked.glb');
    try { fs.symlinkSync(outside, destinationLink, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) { if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) return context.skip(); throw error; }
    expect(() => assertSafeDestination(destinationLink, new Set(['.glb']), 'Export')).toThrow();
  });
});
