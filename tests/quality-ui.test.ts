import { describe, expect, it } from 'vitest';
import type { JobSummary } from '../src/job-types';
import type { QualityAnalysis } from '../src/quality-types';
import { selectQualityReportForAsset } from '../src/quality-report-selection';

const job = (id: string, status: JobSummary['status'] = 'completed'): JobSummary => ({
  id, type: 'model-quality', name: 'Kalite analizi', status, progress: status === 'completed' ? 100 : 50,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  projectId: 'project', hasResult: status === 'completed', legacy: false,
});
const report = (assetId: string) => ({ assetId }) as Omit<QualityAnalysis, 'projectScopeId'>;

describe('quality report selection', () => {
  it('does not show a previous asset report after selecting another asset', () => {
    expect(selectQualityReportForAsset([job('a')], { a: report('asset-a') }, 'asset-b')).toBeUndefined();
  });

  it('selects the newest completed report belonging to the selected asset', () => {
    expect(selectQualityReportForAsset([job('new'), job('old')], { new: report('asset-b'), old: report('asset-a') }, 'asset-a'))
      .toEqual(report('asset-a'));
  });

  it('ignores queued and running reports and an empty selection', () => {
    expect(selectQualityReportForAsset([job('running', 'running')], { running: report('asset-a') }, 'asset-a')).toBeUndefined();
    expect(selectQualityReportForAsset([job('done')], { done: report('asset-a') }, '')).toBeUndefined();
  });
});
