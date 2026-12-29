import { BullMqQueue } from './queue/bullmq-queue';
import { InMemoryQueue } from './queue/in-memory-queue';
import { OrderService } from './services/order-service';
import { InMemoryOrderStore, RedisOrderStore } from './services/store';

/**
 * With REDIS_URL: BullMQ queue + Redis order store, so API and worker run as
 * separate processes/containers (true microservice split).
 * Without REDIS_URL: in-memory queue + store, same interfaces, single process
 * (free live demo and tests). Jobs/orders do not survive restart in this mode.
 */
export function createService() {
  const maxAttempts = Number(process.env.MAX_ATTEMPTS || 3);
  const backoffMs = Number(process.env.BACKOFF_MS || 700);
  const concurrency = Number(process.env.WORKER_CONCURRENCY || 3);
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    return new OrderService(new BullMqQueue(redisUrl, { maxAttempts, backoffMs, concurrency }), { maxAttempts }, new RedisOrderStore(redisUrl));
  }
  return new OrderService(new InMemoryQueue({ maxAttempts, backoffMs, concurrency }), { maxAttempts }, new InMemoryOrderStore());
}
