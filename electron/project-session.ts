import type { Project } from '../src/types';
import type { JobRecord } from '../src/job-types';
import { validateJobId } from './job-validation';
import { validateProject } from './security';

export function requireActiveProjectPayload(project: Project, activeProjectId: string | null): Project {
  if (!activeProjectId || project.projectId !== activeProjectId) throw new Error('İstek açık proje oturumuyla eşleşmiyor.');
  const { projectScopeId: _rendererScope, ...safeProject } = project as Project & { projectScopeId?: unknown };
  return { ...safeProject, projectId: activeProjectId };
}

export function createSessionProjectPayloadHandler(getActiveProjectId: () => string | null, action: (project: Project) => unknown | Promise<unknown>) {
  return (_event: unknown, payload: unknown) => {
    validateProject(payload);
    return action(requireActiveProjectPayload(payload as Project, getActiveProjectId()));
  };
}

export function createScopedJobCreateIpcHandler<T extends string>(
  getActiveProjectId: () => string | null,
  getActiveProjectScopeId: () => string | null,
  normalize: (type: unknown, payload: unknown) => { type: T; project: Project },
  action: (type: T, project: Project, projectScopeId: string) => unknown | Promise<unknown>,
) {
  return (_event: unknown, type: unknown, payload: unknown, ...extraArgs: unknown[]) => {
    if (extraArgs.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
    const request = normalize(type, payload);
    const project = requireActiveProjectPayload(request.project, getActiveProjectId());
    const projectScopeId = getActiveProjectScopeId();
    if (!projectScopeId) throw new Error('Önce bir proje açın veya oluşturun.');
    return action(request.type, project, projectScopeId);
  };
}

export function createScopedJobRetryIpcHandler(
  getActiveProjectId: () => string | null,
  getActiveProjectScopeId: () => string | null,
  normalize: (payload: unknown) => Project,
  action: (id: string, project: Project, projectScopeId: string) => unknown | Promise<unknown>,
) {
  return (_event: unknown, rawId: unknown, payload: unknown, ...extraArgs: unknown[]) => {
    if (extraArgs.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
    const id = validateJobId(rawId);
    const project = requireActiveProjectPayload(normalize(payload), getActiveProjectId());
    const projectScopeId = getActiveProjectScopeId();
    if (!projectScopeId) throw new Error('Önce bir proje açın.');
    return action(id, project, projectScopeId);
  };
}

export type JobResultReader = {
  get(id: string): JobRecord | undefined;
  getResultForActiveProject(id: string, activeProjectId: string | null): unknown;
};

export function resolveJobResultIpcRequest(manager: JobResultReader, rawId: unknown, extraArgs: unknown[], activeProjectId: string | null): { job: JobRecord; result: unknown } {
  if (extraArgs.length) throw new Error('Bu işlem ek veri kabul etmiyor.');
  const id = validateJobId(rawId);
  const job = manager.get(id);
  if (!job) throw new Error('Görev sonucu bulunamadı.');
  return { job, result: manager.getResultForActiveProject(id, activeProjectId) };
}

export function createJobResultIpcHandler(manager: () => JobResultReader, getActiveProjectId: () => string | null, validateResult: (job: JobRecord, result: unknown) => unknown) {
  return (_event: unknown, rawId: unknown, ...extraArgs: unknown[]) => {
    const request = resolveJobResultIpcRequest(manager(), rawId, extraArgs, getActiveProjectId());
    return validateResult(request.job, request.result);
  };
}
