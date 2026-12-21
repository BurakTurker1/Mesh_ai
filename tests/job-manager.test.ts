import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toJobSummary, type JobRecord } from '../src/job-types';
import { createProjectDocument } from '../src/project-core';
import { openProjectFile, saveProjectFile } from '../electron/project-management';
import { JobManager } from '../electron/job-manager';
import type { JobOperation as JobExecutor } from '../electron/job-executor';
import { FileJobRepository, type JobRepository } from '../electron/job-repository';
import { validateJobId, validateJobRequest } from '../electron/job-validation';
import { validateJobResult } from '../electron/job-result-validation';
import { isTrustedIpcSender } from '../electron/security';
import { WorkerManager } from '../electron/worker-manager';
import { acquireSingleInstance } from '../electron/single-instance';
import { createJobResultIpcHandler, requireActiveProjectPayload } from '../electron/project-session';
import { QUALITY_ANALYZER_VERSION } from '../src/quality-types';

const directories: string[] = [];
const managers: JobManager[] = [];
const TEST_SCOPE = '00000000-0000-4000-8000-000000000099';
const project = () => createProjectDocument('Test project', randomUUID(), '0.3.0');
function temporaryDirectory() { const value = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-jobs-')); directories.push(value); return value; }
class MemoryRepository implements JobRepository {
  records: JobRecord[] = [];
  load() { return structuredClone(this.records); }
  save(jobs: JobRecord[]) { this.records = structuredClone(jobs); }
}
function manager(executor: JobExecutor, repository: JobRepository = new MemoryRepository()) { const instance = new JobManager(repository, executor, 1); managers.push(instance); instance.initialize(); return instance; }
async function waitFor(predicate: () => boolean, timeoutMs = 2_000) { const start = Date.now(); while (!predicate()) { if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for job state'); await new Promise((resolve) => setTimeout(resolve, 10)); } }
function createWindowMock(onFocus: () => void) { return { isDestroyed: () => false, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: onFocus }; }
afterEach(async () => { for (const item of managers.splice(0)) await item.shutdown(); for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe('persistent JobManager', () => {
  it('quits a second process and focuses the existing window without starting services', () => {
    let secondInstance!: () => void;
    let quits = 0; let restores = 0; let shows = 0; let focuses = 0;
    const window = { isDestroyed: () => false, isMinimized: () => true, restore: () => { restores += 1; }, show: () => { shows += 1; }, focus: () => { focuses += 1; } };
    const denied = acquireSingleInstance({ requestSingleInstanceLock: () => false, quit: () => { quits += 1; }, on: () => undefined }, () => null);
    expect(denied.locked).toBe(false);
    const granted = acquireSingleInstance({ requestSingleInstanceLock: () => true, quit: () => undefined, on: (_event, listener) => { secondInstance = listener; } }, () => window);
    expect(granted.locked).toBe(true);
    secondInstance();
    expect({ quits, restores, shows, focuses }).toEqual({ quits: 1, restores: 1, shows: 1, focuses: 1 });
  });

  it('defers and coalesces second-instance focus until the first window exists', () => {
    let secondInstance!: () => void;
    let current: ReturnType<typeof createWindowMock> | null = null;
    let focuses = 0;
    const guard = acquireSingleInstance({ requestSingleInstanceLock: () => true, quit: () => undefined, on: (_event, listener) => { secondInstance = listener; } }, () => current);
    secondInstance(); secondInstance();
    expect(focuses).toBe(0);
    current = createWindowMock(() => { focuses += 1; });
    guard.windowCreated();
    expect(focuses).toBe(1);
    secondInstance();
    expect(focuses).toBe(2);
  });

  it.each(['{}', 'null', '"invalid-root"', '123'])('quarantines valid JSON with a wrong root shape (%s)', (contents) => {
    const folder = temporaryDirectory();
    const file = path.join(folder, 'jobs.json');
    fs.writeFileSync(file, contents, 'utf8');
    const repository = new FileJobRepository(folder);
    expect(repository.load()).toEqual([]);
    expect(repository.getRecoveryNotice()).toMatch(/özgün dosya/i);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual([]);
    expect(fs.readdirSync(folder).some((name) => name.startsWith('jobs.corrupt-'))).toBe(true);
  });

  it('does not overwrite an existing quarantine file and retries with a fresh name', () => {
    const folder = temporaryDirectory();
    const stamp = '2024-01-02T03-04-05-000Z';
    const original = path.join(folder, 'jobs.json');
    const collision = path.join(folder, `jobs.corrupt-${stamp}-collision.json`);
    fs.writeFileSync(original, '{}', 'utf8');
    fs.writeFileSync(collision, 'preserve existing quarantine', 'utf8');
    const ids = ['collision', 'fresh', 'temp'];
    const repository = new FileJobRepository(folder, () => ids.shift()!, () => new Date('2024-01-02T03:04:05.000Z'));
    expect(repository.load()).toEqual([]);
    expect(fs.readFileSync(collision, 'utf8')).toBe('preserve existing quarantine');
    expect(fs.readFileSync(path.join(folder, `jobs.corrupt-${stamp}-fresh.json`), 'utf8')).toBe('{}');
  });

  it('preserves the original store when quarantine removal fails', () => {
    const folder = temporaryDirectory();
    const original = path.join(folder, 'jobs.json');
    fs.writeFileSync(original, 'null', 'utf8');
    const repository = new FileJobRepository(folder);
    const spy = vi.spyOn(fs, 'unlinkSync').mockImplementation((() => { throw new Error('injected unlink failure'); }) as never);
    try { expect(() => repository.load()).toThrow('injected unlink failure'); }
    finally { spy.mockRestore(); }
    expect(fs.readFileSync(original, 'utf8')).toBe('null');
    expect(fs.readdirSync(folder).some((name) => name.startsWith('jobs.corrupt-'))).toBe(false);
  });

  it('keeps quarantined source data when creation of the replacement store fails', () => {
    const folder = temporaryDirectory();
    const original = path.join(folder, 'jobs.json');
    fs.writeFileSync(original, 'null', 'utf8');
    const repository = new FileJobRepository(folder);
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((() => { throw new Error('injected replacement rename failure'); }) as never);
    try { expect(() => repository.load()).toThrow('injected replacement rename failure'); }
    finally { spy.mockRestore(); }
    expect(fs.existsSync(original)).toBe(false);
    expect(fs.readdirSync(folder).some((name) => name.startsWith('jobs.corrupt-') && fs.readFileSync(path.join(folder, name), 'utf8') === 'null')).toBe(true);
  });

  it('keeps a job queued and does not invoke the worker if running state cannot be persisted', async () => {
    let calls = 0;
    const repo: JobRepository = { load: () => [], save: (records) => { if (records.some((item) => item.status === 'running')) throw new Error('disk full'); } };
    const service = manager(async () => { calls += 1; return {}; }, repo);
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'queued');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(0);
    expect(service.get(created.id)?.status).toBe('queued');
  });

  it('creates and completes a job while persisting progress and result', async () => {
    const repo = new MemoryRepository();
    const service = manager(async (_job, context) => { context.progress(45, 'İşleniyor'); return { ok: true }; }, repo);
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    expect(service.get(created.id)).toMatchObject({ status: 'completed', progress: 100, result: { ok: true } });
    expect(repo.records[0]?.status).toBe('completed');
  });

  it('persists and completes texture-bake jobs through the existing job lifecycle', async () => {
    const repo = new MemoryRepository();
    const service = manager(async (job, context) => { expect(job.type).toBe('texture-bake'); context.progress(70, 'PNG hazırlanıyor'); return { bake: { texturePath: 'atlas.png' } }; }, repo);
    const created = service.create('texture-bake', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    expect(service.get(created.id)).toMatchObject({ type: 'texture-bake', status: 'completed', progress: 100, result: { bake: { texturePath: 'atlas.png' } } });
    expect(repo.records[0]?.id).toBe(created.id);
  });

  it('persists and completes PBR map jobs through the existing job lifecycle', async () => {
    const repo = new MemoryRepository();
    const service = manager(async (job, context) => { expect(job.type).toBe('pbr-map-generation'); context.progress(75, 'PBR PNG dosyaları yazılıyor'); return { pbr: { glbPath: 'mesh.glb' } }; }, repo);
    const created = service.create('pbr-map-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    expect(service.get(created.id)).toMatchObject({ type: 'pbr-map-generation', status: 'completed', progress: 100, result: { pbr: { glbPath: 'mesh.glb' } } });
    expect(repo.records[0]?.id).toBe(created.id);
  });

  it('persists model-quality jobs and preserves the opaque asset contract on explicit retry', async () => {
    const repo = new MemoryRepository(); let attempts = 0;
    const service = manager(async (job) => { attempts += 1; expect(job.type).toBe('model-quality'); if (attempts === 1) throw new Error('QUALITY_TEST_FAILURE'); return { status: 'completed' }; }, repo);
    const assetId = randomUUID();
    const inputProject = project();
    const created = service.create('model-quality', inputProject, TEST_SCOPE, { assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION });
    await waitFor(() => service.get(created.id)?.status === 'failed');
    expect(repo.records[0]?.input).toMatchObject({ assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION });
    const retried = service.retry(created.id, inputProject, TEST_SCOPE);
    await waitFor(() => service.get(retried.id)?.status === 'completed');
    expect(service.get(retried.id)?.input).toMatchObject({ assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION });
    expect(attempts).toBe(2);
  });

  it('keeps a failed generation in history and creates a linked new job ID for retry', async () => {
    const folder = temporaryDirectory(); const repo = new FileJobRepository(folder); let attempts = 0;
    const service = manager(async () => { attempts += 1; if (attempts === 1) throw new Error('HUNYUAN_INFERENCE_FAILED'); return { results: [{ glbPath: 'generated/retry.glb' }] }; }, repo);
    const original = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(original.id)?.status === 'failed');
    const retried = service.retryGeneration(original.id, original.input.project, TEST_SCOPE);
    expect(retried.id).not.toBe(original.id);
    expect(retried.retryOf).toBe(original.id);
    expect(service.get(original.id)?.status).toBe('failed');
    await waitFor(() => service.get(retried.id)?.status === 'completed');
    expect(service.get(original.id)).toMatchObject({ status: 'failed', error: { code: 'HUNYUAN_INFERENCE_FAILED' } });
    expect(service.get(retried.id)).toMatchObject({ status: 'completed', retryOf: original.id });
    const reopenedHistory = new FileJobRepository(folder).load();
    expect(reopenedHistory.map((job) => job.id)).toContain(original.id);
    expect(reopenedHistory.map((job) => job.id)).toContain(retried.id);
    expect(reopenedHistory.find((job) => job.id === original.id)).toMatchObject({ status: 'failed' });
    expect(reopenedHistory.find((job) => job.id === retried.id)).toMatchObject({ status: 'completed', retryOf: original.id });
    expect(toJobSummary(retried).retryOf).toBe(original.id);
  });

  it('does not allow a late worker progress callback to mutate a terminal job', async () => {
    let lateProgress!: (value: number, message: string) => void;
    const repo = new MemoryRepository();
    const service = manager(async (_job, context) => { lateProgress = context.progress; return { ok: true }; }, repo);
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    const before = structuredClone(service.get(created.id));
    lateProgress(99, 'late message');
    expect(service.get(created.id)).toEqual(before);
    expect(repo.records[0]).toEqual(before);
  });

  it('keeps job results main-process-only and scopes retrieval to the owning project', async () => {
    const service = manager(async () => ({ resultValue: 'kept' }));
    const input = project();
    const created = service.create('geometry-generation', input, TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    const job = service.get(created.id)!;
    expect(toJobSummary(job)).not.toHaveProperty('input');
    expect(toJobSummary(job)).not.toHaveProperty('result');
    expect(toJobSummary(job)).not.toHaveProperty('projectScopeId');
    expect(toJobSummary(job).hasResult).toBe(true);
    expect(service.getResult(created.id, TEST_SCOPE)).toEqual({ resultValue: 'kept' });
    expect(() => service.getResult(created.id, randomUUID())).toThrow('Görev sonucu bulunamadı');
    expect(() => service.getResultForActiveProject(created.id, randomUUID())).toThrow('Görev sonucu bulunamadı');
    expect(() => service.getResultForActiveProject(created.id, null)).toThrow('Önce sonucu görmek için ilgili projeyi açın');
    expect(service.getResultForActiveProject(created.id, TEST_SCOPE)).toEqual({ resultValue: 'kept' });
  });

  it('keeps the main-owned project identity for normal save and Save As operations', () => {
    const folder = temporaryDirectory();
    const active = project();
    const normalSave = saveProjectFile(path.join(folder, 'normal.my3d'), requireActiveProjectPayload(active, active.projectId), '0.3.0');
    const saveAs = saveProjectFile(path.join(folder, 'copy.my3d'), requireActiveProjectPayload({ ...active, metadata: { ...active.metadata, name: 'Copy' } }, active.projectId), '0.3.0');
    expect(openProjectFile(normalSave.path, '0.3.0').project.projectId).toBe(active.projectId);
    expect(openProjectFile(saveAs.path, '0.3.0').project.projectId).toBe(active.projectId);
    expect(() => requireActiveProjectPayload({ ...active, projectId: project().projectId }, active.projectId)).toThrow('açık proje oturumuyla eşleşmiyor');
  });

  it('authorizes the registered result IPC callback only for the current main-owned project session', async () => {
    const service = manager(async () => ({ privateResult: true }));
    const owner = project();
    const other = project();
    const created = service.create('geometry-generation', owner, TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    let activeScope: string | null = TEST_SCOPE;
    const ipcHandler = createJobResultIpcHandler(() => service, () => activeScope, (_job, value) => value);
    expect(ipcHandler({}, created.id)).toEqual({ privateResult: true });
    activeScope = randomUUID();
    expect(() => ipcHandler({}, created.id)).toThrow('Görev sonucu bulunamadı');
    activeScope = null;
    expect(() => ipcHandler({}, created.id)).toThrow('ilgili projeyi açın');
    activeScope = TEST_SCOPE;
    expect(() => ipcHandler({}, created.id, owner.projectId)).toThrow('ek veri kabul etmiyor');
    expect(() => ipcHandler({}, randomUUID())).toThrow('Görev sonucu bulunamadı');
  });

  it('keeps legacy jobs stored but unowned, unlisted, unretryable, and result-inaccessible', async () => {
    const repo = new MemoryRepository();
    const input = project();
    const stamp = new Date().toISOString();
    const legacy: JobRecord = { id: randomUUID(), type: 'geometry-generation', name: 'Legacy', status: 'completed', progress: 100, createdAt: stamp, startedAt: stamp, completedAt: stamp, updatedAt: stamp, projectId: input.projectId, input: { project: input }, cancelRequested: false, result: { legacyResult: true } };
    repo.records = [legacy];
    const service = manager(async () => ({}), repo);
    expect(service.legacyJobCount()).toBe(1);
    expect(service.list(TEST_SCOPE)).toEqual([]);
    expect(service.list()).toHaveLength(1);
    expect(repo.records[0]).toEqual(legacy);
    expect(() => service.getResultForActiveProject(legacy.id, TEST_SCOPE)).toThrow('Görev sonucu bulunamadı');
    expect(() => service.retry(legacy.id, input, TEST_SCOPE)).toThrow('kapsamı doğrulanmış');
    expect(() => service.cancel(legacy.id, TEST_SCOPE)).toThrow('bu proje oturumunda');
  });

  it('resumes only the active project scope and filters job lists by scope', async () => {
    const repo = new MemoryRepository();
    const stamp = new Date().toISOString();
    const scopeA = TEST_SCOPE;
    const scopeB = randomUUID();
    const makeQueued = (scope: string): JobRecord => {
      const input = project();
      return { id: randomUUID(), type: 'geometry-generation', name: scope, status: 'queued', progress: 0, createdAt: stamp, updatedAt: stamp, projectId: input.projectId, projectScopeId: scope, input: { project: input }, cancelRequested: false };
    };
    const [a, b] = [makeQueued(scopeA), makeQueued(scopeB)];
    repo.records = [a, b];
    let runs = 0;
    const service = manager(async () => { runs += 1; return {}; }, repo);
    expect(service.list(scopeA).map((job) => job.id)).toEqual([a.id]);
    service.resumeQueue(scopeA);
    await waitFor(() => service.get(a.id)?.status === 'completed');
    expect(service.get(b.id)?.status).toBe('queued');
    expect(runs).toBe(1);
    service.resumeQueue(scopeB);
    await waitFor(() => service.get(b.id)?.status === 'completed');
    expect(runs).toBe(2);
  });

  it('reports and rejects persistence errors during shutdown', async () => {
    const failing: JobRepository = { load: () => [], save: () => { throw new Error('disk full'); } };
    const notified: string[] = [];
    const service = new JobManager(failing, async () => ({}), 1, (message) => notified.push(message));
    service.initialize();
    await expect(service.shutdown()).rejects.toThrow('Kapanış sırasında');
    expect(notified.length).toBeGreaterThan(0);
  });

  it.each(['writeFileSync', 'fsyncSync', 'renameSync'] as const)('keeps startup recovery memory and disk unchanged on %s failure', (method) => {
    const folder = temporaryDirectory();
    const repository = new FileJobRepository(folder);
    const input = project();
    const stamp = new Date().toISOString();
    const running: JobRecord = { id: randomUUID(), type: 'geometry-generation', name: 'Interrupted', status: 'running', progress: 20, createdAt: stamp, startedAt: stamp, updatedAt: stamp, projectId: input.projectId, input: { project: input }, cancelRequested: false };
    repository.save([running]);
    const service = new JobManager(repository, async () => ({}));
    const spy = vi.spyOn(fs, method).mockImplementation((() => { throw new Error('injected recovery failure'); }) as never);
    try {
      expect(() => service.initialize()).toThrow('kurtarma durumu diske kaydedilemedi');
      expect(service.list()).toEqual([]);
    } finally { spy.mockRestore(); }
    expect(repository.load()).toMatchObject([{ id: running.id, status: 'running' }]);
  });

  it('does not enqueue the same active operation twice', async () => {
    const service = manager((_job, context) => new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })));
    const input = project();
    const first = service.create('geometry-generation', input, TEST_SCOPE);
    const second = service.create('geometry-generation', input, TEST_SCOPE);
    expect(second.id).toBe(first.id);
  });

  it('processes queued jobs in FIFO order with concurrency one', async () => {
    const started: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const service = manager(async (job) => { started.push(job.id); if (started.length === 1) await firstGate; return {}; });
    const first = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => started.length === 1);
    const second = service.create('texture-generation', project(), TEST_SCOPE);
    expect(service.get(second.id)?.status).toBe('queued');
    releaseFirst();
    await waitFor(() => service.get(second.id)?.status === 'completed');
    expect(started).toEqual([first.id, second.id]);
  });

  it('records executor crashes as safe failed state', async () => {
    const service = manager(async () => { throw new Error('WORKER_EXIT'); });
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'failed');
    expect(service.get(created.id)?.error).toEqual({ code: 'WORKER_EXIT', message: 'Görev tamamlanamadı. Worker ve hata kodu uygulama günlüklerine yazıldı.' });
  });

  it('cancels a running job through its abort signal', async () => {
    const service = manager((_job, context) => new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })));
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'running');
    service.cancel(created.id, TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'cancelled');
  });

  it('only retries a failed job after an explicit retry request', async () => {
    let runs = 0;
    const service = manager(async () => { runs += 1; if (runs === 1) throw new Error('WORKER_EXIT'); return { recovered: true }; });
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'failed');
    expect(runs).toBe(1);
    service.retry(created.id, service.get(created.id)!.input.project, TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'completed');
    expect(runs).toBe(2);
  });

  it('recovers queued jobs paused and marks interrupted running work failed without rerunning terminal jobs', async () => {
    const repo = new MemoryRepository();
    const stamp = new Date().toISOString();
    const make = (status: JobRecord['status']): JobRecord => { const input = project(); return { id: randomUUID(), type: 'geometry-generation', name: status, status, progress: status === 'running' ? 40 : status === 'completed' ? 100 : 0, createdAt: stamp, updatedAt: stamp, startedAt: ['running', 'completed', 'failed'].includes(status) ? stamp : undefined, completedAt: ['completed', 'failed'].includes(status) ? stamp : undefined, projectId: input.projectId, projectScopeId: TEST_SCOPE, input: { project: input }, cancelRequested: false, result: status === 'completed' ? { okay: true } : undefined, error: status === 'failed' ? { code: 'TEST_FAILURE', message: 'Failed test task' } : undefined }; };
    repo.records = [make('queued'), make('running'), make('completed'), make('failed')];
    let runs = 0;
    const service = manager(async () => { runs += 1; return {}; }, repo);
    expect(service.list().some((job) => job.status === 'failed' && job.error?.code === 'APP_INTERRUPTED')).toBe(true);
    expect(runs).toBe(0);
    service.resumeQueue(TEST_SCOPE);
    await waitFor(() => service.list().filter((job) => job.status === 'completed').length === 2);
    expect(runs).toBe(1);
  });

  it('quarantines malformed JSON without losing the original store', () => {
    const folder = temporaryDirectory();
    const file = path.join(folder, 'jobs.json');
    fs.writeFileSync(file, '{broken', 'utf8');
    expect(new FileJobRepository(folder).load()).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe('[]');
    expect(fs.readdirSync(folder).some((name) => name.startsWith('jobs.corrupt-') && fs.readFileSync(path.join(folder, name), 'utf8') === '{broken')).toBe(true);
  });

  it.each(['writeFileSync', 'fsyncSync', 'renameSync'] as const)('cleans temp file after repository %s failure', (method) => {
    const folder = temporaryDirectory();
    const repository = new FileJobRepository(folder);
    const spy = vi.spyOn(fs, method).mockImplementation((() => { throw new Error('injected failure'); }) as never);
    try { expect(() => repository.save([])).toThrow('injected failure'); }
    finally { spy.mockRestore(); }
    expect(fs.readdirSync(folder).filter((name) => name.startsWith('.jobs-') && name.endsWith('.tmp'))).toEqual([]);
  });

  it('applies terminal history retention while preserving queued work', () => {
    const folder = temporaryDirectory();
    const repository = new FileJobRepository(folder);
    const base = project();
    const stamp = new Date().toISOString();
    const record = (id: string, status: JobRecord['status'], updatedAt: string): JobRecord => ({ id, type: 'geometry-generation', name: id, status, progress: status === 'completed' ? 100 : 0, createdAt: stamp, updatedAt, startedAt: status === 'completed' ? stamp : undefined, completedAt: status === 'completed' ? updatedAt : undefined, result: status === 'completed' ? { okay: true } : undefined, projectId: base.projectId, projectScopeId: TEST_SCOPE, input: { project: base }, cancelRequested: false });
    repository.save([record(randomUUID(), 'completed', '2000-01-01T00:00:00.000Z'), record(randomUUID(), 'completed', stamp), record(randomUUID(), 'queued', '2000-01-01T00:00:00.000Z')]);
    const loaded = repository.load();
    expect(loaded).toHaveLength(2);
    expect(loaded.some((job) => job.status === 'queued')).toBe(true);
  });

  it('rejects invalid state transitions and a full active queue', async () => {
    const service = manager((_job, context) => new Promise((_resolve, reject) => context.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })));
    const created = service.create('geometry-generation', project(), TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'running');
    expect(() => service.retry(created.id, project(), TEST_SCOPE)).toThrow();
    await waitFor(() => service.get(created.id)?.status === 'running');
    for (let index = 0; index < 99; index += 1) service.create('texture-generation', project(), TEST_SCOPE);
    expect(() => service.create('geometry-generation', project(), TEST_SCOPE)).toThrow('Görev kuyruğu dolu');
    service.cancel(created.id, TEST_SCOPE);
    await waitFor(() => service.get(created.id)?.status === 'cancelled');
  });
});

