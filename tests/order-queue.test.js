const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../dist/api/app');
const { OrderService } = require('../dist/services/order-service');
const { InMemoryQueue } = require('../dist/queue/in-memory-queue');

let server, base, service;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { const v = await fn(); if (v) return v; await sleep(60); }
  throw new Error('waitFor timed out');
}
async function postOrder(body, key) {
  const res = await fetch(base + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
const sample = { customer: 'Test', items: [{ sku: 'A', qty: 2, price: 100 }] };

before(async () => {
  service = new OrderService(new InMemoryQueue({ maxAttempts: 3, backoffMs: 60, concurrency: 3 }), { maxAttempts: 3, processMs: 30 });
  await service.startWorker();
  server = createApp(service).listen(0);
  await new Promise(r => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await service.close(); });

test('root demo page and health respond', async () => {
  const root = await fetch(base + '/');
  assert.equal(root.status, 200);
  assert.match(await root.text(), /Order Queue Service/);
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.status, 'ok');
});
test('enqueue: order accepted 202 and completes asynchronously', async () => {
  const { status, body } = await postOrder(sample, 'key-complete');
  assert.equal(status, 202);
  assert.equal(body.order.status, 'queued');
  assert.equal(body.order.total, 200);
  const done = await waitFor(async () => { const o = await service.get(body.order.id); return o.status === 'completed' ? o : null; });
  assert.equal(done.attempts, 1);
});
test('idempotency: same key returns same order, no duplicate job', async () => {
  const a = await postOrder(sample, 'key-dup');
  const b = await postOrder(sample, 'key-dup');
  assert.equal(b.status, 200);
  assert.equal(b.body.duplicate, true);
  assert.equal(a.body.order.id, b.body.order.id);
});
test('retry: fails twice with backoff, succeeds on third attempt', async () => {
  const { body } = await postOrder({ ...sample, simulateFailures: 2 }, 'key-retry');
  const done = await waitFor(async () => { const o = await service.get(body.order.id); return o.status === 'completed' ? o : null; });
  assert.equal(done.attempts, 3);
  assert.ok(done.events.some(e => e.type === 'retrying'));
});
test('dead-letter: always-failing order lands in DLQ after max attempts', async () => {
  const { body } = await postOrder({ ...sample, simulateFailures: 99 }, 'key-dlq');
  const dead = await waitFor(async () => { const o = await service.get(body.order.id); return o.status === 'dead_letter' ? o : null; });
  assert.equal(dead.attempts, 3);
  const dlq = await (await fetch(base + '/api/dlq')).json();
  assert.ok(dlq.deadLetters.some(d => d.orderId === body.order.id));
});
test('validation and not-found status codes', async () => {
  const bad = await postOrder({ customer: '', items: [] });
  assert.equal(bad.status, 400);
  const missing = await fetch(base + '/api/orders/nope');
  assert.equal(missing.status, 404);
});
test('metrics expose queue counts', async () => {
  const m = await (await fetch(base + '/metrics')).json();
  assert.equal(m.queue.driver, 'in-memory');
  assert.ok(m.orders.total >= 4);
  assert.ok(m.queue.deadLetter >= 1);
});
