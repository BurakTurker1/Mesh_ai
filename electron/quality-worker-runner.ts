import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import type { QualityAnalysis, QualityAnalysisContext } from './quality-analysis';
import { QUALITY_LIMITS } from './quality-analysis';

export type QualityWorkerOptions = {
  workerScript: string;
  jobId: string;
  bytes: Buffer;
  context: QualityAnalysisContext;
  signal: AbortSignal;
  onProgress(progress: number, message: string): void;
  onWorker(workerId: string | undefined): void;
  timeoutMs?: number;
};

export function runQualityAnalysisWorker(options: QualityWorkerOptions): Promise<QualityAnalysis> {
  if (options.signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  const timeoutMs = options.timeoutMs ?? QUALITY_LIMITS.totalMs + 5_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 130_000) return Promise.reject(new Error('WORKER_INVALID_TIMEOUT'));
  const transferable = options.bytes.byteOffset === 0 && options.bytes.byteLength === options.bytes.buffer.byteLength
    ? new Uint8Array(options.bytes.buffer as ArrayBuffer)
    : new Uint8Array(options.bytes);
  const worker = new Worker(options.workerScript, {
    workerData: { jobId: options.jobId, bytes: transferable, context: options.context },
    transferList: [transferable.buffer as ArrayBuffer],
    resourceLimits: { maxOldGenerationSizeMb: 1024, maxYoungGenerationSizeMb: 128, stackSizeMb: 8 },
  });
  const workerId = `quality-worker-${worker.threadId || randomUUID()}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    let completed = false;
    let result: QualityAnalysis | undefined;
    let forcedError: Error | undefined;
    const timer = setTimeout(() => terminate(new Error('WORKER_TIMEOUT')), timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      options.signal.removeEventListener('abort', abort);
      try { options.onWorker(undefined); } catch { /* state notification cannot block worker cleanup */ }
    };
    const settle = (error?: Error, value?: QualityAnalysis) => {
      if (settled) return;
      settled = true;
      cleanup();
      error ? reject(error) : resolve(value!);
    };
    const terminate = (error: Error) => {
      if (forcedError || settled) return;
      forcedError = error;
      void worker.terminate().finally(() => settle(forcedError));
    };
    const abort = () => terminate(new DOMException('Aborted', 'AbortError'));
    options.signal.addEventListener('abort', abort, { once: true });
    worker.on('message', (message: unknown) => {
      if (settled || forcedError) return;
      try {
        if (!message || typeof message !== 'object' || Array.isArray(message) || (message as { jobId?: unknown }).jobId !== options.jobId) throw new Error('WORKER_JOB_MISMATCH');
        const value = message as Record<string, unknown>;
        if (completed) throw new Error('WORKER_MESSAGE_AFTER_COMPLETION');
        if (value.type === 'progress') {
          if (!Number.isInteger(value.progress) || Number(value.progress) < 0 || Number(value.progress) > 100 || typeof value.message !== 'string' || value.message.length > 160) throw new Error('WORKER_INVALID_PROGRESS');
          options.onProgress(Number(value.progress), value.message);
          return;
        }
        if (value.type === 'failed') throw new Error(value.error && typeof value.error === 'object' && 'code' in value.error && typeof value.error.code === 'string' ? value.error.code : 'WORKER_INVALID_ERROR');
        if (value.type !== 'completed' || !value.result || typeof value.result !== 'object' || Array.isArray(value.result)) throw new Error('WORKER_INVALID_RESULT');
        if (Buffer.byteLength(JSON.stringify(value.result), 'utf8') > QUALITY_LIMITS.maxResultBytes) throw new Error('WORKER_INVALID_RESULT');
        completed = true;
        result = value.result as QualityAnalysis;
      } catch (error) {
        terminate(error instanceof Error ? error : new Error('WORKER_INVALID_MESSAGE'));
      }
    });
    worker.on('messageerror', () => terminate(new Error('WORKER_INVALID_MESSAGE')));
    worker.once('error', () => settle(forcedError ?? new Error('WORKER_CRASH')));
    worker.once('exit', (code) => {
      if (settled) return;
      if (forcedError) settle(forcedError);
      else if (code !== 0) settle(new Error('WORKER_CRASH'));
      else if (!completed || !result) settle(new Error('WORKER_MISSING_COMPLETION'));
      else settle(undefined, result);
    });
    try { options.onWorker(workerId); } catch { terminate(new Error('WORKER_TRACKING_FAILED')); }
    if (options.signal.aborted) abort();
  });
}
