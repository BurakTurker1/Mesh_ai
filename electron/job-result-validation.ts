import type { Project } from '../src/types';
import type { JobType } from '../src/job-types';
import { assertPayloadSize, isRecord, validateProject } from './security';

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
  const texture = value.texture;
  if (!isRecord(texture) || typeof texture.objPath !== 'string' || texture.objPath.length > 4096 || typeof texture.texturePath !== 'string' || texture.texturePath.length > 4096 || typeof texture.glbPath !== 'string' || texture.glbPath.length > 4096 || typeof texture.generatedAt !== 'string' || texture.generatedAt.length > 64) throw new Error('Doku görev sonucu geçersiz.');
  return value;
}
