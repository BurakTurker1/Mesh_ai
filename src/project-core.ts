import type { Project } from './types';

export const PROJECT_FORMAT_VERSION = 2;

export function createProjectDocument(name: string, projectId: string, applicationVersion: string, now = new Date().toISOString()): Project {
  const normalizedName = name.trim();
  if (!normalizedName || normalizedName.length > 160) throw new Error('Proje adı 1 ile 160 karakter arasında olmalıdır.');
  if (!/^[a-zA-Z0-9-]{16,64}$/.test(projectId)) throw new Error('Proje kimliği geçersiz.');
  return {
    formatVersion: PROJECT_FORMAT_VERSION,
    projectId,
    applicationVersion,
    sceneData: { version: 1, objects: [] },
    metadata: { name: normalizedName, createdAt: now, updatedAt: now },
    sources: [],
    generationMode: 'single',
    quality: 'High',
    polygonTarget: 250000,
    textureMode: 'PBR / Realistic Texture',
    uvResolution: 1024,
    scale: { value: 82, unit: 'cm', confidence: 61 },
    edits: ['v1 İlk proje'],
    engine: { id: 'hunyuan3d', status: 'unavailable' },
    training: { consent: false, eligible: false, purpose: 'Belirlenmedi' },
    focus: { label: 'Tüm fotoğraf', left: 0, top: 0, right: 100, bottom: 100 },
  };
}

export function projectSnapshot(project: Project): string {
  return JSON.stringify(project);
}

export function hasUnsavedChanges(project: Project, savedSnapshot: string): boolean {
  return projectSnapshot(project) !== savedSnapshot;
}
