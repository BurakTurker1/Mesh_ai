import type { JobRecord, JobType } from '../src/job-types';

export type JobContext = {
  id: string;
  signal: AbortSignal;
  progress(value: number, message: string): void;
  worker(workerId: string | undefined): void;
};
export type JobOperation = (job: JobRecord, context: JobContext) => Promise<unknown>;

export class JobExecutor {
  constructor(private readonly operations: Partial<Record<JobType, JobOperation>>) {}
  execute(job: JobRecord, context: JobContext): Promise<unknown> {
    const operation = this.operations[job.type];
    if (!operation) return Promise.reject(new Error('JOB_TYPE_UNAVAILABLE'));
    return operation(job, context);
  }
}
