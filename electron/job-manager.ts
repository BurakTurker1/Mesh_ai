import { randomUUID } from 'node:crypto';
import type { JobRecord, JobStatus, JobType } from '../src/job-types';
import type { Project } from '../src/types';
import type { JobRepository } from './job-repository';
import { JobQueue } from './job-queue';
import { JobEventEmitter } from './job-events';
import { JobExecutor, type JobContext, type JobOperation } from './job-executor';
import { QUALITY_ANALYZER_VERSION } from '../src/quality-types';
const terminal = new Set<JobStatus>(['completed', 'failed', 'cancelled']);
const now = () => new Date().toISOString();

export class JobManager {
  private jobs = new Map<string, JobRecord>();
  private active = new Map<string, AbortController>();
  private readonly queue: JobQueue;
  private readonly events = new JobEventEmitter();
  private scheduled = false;
  private accepting = true;
  private runningPromises = new Set<Promise<void>>();
  private runnableScopes = new Set<string>();

  constructor(private readonly repository: JobRepository, private readonly executor: JobOperation | JobExecutor, concurrency = 1, private readonly onPersistenceError: (message: string) => void = () => undefined) {
    this.queue = new JobQueue(concurrency);
  }

  initialize(): void {
    const loaded = this.repository.load();
    const timestamp = now();
    let recoveredRunning = false;
    const recovered: JobRecord[] = [];
    for (const job of loaded) {
      if (job.status === 'running') {
        recoveredRunning = true;
        recovered.push({ ...job, status: 'failed', error: { code: 'APP_INTERRUPTED', message: 'Uygulama görev çalışırken kapandı; bu görev otomatik yeniden başlatılmadı.' }, completedAt: timestamp, updatedAt: timestamp, cancelRequested: false, workerId: undefined });
      } else recovered.push(job);
    }
    let persisted = recovered;
    if (recoveredRunning) {
      try { this.repository.save(recovered); persisted = this.repository.load(); }
      catch (error) {
        this.reportPersistenceFailure(error);
        throw new Error('Önceki görevlerin kurtarma durumu diske kaydedilemedi. Yeni görev başlatılamadı.');
      }
    }
    this.jobs = new Map(persisted.map((job) => [job.id, job]));
    const queuedIds = [...this.jobs.values()].filter((job) => job.status === 'queued').sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt)).map((job) => job.id);
    this.queue.restore(queuedIds, queuedIds.length > 0);
  }

  subscribe(listener: (jobs: JobRecord[]) => void): () => void {
    const unsubscribe = this.events.subscribe(listener);
    try { listener(this.list()); } catch { /* observers cannot interrupt job execution */ }
    return unsubscribe;
  }
  list(projectScopeId?: string): JobRecord[] { return [...this.jobs.values()].filter((job) => projectScopeId === undefined || job.projectScopeId === projectScopeId).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)); }
  legacyJobCount(knownScopes: Set<string> = new Set()): number { return [...this.jobs.values()].filter((job) => !job.projectScopeId || !knownScopes.has(job.projectScopeId)).length; }
  get(id: string): JobRecord | undefined { return this.jobs.get(id); }
  getResult(id: string, authorizedScopeId: string): unknown {
    const job = this.jobs.get(id);
    if (!job || !job.projectScopeId || job.projectScopeId !== authorizedScopeId || job.status !== 'completed' || job.result === undefined) throw new Error('Görev sonucu bulunamadı.');
    if (Buffer.byteLength(JSON.stringify(job.result), 'utf8') > 1024 * 1024) throw new Error('Görev sonucu güvenli aktarım sınırını aşıyor.');
    return job.result;
  }
  getResultForActiveProject(id: string, activeProjectScopeId: string | null): unknown {
    if (!activeProjectScopeId) throw new Error('Önce sonucu görmek için ilgili projeyi açın.');
    return this.getResult(id, activeProjectScopeId);
  }

  create(type: JobType, project: Project, projectScopeId: string, quality?: { assetId: string; analysisProfile: string; analyzerVersion: string }): JobRecord {
    if (!this.accepting) throw new Error('Uygulama kapanırken yeni görev alınamaz.');
    this.assertScope(projectScopeId);
    if (!['geometry-generation', 'texture-generation', 'texture-bake', 'pbr-map-generation', 'model-quality'].includes(type)) throw new Error('Görev türü izin verilen listede değil.');
    if (type === 'model-quality' && (!quality || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(quality.assetId) || quality.analysisProfile !== 'default-v1' || quality.analyzerVersion !== QUALITY_ANALYZER_VERSION)) throw new Error('Kalite analizi görevi girdisi geçersiz.');
    if (type !== 'model-quality' && quality) throw new Error('Kalite analizi girdisi bu görev türünde kullanılamaz.');
    const input = { project: structuredClone(project), ...(quality ?? {}) };
    const sameInput = JSON.stringify(input);
    const duplicate = [...this.jobs.values()].find((job) => (job.status === 'queued' || job.status === 'running') && job.type === type && job.projectScopeId === projectScopeId && JSON.stringify(job.input) === sameInput);
    if (duplicate) return duplicate;
    if (this.queue.pendingCount + this.queue.activeCount >= 100) throw new Error('Görev kuyruğu dolu; önce bekleyen görevleri tamamlayın veya iptal edin.');
    const timestamp = now();
    const label = type === 'geometry-generation' ? 'Geometri üretimi' : type === 'texture-generation' ? 'UV atlası oluşturma' : type === 'texture-bake' ? 'Base Color bake' : type === 'pbr-map-generation' ? 'PBR map bake' : 'Model kalite analizi';
    const job: JobRecord = { id: randomUUID(), type, name: `${label} · ${project.metadata.name}`.slice(0, 160), status: 'queued', progress: 0, progressMessage: 'Kuyrukta', createdAt: timestamp, updatedAt: timestamp, projectId: project.projectId, projectScopeId, input, cancelRequested: false };
    try { this.commit(job); } catch { throw new Error('Görev geçmişine güvenli biçimde yazılamadı.'); }
    this.queue.enqueue(job.id);
    this.runnableScopes.add(projectScopeId);
    this.schedule();
    return job;
  }

  retry(id: string, project: Project, projectScopeId: string): JobRecord {
    if (!this.accepting) throw new Error('Uygulama kapanırken görev yeniden denenemez.');
    this.assertScope(projectScopeId);
    const existing = this.jobs.get(id);
    if (!existing || !existing.projectScopeId || !['failed', 'cancelled'].includes(existing.status)) throw new Error('Yalnızca kapsamı doğrulanmış başarısız veya iptal edilmiş görev yeniden denenebilir.');
    if (existing.projectScopeId !== projectScopeId || existing.projectId !== project.projectId) throw new Error('Görev yalnızca ilişkili proje oturumuyla yeniden denenebilir.');
    if (this.queue.pendingCount + this.queue.activeCount >= 100) throw new Error('Görev kuyruğu dolu; önce bekleyen görevleri tamamlayın veya iptal edin.');
    const timestamp = now();
    const label = existing.type === 'geometry-generation' ? 'Geometri üretimi' : existing.type === 'texture-generation' ? 'UV atlası oluşturma' : existing.type === 'texture-bake' ? 'Base Color bake' : existing.type === 'pbr-map-generation' ? 'PBR map bake' : 'Model kalite analizi';
    const retried: JobRecord = { ...existing, name: `${label} · ${project.metadata.name}`.slice(0, 160), status: 'queued', progress: 0, progressMessage: 'Yeniden kuyruğa alındı', updatedAt: timestamp, projectId: project.projectId, projectScopeId, input: { ...existing.input, project: structuredClone(project) }, result: undefined, error: undefined, cancelRequested: false, workerId: undefined, startedAt: undefined, completedAt: undefined };
    try { this.commit(retried); } catch { throw new Error('Görev geçmişine güvenli biçimde yazılamadı.'); }
    this.queue.enqueue(id);
    this.runnableScopes.add(projectScopeId);
    this.schedule();
    return retried;
  }

  retryGeneration(id: string, project: Project, projectScopeId: string): JobRecord {
    if (!this.accepting) throw new Error('Uygulama kapanırken görev yeniden denenemez.');
    this.assertScope(projectScopeId);
    const existing = this.jobs.get(id);
    if (!existing || existing.type !== 'geometry-generation' || !existing.projectScopeId || !['failed', 'cancelled'].includes(existing.status)) throw new Error('Yalnızca başarısız veya iptal edilmiş geometri üretimi yeniden denenebilir.');
    if (existing.projectScopeId !== projectScopeId || existing.projectId !== project.projectId) throw new Error('Görev yalnızca ilişkili proje oturumuyla yeniden denenebilir.');
    if (this.queue.pendingCount + this.queue.activeCount >= 100) throw new Error('Görev kuyruğu dolu; önce bekleyen görevleri tamamlayın veya iptal edin.');
    const timestamp = now();
    const retried: JobRecord = {
      ...existing,
      id: randomUUID(),
      name: `Geometri üretimi · ${project.metadata.name}`.slice(0, 160),
      status: 'queued',
      progress: 0,
      progressMessage: 'Yeniden kuyruğa alındı',
      createdAt: timestamp,
      updatedAt: timestamp,
      startedAt: undefined,
      completedAt: undefined,
      input: { project: structuredClone(project) },
      result: undefined,
      error: undefined,
      cancelRequested: false,
      workerId: undefined,
      retryOf: existing.id,
    };
    try { this.commit(retried); } catch { throw new Error('Görev geçmişine güvenli biçimde yazılamadı.'); }
    this.queue.enqueue(retried.id);
    this.runnableScopes.add(projectScopeId);
    this.schedule();
    return retried;
  }

  cancel(id: string, projectScopeId: string): void {
    const job = this.jobs.get(id);
    if (!job || !job.projectScopeId || job.projectScopeId !== projectScopeId) throw new Error('Görev bu proje oturumunda bulunamadı.');
    if (!job || terminal.has(job.status)) return;
    if (job.status === 'queued') {
      this.commit({ ...job, status: 'cancelled', cancelRequested: true, completedAt: now(), updatedAt: now(), error: { code: 'CANCELLED', message: 'Görev kullanıcı tarafından iptal edildi.' } });
      this.queue.cancel(id);
      return;
    }
    this.commit({ ...job, cancelRequested: true, updatedAt: now() });
    this.active.get(id)?.abort();
  }

  resumeQueue(projectScopeId: string): void { this.assertScope(projectScopeId); this.runnableScopes.add(projectScopeId); this.queue.resume(); this.schedule(); }

  async shutdown(): Promise<void> {
    this.accepting = false;
    this.queue.pause();
    let failed = false;
    for (const [id, controller] of this.active) {
      const job = this.jobs.get(id);
      if (job && !terminal.has(job.status)) {
        try { this.commit({ ...job, cancelRequested: true, updatedAt: now() }); }
        catch { failed = true; }
      }
      controller.abort();
    }
    if (!this.persist()) failed = true;
    await Promise.allSettled([...this.runningPromises]);
    const finalRecords = this.list().map((job) => job.status === 'running' ? { ...job, status: 'cancelled' as const, completedAt: now(), updatedAt: now(), error: { code: 'APP_SHUTDOWN', message: 'Uygulama kapanırken görev durduruldu.' }, cancelRequested: true, workerId: undefined } : job);
    try { this.repository.save(finalRecords); this.jobs = new Map(finalRecords.map((job) => [job.id, job])); this.events.emit(this.list()); }
    catch (error) { this.reportPersistenceFailure(error); failed = true; }
    if (failed) throw new Error('Kapanış sırasında görev geçmişi kalıcılaştırılamadı.');
  }

  private persistRequired(): void {
    this.repository.save(this.list());
    this.events.emit(this.list());
  }
  private persist(): boolean {
    try { this.persistRequired(); }
    catch (error) { this.reportPersistenceFailure(error); return false; }
    return true;
  }
  private reportPersistenceFailure(error: unknown): void {
    const kind = error instanceof Error ? error.name : 'UNKNOWN';
    console.error(`[JOBS:STORE] Kalıcı görev güncellemesi başarısız (${kind}).`);
    this.accepting = false;
    this.queue.pause();
    try { this.onPersistenceError('Görev geçmişi diske kaydedilemedi. Yeni görevler durduruldu; depolama alanı veya izinlerini kontrol edin.'); } catch { /* notification failure does not alter state */ }
  }
  private commit(job: JobRecord): void {
    const candidate = this.list().filter((item) => item.id !== job.id);
    candidate.push(job);
    try { this.repository.save(candidate); }
    catch (error) { this.reportPersistenceFailure(error); throw error; }
    this.jobs.set(job.id, job);
    this.events.emit(this.list());
  }
  private assertScope(value: string): void {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new Error('Proje görev kapsamı geçersiz.');
  }
  private schedule(): void {
    if (this.scheduled || this.queue.pausedState || !this.accepting) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; while (this.queue.activeCount < this.queue.concurrency) { const id = this.queue.take((candidate) => { const scope = this.jobs.get(candidate)?.projectScopeId; return !!scope && this.runnableScopes.has(scope); }); if (!id) break; const next = this.jobs.get(id); if (!next || next.status !== 'queued') { this.queue.complete(id); continue; } const promise = this.run(next); this.runningPromises.add(promise); void promise.finally(() => { this.runningPromises.delete(promise); this.schedule(); }); } });
  }

  private async run(job: JobRecord): Promise<void> {
    const controller = new AbortController();
    this.active.set(job.id, controller);
    const markedRunning = this.set(job.id, (current) => ({ ...current, status: 'running', startedAt: now(), updatedAt: now(), progressMessage: 'Worker başlatılıyor', error: undefined, workerId: undefined }));
    if (!markedRunning) { this.active.delete(job.id); this.queue.complete(job.id); return; }
    try {
      const run = this.executor instanceof JobExecutor ? this.executor.execute.bind(this.executor) : this.executor;
      const result = await run(this.jobs.get(job.id)!, {
        id: job.id,
        signal: controller.signal,
        progress: (value, message) => {
          if (!Number.isInteger(value) || value < 0 || value > 100 || typeof message !== 'string' || message.length > 160) throw new Error('WORKER_INVALID_PROGRESS');
          this.set(job.id, (current) => value < current.progress ? current : ({ ...current, progress: value, progressMessage: message, updatedAt: now() }));
        },
        worker: (workerId) => this.set(job.id, (current) => ({ ...current, workerId, updatedAt: now() })),
      });
      const current = this.jobs.get(job.id)!;
      if (current.cancelRequested || controller.signal.aborted) this.finish(job.id, 'cancelled', undefined, { code: 'CANCELLED', message: 'Görev iptal edildi.' });
      else {
        const serialized = JSON.stringify(result);
        if (serialized === undefined || Buffer.byteLength(serialized, 'utf8') > 1024 * 1024) throw new Error('JOB_RESULT_TOO_LARGE');
        this.finish(job.id, 'completed', result);
      }
    } catch (error) {
      const current = this.jobs.get(job.id)!;
      if (current.cancelRequested || controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) this.finish(job.id, 'cancelled', undefined, { code: 'CANCELLED', message: 'Görev iptal edildi.' });
      else {
        const code = error instanceof Error && /^[A-Z0-9_]{1,64}$/.test(error.message) ? error.message : 'JOB_FAILED';
        console.error(`[JOBS:${job.id}] ${code}`);
        const generationErrors: Record<string, string> = {
          HUNYUAN_IMAGE_INVALID: 'Seçilen görsel okunamadı. JPG, PNG, WEBP, TIFF veya BMP dosyasını yeniden seçin.',
          HUNYUAN_CUDA_UNAVAILABLE: 'Hunyuan3D için CUDA uyumlu GPU kullanılamıyor.',
          HUNYUAN_CUDA_OOM: 'GPU belleği yetersiz kaldı. Diğer GPU işlerini kapatıp yeniden deneyin.',
          HUNYUAN_CUDA_ERROR: 'CUDA inference hatası oluştu. Ayrıntılar uygulama günlüklerinde.',
          HUNYUAN_CHECKPOINT_MISSING: 'Yerel Hunyuan3D checkpoint bulunamadı; otomatik indirme yapılmadı.',
          HUNYUAN_OUTPUT_FAILED: 'GLB dosyası oluşturulamadı. Ayrıntılar uygulama günlüklerinde.',
          HUNYUAN_INFERENCE_FAILED: 'Hunyuan3D üretimi tamamlanamadı. Ayrıntılar uygulama günlüklerinde.',
          WORKER_SPAWN_FAILED: 'Hunyuan3D worker başlatılamadı. Python ortamını ve günlükleri kontrol edin.',
        };
        const message = job.type === 'geometry-generation' ? generationErrors[code] ?? 'Görev tamamlanamadı. Worker ve hata kodu uygulama günlüklerine yazıldı.' : 'Görev tamamlanamadı. Worker ve hata kodu uygulama günlüklerine yazıldı.';
        this.finish(job.id, 'failed', undefined, { code, message });
      }
    } finally { this.active.delete(job.id); this.queue.complete(job.id); }
  }

  private finish(id: string, status: 'completed' | 'failed' | 'cancelled', result?: unknown, error?: { code: string; message: string }): void {
    this.set(id, (current) => ({ ...current, status, progress: status === 'completed' ? 100 : current.progress, progressMessage: status === 'completed' ? 'Tamamlandı' : status === 'cancelled' ? 'İptal edildi' : 'Görev başarısız oldu', result, error, completedAt: now(), updatedAt: now(), workerId: undefined }));
  }

  private set(id: string, update: (job: JobRecord) => JobRecord): boolean {
    const current = this.jobs.get(id);
    if (!current || terminal.has(current.status)) return false;
    try { this.commit(update(current)); return true; }
    catch { this.active.get(id)?.abort(); return false; }
  }
}
