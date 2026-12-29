export type OrderStatus = 'queued' | 'processing' | 'retrying' | 'completed' | 'dead_letter';
export interface OrderItem { sku: string; qty: number; price: number; }
export interface OrderEvent { at: string; type: string; message: string; attempt?: number; }
export interface Order {
  id: string; idempotencyKey: string; customer: string; items: OrderItem[]; total: number;
  status: OrderStatus; attempts: number; maxAttempts: number;
  simulateFailures: number; lastError?: string; createdAt: string; updatedAt: string; events: OrderEvent[];
}
export interface CreateOrderInput { customer: string; items: OrderItem[]; simulateFailures?: number; }
export function event(type: string, message: string, attempt?: number): OrderEvent {
  return { at: new Date().toISOString(), type, message, attempt };
}
