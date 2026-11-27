# ADR-015 Cloud: Cloudflare edge plus one managed PostgreSQL and one container service; no AWS by default

**Status:** Proposed - needs approval and pricing verification

## Decision
Use Cloudflare (already DNS) for edge and storage; managed Postgres; one small container host

## Alternatives considered
AWS (SQS, RDS, Lambda); Vercel plus Supabase

## Consequences and tradeoffs
Lowest services count and cost; revisit AWS only for a concrete need

**Founder approval needed:** Yes - spend
