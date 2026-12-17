import type { JobSummary } from './job-types';
import type { QualityAnalysis } from './quality-types';

/** Returns only a completed report that belongs to the currently selected asset. */
export function selectQualityReportForAsset(
  jobs: readonly Pick<JobSummary, 'id' | 'type' | 'status'>[],
  reports: Readonly<Record<string, Omit<QualityAnalysis, 'projectScopeId'>>>,
  selectedAssetId: string,
): Omit<QualityAnalysis, 'projectScopeId'> | undefined {
  if (!selectedAssetId) return undefined;
  for (const job of jobs) {
    if (job.type !== 'model-quality' || job.status !== 'completed') continue;
    const report = reports[job.id];
    if (report?.assetId === selectedAssetId) return report;
  }
  return undefined;
}