describe('worker protocol and process controls', () => {
  const jobId = '00000000-0000-4000-8000-000000000001';
  const options = (signal = new AbortController().signal, timeoutMs = 3_000) => ({ jobId, args: ['-e', `console.log(JSON.stringify({type:'progress',jobId:'${jobId}',progress:55,message:'Çalışıyor'})); console.log(JSON.stringify({type:'completed',jobId:'${jobId}',result:{}}));`], cwd: process.cwd(), timeoutMs, signal, onMessage: () => undefined, onWorker: () => undefined });

  it('runs the approved worker executable with validated structured messages', async () => {
    const worker = new WorkerManager();
    const ids: Array<string | undefined> = [];
    await expect(worker.run(process.execPath, { ...options(), onWorker: (id) => { ids.push(id); } })).resolves.toBeUndefined();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(/^worker-/);
    expect(ids[1]).toBeUndefined();
  });

  it('kills the spawned worker when worker ID persistence aborts inside onWorker', async () => {
    const folder = temporaryDirectory();
    const marker = path.join(folder, 'should-not-run.txt');
    const worker = new WorkerManager();
    const controller = new AbortController();
    const script = `setTimeout(()=>require('fs').writeFileSync(process.argv[1],'alive'),500)`;
    const pending = worker.run(process.execPath, { ...options(controller.signal, 3_000), args: ['-e', script, marker], onWorker: (id) => { if (id) controller.abort(); } });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await new Promise((resolve) => setTimeout(resolve, 550));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('cleans up when worker tracking callback throws', async () => {
    const folder = temporaryDirectory();
    const marker = path.join(folder, 'callback-error.txt');
    const worker = new WorkerManager();
    const script = `setTimeout(()=>require('fs').writeFileSync(process.argv[1],'alive'),500)`;
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', script, marker], onWorker: (id) => { if (id) throw new Error('store failed'); } })).rejects.toThrow('WORKER_TRACKING_FAILED');
    await new Promise((resolve) => setTimeout(resolve, 550));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('does not spawn a worker for an already aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const worker = new WorkerManager();
    await expect(worker.run(process.execPath, options(controller.signal))).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reports worker timeouts', async () => {
    const worker = new WorkerManager();
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', 'setTimeout(()=>{},5000)'], timeoutMs: 150 })).rejects.toThrow('WORKER_TIMEOUT');
  });

  it('reports nonzero worker exits', async () => {
    const worker = new WorkerManager();
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', 'process.exit(7)'] })).rejects.toThrow('WORKER_EXIT');
  });

  it('rejects malformed worker JSON and out-of-range progress', async () => {
    const worker = new WorkerManager();
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', `console.log('{"type":');`] })).rejects.toThrow('WORKER_INVALID_JSON');
    const invalid = `console.log(JSON.stringify({type:'progress',jobId:'${jobId}',progress:101,message:'x'}));`;
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', invalid] })).rejects.toThrow('WORKER_INVALID_PROGRESS');
  });

  it.each([
    ['duplicate completion', `console.log(JSON.stringify({type:'completed',jobId:'${jobId}',result:{}})); console.log(JSON.stringify({type:'completed',jobId:'${jobId}',result:{}}));`],
    ['progress after completion', `console.log(JSON.stringify({type:'completed',jobId:'${jobId}',result:{}})); console.log(JSON.stringify({type:'progress',jobId:'${jobId}',progress:99,message:'late'}));`],
    ['mismatched job ID', `console.log(JSON.stringify({type:'progress',jobId:'00000000-0000-4000-8000-000000000002',progress:1,message:'wrong job'}));`],
  ])('rejects %s worker messages', async (_name, script) => {
    const worker = new WorkerManager();
    const expected = _name === 'mismatched job ID' ? 'WORKER_JOB_MISMATCH' : 'WORKER_MESSAGE_AFTER_COMPLETION';
    await expect(worker.run(process.execPath, { ...options(), args: ['-e', script] })).rejects.toThrow(expected);
  });

  it('terminates a worker when its job signal is aborted', async () => {
    const worker = new WorkerManager();
    const controller = new AbortController();
    const pending = worker.run(process.execPath, { ...options(controller.signal, 3_000), args: ['-e', 'setTimeout(()=>{},5000)'] });
    setTimeout(() => controller.abort(), 100);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('lets cancellation win if it arrives after completion output but before process close', async () => {
    const worker = new WorkerManager();
    const controller = new AbortController();
    const pending = worker.run(process.execPath, { ...options(controller.signal, 3_000), args: ['-e', `console.log(JSON.stringify({type:'completed',jobId:'${jobId}',result:{}})); setTimeout(()=>{},500);`] });
    setTimeout(() => controller.abort(), 80);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('validates task payloads, IDs, and IPC sender frames', () => {
    const input = project();
    expect(validateJobRequest('geometry-generation', input).project.projectId).toBe(input.projectId);
    expect(() => validateJobRequest('arbitrary-command', input)).toThrow();
    expect(() => validateJobRequest('geometry-generation', { projectId: 'bad' })).toThrow();
    expect(() => validateJobId('not-a-uuid')).toThrow();
    expect(isTrustedIpcSender('http://localhost.evil:5173/', true, true, '')).toBe(false);
    expect(isTrustedIpcSender('http://localhost:5173/', false, true, '')).toBe(false);
  });

  it('validates persisted geometry and texture result shapes', () => {
    const input = project();
    input.sources = ['C:\\source.png'];
    input.generation = { output: 'C:\\generated\\job', glbPath: 'C:\\generated\\job\\mesh.glb', generatedAt: new Date().toISOString(), engine: 'hunyuan3d', approved: true };
    const generation = { output: 'C:\\generated\\job', glbPath: 'C:\\generated\\job\\mesh.glb', generatedAt: new Date().toISOString(), engine: 'hunyuan3d', sourceImage: input.sources[0], approved: false, qualityReport: { geometry: 80, texture: 0, similarity: 0, watertight: true, vertices: 100, faces: 90, warnings: [] } };
    expect(validateJobResult('geometry-generation', input, { results: [generation] })).toMatchObject({ results: [generation] });
    expect(() => validateJobResult('geometry-generation', input, { results: [{ ...generation, sourceImage: 'C:\\other.png' }] })).toThrow();
    expect(validateJobResult('texture-generation', input, { texture: { objPath: '', texturePath: 'C:\\generated\\palette.png', glbPath: 'C:\\generated\\mesh.glb', generatedAt: new Date().toISOString() } })).toBeTruthy();
  });

  it('validates UV-gated texture bake requests and result metadata', () => {
    const input = project();
    input.generation = { output: 'C:\\generated\\job', glbPath: 'C:\\generated\\mesh.glb', generatedAt: new Date().toISOString(), engine: 'hunyuan3d', approved: true, texture: { objPath: '', texturePath: 'C:\\generated\\uv.png', glbPath: 'C:\\generated\\uv.glb', generatedAt: new Date().toISOString(), uv: { resolution: 1024, paddingPixels: 5, meshCount: 1, inputVertexCount: 3, inputFaceCount: 1, outputVertexCount: 3, outputFaceCount: 1, preservedExisting: false, withinBounds: true, chartCount: 1, atlasUtilization: .5, elapsedMs: 2, peakWorkingSetBytes: 4096 } } };
    expect(validateJobRequest('texture-bake', input).type).toBe('texture-bake');
    expect(() => validateJobRequest('texture-bake', { ...input, generation: { ...input.generation, texture: undefined } })).toThrow();
    const bake = { glbPath: 'C:\\generated\\baked.glb', texturePath: 'C:\\generated\\baked.png', resolution: 1024, paddingPixels: 5, meshCount: 1, faceCount: 1, paintedPixelCount: 30, bakedMaterialIds: ['material-0'], hasTransparency: false, elapsedMs: 10, peakWorkingSetBytes: 8192 };
    expect(validateJobResult('texture-bake', input, { bake })).toMatchObject({ bake });
    expect(() => validateJobResult('texture-bake', input, { bake: { ...bake, resolution: 256 } })).toThrow();
  });

  it('validates UV-gated PBR map jobs and result metadata', () => {
    const input = project();
    input.generation = { output: 'C:\\generated\\job', glbPath: 'C:\\generated\\mesh.glb', generatedAt: new Date().toISOString(), engine: 'hunyuan3d', approved: true, texture: { objPath: '', texturePath: 'C:\\generated\\uv.png', glbPath: 'C:\\generated\\uv.glb', generatedAt: new Date().toISOString(), uv: { resolution: 1024, paddingPixels: 5, meshCount: 1, inputVertexCount: 3, inputFaceCount: 1, outputVertexCount: 3, outputFaceCount: 1, preservedExisting: false, withinBounds: true, chartCount: 1, atlasUtilization: .5, elapsedMs: 2, peakWorkingSetBytes: 4096 } } };
    expect(validateJobRequest('pbr-map-generation', input).type).toBe('pbr-map-generation');
    const pbr = { glbPath: 'C:\\generated\\pbr.glb', metallicRoughnessPath: 'C:\\generated\\mr.png', normalPath: 'C:\\generated\\normal.png', resolution: 1024, paddingPixels: 5, meshCount: 1, faceCount: 1, coveredTexelCount: 30, elapsedMs: 12, peakWorkingSetBytes: 8192 };
    expect(validateJobResult('pbr-map-generation', input, { pbr })).toMatchObject({ pbr });
    expect(() => validateJobResult('pbr-map-generation', input, { pbr: { ...pbr, normalPath: '' } })).toThrow();
  });
});
