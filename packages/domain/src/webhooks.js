// Webhook verification, idempotent inbox, transactional-outbox-style queue with retry, dead-letter queue and replay.
// STATUS: Code implemented; locally unit-tested with synthetic payloads. Provider header names for Amazon/TikTok/Meta are NOT verified.
import { createHmac, timingSafeEqual } from 'node:crypto';

function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Shopify signs the RAW request body with HMAC-SHA256 and sends it base64-encoded in X-Shopify-Hmac-Sha256. */
export function verifyShopifyHmac(rawBody, headerValue, secret) {
  if (!headerValue || !secret) return false;
  const digest = createHmac('sha256', secret).update(rawBody).digest('base64');
  return safeEqual(digest, headerValue);
}

/** Generic hex HMAC with timestamp tolerance (replay window) for providers that sign `${timestamp}.${body}`. */
export function verifyTimestampedHmac({ rawBody, signatureHex, timestamp, secret, now = Date.now(), toleranceMs = 5 * 60 * 1000 }) {
  if (!signatureHex || !timestamp || !secret) return false;
  const ts = Number(timestamp) * 1000;
  if (!Number.isFinite(ts) || Math.abs(now - ts) > toleranceMs) return false;
  const digest = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  return safeEqual(digest, signatureHex);
}

/** Durable inbox semantics: verify first, dedupe on (provider, deliveryId), persist raw body, acknowledge quickly. */
export class WebhookInbox {
  constructor({ verify, outbox }) {
    this.verify = verify;          // (provider, rawBody, headers) => boolean
    this.outbox = outbox;
    this.rows = new Map();         // `${provider}:${deliveryId}` -> row
  }

  receive({ provider, deliveryId, topic, rawBody, headers = {} }) {
    if (!deliveryId) return { status: 'rejected', reason: 'missing delivery id' };
    if (!this.verify(provider, rawBody, headers)) return { status: 'rejected', reason: 'bad signature' };
    const key = `${provider}:${deliveryId}`;
    if (this.rows.has(key)) return { status: 'duplicate' };
    this.rows.set(key, { provider, deliveryId, topic, rawBody: String(rawBody), receivedAt: Date.now() });
    this.outbox.enqueue({ type: `${provider}.${topic}`, dedupeKey: key, payload: JSON.parse(String(rawBody)) });
    return { status: 'accepted' };
  }
}

/** Outbox/queue with exponential backoff, max attempts, DLQ and replay. */
export class Outbox {
  constructor({ maxAttempts = 8, baseDelayMs = 1000, capDelayMs = 60 * 60 * 1000, maxDeferrals = 50 } = {}) {
    Object.assign(this, { maxAttempts, baseDelayMs, capDelayMs, maxDeferrals });
    this.items = new Map();
    this.pausedUntil = new Map();   // handler type -> time before which no item of that type is attempted (provider-wide backpressure)
    this.seq = 0;
  }

  enqueue({ type, dedupeKey, payload }) {
    if (dedupeKey) for (const it of this.items.values()) if (it.dedupeKey === dedupeKey) return it.id;
    const id = ++this.seq;
    this.items.set(id, { id, type, dedupeKey: dedupeKey || null, payload, status: 'pending', attempts: 0, nextAt: 0, lastError: null });
    return id;
  }

  backoff(attempts) { return Math.min(this.baseDelayMs * 2 ** (attempts - 1), this.capDelayMs); }

  /** Process all due items with registered handlers. Handlers MUST be idempotent (they may run more than once). */
  async drain(handlers, now = Date.now()) {
    const results = { done: 0, retried: 0, dead: 0, deferred: 0 };
    for (const it of this.items.values()) {
      if (it.status !== 'pending' || it.nextAt > now) continue;
      if ((this.pausedUntil.get(it.type) || 0) > now) continue;   // provider told us to slow down: do not stampede it
      const handler = handlers[it.type];
      it.attempts += 1;
      try {
        if (!handler) throw new Error(`no handler for ${it.type}`);
        await handler(it.payload, it);
        it.status = 'done';
        results.done += 1;
      } catch (err) {
        it.lastError = String(err.message || err);
        if (err && err.retryAfterMs != null) {
          // Provider rate limit (HTTP 429 + Retry-After): defer without burning a failure attempt, bounded so it cannot loop forever.
          it.attempts -= 1;
          this.pausedUntil.set(it.type, now + err.retryAfterMs);
          it.deferrals = (it.deferrals || 0) + 1;
          if (it.deferrals > this.maxDeferrals) { it.status = 'dead'; results.dead += 1; } else { it.nextAt = now + err.retryAfterMs; results.deferred += 1; }
        } else if (it.attempts >= this.maxAttempts) { it.status = 'dead'; results.dead += 1; } else { it.nextAt = now + this.backoff(it.attempts); results.retried += 1; }
      }
    }
    return results;
  }

  deadLetters() { return [...this.items.values()].filter((i) => i.status === 'dead'); }

  /** Operator replay after a fix: resets attempts, keeps payload, records the replay. */
  replay(id) {
    const it = this.items.get(id);
    if (!it || it.status !== 'dead') throw new Error('only dead-lettered items can be replayed');
    Object.assign(it, { status: 'pending', attempts: 0, nextAt: 0, replayedFrom: it.lastError });
    return it;
  }
}

/** Thrown by provider adapters on HTTP 429. The outbox honours retryAfterMs instead of counting a failure. */
export class RateLimited extends Error {
  constructor(retryAfterMs) { super(`rate limited, retry after ${retryAfterMs}ms`); this.name = 'RateLimited'; this.retryAfterMs = retryAfterMs; }
}

/** Token bucket used by adapters to stay under provider limits proactively (e.g. Shopify GraphQL cost buckets). */
export class TokenBucket {
  constructor({ capacity, refillPerSec, now = () => Date.now() }) { Object.assign(this, { capacity, refillPerSec, tokens: capacity, last: now(), nowFn: now }); }
  tryTake(cost = 1) {
    const t = this.nowFn();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSec);
    this.last = t;
    if (this.tokens >= cost) { this.tokens -= cost; return true; }
    return false;
  }
  msUntil(cost = 1) { return Math.max(0, Math.ceil(((cost - this.tokens) / this.refillPerSec) * 1000)); }
}
