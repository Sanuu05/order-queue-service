import { randomUUID } from 'crypto';
import { CreateOrderInput, Order, event } from '../domain/order';
import { OrderQueue, sleep } from '../queue/queue';
import { InMemoryQueue } from '../queue/in-memory-queue';
import { InMemoryOrderStore, OrderStore } from './store';

export class OrderService {
  constructor(private queue: OrderQueue, private opts: { maxAttempts?: number; processMs?: number } = {}, private store: OrderStore = new InMemoryOrderStore()) {
    this.queue.setProcessor(async ({ orderId }, attempt) => this.process(orderId, attempt));
    if (this.queue instanceof InMemoryQueue) {
      this.queue.onDeadLetter = (orderId, error) => {
        void (async () => { const o = await this.store.get(orderId);
        if (o && o.status !== 'dead_letter') { o.status = 'dead_letter'; o.lastError = error; o.updatedAt = new Date().toISOString(); o.events.push(event('dead_letter', `Moved to dead-letter queue: ${error}`)); await this.store.put(o); } })();
      };
    }
  }
  async startWorker() { await this.queue.startWorker(); }
  async createOrder(input: CreateOrderInput, idempotencyKey?: string): Promise<{ order: Order; duplicate: boolean }> {
    const key = idempotencyKey?.trim() || randomUUID();
    const existing = await this.store.findByIdempotencyKey(key);
    if (existing) return { order: existing, duplicate: true }; // idempotent: same key, same order, no second job
    const total = input.items.reduce((s, i) => s + i.qty * i.price, 0);
    const now = new Date().toISOString();
    const order: Order = {
      id: randomUUID(), idempotencyKey: key, customer: input.customer, items: input.items,
      total: Math.round(total * 100) / 100, status: 'queued', attempts: 0,
      maxAttempts: this.opts.maxAttempts ?? 3, simulateFailures: input.simulateFailures ?? 0,
      createdAt: now, updatedAt: now, events: [event('queued', 'Order accepted and queued for processing')],
    };
    await this.store.put(order);
    const snapshot = JSON.parse(JSON.stringify(order)) as Order;
    await this.queue.enqueue({ orderId: order.id });
    return { order: snapshot, duplicate: false };
  }
  private async process(orderId: string, attempt: number) {
    const order = await this.store.get(orderId);
    if (!order) throw new Error(`Order ${orderId} not found`);
    if (order.status === 'completed') return;
    order.status = 'processing'; order.attempts = attempt; order.updatedAt = new Date().toISOString();
    order.events.push(event('processing', `Worker picked up order (attempt ${attempt}/${order.maxAttempts})`, attempt));
    await this.store.put(order);
    await sleep(this.opts.processMs ?? 900); // simulated payment + inventory reservation
    if (attempt <= order.simulateFailures) {
      const message = 'Simulated downstream failure (payment/inventory service unavailable)';
      order.lastError = message;
      if (attempt >= order.maxAttempts) {
        order.status = 'dead_letter';
        order.events.push(event('dead_letter', `Failed ${attempt} times, moved to dead-letter queue`, attempt));
      } else {
        order.status = 'retrying';
        order.events.push(event('retrying', `Attempt ${attempt} failed, retry scheduled with exponential backoff`, attempt));
      }
      order.updatedAt = new Date().toISOString();
      await this.store.put(order);
      throw new Error(message);
    }
    order.status = 'completed'; order.lastError = undefined; order.updatedAt = new Date().toISOString();
    order.events.push(event('completed', 'Payment captured, inventory reserved, order completed', attempt));
    await this.store.put(order);
  }
  async get(id: string) { return this.store.get(id); }
  async list() { return this.store.list(); }
  async metrics() {
    const q = await this.queue.metrics();
    const all = await this.store.list();
    const byStatus: Record<string, number> = {};
    for (const o of all) byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    return { queue: q, orders: { total: all.length, byStatus } };
  }
  async deadLetters() { return this.queue.deadLetters(); }
  async close() { await this.queue.close(); }
}
