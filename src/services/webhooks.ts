import { del, get, patch, post } from './api';

export type WebhookEvent = 'item.uploaded' | 'item.deleted' | 'album.item_added' | 'share.viewed' | 'drop.upload_received' | 'automation.done' | 'automation.failed';

export const WEBHOOK_EVENT_LABELS: Record<WebhookEvent, string> = {
  'item.uploaded': 'Photo or video uploaded',
  'item.deleted': 'Moved to Trash or deleted',
  'album.item_added': 'Added to one of your albums',
  'share.viewed': 'Shared link opened (at most hourly)',
  'drop.upload_received': 'Guest upload received',
  'automation.done': 'Automation finished',
  'automation.failed': 'Automation failed',
};

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  failureCount: number;
  createdAt: number;
  lastDelivery: { status: string; responseCode: number | null; at: number } | null;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  status: 'pending' | 'retrying' | 'ok' | 'failed';
  attempts: number;
  responseCode: number | null;
  error: string | null;
  nextAttemptAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export const listWebhooks = () => get<{ webhooks: Webhook[]; events: WebhookEvent[] }>('/webhooks');
/** The returned secret is shown once; the server only keeps a sealed copy. */
export const createWebhook = (url: string, events: WebhookEvent[]) => post<Webhook & { secret: string }>('/webhooks', { url, events });
export const updateWebhook = (id: string, change: Partial<Pick<Webhook, 'url' | 'events' | 'active'>>) => patch<Webhook>(`/webhooks/${id}`, change);
export const deleteWebhook = (id: string) => del(`/webhooks/${id}`);
export const testWebhook = (id: string) => post<{ delivery: WebhookDelivery | null }>(`/webhooks/${id}/test`);
export const listDeliveries = (id: string) => get<{ deliveries: WebhookDelivery[] }>(`/webhooks/${id}/deliveries`);

/** Shown in the UI so receivers can copy it. */
export const VERIFY_SNIPPET = `// Node.js: verify a Moments webhook (use the raw request body)
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody, headers, secret) {
  const timestamp = headers['x-moments-timestamp'];
  const signature = headers['x-moments-signature'] ?? '';
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false; // older than 5 minutes
  const expected = 'sha256=' + createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}`;
