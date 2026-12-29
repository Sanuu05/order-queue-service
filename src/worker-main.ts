import 'dotenv/config';
import { createService } from './factory';
/** Worker-only process. Requires REDIS_URL so it shares queue + order store with the API. */
async function main() {
  if (!process.env.REDIS_URL) { console.error('REDIS_URL is required for the separate worker process'); process.exit(1); }
  const service = createService();
  await service.startWorker();
  console.log('order worker started');
}
main().catch(e => { console.error(e); process.exit(1); });
