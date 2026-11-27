import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryBook, InsufficientStock } from '../src/inventory.js';

function book() {
  const b = new InventoryBook();
  b.receive('DOT', 100, 'PO-1'); b.inspect('DOT', 90, 10, 'PO-1');
  b.receive('CARD', 50, 'PO-1'); b.inspect('CARD', 50, 0, 'PO-1');
  b.setSafety('DOT', 5);
  b.defineBundle('CARD+DOT', [{ sku: 'CARD', qty: 1 }, { sku: 'DOT', qty: 1 }]);
  b.defineBundle('DOT-DUO', [{ sku: 'DOT', qty: 2 }]);
  return b;
}

test('received units are quarantined and not sellable until inspected', () => {
  const b = new InventoryBook();
  b.receive('DOT', 100, 'PO');
  assert.equal(b.atp('DOT'), 0);
  b.inspect('DOT', 80, 20, 'PO');
  assert.equal(b.atp('DOT'), 80);
  assert.throws(() => b.inspect('DOT', 1, 0), /exceeds/);
});

test('ATP = eligible on-hand - reservations - safety stock', () => {
  const b = book();
  assert.equal(b.atp('DOT'), 85);               // 90 - 5 safety
  b.reserve('o1', 'DOT', 10, 'shopify');
  assert.equal(b.atp('DOT'), 75);
});

test('bundles deduct components and ATP is limited by the scarcest component', () => {
  const b = book();
  assert.equal(b.atp('CARD+DOT'), 50);          // CARD 50 vs DOT 85
  assert.equal(b.atp('DOT-DUO'), 42);           // floor(85/2)
  b.reserve('o1', 'DOT-DUO', 3, 'shopify');     // 6 dots
  assert.equal(b.atpComponent('DOT').atp, 79);
});

test('reservation is atomic: a failing component leaves nothing reserved', () => {
  const b = book();
  b.setSafety('CARD', 45);                      // only 5 cards sellable
  assert.throws(() => b.reserve('o1', 'CARD+DOT', 6, 'shopify'), InsufficientStock);
  assert.equal(b.reservedFor('DOT'), 0);
  assert.equal(b.reservedFor('CARD'), 0);
});

test('never oversells under 1,000 sequential attempts', () => {
  const b = book();
  let ok = 0;
  for (let i = 0; i < 1000; i++) { try { b.reserve(`o${i}`, 'DOT', 1, 'tiktok'); ok++; } catch (e) { assert.ok(e instanceof InsufficientStock); } }
  assert.equal(ok, 85);
  assert.equal(b.atp('DOT'), 0);
  assert.ok(b.reservedFor('DOT') <= 90);
});

test('channel allocation caps stop one channel draining all stock', () => {
  const b = book();
  b.setChannelCap('DOT', 'tiktok', 20);
  let ok = 0;
  for (let i = 0; i < 50; i++) { try { b.reserve(`t${i}`, 'DOT', 1, 'tiktok'); ok++; } catch { /* cap */ } }
  assert.equal(ok, 20);
  assert.equal(b.atp('DOT', 'shopify'), 65);    // 85 - 20 held by tiktok, shopify uncapped
});

test('release returns stock; commit decrements physical on-hand once', () => {
  const b = book();
  const ids = b.reserve('o1', 'DOT', 5, 'shopify');
  b.release(ids);
  assert.equal(b.atp('DOT'), 85);
  const ids2 = b.reserve('o2', 'DOT', 5, 'shopify');
  b.commit(ids2);
  assert.equal(b.onHand.get('DOT'), 85);
  assert.throws(() => b.commit(ids2), /not active/);   // cannot double-ship
});

test('reconciliation reports variances and real counts win when applied', () => {
  const b = book();
  const v = b.reconcile({ DOT: 88, CARD: 50 });
  assert.deepEqual(v, [{ sku: 'DOT', book: 90, counted: 88, delta: -2 }]);
  assert.equal(b.onHand.get('DOT'), 90);        // dry run
  b.reconcile({ DOT: 88 }, true);
  assert.equal(b.onHand.get('DOT'), 88);
  assert.ok(b.ledger.some((l) => l.reason === 'cycle_count_adjustment' && l.delta === -2));
});

test('publishable quantity is never negative and respects a buffer', () => {
  const b = book();
  assert.equal(b.publishableQty('DOT', 'shopify', 0.1), 76);   // floor(85*.9)
  assert.equal(b.publishableQty('NOPE', 'shopify'), 0);
});
