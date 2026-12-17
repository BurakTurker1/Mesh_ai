import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { runDevelopmentApp } from '../scripts/dev-electron.mjs';

function fakeServer(listen: () => Promise<void> = async () => undefined) {
  return { listen: vi.fn(listen), printUrls: vi.fn(), close: vi.fn(async () => undefined) };
}

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { exitCode: number | null; killed: boolean; kill: ReturnType<typeof vi.fn> };
  child.exitCode = null;
  child.killed = false;
  child.kill = vi.fn(() => { child.killed = true; return true; });
  return child;
}

describe('development Electron startup', () => {
  it('does not launch Electron when Vite cannot bind its strict port', async () => {
    const server = fakeServer(async () => { throw new Error('Port 5173 is already in use'); });
    const spawnProcess = vi.fn();
    const logError = vi.fn();
    const result = await runDevelopmentApp({ createViteServer: async () => server, spawnProcess, logError });
    expect(result).toBe(1);
    expect(server.close).toHaveBeenCalledOnce();
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('Port 5173 is already in use'));
  });

  it('starts Electron only after Vite is ready and closes Vite when Electron exits', async () => {
    const order: string[] = [];
    const server = fakeServer(async () => { order.push('vite-ready'); });
    server.close.mockImplementation(async () => { order.push('vite-closed'); });
    const child = fakeChild();
    const spawnProcess = vi.fn(() => { order.push('electron-start'); queueMicrotask(() => child.emit('close', 17, null)); return child; });
    const signalTarget = new EventEmitter();
    const result = await runDevelopmentApp({ createViteServer: async () => server, spawnProcess, signalTarget, logError: vi.fn() });
    expect(order).toEqual(['vite-ready', 'electron-start', 'vite-closed']);
    expect(result).toBe(17);
    expect(server.printUrls).toHaveBeenCalledOnce();
    expect(spawnProcess).toHaveBeenCalledWith(expect.any(String), ['.'], expect.objectContaining({ stdio: 'inherit' }));
    expect(signalTarget.listenerCount('SIGINT')).toBe(0);
  });

  it('forwards termination to Electron and closes the Vite server afterwards', async () => {
    const server = fakeServer();
    const child = fakeChild();
    const signalTarget = new EventEmitter();
    const spawnProcess = vi.fn(() => child);
    const run = runDevelopmentApp({ createViteServer: async () => server, spawnProcess, signalTarget, logError: vi.fn() });
    await vi.waitFor(() => expect(spawnProcess).toHaveBeenCalledOnce());
    signalTarget.emit('SIGTERM');
    expect(child.kill).toHaveBeenCalledWith('SIGTERM');
    child.emit('close', null, 'SIGTERM');
    expect(await run).toBe(143);
    expect(server.close).toHaveBeenCalledOnce();
  });

  it('does not start Electron if interrupted while Vite is starting', async () => {
    let finishListen!: () => void;
    const server = fakeServer(() => new Promise<void>((resolve) => { finishListen = resolve; }));
    const signalTarget = new EventEmitter();
    const spawnProcess = vi.fn();
    const run = runDevelopmentApp({ createViteServer: async () => server, spawnProcess, signalTarget, logError: vi.fn() });
    await vi.waitFor(() => expect(server.listen).toHaveBeenCalledOnce());
    signalTarget.emit('SIGINT');
    finishListen();
    expect(await run).toBe(130);
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(server.close).toHaveBeenCalledOnce();
  });
});
