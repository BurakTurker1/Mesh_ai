import type { Project } from '../src/types';
import type { JobType } from '../src/job-types';
import { assertPayloadSize, validateProject } from './security';
import { QUALITY_ANALYZER_VERSION } from '../src/quality-types';

export function validateJobRequest(type: unknown, payload: unknown): { type: JobType; project: Project } {
  assertPayloadSize([type, payload]);
  if (type !== 'geometry-generation' && type !== 'texture-generation' && type !== 'texture-bake' && type !== 'pbr-map-generation') throw new Error('Görev türü izin verilen listede değil.');
  validateProject(payload);
  if (type === 'texture-bake' || type === 'pbr-map-generation') {
    const project = payload as Project;
    if (!project.generation?.approved || !project.generation.texture?.glbPath) throw new Error('Base Color bake için onaylı ve UV atlaslı model gerekli.');
  }
  return { type, project: payload as Project };
}

export function validateJobId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new Error('Görev kimliği geçersiz.');
  return value;
}

export type QualityJobRequest = { assetId: string; analysisProfile: 'default-v1'; analyzerVersion: string };
export function validateQualityJobRequest(value: unknown): QualityJobRequest {
  assertPayloadSize(value, 4096);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Kalite analizi isteği geçersiz.');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !['assetId', 'analysisProfile', 'analyzerVersion'].includes(key)) || typeof record.assetId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(record.assetId) || record.analysisProfile !== 'default-v1' || record.analyzerVersion !== QUALITY_ANALYZER_VERSION) throw new Error('Kalite analizi isteği geçersiz veya desteklenmiyor.');
  return { assetId: record.assetId, analysisProfile: 'default-v1', analyzerVersion: QUALITY_ANALYZER_VERSION };
}
