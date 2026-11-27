import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryBook, InsufficientStock } from '../src/inventory.js';

function book() {
  const b = new InventoryBook();
  b.receive('CARD', 100, 'PO-1'); b.inspect('CARD', 90, 10, 'PO-1');     // 90 sellable, 10 failed inspection
  b.defineBundle('SIG-BUNDLE', [{ sku: 'CARD', qty: 1 }, { sku: 'DOT', qty: 1 }]);
  return b;
}

test('eight statuses are reported per SKU', () => {
  const b = book();
  b.reserve('o1', 'CARD', 5, 'shopify');
  b.markDamaged('CARD', 3, 'drop'); b.receive('CARD', 12, 'PO-2');
  b.addInbound('CARD', 200, { expectedShipDate: '2027-01-20', confirmed: true, ref: 'PO-3' });
  b.joinWaitlist('CARD', 'a@example.com');
  const s = b.status('CARD');
  assert.deepEqual(s, { in_stock: 82, reserved: 5, confirmed_inbound: 200, preorder: 0, waitlist: 1, out_of_stock: false, damaged: 3, under_quality_inspection: 12 });
});

test('damaged write-off cannot take reserved units; under-inspection units are not sellable', () => {
  const b = book();
  b.reserve('o1', 'CARD', 88, 'shopify');
  assert.throws(() => b.markDamaged('CARD', 5, 'x'), /reserved/);
  b.receive('CARD', 50, 'PO-2');
  assert.equal(b.atp('CARD'), 2);                       // 90 - 88 reserved; 50 quarantined are not counted
});

test('sell mode: in stock, then preorder only with supplier-backed inbound, otherwise waitlist; marketplaces never preorder', () => {
  const b = new InventoryBook();
  assert.equal(b.sellMode('BAND', 'shopify'), 'waitlist');               // nothing inbound: waitlist, not an unsupported paid preorder
  b.addInbound('BAND', 200, { expectedShipDate: null, confirmed: false });
  assert.equal(b.sellMode('BAND', 'shopify'), 'waitlist');               // unconfirmed or undated inbound cannot back preorders
  b.addInbound('BAND', 200, { expectedShipDate: '2027-02-01', confirmed: true });
  assert.equal(b.sellMode('BAND', 'shopify'), 'preorder');
  assert.equal(b.sellMode('BAND', 'tiktok'), 'out_of_stock');            // TikTok/Amazon: physically available stock only
  assert.equal(b.sellMode('BAND', 'amazon'), 'out_of_stock');
  b.receive('BAND', 10, 'PO'); b.inspect('BAND', 10, 0, 'PO');
  assert.equal(b.sellMode('BAND', 'shopify'), 'in_stock');
  assert.equal(b.sellMode('BAND', 'tiktok'), 'in_stock');
});

test('controlled preorders never exceed confirmed inbound; unsupported dates are refused', () => {
  const b = new InventoryBook();
  assert.throws(() => b.reservePreorder('o1', 'DOT', 1, 'shopify'), /supplier-backed ship date/);
  b.addInbound('DOT', 100, { expectedShipDate: '2027-01-15', confirmed: true });
  let ok = 0;
  for (let i = 0; i < 300; i++) { try { b.reservePreorder(`p${i}`, 'DOT', 1, 'shopify'); ok++; } catch (e) { assert.ok(e instanceof InsufficientStock); } }
  assert.equal(ok, 100);
  assert.equal(b.preorderCapacity('DOT'), 0);
  assert.throws(() => b.reservePreorder('x', 'DOT', 1, 'tiktok'), /not enabled/);
});

test('bundle preorders need every component backed and ship when the LAST component is due', () => {
  const b = book();
  b.addInbound('DOT', 50, { expectedShipDate: '2027-02-10', confirmed: true });
  b.addInbound('CARD', 50, { expectedShipDate: '2027-01-20', confirmed: true });
  assert.equal(b.earliestShipDate('SIG-BUNDLE'), '2027-02-10');
  assert.equal(b.preorderCapacity('SIG-BUNDLE'), 50);
  const r = b.reservePreorder('o1', 'SIG-BUNDLE', 2, 'shopify');
  assert.equal(r.ids.length, 2); assert.equal(r.shipDate, '2027-02-10');
  assert.equal(b.preorderCapacity('SIG-BUNDLE'), 48);
});

test('received stock converts the oldest preorders first into real reservations', () => {
  const b = new InventoryBook();
  b.addInbound('CARD', 10, { expectedShipDate: '2027-01-10', confirmed: true });
  const first = b.reservePreorder('first', 'CARD', 4, 'shopify');
  b.reservePreorder('second', 'CARD', 4, 'shopify'); b.reservePreorder('third', 'CARD', 2, 'shopify');
  b.receive('CARD', 8, 'PO'); b.inspect('CARD', 8, 0, 'PO');
  const done = b.allocatePreorders('CARD');
  assert.deepEqual(done.map((d) => d.refId), ['first', 'second']);       // 4 + 4 fit; third waits (needs 2 more units)
  assert.equal(b.status('CARD').preorder, 2);
  assert.equal(b.status('CARD').reserved, 8);
  assert.ok(first.ids.length === 1);
});

test('waitlist is never a sale; paid preorders are reported separately from fulfilled sales', () => {
  const b = new InventoryBook();
  b.receive('CARD', 5, 'PO'); b.inspect('CARD', 5, 0, 'PO');
  b.addInbound('CARD', 20, { expectedShipDate: '2027-01-10', confirmed: true });
  b.joinWaitlist('CARD', 'A@Example.com'); b.joinWaitlist('CARD', 'a@example.com'); b.joinWaitlist('CARD', 'b@example.com');
  b.commit(b.reserve('o1', 'CARD', 3, 'shopify'));
  b.reservePreorder('o2', 'CARD', 6, 'shopify');
  assert.deepEqual(b.salesReport(), { fulfilledUnits: 3, paidPreorderUnitsOpen: 6, paidPreorderUnitsAllocated: 0, waitlistRegistrations: 2, waitlistCountedAsSales: 0 });
  assert.throws(() => b.joinWaitlist('CARD', 'not-an-email'), /invalid/);
});

test('alerts: out of stock, low stock, days of cover, and preorders without confirmed inbound', () => {
  const b = new InventoryBook();
  assert.deepEqual(b.alerts('CARD'), ['out_of_stock']);
  b.receive('CARD', 15, 'PO'); b.inspect('CARD', 15, 0, 'PO');
  assert.deepEqual(b.alerts('CARD', { lowStockUnits: 20, dailyVelocity: 5 }), ['low_stock', 'under_7_days_of_cover']);
  b.inbound.push({ id: 'x', sku: 'CARD', qty: 5, expectedShipDate: '2027-01-01', confirmed: true });
  b.reservePreorder('o', 'CARD', 1, 'shopify');
  b.inbound.length = 0;                                                    // supplier commitment withdrawn
  assert.ok(b.alerts('CARD').includes('preorders_without_confirmed_inbound'));
});
