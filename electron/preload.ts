import { contextBridge, ipcRenderer } from 'electron';
import type { Project } from '../src/types';
import type { JobSummary, JobType } from '../src/job-types';
import { QUALITY_ANALYZER_VERSION } from '../src/quality-types';


const meshApi = {
  hardware: () => ipcRenderer.invoke('hardware:inspect'),
  engineStatus: () => ipcRenderer.invoke('engine:status'),
  textureStatus: () => ipcRenderer.invoke('engine:texture-status'),
  jobs: () => ipcRenderer.invoke('jobs:list') as Promise<JobSummary[]>,
  jobResult: (id: string) => ipcRenderer.invoke('jobs:result', id) as Promise<unknown>,
  readGeneratedTexture: (id: string, role: 'base-color' | 'metallic-roughness' | 'normal') => ipcRenderer.invoke('textures:read-generated', id, role) as Promise<{ bytes: Uint8Array; width: number; height: number; byteSize: number }>,
  createJob: (type: Exclude<JobType, 'model-quality'>, project: Project) => ipcRenderer.invoke('jobs:create', type, project) as Promise<JobSummary>,
  qualityAssets: () => ipcRenderer.invoke('quality:assets'),
  createQualityJob: (assetId: string, analysisProfile: 'default-v1' = 'default-v1', analyzerVersion = QUALITY_ANALYZER_VERSION) => ipcRenderer.invoke('quality:create', { assetId, analysisProfile, analyzerVersion }) as Promise<JobSummary>,
  retryQualityJob: (id: string) => ipcRenderer.invoke('quality:retry', id) as Promise<JobSummary>,
  cancelJob: (id: string) => ipcRenderer.invoke('jobs:cancel', id) as Promise<JobSummary[]>,
  retryJob: (id: string, project: Project) => ipcRenderer.invoke('jobs:retry', id, project) as Promise<JobSummary>,
  resumeJobs: () => ipcRenderer.invoke('jobs:resume') as Promise<JobSummary[]>,
  onJobsUpdated: (callback: (jobs: JobSummary[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, jobs: JobSummary[]) => callback(jobs);
    ipcRenderer.on('jobs:updated', listener);
    return () => ipcRenderer.removeListener('jobs:updated', listener);
  },
  chooseImages: () => ipcRenderer.invoke('images:choose'),
  chooseImageFolder: () => ipcRenderer.invoke('images:choose-folder'),
  imagePreview: (filePath: string) => ipcRenderer.invoke('images:preview', filePath) as Promise<string>,
  createProject: (name: string) => ipcRenderer.invoke('project:new', name),
  saveProject: (project: Project) => ipcRenderer.invoke('project:save', project),
  saveProjectAs: (project: Project) => ipcRenderer.invoke('project:save-as', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  openRecentProject: (id: string) => ipcRenderer.invoke('project:open-recent', id),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  closeProject: () => ipcRenderer.invoke('project:close'),
  approveWindowClose: () => ipcRenderer.invoke('app:approve-window-close'),
  rendererReady: () => ipcRenderer.invoke('app:renderer-ready') as Promise<void>,
  onRequestClose: (callback: () => void) => {
    const listener = () => { void ipcRenderer.invoke('app:close-request-ack').catch(() => undefined); callback(); };
    ipcRenderer.on('app:request-close', listener);
    return () => ipcRenderer.removeListener('app:request-close', listener);
  },
  exportProject: (project: Project) => ipcRenderer.invoke('project:export', project),
  exportEditedModel: async (project: Project, bytes: Uint8Array) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12 || bytes.byteLength > 512 * 1024 * 1024) throw new Error('Dışa aktarılacak GLB boş veya 512 MB sınırını aşıyor.');
    const id = await ipcRenderer.invoke('project:export-edited:begin', project) as string | null;
    if (!id) return null;
    try {
      const chunkSize = 256 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        const chunk = bytes.slice(offset, Math.min(offset + chunkSize, bytes.byteLength));
        const received = await ipcRenderer.invoke('project:export-edited:chunk', id, offset, chunk);
        if (received !== offset + chunk.byteLength) throw new Error('GLB aktarımında parça sırası doğrulanamadı.');
      }
      return await ipcRenderer.invoke('project:export-edited:finish', id) as string;
    } catch (error) {
      await ipcRenderer.invoke('project:export-edited:abort', id).catch(() => undefined);
      throw error;
    }
  },
  libraryAdd: (project: Project) => ipcRenderer.invoke('library:add', project),
  libraryList: () => ipcRenderer.invoke('library:list'),
  readModel: (filePath: string) => ipcRenderer.invoke('model:read', filePath),
  readProjectAsset: (assetId: string) => ipcRenderer.invoke('project:read-asset', assetId) as Promise<Uint8Array>,
  readProjectTexture: (assetId: string, role: 'base-color' | 'metallic-roughness' | 'normal') => ipcRenderer.invoke('project:read-texture', assetId, role) as Promise<{ bytes: Uint8Array; width: number; height: number; byteSize: number }>,
} satisfies Window['meshApi'];

contextBridge.exposeInMainWorld('meshApi', meshApi);
