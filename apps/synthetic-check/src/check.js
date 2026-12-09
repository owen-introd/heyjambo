// Synthetic check of the permanent resolver host (BL-05). Every minute it proves, from outside, that:
//   1. /healthz answers 200 with {"ok":true}
//   2. a well-formed but unregistered token fails SOFT (302 or 404, never a 5xx or a timeout)
//   3. both answer within the latency budget
// It publishes one CloudWatch metric per check through the Embedded Metric Format (a log line), so it needs no SDK and no extra permission.
// STATUS: Code implemented; locally unit-tested with a fake fetch. Not deployed; the alarm exists only once DNS and the stack are live.
import { generatePublicToken } from '../../../packages/domain/src/nfc.js';

export const UNREGISTERED_TOKEN = generatePublicToken(() => Buffer.alloc(16, 0xAB));   // valid checksum, deliberately never provisioned
export const LATENCY_BUDGET_MS = 3000;

export async function runChecks({ host, fetchFn = fetch, now = () => Date.now(), timeoutMs = 5000 }) {
  const call = async (path) => {
    const started = now();
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchFn(`https://${host}${path}`, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': 'jambo-synthetic-check/1' } });
      return { status: res.status, ms: now() - started, text: path === '/healthz' ? await res.text() : '' };
    } catch (e) { return { status: 0, ms: now() - started, error: String(e.name || e) }; } finally { clearTimeout(timer); }
  };
  const health = await call('/healthz');
  const soft = await call(`/t/${UNREGISTERED_TOKEN}`);
  let healthOk = health.status === 200;
  if (healthOk) { try { healthOk = JSON.parse(health.text).ok === true; } catch { healthOk = false; } }
  const results = [
    { check: 'healthz', ok: healthOk && health.ms <= LATENCY_BUDGET_MS, status: health.status, ms: health.ms },
    { check: 'unknown_token_fails_soft', ok: (soft.status === 302 || soft.status === 404) && soft.ms <= LATENCY_BUDGET_MS, status: soft.status, ms: soft.ms },
  ];
  return { ok: results.every((r) => r.ok), results };
}

/** One EMF line per check: namespace JAMBO, metric CheckSuccess (1 or 0) and CheckLatencyMs, dimensions Env and Check. */
export function emfLines({ env, results, now = () => Date.now() }) {
  return results.map((r) => JSON.stringify({
    _aws: { Timestamp: now(), CloudWatchMetrics: [{ Namespace: 'JAMBO', Dimensions: [['Env', 'Check']], Metrics: [{ Name: 'CheckSuccess', Unit: 'Count' }, { Name: 'CheckLatencyMs', Unit: 'Milliseconds' }] }] },
    Env: env, Check: r.check, CheckSuccess: r.ok ? 1 : 0, CheckLatencyMs: r.ms, status: r.status,
  }));
}
