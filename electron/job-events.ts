import type { JobRecord } from '../src/job-types';

export class JobEventEmitter {
  private listeners = new Set<(jobs: JobRecord[]) => void>();
  subscribe(listener: (jobs: JobRecord[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(jobs: JobRecord[]): void {
    for (const listener of this.listeners) { try { listener(jobs); } catch { /* event observers cannot interrupt job execution */ } }
  }
  clear(): void { this.listeners.clear(); }
}
