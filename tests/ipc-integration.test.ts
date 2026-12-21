import { describe, expect, it } from 'vitest';
import type { IpcMainInvokeEvent } from 'electron';
import { createProjectDocument } from '../src/project-core';
import type { JobRecord } from '../src/job-types';
import { createJobResultIpcHandler, createScopedJobCreateIpcHandler, createScopedJobRetryIpcHandler, createSessionProjectPayloadHandler } from '../electron/project-session';
import { registerSecureIpcHandler, type InvokeListener } from '../electron/secure-ipc';
import { isTrustedIpcSender } from '../electron/security';
import { validateJobRequest } from '../electron/job-validation';
import { assertEditedGlbChunkPayload } from '../electron/export-stream';

class FakeIpcMain {
  readonly handlers = new Map<string, InvokeListener>();
  handle(channel: string, listener: InvokeListener): void { this.handlers.set(channel, listener); }
  invoke(channel: string, event: IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> {
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`No handler: ${channel}`);
    return handler(event, ...args);
  }
}

function event(url = 'http://127.0.0.1:5173/', main = true): IpcMainInvokeEvent {
  const mainFrame = { url: main ? url : 'http://127.0.0.1:5173/' };
  const senderFrame = main ? mainFrame : { url };
  return { senderFrame, sender: { mainFrame } } as unknown as IpcMainInvokeEvent;
}

function register(ipc: FakeIpcMain, channel: string, callback: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  registerSecureIpcHandler(ipc, channel, callback, (request) => {
    const frame = request.senderFrame;
    if (!frame || !isTrustedIpcSender(frame.url, frame === request.sender.mainFrame, true, '')) throw new Error('Yetkisiz uygulama isteği.');
  });
}

