import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { JobPayload, OrderQueue, Processor, QueueMetrics } from './queue';

/** Production driver: BullMQ on Redis. API and worker can run as separate processes/containers. */
export class BullMqQueue implements OrderQueue {
  readonly driver = 'bullmq-redis';
  private connection: IORedis;
  private queue: Queue<JobPayload>;
  private dlqQueue: Queue<{ orderId: string; error: string }>;
  private worker: Worker<JobPayload> | null = null;
  private processor: Processor | null = null;
  constructor(redisUrl: string, private opts: { concurrency?: number; maxAttempts?: number; backoffMs?: number } = {}) {
    this.connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
    this.queue = new Queue<JobPayload>('orders', { connection: this.connection });
    this.dlqQueue = new Queue('orders-dlq', { connection: this.connection });
  }
  setProcessor(p: Processor) { this.processor = p; }
  async startWorker() {
    if (this.worker || !this.processor) return;
    this.worker = new Worker<JobPayload>('orders', async (job: Job<JobPayload>) => {
      await this.processor!(job.data, (job.attemptsMade ?? 0) + 1);
    }, { connection: this.connection, concurrency: this.opts.concurrency ?? 3 });
    this.worker.on('failed', async (job, err) => {
      if (job && (job.attemptsMade ?? 0) >= (this.opts.maxAttempts ?? 3)) {
        await this.dlqQueue.add('dead-letter', { orderId: job.data.orderId, error: err.message });
      }
    });
  }
  async enqueue(payload: JobPayload) {
    await this.queue.add('process-order', payload, {
      attempts: this.opts.maxAttempts ?? 3,
      backoff: { type: 'exponential', delay: this.opts.backoffMs ?? 700 },
      removeOnComplete: 100, removeOnFail: 100,
    });
  }
  async metrics(): Promise<QueueMetrics> {
    const c = await this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
    const dlq = await this.dlqQueue.getJobCounts('waiting', 'completed');
    return { driver: this.driver, waiting: (c.waiting ?? 0) + (c.delayed ?? 0), active: c.active ?? 0, completed: c.completed ?? 0, failed: c.failed ?? 0, deadLetter: (dlq.waiting ?? 0) + (dlq.completed ?? 0) };
  }
  async deadLetters() {
    const jobs = await this.dlqQueue.getJobs(['waiting', 'completed'], 0, 99);
    return jobs.map(j => ({ orderId: j.data.orderId, error: j.data.error, at: new Date(j.timestamp).toISOString() }));
  }
  async close() { await this.worker?.close(); await this.queue.close(); await this.dlqQueue.close(); this.connection.disconnect(); }
}
