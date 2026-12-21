import { afterEach, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { IpcMainInvokeEvent } from 'electron';
import { createProjectDocument } from '../src/project-core';
import type { JobRecord } from '../src/job-types';
import { QUALITY_ANALYZER_VERSION, QUALITY_PARSER_VERSION } from '../src/quality-types';
import { validateQualityJobResult } from '../electron/job-result-validation';
import { createQualityAssetId, listQualityAssets, resolveQualityAsset } from '../electron/quality-assets';
import { createQualityAssetsIpcHandler, createQualityJobIpcHandler, createQualityRetryIpcHandler } from '../electron/quality-session';
import { captureQualitySource, verifyQualitySourceUnchanged } from '../electron/quality-source';
import { runQualityAnalysisWorker } from '../electron/quality-worker-runner';
import { buildGlb } from './quality-fixtures';
import { registerSecureIpcHandler, type InvokeListener } from '../electron/secure-ipc';

const scopeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const scopeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const project = createProjectDocument('M04 integration', '11111111-1111-4111-8111-111111111111', '0.3.0');
const jobId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const assetId = createQualityAssetId(scopeA, jobId, 0);
const jobs: JobRecord[] = [{ id: jobId, type: 'geometry-generation', name: 'Geometry', status: 'completed', progress: 100, createdAt: '2026-01-01T00:00:00.000Z', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:01:00.000Z', updatedAt: '2026-01-01T00:01:00.000Z', projectId: project.projectId, projectScopeId: scopeA, input: { project }, cancelRequested: false, result: { results: [{ glbPath: 'C:\\models\\mesh.glb', generatedAt: '2026-01-01T00:01:00.000Z' }] } }];
const fixture = buildGlb({ primitives: [{ positions: [0,0,0, 1,0,0, 0,1,0], indices: [0,1,2] }] });
const tempDirs: string[] = [];
function tempDir() { const value = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-quality-')); tempDirs.push(value); return value; }

class FakeIpcMain {
  readonly handlers = new Map<string, InvokeListener>();
  handle(channel: string, listener: InvokeListener) { this.handlers.set(channel, listener); }
  invoke(channel: string, event: IpcMainInvokeEvent, ...args: unknown[]) { return this.handlers.get(channel)!(event, ...args); }
}
const trustedFrame = { url: 'http://127.0.0.1:5173/' };
const trustedEvent = { senderFrame: trustedFrame, sender: { mainFrame: trustedFrame } } as unknown as IpcMainInvokeEvent;
function register(ipc: FakeIpcMain, channel: string, callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) {
  registerSecureIpcHandler(ipc, channel, callback, (event) => { if (event.senderFrame?.url !== 'http://127.0.0.1:5173/' || event.senderFrame !== event.sender.mainFrame) throw new Error('Yetkisiz uygulama isteği.'); });
}

afterEach(() => { for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe('M04 quality integration', () => {
  it('derives stable asset identities from the main-owned project scope and isolates duplicate project IDs', () => {
    const sameProjectId = { ...jobs[0], projectScopeId: scopeB };
    const idA = createQualityAssetId(scopeA, jobId, 0);
    const idB = createQualityAssetId(scopeB, jobId, 0);
    expect(idA).not.toBe(idB);
    expect(listQualityAssets(jobs, scopeA)).toHaveLength(1);
    expect(resolveQualityAsset(jobs, scopeA, idA)?.project.projectId).toBe(project.projectId);
    expect(resolveQualityAsset([sameProjectId], scopeB, idA)).toBeUndefined();
    expect(resolveQualityAsset([sameProjectId], scopeB, idB)?.sourceJob.projectId).toBe(project.projectId);
  });

  it('registers production quality IPC handlers that reject scope, path, extra arguments, and cross-project asset access', async () => {
    const ipc = new FakeIpcMain(); let activeScope: string | null = scopeA; const created: unknown[] = []; const retried: unknown[] = [];
    const resolver = (id: string, scope: string) => resolveQualityAsset(jobs, scope, id);
    register(ipc, 'quality:assets', createQualityAssetsIpcHandler(() => activeScope, (scope) => listQualityAssets(jobs, scope)));
    register(ipc, 'quality:create', createQualityJobIpcHandler(() => activeScope, resolver, (assetProject, scope, request) => { created.push({ projectId: assetProject.projectId, scope, request }); return { id: 'new' }; }));
    register(ipc, 'quality:retry', createQualityRetryIpcHandler(() => activeScope, (id) => id === jobId ? ({ ...jobs[0], type: 'model-quality', status: 'failed', input: { project, assetId } } as JobRecord) : undefined, resolver, (id, retryProject, scope) => { retried.push({ id, projectId: retryProject.projectId, scope }); return { id }; }));
    await expect(ipc.invoke('quality:assets', trustedEvent)).resolves.toHaveLength(1);
    await expect(ipc.invoke('quality:create', trustedEvent, { assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION })).resolves.toEqual({ id: 'new' });
    await expect(ipc.invoke('quality:create', trustedEvent, { assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION, path: 'C:\\secret.glb' })).rejects.toThrow('geçersiz');
    await expect(ipc.invoke('quality:create', trustedEvent, { assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION }, scopeA)).rejects.toThrow('ek veri');
    await expect(ipc.invoke('quality:retry', trustedEvent, jobId)).resolves.toEqual({ id: jobId });
    activeScope = scopeB;
    await expect(ipc.invoke('quality:create', trustedEvent, { assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION })).rejects.toThrow('bulunamadı');
    await expect(ipc.invoke('quality:assets', trustedEvent)).resolves.toEqual([]);
    await expect(ipc.invoke('quality:retry', trustedEvent, jobId)).rejects.toThrow('bu proje kapsamında');
    expect(created).toHaveLength(1); expect(retried).toEqual([{ id: jobId, projectId: project.projectId, scope: scopeA }]);
  });

  it('keeps the original GLB unchanged and detects path content changes around analysis', async () => {
    const root = tempDir(); const file = path.join(root, 'model.glb'); fs.writeFileSync(file, fixture);
    const snapshot = await captureQualitySource(root, file, new AbortController().signal);
    expect(snapshot.bytes).toEqual(fixture);
    expect(await verifyQualitySourceUnchanged(root, snapshot, new AbortController().signal)).toBe(createHash('sha256').update(fixture).digest('hex'));
    expect(fs.readFileSync(file)).toEqual(fixture);
    fs.writeFileSync(file, Buffer.from(fixture).fill(0, 0, 4));
    await expect(verifyQualitySourceUnchanged(root, snapshot, new AbortController().signal)).rejects.toThrow('SOURCE_CHANGED_DURING_ANALYSIS');
  });

  it('rejects paths outside the generated root and hard-linked source files', async (context) => {
    const root = tempDir(); const outside = path.join(path.dirname(root), `outside-${randomUUID()}.glb`); fs.writeFileSync(outside, fixture);
    await expect(captureQualitySource(root, outside, new AbortController().signal)).rejects.toThrow('QUALITY_ASSET_PATH_INVALID');
    const inside = path.join(root, 'model.glb'); fs.writeFileSync(inside, fixture);
    const linked = path.join(root, 'linked.glb');
    try { fs.linkSync(inside, linked); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(String(code))) {
        context.skip(`Hard links are unavailable in this Windows test environment (${code}).`);
      }
      throw error;
    }
    await expect(captureQualitySource(root, linked, new AbortController().signal)).rejects.toThrow('QUALITY_SOURCE_HARDLINK');
    fs.rmSync(outside, { force: true });
  });

  it('rejects a symlink source when the Windows filesystem permits creating one', async (context) => {
    const root = tempDir(); const outside = path.join(path.dirname(root), `outside-link-${randomUUID()}.glb`); const link = path.join(root, 'linked.glb'); fs.writeFileSync(outside, fixture);
    try { fs.symlinkSync(outside, link, 'file'); }
    catch (error) { fs.rmSync(outside, { force: true }); const code = (error as NodeJS.ErrnoException).code; if (['EPERM', 'EACCES', 'ENOTSUP'].includes(String(code))) context.skip(); throw error; }
    try { await expect(captureQualitySource(root, link, new AbortController().signal)).rejects.toThrow('QUALITY_ASSET_REPARSE_POINT'); }
    finally { fs.rmSync(outside, { force: true }); }
  });

  it('runs the actual quality worker off-thread and validates its scoped result before renderer projection', async () => {
    const output = tempDir();
    execFileSync(process.execPath, [path.join(process.cwd(), 'node_modules', 'tsup', 'dist', 'cli-default.js'), path.join(process.cwd(), 'electron', 'quality-worker.ts'), '--format', 'cjs', '--out-dir', output, '--platform', 'node', '--target', 'node22'], { cwd: process.cwd(), stdio: 'pipe' });
    const workerScript = path.join(output, 'quality-worker.js');
    const report = await runQualityAnalysisWorker({ workerScript, jobId: randomUUID(), bytes: Buffer.from(fixture), context: { analysisId: randomUUID(), projectScopeId: scopeA, assetId, analysisProfile: 'default-v1' }, signal: new AbortController().signal, onProgress: () => undefined, onWorker: () => undefined });
    const qualityJob: JobRecord = { ...jobs[0], id: randomUUID(), type: 'model-quality', name: 'QC', status: 'completed', progress: 100, projectScopeId: scopeA, input: { project, assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION }, result: report };
    const safe = validateQualityJobResult(qualityJob, report);
    expect(report.parserVersion).toBe(QUALITY_PARSER_VERSION);
    expect(report.status).toBe('completed');
    expect(safe).not.toHaveProperty('projectScopeId');
    expect(safe).not.toHaveProperty('sourcePath');
    const controller = new AbortController();
    const cancelled = runQualityAnalysisWorker({ workerScript, jobId: randomUUID(), bytes: Buffer.from(fixture), context: { analysisId: randomUUID(), projectScopeId: scopeA, assetId, analysisProfile: 'default-v1' }, signal: controller.signal, onProgress: () => undefined, onWorker: () => undefined });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  }, 15_000);

  it('terminates a quality worker that does not respond before the bounded timeout', async () => {
    const directory = tempDir(); const workerScript = path.join(directory, 'timeout-worker.cjs');
    fs.writeFileSync(workerScript, "require('node:worker_threads').parentPort; setInterval(() => {}, 1000);", 'utf8');
    await expect(runQualityAnalysisWorker({ workerScript, jobId: randomUUID(), bytes: Buffer.from(fixture), context: { analysisId: randomUUID(), projectScopeId: scopeA, assetId, analysisProfile: 'default-v1' }, signal: new AbortController().signal, onProgress: () => undefined, onWorker: () => undefined, timeoutMs: 100 })).rejects.toThrow('WORKER_TIMEOUT');
  });
});
