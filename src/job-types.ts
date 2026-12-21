import type { Project } from './types';
import { QUALITY_ANALYZER_VERSION } from './quality-types';

export type JobType = 'geometry-generation' | 'texture-generation' | 'texture-bake' | 'pbr-map-generation' | 'model-quality';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type JobError = { code: string; message: string };

export type JobRecord = {
  id: string;
  type: JobType;
  name: string;
  status: JobStatus;
  progress: number;
  progressMessage?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  projectId: string;
  /** Main-process ownership key. Missing only on pre-scope legacy records. */
  projectScopeId?: string;
  input: { project: Project; assetId?: string; analysisProfile?: string; analyzerVersion?: string };
  result?: unknown;
  error?: JobError;
  cancelRequested: boolean;
  workerId?: string;
  /** Previous failed/cancelled generation job when this record is a retry. */
  retryOf?: string;
};

export type JobSummary = Omit<JobRecord, 'input' | 'result' | 'projectScopeId'> & { hasResult: boolean; legacy: boolean };
export type WorkerMessage =
  | { type: 'progress'; jobId: string; progress: number; message: string }
  | { type: 'completed'; jobId: string; result: Record<string, unknown> }
  | { type: 'failed'; jobId: string; error: JobError };

export function isJobRecord(value: unknown): value is JobRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(item.id)) return false;
  if (!['geometry-generation', 'texture-generation', 'texture-bake', 'pbr-map-generation', 'model-quality'].includes(String(item.type)) || typeof item.name !== 'string' || item.name.length > 160) return false;
  if (!['queued', 'running', 'completed', 'failed', 'cancelled'].includes(String(item.status))) return false;
  if (!Number.isInteger(item.progress) || Number(item.progress) < 0 || Number(item.progress) > 100) return false;
  if (item.progressMessage !== undefined && (typeof item.progressMessage !== 'string' || item.progressMessage.length > 160)) return false;
  if (typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) || typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.updatedAt))) return false;
  if (item.startedAt !== undefined && (typeof item.startedAt !== 'string' || !Number.isFinite(Date.parse(item.startedAt)))) return false;
  if (item.completedAt !== undefined && (typeof item.completedAt !== 'string' || !Number.isFinite(Date.parse(item.completedAt)))) return false;
  if (item.status === 'queued' && (item.startedAt !== undefined || item.completedAt !== undefined)) return false;
  if (item.status === 'running' && (item.startedAt === undefined || item.completedAt !== undefined)) return false;
  if (['completed', 'failed', 'cancelled'].includes(String(item.status)) && item.completedAt === undefined) return false;
  if (item.status === 'completed' && (item.startedAt === undefined || item.progress !== 100 || !item.result || typeof item.result !== 'object' || Array.isArray(item.result) || item.error !== undefined)) return false;
  if (typeof item.projectId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(item.projectId)) return false;
  if (item.projectScopeId !== undefined && (typeof item.projectScopeId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(item.projectScopeId))) return false;
  if (!item.input || typeof item.input !== 'object' || Array.isArray(item.input) || !('project' in item.input)) return false;
  if (!item.input.project || typeof item.input.project !== 'object' || Array.isArray(item.input.project) || !('projectId' in item.input.project) || item.input.project.projectId !== item.projectId) return false;
  const jobInput = item.input as { project: unknown; assetId?: unknown; analysisProfile?: unknown; analyzerVersion?: unknown };
  if (item.type === 'model-quality' && (typeof jobInput.assetId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(jobInput.assetId) || jobInput.analysisProfile !== 'default-v1' || jobInput.analyzerVersion !== QUALITY_ANALYZER_VERSION)) return false;
  if (item.type !== 'model-quality' && (jobInput.assetId !== undefined || jobInput.analysisProfile !== undefined || jobInput.analyzerVersion !== undefined)) return false;
  if (typeof item.cancelRequested !== 'boolean') return false;
  if (item.retryOf !== undefined && (typeof item.retryOf !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(item.retryOf) || item.retryOf === item.id)) return false;
  if (item.workerId !== undefined && (typeof item.workerId !== 'string' || item.workerId.length > 128)) return false;
  if (item.error !== undefined) {
    if (!item.error || typeof item.error !== 'object') return false;
    const error = item.error as Record<string, unknown>;
    if (typeof error.code !== 'string' || error.code.length > 64 || typeof error.message !== 'string' || error.message.length > 240) return false;
  }
  if ((item.status === 'failed' || item.status === 'cancelled') && item.error === undefined) return false;
  try {
    const serialized = JSON.stringify(item);
    if (serialized.length > 6 * 1024 * 1024 || (item.result !== undefined && new TextEncoder().encode(JSON.stringify(item.result)).byteLength > 1024 * 1024)) return false;
  } catch { return false; }
  return true;
}

export function toJobSummary(job: JobRecord): JobSummary {
  const { input: _input, result, projectScopeId: _projectScopeId, ...summary } = job;
  return { ...summary, hasResult: result !== undefined, legacy: !job.projectScopeId };
}

export function parseWorkerMessage(line: string, expectedJobId: string): WorkerMessage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('{')) return null;
  let value: unknown;
  try { value = JSON.parse(trimmed); } catch { throw new Error('WORKER_INVALID_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('WORKER_INVALID_MESSAGE');
  const message = value as Record<string, unknown>;
  if (message.jobId !== expectedJobId || typeof message.type !== 'string') throw new Error('WORKER_JOB_MISMATCH');
  if (message.type === 'progress') {
    if (!Number.isInteger(message.progress) || Number(message.progress) < 0 || Number(message.progress) > 100 || typeof message.message !== 'string' || message.message.length > 160) throw new Error('WORKER_INVALID_PROGRESS');
    return { type: 'progress', jobId: expectedJobId, progress: Number(message.progress), message: message.message };
  }
  if (message.type === 'completed') {
    if (!message.result || typeof message.result !== 'object' || Array.isArray(message.result) || JSON.stringify(message.result).length > 16 * 1024) throw new Error('WORKER_INVALID_RESULT');
    return { type: 'completed', jobId: expectedJobId, result: message.result as Record<string, unknown> };
  }
  if (message.type === 'failed') {
    if (!message.error || typeof message.error !== 'object' || Array.isArray(message.error)) throw new Error('WORKER_INVALID_ERROR');
    const error = message.error as Record<string, unknown>;
    if (typeof error.code !== 'string' || !/^[A-Z0-9_]{1,64}$/.test(error.code) || typeof error.message !== 'string' || error.message.length > 240) throw new Error('WORKER_INVALID_ERROR');
    return { type: 'failed', jobId: expectedJobId, error: { code: error.code, message: error.message } };
  }
  throw new Error('WORKER_UNKNOWN_MESSAGE');
}
