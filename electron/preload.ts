import { contextBridge, ipcRenderer } from 'electron';
import type { Project } from '../src/types';
import type { JobSummary, JobType } from '../src/job-types';


const meshApi = {
  hardware: () => ipcRenderer.invoke('hardware:inspect'),
  engineStatus: () => ipcRenderer.invoke('engine:status'),
  textureStatus: () => ipcRenderer.invoke('engine:texture-status'),
  jobs: () => ipcRenderer.invoke('jobs:list') as Promise<JobSummary[]>,
  jobResult: (id: string) => ipcRenderer.invoke('jobs:result', id) as Promise<unknown>,
  createJob: (type: JobType, project: Project) => ipcRenderer.invoke('jobs:create', type, project) as Promise<JobSummary>,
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
  createProject: (name: string) => ipcRenderer.invoke('project:new', name),
  saveProject: (project: Project) => ipcRenderer.invoke('project:save', project),
  saveProjectAs: (project: Project) => ipcRenderer.invoke('project:save-as', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  openRecentProject: (id: string) => ipcRenderer.invoke('project:open-recent', id),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  closeProject: () => ipcRenderer.invoke('project:close'),
  approveWindowClose: () => ipcRenderer.invoke('app:approve-window-close'),
  onRequestClose: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('app:request-close', listener);
    return () => ipcRenderer.removeListener('app:request-close', listener);
  },
  exportProject: (project: Project) => ipcRenderer.invoke('project:export', project),
  libraryAdd: (project: Project) => ipcRenderer.invoke('library:add', project),
  libraryList: () => ipcRenderer.invoke('library:list'),
  readModel: (filePath: string) => ipcRenderer.invoke('model:read', filePath),
} satisfies Window['meshApi'];

contextBridge.exposeInMainWorld('meshApi', meshApi);
