import IORedis from 'ioredis';
import { Order } from '../domain/order';

export interface OrderStore {
  get(id: string): Promise<Order | undefined>;
  put(order: Order): Promise<void>;
  list(): Promise<Order[]>;
  findByIdempotencyKey(key: string): Promise<Order | undefined>;
}
export class InMemoryOrderStore implements OrderStore {
  private orders = new Map<string, Order>();
  private keys = new Map<string, string>();
  async get(id: string) { return this.orders.get(id); }
  async put(order: Order) { this.orders.set(order.id, order); this.keys.set(order.idempotencyKey, order.id); }
  async list() { return [...this.orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  async findByIdempotencyKey(key: string) { const id = this.keys.get(key); return id ? this.orders.get(id) : undefined; }
}
/** Shared store so API and worker processes see the same orders when running separately. */
export class RedisOrderStore implements OrderStore {
  private redis: IORedis;
  constructor(redisUrl: string) { this.redis = new IORedis(redisUrl, { maxRetriesPerRequest: null }); }
  async get(id: string) { const raw = await this.redis.hget('orders', id); return raw ? JSON.parse(raw) as Order : undefined; }
  async put(order: Order) {
    await this.redis.hset('orders', order.id, JSON.stringify(order));
    await this.redis.set(`idempotency:${order.idempotencyKey}`, order.id);
  }
  async list() {
    const all = await this.redis.hvals('orders');
    return all.map(r => JSON.parse(r) as Order).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async findByIdempotencyKey(key: string) { const id = await this.redis.get(`idempotency:${key}`); return id ? this.get(id) : undefined; }
}
