import 'dotenv/config';
import { createApp } from './api/app';
import { createService } from './factory';
/** API-only process. Pair with worker-main and REDIS_URL for the microservice split. */
const service = createService();
const port = Number(process.env.PORT || 3000);
createApp(service).listen(port, () => console.log(`order api listening on ${port}`));
