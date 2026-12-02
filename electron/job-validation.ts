import type { Project } from '../src/types';
import type { JobType } from '../src/job-types';
import { assertPayloadSize, validateProject } from './security';

export function validateJobRequest(type: unknown, payload: unknown): { type: JobType; project: Project } {
  assertPayloadSize([type, payload]);
  if (type !== 'geometry-generation' && type !== 'texture-generation') throw new Error('Görev türü izin verilen listede değil.');
  validateProject(payload);
  return { type, project: payload as Project };
}

export function validateJobId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new Error('Görev kimliği geçersiz.');
  return value;
}
