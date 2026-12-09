import { runChecks, emfLines } from './check.js';

export const handler = async () => {
  const out = await runChecks({ host: process.env.CHECK_HOST });
  for (const line of emfLines({ env: process.env.ENV_NAME, results: out.results })) console.log(line);
  return { ok: out.ok };   // never throws: a failed check is a metric, not a Lambda error, so the alarm (not retries) reports it
};
