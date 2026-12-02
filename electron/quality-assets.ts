import { createHash } from 'node:crypto';
import type { JobRecord } from '../src/job-types';

export type QualityAsset = { assetId: string; name: string; createdAt: string };
export type ResolvedQualityAsset = QualityAsset & { path: string; sourceJob: JobRecord; project: JobRecord['input']['project'] };

export function createQualityAssetId(projectScopeId: string, generationJobId: string, resultIndex: number): string {
  const hex = createHash('sha256').update(`${projectScopeId}\0${generationJobId}\0${resultIndex}`).digest('hex').slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

export function resolveQualityAsset(jobs: JobRecord[], projectScopeId: string, assetId: string): ResolvedQualityAsset | undefined {
  for (const job of jobs) {
    if (job.type !== 'geometry-generation' || job.status !== 'completed' || job.projectScopeId !== projectScopeId || !Array.isArray((job.result as { results?: unknown[] } | undefined)?.results)) continue;
    const results = (job.result as { results: unknown[] }).results;
    for (let index = 0; index < results.length; index += 1) {
      const result = results[index];
      if (!result || typeof result !== 'object' || Array.isArray(result)) continue;
      const generation = result as { glbPath?: unknown; generatedAt?: unknown };
      const id = createQualityAssetId(projectScopeId, job.id, index);
      if (id !== assetId || typeof generation.glbPath !== 'string') continue;
      return { assetId: id, name: `${job.input.project.metadata.name} · Model ${index + 1}`, createdAt: typeof generation.generatedAt === 'string' ? generation.generatedAt : job.completedAt ?? job.createdAt, path: generation.glbPath, sourceJob: job, project: job.input.project };
    }
  }
  return undefined;
}

export function listQualityAssets(jobs: JobRecord[], projectScopeId: string): QualityAsset[] {
  const assets: QualityAsset[] = [];
  for (const job of jobs) {
    if (job.type !== 'geometry-generation' || job.status !== 'completed' || job.projectScopeId !== projectScopeId || !Array.isArray((job.result as { results?: unknown[] } | undefined)?.results)) continue;
    const results = (job.result as { results: unknown[] }).results;
    for (let index = 0; index < results.length; index += 1) {
      const result = results[index];
      if (!result || typeof result !== 'object' || Array.isArray(result) || typeof (result as { glbPath?: unknown }).glbPath !== 'string') continue;
      const generation = result as { generatedAt?: unknown };
      assets.push({ assetId: createQualityAssetId(projectScopeId, job.id, index), name: `${job.input.project.metadata.name} · Model ${index + 1}`, createdAt: typeof generation.generatedAt === 'string' ? generation.generatedAt : job.completedAt ?? job.createdAt });
    }
  }
  return assets;
}
