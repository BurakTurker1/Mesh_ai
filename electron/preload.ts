import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('meshApi', {
  hardware: () => ipcRenderer.invoke('hardware:inspect'),
  engineStatus: () => ipcRenderer.invoke('engine:status'),
  textureStatus: () => ipcRenderer.invoke('engine:texture-status'),
  generateGeometry: (project: unknown) => ipcRenderer.invoke('engine:generate-geometry', project),
  generateTexture: (project: unknown) => ipcRenderer.invoke('engine:generate-texture', project),
  chooseImages: () => ipcRenderer.invoke('images:choose'),
  chooseImageFolder: () => ipcRenderer.invoke('images:choose-folder'),
  saveProject: (project: unknown) => ipcRenderer.invoke('project:save', project),
  openProject: () => ipcRenderer.invoke('project:open'),
  exportProject: (project: unknown) => ipcRenderer.invoke('project:export', project),
  libraryAdd: (project: unknown) => ipcRenderer.invoke('library:add', project),
  libraryList: () => ipcRenderer.invoke('library:list'),
  readModel: (filePath: string) => ipcRenderer.invoke('model:read', filePath),
});
