import { JobPayload, OrderQueue, Processor, QueueMetrics, sleep } from './queue';

/**
 * In-memory fallback with the same interface as the BullMQ/Redis queue.
 * Used for the free live demo (no paid Redis) and tests. Jobs do not survive
 * a process restart — that is exactly what Redis fixes in production.
 */
export class InMemoryQueue implements OrderQueue {
  readonly driver = 'in-memory';
  private processor: Processor | null = null;
  private waiting: Array<{ payload: JobPayload; attempt: number; runAt: number }> = [];
  private active = 0; private completed = 0; private failed = 0;
  private dlq: Array<{ orderId: string; error: string; at: string }> = [];
  private timer: NodeJS.Timeout | null = null;
  constructor(private opts: { concurrency?: number; maxAttempts?: number; backoffMs?: number } = {}) {}
  setProcessor(p: Processor) { this.processor = p; }
  async startWorker() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.pump(); }, 25);
    this.timer.unref?.();
  }
  async enqueue(payload: JobPayload) { this.waiting.push({ payload, attempt: 1, runAt: Date.now() }); void this.pump(); }
  private async pump() {
    const concurrency = this.opts.concurrency ?? 3;
    const maxAttempts = this.opts.maxAttempts ?? 3;
    const backoffMs = this.opts.backoffMs ?? 700;
    while (this.processor && this.active < concurrency) {
      const idx = this.waiting.findIndex(j => j.runAt <= Date.now());
      if (idx < 0) return;
      const [job] = this.waiting.splice(idx, 1);
      this.active++;
      void (async () => {
        try {
          await this.processor!(job.payload, job.attempt);
          this.completed++;
        } catch (err) {
          this.failed++;
          const message = err instanceof Error ? err.message : String(err);
          if (job.attempt < maxAttempts) {
            const delay = backoffMs * 2 ** (job.attempt - 1); // exponential backoff
            this.waiting.push({ payload: job.payload, attempt: job.attempt + 1, runAt: Date.now() + delay });
            setTimeout(() => { void this.pump(); }, delay + 5).unref?.();
          } else {
            this.dlq.push({ orderId: job.payload.orderId, error: message, at: new Date().toISOString() });
            // Notify processor layer via a final-attempt marker job is handled by service callback below.
            this.onDeadLetter?.(job.payload.orderId, message);
          }
        } finally { this.active--; void this.pump(); }
      })();
    }
  }
  onDeadLetter: ((orderId: string, error: string) => void) | null = null;
  async metrics(): Promise<QueueMetrics> {
    return { driver: this.driver, waiting: this.waiting.length, active: this.active, completed: this.completed, failed: this.failed, deadLetter: this.dlq.length };
  }
  async deadLetters() { return [...this.dlq]; }
  async close() { if (this.timer) clearInterval(this.timer); this.timer = null; await sleep(0); }
}
