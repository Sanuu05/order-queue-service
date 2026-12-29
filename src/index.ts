import 'dotenv/config';
import { createApp } from './api/app';
import { createService } from './factory';
/** Combined mode (free demo): API + worker in one process. */
async function main() {
  const service = createService();
  await service.startWorker();
  const port = Number(process.env.PORT || 3000);
  createApp(service).listen(port, () => console.log(`order-queue-service (api+worker) listening on ${port}`));
}
main().catch(e => { console.error(e); process.exit(1); });
