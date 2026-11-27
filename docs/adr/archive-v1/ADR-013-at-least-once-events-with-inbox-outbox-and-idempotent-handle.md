# ADR-013 At-least-once events with inbox, outbox and idempotent handlers

**Status:** Proposed (implemented locally)

## Decision
Verify signature, store, ack fast, process async; outbox for outbound calls; DLQ and replay

## Alternatives considered
Synchronous processing in the webhook request

## Consequences and tradeoffs
Handles duplicates and provider outages; slight latency

**Founder approval needed:** No
