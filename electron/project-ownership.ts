import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertRegularFile, readFileOnce } from './security';
import { PROJECT_ARCHIVE_LIMITS } from './project-archive';

const PROJECT_FILES = new Set(['.my3d']);
const MAX_REGISTRY_BYTES = 2 * 1024 * 1024;
type OwnershipEntry = { path: string; fingerprint: string; projectScopeId: string };

export class ProjectOwnershipRepository {
  private readonly filePath: string;
  private readonly root: string;

  constructor(userDataPath: string) {
    fs.mkdirSync(userDataPath, { recursive: true });
    if (fs.lstatSync(userDataPath).isSymbolicLink()) throw new Error('Proje sahipliği klasörü bağlantı olamaz.');
    this.root = fs.realpathSync(userDataPath);
    this.filePath = path.join(this.root, 'project-ownership.json');
  }

  getOrCreate(filePath: string): string {
    const file = this.identify(filePath);
    const entries = this.load();
    const existing = entries.find((entry) => entry.path === file.key && entry.fingerprint === file.fingerprint);
    if (existing) return existing.projectScopeId;
    const next = entries.filter((entry) => entry.path !== file.key);
    const projectScopeId = randomUUID();
    next.push({ path: file.key, fingerprint: file.fingerprint, projectScopeId });
    this.save(next);
    return projectScopeId;
  }

  bindSavedFile(filePath: string, projectScopeId: string): void {
    this.assertScope(projectScopeId);
    const file = this.identify(filePath);
    const next = this.load().filter((entry) => entry.path !== file.key);
    next.push({ path: file.key, fingerprint: file.fingerprint, projectScopeId });
    this.save(next);
  }

  saveAs(filePath: string, currentPath: string | null, currentScopeId: string): string {
    this.assertScope(currentScopeId);
    const file = this.identify(filePath);
    if (currentPath && this.keyForPath(currentPath) === file.key) {
      this.bindSavedFile(file.realPath, currentScopeId);
      return currentScopeId;
    }
    const projectScopeId = randomUUID();
    const next = this.load().filter((entry) => entry.path !== file.key);
    next.push({ path: file.key, fingerprint: file.fingerprint, projectScopeId });
    this.save(next);
    return projectScopeId;
  }

  knownScopeIds(): Set<string> { return new Set(this.load().map((entry) => entry.projectScopeId)); }

  private identify(filePath: string): { realPath: string; key: string; fingerprint: string } {
    const realPath = assertRegularFile(filePath, PROJECT_FILES, 'Proje');
    const bytes = readFileOnce(realPath, PROJECT_ARCHIVE_LIMITS.archiveBytes);
    return { realPath, key: this.keyForPath(realPath), fingerprint: createHash('sha256').update(bytes).digest('hex') };
  }

  private keyForPath(filePath: string): string {
    const real = fs.realpathSync(filePath);
    const normalized = path.normalize(path.resolve(real));
    return process.platform === 'win32' ? normalized.toLocaleLowerCase('en-US') : normalized;
  }

  private assertScope(value: string): void {
    if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new Error('Proje görev kapsamı geçersiz.');
  }

  private load(): OwnershipEntry[] {
    let raw: Buffer;
    try {
      const info = fs.lstatSync(this.filePath);
      if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_REGISTRY_BYTES) throw new Error('Proje sahipliği kaydı geçersiz.');
      raw = readFileOnce(this.filePath, MAX_REGISTRY_BYTES);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    let value: unknown;
    try { value = JSON.parse(raw.toString('utf8')); } catch { throw new Error('Proje sahipliği kaydı bozuk; görev kapsamı güvenli biçimde belirlenemedi.'); }
    if (!Array.isArray(value) || value.some((item) => !item || typeof item !== 'object' || Array.isArray(item) || typeof item.path !== 'string' || !path.isAbsolute(item.path) || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint) || typeof item.projectScopeId !== 'string' || !/^[a-f0-9-]{36}$/i.test(item.projectScopeId))) throw new Error('Proje sahipliği kaydı şeması geçersiz.');
    return value as OwnershipEntry[];
  }

  private save(entries: OwnershipEntry[]): void {
    const content = Buffer.from(JSON.stringify(entries), 'utf8');
    if (content.byteLength > MAX_REGISTRY_BYTES) throw new Error('Proje sahipliği kaydı boyut sınırını aşıyor.');
    const temporary = path.join(this.root, `.project-ownership-${randomUUID()}.tmp`);
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      try { if (fs.lstatSync(this.filePath).isSymbolicLink()) throw new Error('Proje sahipliği kaydı bağlantı olamaz.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      fs.renameSync(temporary, this.filePath);
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); } catch { /* preserve primary persistence failure */ }
      throw error;
    } finally {
      try { fs.rmSync(temporary, { force: true }); } catch { /* cleanup must not hide the write result */ }
    }
  }
}
