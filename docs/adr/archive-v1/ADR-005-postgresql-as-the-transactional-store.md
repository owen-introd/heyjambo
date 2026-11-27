# ADR-005 PostgreSQL as the transactional store

**Status:** Proposed (local PostgreSQL 16 schema tested)

## Decision
Managed PostgreSQL with point-in-time recovery

## Alternatives considered
DynamoDB; MySQL; Firebase

## Consequences and tradeoffs
Row locks give provable oversell control (tested); relational model fits orders, devices, ledger

**Founder approval needed:** Yes - host spend
