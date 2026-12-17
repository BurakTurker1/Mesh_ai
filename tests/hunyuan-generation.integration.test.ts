import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectDocument } from '../src/project-core';
import { JobManager } from '../electron/job-manager';
import { JobExecutor } from '../electron/job-executor';
import { JobRepository } from '../electron/job-repository';
import { WorkerManager } from '../electron/worker-manager';
import type { JobRecord, WorkerMessage } from '../src/job-types';
import { openProjectFile, readProjectAssetFile, saveProjectFile } from '../electron/project-management';
import { validateGlbHeader } from '../electron/security';

const enabled = process.env.M06_REAL_HUNYUAN === '1';
class MemoryRepository implements JobRepository {
  jobs: JobRecord[] = [];
  load() { return structuredClone(this.jobs); }
  save(jobs: JobRecord[]) { this.jobs = structuredClone(jobs); }
}
const managers: JobManager[] = [];
afterAll(async () => { for (const manager of managers.splice(0)) await manager.shutdown(); });

describe('real Hunyuan3D generation job integration', () => {
  it.runIf(enabled)('runs the real GPU worker, preserves its job ID, and stores its GLB in a movable .my3d project', async () => {
    const root = path.resolve('generated', `m06-02-real-${Date.now()}`);
    fs.mkdirSync(root, { recursive: true });
    const image = path.resolve('runtime/hunyuan3d/test-input/blue-ceramic-vase.png');
    const input = path.join(root, 'source.png'); const glbPath = path.join(root, 'geometry', 'mesh.glb');
    fs.copyFileSync(image, input);
    const workerPath = path.resolve('scripts/hunyuan-shape.py');
    const python = path.resolve('runtime/hunyuan3d/Scripts/python.exe');
    const workerManager = new WorkerManager();
    const project = createProjectDocument('M06-02 real inference', 'm06-02-real-inference', '0.3.0');
    project.sources = [image];
    const executor = new JobExecutor({
      'geometry-generation': async (_job, context) => {
        await workerManager.run(python, {
          jobId: context.id,
          args: [workerPath, input, glbPath, '--job-id', context.id],
          cwd: path.resolve('.'), timeoutMs: 30 * 60_000, signal: context.signal,
          onWorker: context.worker,
          onMessage: (message: WorkerMessage) => { if (message.type === 'progress') context.progress(message.progress, message.message); },
          onStderr: (chunk) => console.error(`[M06-02:${context.id}] ${chunk.slice(-2048).trimEnd()}`),
        });
        validateGlbHeader(glbPath);
        const stat = fs.statSync(glbPath);
        if (stat.size > 100 * 1024 * 1024) throw new Error('HUNYUAN_OUTPUT_TOO_LARGE');
        return { results: [{ output: root, glbPath, generatedAt: new Date().toISOString(), engine: 'hunyuan3d', sourceImage: image, approved: false, qualityReport: { geometry: 0, texture: 0, similarity: 0, watertight: false, vertices: 0, faces: 0, warnings: [] } }] };
      },
    });
    const manager = new JobManager(new MemoryRepository(), executor, 1);
    managers.push(manager); manager.initialize();
    const job = manager.create('geometry-generation', project, '00000000-0000-4000-8000-000000000099');
    await waitFor(() => manager.get(job.id)?.status === 'completed', 30 * 60_000);
    const completed = manager.get(job.id)!;
    expect(completed.id).toBe(job.id);
    expect(completed.type).toBe('geometry-generation');
    expect(completed.progress).toBe(100);
    expect(completed.workerId).toBeUndefined();
    const result = completed.result as { results: Array<{ output: string; glbPath: string; generatedAt: string; engine: 'hunyuan3d'; sourceImage: string; approved: false; qualityReport: NonNullable<typeof project.qualityReport> }> };
    project.generation = result.results[0];
    const projectFile = path.join(root, 'result.my3d');
    saveProjectFile(projectFile, project, '0.3.0', undefined, (file) => fs.readFileSync(file));
    const reopened = openProjectFile(projectFile, '0.3.0').project;
    const asset = reopened.generation!.archiveAsset!;
    const embedded = readProjectAssetFile(projectFile, asset.sha256);
    expect(embedded.length).toBe(fs.statSync(glbPath).size);
    expect(embedded.toString('ascii', 0, 4)).toBe('glTF');
    expect(fs.statSync(projectFile).size).toBeGreaterThan(1024 * 1024);
    console.info(`[M06-02-RESULT] job=${job.id} glbBytes=${embedded.length} project=${projectFile}`);
  }, 30 * 60_000);
});

function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      if (predicate()) { resolve(); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error('Timed out waiting for real Hunyuan3D job')); return; }
      setTimeout(poll, 250);
    };
    poll();
  });
}
