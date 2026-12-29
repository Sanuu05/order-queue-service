export interface JobPayload { orderId: string; }
export type Processor = (payload: JobPayload, attempt: number) => Promise<void>;
export interface QueueMetrics { driver: string; waiting: number; active: number; completed: number; failed: number; deadLetter: number; }
export interface OrderQueue {
  readonly driver: string;
  setProcessor(p: Processor): void;
  startWorker(): Promise<void>;
  enqueue(payload: JobPayload): Promise<void>;
  metrics(): Promise<QueueMetrics>;
  deadLetters(): Promise<Array<{ orderId: string; error: string; at: string }>>;
  close(): Promise<void>;
}
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
