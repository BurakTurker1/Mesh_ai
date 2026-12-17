export const QUALITY_ANALYZER_VERSION = '1.0.0';
export const QUALITY_PARSER_VERSION = 'mesh-ai-glb-core/1';

export type QualitySeverity = 'info' | 'warning' | 'error' | 'critical';
export type QualityCategory = 'Geometry' | 'Topology' | 'Normals' | 'UV' | 'Materials' | 'Textures' | 'FileIntegrity';
export type MetricState = 'measured' | 'not_applicable' | 'unsupported' | 'failed';
export type QualityMetric = { value: number | number[] | null; state: MetricState; unit?: string; method?: string };
export type QualityFinding = {
  code: string;
  category: QualityCategory;
  severity: QualitySeverity;
  title: string;
  description: string;
  affectedElementCount: number;
  affectedElementIds: string[];
  suggestedAction: string;
  isAutomaticallyRepairable: boolean;
};
export type QualityAnalysis = {
  schemaVersion: 1;
  analysisId: string;
  projectScopeId: string;
  assetId: string;
  sourceFormat: 'glb';
  sourceHash: string;
  analysisProfile: string;
  analyzerVersion: string;
  parserVersion: string;
  status: 'completed' | 'failed' | 'cancelled';
  startedAt: string;
  completedAt: string;
  modelStatistics: Record<string, QualityMetric>;
  findings: QualityFinding[];
  summary: {
    completeness: 'complete' | 'partial';
    severityCounts: Record<QualitySeverity, number>;
    domainScores: Record<string, number | null>;
    overallScore: number | null;
    scoreCoveragePercent: number;
  };
};
export type QualityAnalysisContext = { analysisId: string; projectScopeId: string; assetId: string; analysisProfile?: string };
export type QualityAssetRef = { assetId: string; name: string; createdAt: string };
