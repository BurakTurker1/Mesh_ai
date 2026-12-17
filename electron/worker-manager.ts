import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { parseWorkerMessage, type WorkerMessage } from '../src/job-types';
import { validateProcessArguments } from './security';

export type WorkerRunOptions = {
  jobId: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  onMessage(message: WorkerMessage): void;
  onWorker(workerId: string | undefined): void;
  onStderr?(chunk: string): void;
};

export class WorkerManager {
  private children = new Map<string, ChildProcessByStdio<null, Readable, Readable>>();

  run(executable: string, options: WorkerRunOptions): Promise<void> {
    validateProcessArguments(options.args);
    if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 100 || options.timeoutMs > 30 * 60_000) return Promise.reject(new Error('WORKER_INVALID_TIMEOUT'));
    if (options.signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    return new Promise((resolve, reject) => {
      let settled = false;
      let stdoutBuffer = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let protocolError: Error | undefined;
      let workerCompleted = false;
      let forcedError: Error | undefined;
      let killRequested = false;
      const child = spawn(executable, options.args, { cwd: options.cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const workerId = `worker-${child.pid ?? randomUUID()}`;
      this.children.set(options.jobId, child);
      const terminate = (error: Error) => {
        forcedError ??= error;
        if (!killRequested) { killRequested = true; child.kill(); }
      };
      const abort = () => terminate(new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => terminate(new Error('WORKER_TIMEOUT')), options.timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        options.signal.removeEventListener('abort', abort);
        this.children.delete(options.jobId);
        try { options.onWorker(undefined); } catch { /* cleanup continues even if status notification fails */ }
      };
      const settle = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        error ? reject(error) : resolve();
      };
      options.signal.addEventListener('abort', abort, { once: true });
      if (options.signal.aborted) abort();
      child.stdout.on('data', (chunk: Buffer) => {
        if (settled || options.signal.aborted || protocolError) return;
        stdoutBytes += chunk.byteLength;
        if (stdoutBytes > 1024 * 1024) { protocolError = new Error('WORKER_OUTPUT_LIMIT'); child.kill(); return; }
        stdoutBuffer += chunk.toString('utf8');
        if (stdoutBuffer.length > 32 * 1024 && !stdoutBuffer.includes('\n')) { protocolError = new Error('WORKER_PROTOCOL_LINE_LIMIT'); child.kill(); return; }
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (protocolError) break;
          try {
            if (workerCompleted) throw new Error('WORKER_MESSAGE_AFTER_COMPLETION');
            const message = this.consumeLine(line, options.jobId);
            if (message?.type === 'failed') throw new Error(message.error.code);
            if (message?.type === 'completed') workerCompleted = true;
            if (message) options.onMessage(message);
          } catch (error) { protocolError = error instanceof Error ? error : new Error('WORKER_INVALID_MESSAGE'); child.kill(); }
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.byteLength;
        if (stderrBytes > 1024 * 1024) { protocolError = new Error('WORKER_OUTPUT_LIMIT'); child.kill(); return; }
        try { options.onStderr?.(chunk.toString('utf8')); } catch { /* logging must not affect worker lifecycle */ }
      });
      child.once('error', () => settle(forcedError ?? new Error('WORKER_SPAWN_FAILED')));
      child.once('close', (code, signal) => {
        if (settled) return;
        if (!protocolError && stdoutBuffer.trim()) {
          try {
            if (workerCompleted) throw new Error('WORKER_MESSAGE_AFTER_COMPLETION');
            const message = options.signal.aborted ? null : this.consumeLine(stdoutBuffer, options.jobId);
            if (message?.type === 'failed') throw new Error(message.error.code);
            if (message?.type === 'completed') workerCompleted = true;
            if (message) options.onMessage(message);
          } catch (error) { protocolError = error instanceof Error ? error : new Error('WORKER_INVALID_MESSAGE'); }
        }
        if (protocolError) settle(protocolError);
        else if (forcedError) settle(forcedError);
        else if (options.signal.aborted) settle(new DOMException('Aborted', 'AbortError'));
        else if (code !== 0) settle(new Error(signal ? 'WORKER_KILLED' : 'WORKER_EXIT'));
        else if (!workerCompleted) settle(new Error('WORKER_MISSING_COMPLETION'));
        else settle();
      });
      try { options.onWorker(workerId); }
      catch { terminate(new Error('WORKER_TRACKING_FAILED')); }
      if (options.signal.aborted) abort();
    });
  }

  cancel(jobId: string): void { this.children.get(jobId)?.kill(); }

  private consumeLine(line: string, expectedJobId: string): WorkerMessage | null {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return null;
    if (!/"(?:type|jobId)"\s*:/.test(trimmed)) {
      try { const value: unknown = JSON.parse(trimmed); if (!value || typeof value !== 'object' || Array.isArray(value) || (!('type' in value) && !('jobId' in value))) return null; }
      catch { return null; } // Ignore unrelated output from worker libraries.
    }
    return parseWorkerMessage(trimmed, expectedJobId);
  }
}
