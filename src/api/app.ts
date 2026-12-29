import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { OrderService } from '../services/order-service';
import { demoHtml, demoJs } from './demo';

const orderSchema = z.object({
  customer: z.string().trim().min(1).max(100),
  items: z.array(z.object({
    sku: z.string().trim().min(1).max(64),
    qty: z.number().int().positive().max(1000),
    price: z.number().nonnegative().max(10000000),
  })).min(1).max(50),
  simulateFailures: z.number().int().min(0).max(99).optional(),
});

export function createApp(service: OrderService) {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many requests, slow down' } });

  app.get('/', (_req, res) => res.type('html').send(demoHtml));
  app.get('/demo.js', (_req, res) => res.type('application/javascript').send(demoJs));
  app.get('/health', async (_req, res) => {
    const m = await service.metrics();
    res.json({ status: 'ok', queueDriver: m.queue.driver, uptimeSeconds: Math.round(process.uptime()) });
  });
  app.get('/metrics', async (_req, res) => res.json(await service.metrics()));
  app.get('/api/queue', async (_req, res) => res.json((await service.metrics()).queue));
  app.get('/api/dlq', async (_req, res) => res.json({ deadLetters: await service.deadLetters() }));
  app.get('/api/orders', async (_req, res) => res.json({ orders: await service.list() }));
  app.get('/api/orders/:id', async (req, res) => {
    const order = await service.get(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    return res.json({ order });
  });
  app.post('/api/orders', limiter, async (req, res, next) => {
    try {
      const parsed = orderSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: 'Validation failed', details: parsed.error.issues.map(i => i.message) });
      const key = req.header('Idempotency-Key') || undefined;
      const { order, duplicate } = await service.createOrder(parsed.data, key);
      return res.status(duplicate ? 200 : 202).json({ order, duplicate,
        message: duplicate ? 'Same Idempotency-Key: returning existing order, no new job queued' : 'Order accepted and queued' });
    } catch (e) { return next(e); }
  });
  app.use((_req, res) => res.status(404).json({ error: 'Route not found' }));
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
