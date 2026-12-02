import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isJobRecord, type JobRecord } from '../src/job-types';
import { readFileOnce } from './security';

const MAX_STORE_BYTES = 32 * 1024 * 1024;
const MAX_JOBS = 500;
const RETENTION_DAYS = 30;
const terminal = new Set(['completed', 'failed', 'cancelled']);

export type JobRepository = { load(): JobRecord[]; save(jobs: JobRecord[]): void };

export class FileJobRepository implements JobRepository {
  private readonly filePath: string;
  private recoveryNotice: string | undefined;
  constructor(userDataPath: string, private readonly createId = randomUUID, private readonly clock = () => new Date()) {
    fs.mkdirSync(userDataPath, { recursive: true });
    if (fs.lstatSync(userDataPath).isSymbolicLink()) throw new Error('Görev depolama klasörü bağlantı olamaz.');
    const realRoot = fs.realpathSync(userDataPath);
    this.filePath = path.join(realRoot, 'jobs.json');
  }

  load(): JobRecord[] {
    let raw: Buffer;
    try {
      const info = fs.lstatSync(this.filePath);
      if (info.isSymbolicLink() || !info.isFile() || info.size > MAX_STORE_BYTES) throw new Error('Görev geçmişi dosyası geçersiz.');
      raw = readFileOnce(this.filePath, MAX_STORE_BYTES);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    let parsed: unknown;
    try { parsed = JSON.parse(raw.toString('utf8')); }
    catch { return this.recoverCorruptStore('JSON okunamadı'); }
    if (!Array.isArray(parsed)) return this.recoverCorruptStore('Kök veri bir görev listesi değil');
    const valid = parsed.filter(isJobRecord);
    if (valid.length !== parsed.length) return this.recoverCorruptStore('Görev kayıtlarından bazıları şemaya uymuyor');
    return valid.slice(0, MAX_JOBS);
  }

  getRecoveryNotice(): string | undefined { return this.recoveryNotice; }

  private recoverCorruptStore(reason: string): JobRecord[] {
    const stamp = this.clock().toISOString().replace(/[:.]/g, '-');
    let backup = '';
    let backupFd: number | undefined;
    for (let attempt = 0; attempt < 32; attempt += 1) {
      backup = path.join(path.dirname(this.filePath), `jobs.corrupt-${stamp}-${this.createId()}.json`);
      try { backupFd = fs.openSync(backup, 'wx', 0o600); break; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    if (backupFd === undefined) throw new Error('Bozuk görev geçmişi için benzersiz karantina dosyası oluşturulamadı.');
    try {
      const original = readFileOnce(this.filePath, MAX_STORE_BYTES);
      fs.writeFileSync(backupFd, original);
      fs.fsyncSync(backupFd);
      fs.closeSync(backupFd);
      backupFd = undefined;
      if (!readFileOnce(this.filePath, MAX_STORE_BYTES).equals(original)) throw new Error('Görev geçmişi karantina sırasında değişti.');
      fs.unlinkSync(this.filePath);
    } catch (error) {
      if (backupFd !== undefined) { try { fs.closeSync(backupFd); } catch { /* preserve primary failure */ } }
      try { fs.rmSync(backup, { force: true }); } catch (cleanupError) { console.error(`[JOBS:STORE] Karantina geçici dosyası temizlenemedi (${cleanupError instanceof Error ? cleanupError.name : 'UNKNOWN'}).`); }
      throw error;
    }
    this.recoveryNotice = `Görev geçmişi bozuktu (${reason}). Özgün dosya korundu: ${path.basename(backup)}. Yeni görev geçmişi oluşturuldu.`;
    this.save([]);
    console.error('[JOBS:STORE] Bozuk görev geçmişi karantinaya alındı; özgün kayıt korundu.');
    return [];
  }

  save(jobs: JobRecord[]): void {
    const now = Date.now();
    const cutoff = now - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const active = jobs.filter((job) => !terminal.has(job.status));
    const finished = jobs.filter((job) => terminal.has(job.status) && Date.parse(job.updatedAt) >= cutoff)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, Math.max(0, MAX_JOBS - active.length));
    const kept = [...active, ...finished];
    const content = Buffer.from(JSON.stringify(kept), 'utf8');
    if (content.byteLength > MAX_STORE_BYTES) throw new Error('Görev geçmişi depolama sınırını aşıyor.');
    const temporary = path.join(path.dirname(this.filePath), `.jobs-${this.createId()}.tmp`);
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      try { if (fs.lstatSync(this.filePath).isSymbolicLink()) throw new Error('Görev geçmişi bağlantı hedefi olamaz.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      fs.renameSync(temporary, this.filePath);
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); }
      catch (cleanupError) { console.error(`[JOBS:STORE] Geçici dosya temizlenemedi (${cleanupError instanceof Error ? cleanupError.name : 'UNKNOWN'}).`); }
      throw error;
    } finally {
      try { fs.rmSync(temporary, { force: true }); }
      catch (cleanupError) { console.error(`[JOBS:STORE] Geçici dosya temizlenemedi (${cleanupError instanceof Error ? cleanupError.name : 'UNKNOWN'}).`); }
    }
  }
}
