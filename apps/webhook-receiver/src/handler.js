// POST /v1/webhooks/{provider}. Verify the signature BEFORE trusting anything, enqueue durably, acknowledge in well under a second.
// Processing happens later in workers (idempotent, retried, dead-lettered). Only Shopify is implemented; other providers answer 404 until
// their adapters exist and their signature schemes are verified against current documentation.
import { verifyShopifyHmac } from '../../../packages/domain/src/webhooks.js';

const MAX_INLINE_BYTES = 200 * 1024;       // SQS limit is 256 KiB; larger bodies are enqueued as pointers and re-read by API
const json = (status, obj) => ({ statusCode: status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(obj) });

export function createWebhookHandler({ getSecret, queue, expectedShop, log = (o) => console.log(JSON.stringify(o)), now = () => Date.now() }) {
  return async function handler(event) {
    if ((event.requestContext?.http?.method || 'POST') !== 'POST') return json(405, { error: 'method_not_allowed' });
    const provider = /^\/v1\/webhooks\/([a-z]+)$/.exec(event.rawPath || '')?.[1];
    if (provider !== 'shopify') return json(404, { error: 'unknown_provider' });
    const h = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64') : Buffer.from(event.body || '', 'utf8');

    let secret;
    try { secret = await getSecret('shopify'); } catch (err) { log({ level: 'error', event: 'secret_unavailable', provider }); return json(500, { error: 'unavailable' }); }
    if (!verifyShopifyHmac(raw, h['x-shopify-hmac-sha256'], secret)) { log({ level: 'warn', event: 'bad_signature', provider }); return json(401, { error: 'bad_signature' }); }

    const deliveryId = h['x-shopify-webhook-id']; const topic = h['x-shopify-topic']; const shop = h['x-shopify-shop-domain'];
    if (!deliveryId || !topic || !shop) return json(400, { error: 'missing_headers' });
    if (expectedShop && shop.toLowerCase() !== expectedShop.toLowerCase()) { log({ level: 'warn', event: 'unexpected_shop', provider }); return json(401, { error: 'unexpected_shop' }); }

    const message = { provider, deliveryId, eventId: h['x-shopify-event-id'] || null, topic, shop, apiVersion: h['x-shopify-api-version'] || null, receivedAt: new Date(now()).toISOString() };
    if (raw.length > MAX_INLINE_BYTES) {
      let resourceId = null; try { resourceId = JSON.parse(raw.toString('utf8')).id ?? null; } catch { /* ignore */ }
      Object.assign(message, { oversize: true, resourceId });
    } else {
      message.body = raw.toString('utf8');
    }
    try {
      await queue.send(message);
    } catch (err) {
      log({ level: 'error', event: 'enqueue_failed', provider, deliveryId });
      return json(500, { error: 'enqueue_failed' });           // non-2xx makes Shopify retry the delivery
    }
    log({ event: 'webhook_accepted', provider, topic, deliveryId, bytes: raw.length });   // never log the body or the signature
    return json(200, { status: 'accepted' });
  };
}
