export class JobQueue {
  private pending: string[] = [];
  private active = new Set<string>();
  private paused = false;

  constructor(readonly concurrency = 1) {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('Görev eşzamanlılık sınırı geçersiz.');
  }

  restore(ids: string[], paused: boolean): void {
    this.pending = [...new Set(ids)].filter((id) => !this.active.has(id));
    this.paused = paused;
  }

  enqueue(id: string): boolean {
    if (this.active.has(id) || this.pending.includes(id)) return false;
    this.pending.push(id);
    return true;
  }

  take(allowed: (id: string) => boolean = () => true): string | undefined {
    if (this.paused || this.active.size >= this.concurrency) return undefined;
    const index = this.pending.findIndex(allowed);
    const id = index < 0 ? undefined : this.pending.splice(index, 1)[0];
    if (id) this.active.add(id);
    return id;
  }

  complete(id: string): void { this.active.delete(id); }
  cancel(id: string): boolean { const before = this.pending.length; this.pending = this.pending.filter((item) => item !== id); return before !== this.pending.length; }
  resume(): void { this.paused = false; }
  pause(): void { this.paused = true; }
  get pendingCount(): number { return this.pending.length; }
  get activeCount(): number { return this.active.size; }
  get pausedState(): boolean { return this.paused; }
}
