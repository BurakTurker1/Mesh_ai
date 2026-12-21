import type { Project } from '../src/types';
import type { JobType } from '../src/job-types';
import { assertPayloadSize, isRecord, validateProject } from './security';
import { QUALITY_ANALYZER_VERSION, QUALITY_LIMITS, QUALITY_PARSER_VERSION, type QualityAnalysis } from './quality-analysis';

function validateQualityReport(value: unknown): void {
  if (!isRecord(value)) throw new Error('Görev sonucu biçimi geçersiz.');
  for (const key of ['geometry', 'texture', 'similarity']) if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Number(value[key]) < 0 || Number(value[key]) > 100) throw new Error('Görev kalite raporu geçersiz.');
  if (typeof value.watertight !== 'boolean' || !Number.isInteger(value.vertices) || Number(value.vertices) < 0 || !Number.isInteger(value.faces) || Number(value.faces) < 0 || !Array.isArray(value.warnings) || value.warnings.length > 100 || !value.warnings.every((item) => typeof item === 'string' && item.length <= 256)) throw new Error('Görev kalite raporu geçersiz.');
}

export function validateJobResult(type: JobType, project: Project, value: unknown): unknown {
  assertPayloadSize(value, 1024 * 1024);
  validateProject(project);
  if (!isRecord(value)) throw new Error('Görev sonucu biçimi geçersiz.');
  if (type === 'geometry-generation') {
    if (!Array.isArray(value.results) || value.results.length < 1 || value.results.length > 500) throw new Error('Geometri görev sonucu geçersiz.');
    for (const generation of value.results) {
      if (!isRecord(generation) || typeof generation.output !== 'string' || generation.output.length > 4096 || typeof generation.glbPath !== 'string' || generation.glbPath.length > 4096 || typeof generation.generatedAt !== 'string' || generation.generatedAt.length > 64 || generation.engine !== 'hunyuan3d' || typeof generation.sourceImage !== 'string' || generation.sourceImage.length > 4096 || !project.sources.includes(generation.sourceImage) || generation.approved !== false) throw new Error('Geometri görev sonucu geçersiz.');
      validateQualityReport(generation.qualityReport);
    }
    const first = value.results[0] as Record<string, unknown>;
    validateProject({ ...project, generation: first, qualityReport: first.qualityReport });
    return value;
  }
  if (!project.generation?.approved) throw new Error('Onaylanmamış proje doku sonucu içeremez.');
  if (type === 'texture-bake') {
    const bake = value.bake;
    if (!isRecord(bake) || typeof bake.glbPath !== 'string' || bake.glbPath.length > 4096 || typeof bake.texturePath !== 'string' || bake.texturePath.length > 4096
      || ![512, 1024, 2048].includes(Number(bake.resolution)) || !Number.isInteger(bake.paddingPixels) || Number(bake.paddingPixels) < 0 || Number(bake.paddingPixels) > 32
      || !Number.isInteger(bake.meshCount) || Number(bake.meshCount) < 1 || !Number.isInteger(bake.faceCount) || Number(bake.faceCount) < 1
      || !Number.isInteger(bake.paintedPixelCount) || Number(bake.paintedPixelCount) < 1 || !Array.isArray(bake.bakedMaterialIds) || bake.bakedMaterialIds.length > 256 || !bake.bakedMaterialIds.every((id) => typeof id === 'string' && /^material-\d+$/.test(id))
      || typeof bake.hasTransparency !== 'boolean' || !Number.isInteger(bake.elapsedMs) || Number(bake.elapsedMs) < 0 || !Number.isInteger(bake.peakWorkingSetBytes) || Number(bake.peakWorkingSetBytes) < 0) throw new Error('Base Color bake sonucu geçersiz.');
    return value;
  }
  if (type === 'pbr-map-generation') {
    const pbr = value.pbr;
    if (!isRecord(pbr) || typeof pbr.glbPath !== 'string' || pbr.glbPath.length < 1 || pbr.glbPath.length > 4096 || typeof pbr.metallicRoughnessPath !== 'string' || pbr.metallicRoughnessPath.length < 1 || pbr.metallicRoughnessPath.length > 4096 || typeof pbr.normalPath !== 'string' || pbr.normalPath.length < 1 || pbr.normalPath.length > 4096 || ![512, 1024, 2048].includes(Number(pbr.resolution)) || !Number.isInteger(pbr.paddingPixels) || Number(pbr.paddingPixels) < 0 || Number(pbr.paddingPixels) > 32 || !Number.isInteger(pbr.meshCount) || Number(pbr.meshCount) < 1 || !Number.isInteger(pbr.faceCount) || Number(pbr.faceCount) < 1 || !Number.isInteger(pbr.coveredTexelCount) || Number(pbr.coveredTexelCount) < 1 || !Number.isInteger(pbr.elapsedMs) || Number(pbr.elapsedMs) < 0 || !Number.isSafeInteger(pbr.peakWorkingSetBytes) || Number(pbr.peakWorkingSetBytes) < 0) throw new Error('PBR map sonucu geçersiz.');
    return value;
  }
  const texture = value.texture;
  if (!isRecord(texture) || typeof texture.objPath !== 'string' || texture.objPath.length > 4096 || typeof texture.texturePath !== 'string' || texture.texturePath.length > 4096 || typeof texture.glbPath !== 'string' || texture.glbPath.length > 4096 || typeof texture.generatedAt !== 'string' || texture.generatedAt.length > 64) throw new Error('Doku görev sonucu geçersiz.');
  return value;
}

