import type { JobRecord, JobSummary } from '../src/job-types';
import type { Project } from '../src/types';
import type { QualityAssetRef } from '../src/quality-types';
import { validateJobId, validateQualityJobRequest } from './job-validation';

export type QualityAssetResolver = (assetId: string, projectScopeId: string) => { project: Project } | undefined;

export function createQualityAssetsIpcHandler(getActiveScope: () => string | null, list: (scope: string) => QualityAssetRef[]) {
  return (_event: unknown, ...args: unknown[]) => {
    if (args.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
    const scope = getActiveScope();
    return scope ? list(scope) : [];
  };
}

export function createQualityJobIpcHandler(
  getActiveScope: () => string | null,
  resolveAsset: QualityAssetResolver,
  create: (project: Project, scope: string, request: ReturnType<typeof validateQualityJobRequest>) => JobSummary,
) {
  return (_event: unknown, payload: unknown, ...extraArgs: unknown[]) => {
    if (extraArgs.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
    const request = validateQualityJobRequest(payload);
    const scope = getActiveScope();
    if (!scope) throw new Error('Önce bir proje açın.');
    const asset = resolveAsset(request.assetId, scope);
    if (!asset) throw new Error('Bu proje kapsamında analiz edilebilir model bulunamadı.');
    return create(asset.project, scope, request);
  };
}

export function createQualityRetryIpcHandler(
  getActiveScope: () => string | null,
  getJob: (id: string) => JobRecord | undefined,
  resolveAsset: QualityAssetResolver,
  retry: (id: string, project: Project, scope: string) => JobSummary,
) {
  return (_event: unknown, rawId: unknown, ...extraArgs: unknown[]) => {
    if (extraArgs.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
    const id = validateJobId(rawId);
    const scope = getActiveScope();
    if (!scope) throw new Error('Önce bir proje açın.');
    const job = getJob(id);
    if (!job || job.type !== 'model-quality' || job.projectScopeId !== scope || typeof job.input.assetId !== 'string') throw new Error('Kalite analizi görevi bu proje kapsamında bulunamadı.');
    const asset = resolveAsset(job.input.assetId, scope);
    if (!asset) throw new Error('Kaynak model artık bu proje kapsamında kullanılamıyor.');
    return retry(id, asset.project, scope);
  };
}