describe('registered secure IPC integration', () => {
  it('permits only bounded GLB binary chunks through its channel-specific payload validator', async () => {
    const ipc = new FakeIpcMain();
    registerSecureIpcHandler(ipc, 'project:export-edited:chunk', (_event, id, offset, chunk) => ({ id, offset, size: (chunk as Uint8Array).byteLength }), () => undefined, assertEditedGlbChunkPayload);
    const data = new Uint8Array(256 * 1024);
    await expect(ipc.invoke('project:export-edited:chunk', event(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, data)).resolves.toEqual({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', offset: 0, size: data.byteLength });
    await expect(ipc.invoke('project:export-edited:chunk', event(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0, new Uint8Array(256 * 1024 + 1))).rejects.toThrow(/geçersiz/);
  });

  it('runs the production registration wrapper for trusted main-frame requests and rejects sender/origin violations', async () => {
    const ipc = new FakeIpcMain();
    register(ipc, 'echo', (_event, value) => value);
    await expect(ipc.invoke('echo', event(), 'ok')).resolves.toBe('ok');
    await expect(ipc.invoke('echo', event('http://localhost.evil:5173/'), 'bad')).rejects.toThrow('Yetkisiz');
    await expect(ipc.invoke('echo', event('http://127.0.0.1:5173/', false), 'subframe')).rejects.toThrow('Yetkisiz');
  });

  it.each(['project:save', 'project:save-as'])('rejects spoofed project identity and ignores renderer scope values on %s', async (channel) => {
    const ipc = new FakeIpcMain();
    const activeProject = createProjectDocument('Active', '11111111-1111-4111-8111-111111111111', '0.3.0');
    let saves = 0;
    register(ipc, channel, createSessionProjectPayloadHandler(() => activeProject.projectId, (project) => { saves += 1; return project; }));
    const forged = { ...activeProject, projectScopeId: 'renderer-selected-scope' };
    const accepted = await ipc.invoke(channel, event(), forged) as Record<string, unknown>;
    expect(accepted).not.toHaveProperty('projectScopeId');
    expect(saves).toBe(1);
    await expect(ipc.invoke(channel, event(), { ...activeProject, projectId: '22222222-2222-4222-8222-222222222222' })).rejects.toThrow('açık proje oturumuyla eşleşmiyor');
    expect(saves).toBe(1);
  });

  it('registers result IPC with main-owned scope and refuses renderer-supplied scope arguments', async () => {
    const ipc = new FakeIpcMain();
    const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const project = createProjectDocument('A', '11111111-1111-4111-8111-111111111111', '0.3.0');
    const record: JobRecord = { id: jobId, type: 'geometry-generation', name: 'result', status: 'completed', progress: 100, createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), completedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), projectId: project.projectId, projectScopeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', input: { project }, cancelRequested: false, result: { secret: 'scope-a-result' } };
    const manager = {
      get: (id: string) => id === jobId ? record : undefined,
      getResultForActiveProject: (id: string, scope: string | null) => {
        if (!scope) throw new Error('Önce sonucu görmek için ilgili projeyi açın.');
        if (id !== jobId || scope !== record.projectScopeId) throw new Error('Görev sonucu bulunamadı.');
        return record.result;
      },
    };
    let activeScope: string | null = record.projectScopeId!;
    register(ipc, 'jobs:result', createJobResultIpcHandler(() => manager, () => activeScope, (_job, result) => result));
    await expect(ipc.invoke('jobs:result', event(), jobId)).resolves.toEqual({ secret: 'scope-a-result' });
    activeScope = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    await expect(ipc.invoke('jobs:result', event(), jobId)).rejects.toThrow('Görev sonucu bulunamadı');
    activeScope = null;
    await expect(ipc.invoke('jobs:result', event(), jobId)).rejects.toThrow('ilgili projeyi açın');
    activeScope = record.projectScopeId!;
    await expect(ipc.invoke('jobs:result', event(), jobId, activeScope)).rejects.toThrow('ek veri kabul etmiyor');
  });

  it('binds create and retry requests to the main-process session scope, rejecting caller scope injection', async () => {
    const ipc = new FakeIpcMain();
    const project = createProjectDocument('A', '11111111-1111-4111-8111-111111111111', '0.3.0');
    const scopeA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    let activeProjectId: string | null = project.projectId;
    let activeScope: string | null = scopeA;
    const observed: Array<{ kind: string; scope: string; projectId: string }> = [];
    register(ipc, 'jobs:create', createScopedJobCreateIpcHandler(
      () => activeProjectId,
      () => activeScope,
      validateJobRequest,
      (_type, payload, scope) => { observed.push({ kind: 'create', scope, projectId: payload.projectId }); },
    ));
    register(ipc, 'jobs:retry', createScopedJobRetryIpcHandler(
      () => activeProjectId,
      () => activeScope,
      (payload) => validateJobRequest('geometry-generation', payload).project,
      (_id, payload, scope) => { observed.push({ kind: 'retry', scope, projectId: payload.projectId }); },
    ));

    const rendererScope = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    await ipc.invoke('jobs:create', event(), 'geometry-generation', { ...project, projectScopeId: rendererScope });
    await ipc.invoke('jobs:retry', event(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { ...project, projectScopeId: rendererScope });
    expect(observed).toEqual([
      { kind: 'create', scope: scopeA, projectId: project.projectId },
      { kind: 'retry', scope: scopeA, projectId: project.projectId },
    ]);

    await expect(ipc.invoke('jobs:create', event(), 'geometry-generation', project, rendererScope)).rejects.toThrow('ek veri kabul etmiyor');
    await expect(ipc.invoke('jobs:retry', event(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', project, rendererScope)).rejects.toThrow('ek veri kabul etmiyor');
    await expect(ipc.invoke('jobs:create', event(), 'geometry-generation', { ...project, projectId: '22222222-2222-4222-8222-222222222222' })).rejects.toThrow('açık proje oturumuyla eşleşmiyor');

    activeProjectId = null;
    activeScope = null;
    await expect(ipc.invoke('jobs:create', event(), 'geometry-generation', project)).rejects.toThrow('açık proje oturumuyla eşleşmiyor');
    await expect(ipc.invoke('jobs:retry', event(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', project)).rejects.toThrow('açık proje oturumuyla eşleşmiyor');
  });
});