export function validateQualityJobResult(job: import('../src/job-types').JobRecord, value: unknown, includeScope = false): QualityAnalysis | Omit<QualityAnalysis, 'projectScopeId'> {
  assertPayloadSize(value, QUALITY_LIMITS.maxResultBytes);
  if (job.type !== 'model-quality' || !job.projectScopeId || !job.input.assetId || !isRecord(value)) throw new Error('Kalite analizi sonucu geçersiz.');
  const report = value as unknown as QualityAnalysis;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  const validDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const metricKeys = ['vertexCount', 'edgeCount', 'faceCount', 'triangleCount', 'boundingBoxMin', 'boundingBoxMax', 'dimensions', 'degenerateFaceCount', 'duplicateVertexCount', 'duplicateFaceCount', 'connectedComponentCount', 'boundaryEdgeCount', 'nonManifoldEdgeCount', 'missingNormalCount', 'invalidNormalCount', 'uvPrimitiveCount', 'uvInvalidCoordinateCount', 'materialCount', 'textureReferenceCount', 'missingTextureCount', 'unsupportedPrimitiveCount'];
  if (report.schemaVersion !== 1 || !uuid.test(report.analysisId) || report.assetId !== job.input.assetId || report.projectScopeId !== job.projectScopeId || report.sourceFormat !== 'glb' || typeof report.sourceHash !== 'string' || !/^[a-f0-9]{64}$/.test(report.sourceHash) || report.analysisProfile !== job.input.analysisProfile || report.analyzerVersion !== QUALITY_ANALYZER_VERSION || report.parserVersion !== QUALITY_PARSER_VERSION || report.status !== 'completed' || !validDate(report.startedAt) || !validDate(report.completedAt) || !isRecord(report.modelStatistics) || Object.keys(report.modelStatistics).length !== metricKeys.length || metricKeys.some((key) => !(key in report.modelStatistics)) || !Array.isArray(report.findings) || report.findings.length > QUALITY_LIMITS.maxFindings || !isRecord(report.summary)) throw new Error('Kalite analizi sonucu geçersiz.');
  for (const metric of Object.values(report.modelStatistics)) {
    if (!isRecord(metric) || !['measured', 'not_applicable', 'unsupported', 'failed'].includes(String(metric.state))) throw new Error('Kalite ölçüm sonucu geçersiz.');
    if (metric.value !== null && !(typeof metric.value === 'number' && Number.isFinite(metric.value)) && !(Array.isArray(metric.value) && metric.value.length <= 3 && metric.value.every((item) => typeof item === 'number' && Number.isFinite(item)))) throw new Error('Kalite ölçüm değeri geçersiz.');
  }
  for (const finding of report.findings) {
    if (!isRecord(finding) || typeof finding.code !== 'string' || finding.code.length > 64 || !['Geometry', 'Topology', 'Normals', 'UV', 'Materials', 'Textures', 'FileIntegrity'].includes(String(finding.category)) || !['info', 'warning', 'error', 'critical'].includes(String(finding.severity)) || typeof finding.title !== 'string' || finding.title.length > 160 || typeof finding.description !== 'string' || finding.description.length > 240 || !Number.isSafeInteger(finding.affectedElementCount) || Number(finding.affectedElementCount) < 0 || !Array.isArray(finding.affectedElementIds) || finding.affectedElementIds.length > QUALITY_LIMITS.maxAffectedIds || !finding.affectedElementIds.every((item) => typeof item === 'string' && item.length <= 256) || typeof finding.suggestedAction !== 'string' || finding.suggestedAction.length > 240 || finding.isAutomaticallyRepairable !== false) throw new Error('Kalite bulgusu geçersiz.');
  }
  if (!['complete', 'partial'].includes(String(report.summary.completeness)) || !isRecord(report.summary.severityCounts) || Object.keys(report.summary.severityCounts).length !== 4 || !isRecord(report.summary.domainScores) || Object.keys(report.summary.domainScores).length !== 6 || Object.values(report.summary.domainScores).some((score) => score !== null && (!Number.isFinite(score) || Number(score) < 0 || Number(score) > 100)) || (report.summary.overallScore !== null && (!Number.isFinite(report.summary.overallScore) || Number(report.summary.overallScore) < 0 || Number(report.summary.overallScore) > 100)) || !Number.isFinite(report.summary.scoreCoveragePercent) || Number(report.summary.scoreCoveragePercent) < 0 || Number(report.summary.scoreCoveragePercent) > 100) throw new Error('Kalite özeti geçersiz.');
  for (const severity of ['info', 'warning', 'error', 'critical'] as const) if (!Number.isSafeInteger(report.summary.severityCounts[severity]) || Number(report.summary.severityCounts[severity]) < 0) throw new Error('Kalite önem sayımları geçersiz.');
  const { projectScopeId: _projectScopeId, ...rendererReport } = report;
  return includeScope ? report : rendererReport;
}
