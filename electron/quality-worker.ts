import { parentPort, workerData } from 'node:worker_threads';
import { analyzeGlb } from './quality-analysis';
import { validateGlbBytes } from './security';

async function main(): Promise<void> {
  const port = parentPort;
  if (!port) throw new Error('WORKER_INVALID_CONTEXT');
  const input = workerData as { jobId?: unknown; bytes?: unknown; context?: { analysisId?: unknown; projectScopeId?: unknown; assetId?: unknown; analysisProfile?: unknown } };
  const jobId = input?.jobId;
  try {
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    if (typeof jobId !== 'string' || !uuid.test(jobId) || !(input.bytes instanceof Uint8Array) || !input.context || typeof input.context.analysisId !== 'string' || !uuid.test(input.context.analysisId) || typeof input.context.projectScopeId !== 'string' || !uuid.test(input.context.projectScopeId) || typeof input.context.assetId !== 'string' || !uuid.test(input.context.assetId) || input.context.analysisProfile !== 'default-v1') throw new Error('WORKER_INVALID_INPUT');
    const bytes = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
    validateGlbBytes(bytes);
    const result = await analyzeGlb(bytes, { analysisId: input.context.analysisId, projectScopeId: input.context.projectScopeId, assetId: input.context.assetId, analysisProfile: input.context.analysisProfile }, { onProgress: (progress, message) => port.postMessage({ type: 'progress', jobId, progress, message }) });
    port.postMessage({ type: 'completed', jobId, result });
    port.close();
  } catch (error) {
    const raw = error instanceof Error && /^[A-Z0-9_]{1,64}$/.test(error.message) ? error.message : 'QUALITY_ANALYSIS_FAILED';
    port.postMessage({ type: 'failed', jobId: typeof jobId === 'string' ? jobId : '', error: { code: raw, message: 'Kalite analizi worker tarafından tamamlanamadı.' } });
    port.close();
  }
}

void main();
