# ADR-007 NFC chip choice

**Status:** Proposed

## Decision
NTAG213 for Card, Dot, Band at launch (144 bytes user memory, URL needs ~49 bytes); ferrite or anti-metal layer for Dot; NTAG 424 DNA reserved for an authenticated tier

## Alternatives considered
NTAG215/216 (no benefit); NTAG 424 DNA now (higher cost, memory conflict unresolved)

## Consequences and tradeoffs
Cheap and widely readable; UID can be cloned so UID is never an authenticator

**Founder approval needed:** Yes - spec to suppliers
