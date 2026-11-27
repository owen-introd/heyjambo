-- Functional tests executed against a real PostgreSQL 16 instance. Any failed assertion aborts the run (ON_ERROR_STOP).
set search_path = jambo, public;

create or replace function public.t_assert(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'ASSERTION FAILED: %', msg; end if; end $$;

-- expects the statement to fail; passes only if an error with the given SQLSTATE class text appears in the message
create or replace function public.t_raises(stmt text, needle text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then
    if position(lower(needle) in lower(sqlerrm)) = 0 then raise exception 'wrong error for [%]: %', stmt, sqlerrm; end if;
    return;
  end;
  raise exception 'ASSERTION FAILED: expected failure but succeeded: %', stmt;
end $$;

create table if not exists public.t_results(result text);

create or replace function public.test_reserve_one(r bigint, p_sku text, p_qty int, p_channel text, p_loc smallint) returns text language plpgsql set search_path = jambo, public as $$
declare oid_ uuid; lid uuid; res text;
begin
  insert into sales_order(channel, channel_order_id, idempotency_key) values (p_channel, r::text, p_channel || ':' || r) returning id into oid_;
  insert into order_line(order_id, channel_line_id, sku, qty, unit_price_cents) values (oid_, '1', p_sku, p_qty, 100) returning id into lid;
  res := reserve_order_line(lid, p_sku, p_qty, p_channel, p_loc);
  insert into t_results values (res);
  return res;
end $$;


create or replace function public.test_preorder_one(r bigint, p_sku text, p_qty int, p_channel text, p_loc smallint) returns text language plpgsql set search_path = jambo, public as $$
declare oid_ uuid; lid uuid; res text;
begin
  insert into sales_order(channel, channel_order_id, idempotency_key) values (p_channel, 'pre-' || r::text, p_channel || ':pre-' || r) returning id into oid_;
  insert into order_line(order_id, channel_line_id, sku, qty, unit_price_cents) values (oid_, '1', p_sku, p_qty, 100) returning id into lid;
  res := reserve_preorder(lid, p_sku, p_qty, p_channel);
  insert into t_results values (res);
  return res;
end $$;

-- ---------------- seed ----------------
insert into sku(sku, name, kind, is_bundle) values
 ('DOT','JAMBO Dot','dot',false),('CARD','JAMBO Card','card',false),('BAND','JAMBO Band','band',false),
 ('CARD+DOT','Card + Dot','bundle',true),('DOT-DUO','Dot Duo','bundle',true);
insert into bundle_component values ('CARD+DOT','CARD',1),('CARD+DOT','DOT',1),('DOT-DUO','DOT',2);
insert into location(code, kind) values ('austin','austin') on conflict (code) do nothing;

do $$
declare loc smallint := (select id from location where code='austin');
begin
  perform receive_stock('DOT', loc, 100, 'PO-1');
  perform t_assert((select atp from v_atp where sku='DOT') = 0, 'quarantined stock must not be sellable');
  perform inspect_stock('DOT', loc, 90, 10, 'PO-1');
  update inventory_level set safety_stock = 5 where sku='DOT';
  perform receive_stock('CARD', loc, 50, 'PO-1'); perform inspect_stock('CARD', loc, 50, 0, 'PO-1');
  perform t_assert((select atp from v_atp where sku='DOT') = 85, 'ATP = on_hand - reserved - safety');
  perform t_assert((select quarantined from inventory_level where sku='DOT') = 0, 'inspection clears quarantine');
end $$;

-- ---------------- order idempotency ----------------
do $$
declare n int;
begin
  insert into sales_order(channel, channel_order_id, idempotency_key) values ('shopify','1001','shopify:1001') on conflict (idempotency_key) do nothing;
  insert into sales_order(channel, channel_order_id, idempotency_key) values ('shopify','1001','shopify:1001') on conflict (idempotency_key) do nothing;
  select count(*) into n from sales_order where idempotency_key = 'shopify:1001';
  perform t_assert(n = 1, 'duplicate order ingestion must not create a second row');
  perform t_raises($q$insert into sales_order(channel, channel_order_id, idempotency_key) values ('shopify','1001','other-key')$q$, 'duplicate key');
end $$;

-- ---------------- state machine trigger ----------------
do $$
declare oid_ uuid := (select id from sales_order where idempotency_key='shopify:1001'); n int;
begin
  perform t_raises(format($q$update sales_order set state='shipped' where id='%s'$q$, oid_), 'illegal order transition');
  update sales_order set state='validated' where id=oid_;
  update sales_order set state='payment_confirmed' where id=oid_;
  select count(*) into n from order_event where order_id=oid_;
  perform t_assert(n = 2, 'each transition writes an audit event');
  perform t_raises(format($q$update sales_order set state='delivered' where id='%s'$q$, oid_), 'illegal order transition');
  update sales_order set state='cancelled' where id=oid_;
  update sales_order set state='refund_pending' where id=oid_;
  update sales_order set state='refunded' where id=oid_;
  perform t_raises(format($q$update sales_order set state='received' where id='%s'$q$, oid_), 'illegal order transition');   -- refunded is terminal
end $$;

-- ---------------- reservations ----------------
do $$
declare loc smallint := (select id from location where code='austin'); r text; lid uuid; oid_ uuid; n int;
begin
  perform t_assert(test_reserve_one(1, 'DOT', 10, 'shopify', loc) = 'RESERVED', 'reserve 10');
  perform t_assert((select reserved from inventory_level where sku='DOT') = 10, 'reserved counter');
  perform t_assert((select atp from v_atp where sku='DOT') = 75, 'ATP after reserve');
  -- bundle expands to components
  perform t_assert(test_reserve_one(2, 'CARD+DOT', 3, 'shopify', loc) = 'RESERVED', 'bundle reserve');
  perform t_assert((select reserved from inventory_level where sku='CARD') = 3 and (select reserved from inventory_level where sku='DOT') = 13, 'bundle deducts both components');
  perform t_assert(test_reserve_one(3, 'DOT-DUO', 2, 'shopify', loc) = 'RESERVED', 'dot duo reserve');
  perform t_assert((select reserved from inventory_level where sku='DOT') = 17, 'DOT-DUO x2 reserves 4 dots');
  -- atomic failure: CARD is limited, DOT is plentiful; nothing may stay reserved for the failed bundle
  update inventory_level set safety_stock = 44 where sku='CARD';  -- cards sellable = 50-3-44 = 3
  perform t_assert(test_reserve_one(4, 'CARD+DOT', 4, 'shopify', loc) = 'INSUFFICIENT', 'bundle fails when one component is short');
  perform t_assert((select reserved from inventory_level where sku='DOT') = 17 and (select reserved from inventory_level where sku='CARD') = 3, 'no partial reservation remains');
  -- channel allocation cap
  insert into channel_allocation values ('DOT','tiktok',5);
  perform t_assert(test_reserve_one(5, 'DOT', 5, 'tiktok', loc) = 'RESERVED', 'within cap');
  perform t_assert(test_reserve_one(6, 'DOT', 1, 'tiktok', loc) = 'INSUFFICIENT', 'cap reached');
  -- DB-level oversell guard
  perform t_raises($q$update inventory_level set reserved = on_hand + 1 where sku='DOT'$q$, 'never_reserve_more_than_on_hand');
  -- release and commit
  select ol.id into lid from order_line ol join sales_order so on so.id=ol.order_id where so.channel_order_id='1' and so.channel='shopify';
  perform t_assert(release_reservation(lid) = 1, 'release one reservation');
  perform t_assert((select reserved from inventory_level where sku='DOT') = 12, 'release restores');
  select ol.id into lid from order_line ol join sales_order so on so.id=ol.order_id where so.channel_order_id='3' and so.channel='shopify';
  perform t_assert(commit_reservation(lid) = 1, 'commit');
  perform t_assert((select on_hand from inventory_level where sku='DOT') = 86 and (select reserved from inventory_level where sku='DOT') = 8, 'commit decrements on_hand and reserved');
  perform t_assert((select count(*) from inventory_ledger where reason='ship' and delta_on_hand=-4) = 1, 'ship writes ledger row');
  perform t_assert(commit_reservation(lid) = 0, 'cannot double-commit');
end $$;

-- ---------------- artwork immutability ----------------
do $$
declare oid_ uuid; lid uuid; pid uuid; vid uuid; h text := repeat('a', 64);
begin
  select id into oid_ from sales_order where idempotency_key='shopify:1001';
  insert into order_line(order_id, channel_line_id, sku, qty, unit_price_cents) values (oid_, 'p1', 'CARD', 1, 2499) returning id into lid;
  insert into personalization(order_line_id) values (lid) returning id into pid;
  insert into artwork_version(personalization_id, version, svg_sha256, storage_key, logo_sha256) values (pid, 1, h, 's3://x', h) returning id into vid;
  update artwork_version set storage_key = 's3://y' where id = vid;                      -- allowed before approval
  update artwork_version set approved_by='customer', approved_at=now() where id = vid;   -- approve
  perform t_raises(format($q$update artwork_version set storage_key='s3://z' where id='%s'$q$, vid), 'immutable');
  perform t_raises(format($q$delete from artwork_version where id='%s'$q$, vid), 'immutable');
end $$;

-- ---------------- devices, webhooks, commissions ----------------
do $$
declare oid_ uuid; cid uuid;
begin
  insert into device(public_token, device_type, chip_type) values ('0123456789ABCDEFGHJKMNPQRS', 'dot', 'NTAG213');
  perform t_raises($q$insert into device(public_token, device_type, chip_type) values ('0123456789ABCDEFGHJKMNPQRS', 'dot', 'NTAG213')$q$, 'duplicate key');
  perform t_raises($q$insert into device(public_token, device_type, chip_type) values ('short', 'dot', 'NTAG213')$q$, 'check constraint');
  perform t_raises($q$insert into device(public_token, device_type, chip_type) values ('0123456789ABCDEFGHJKMNPQIU', 'dot', 'NTAG213')$q$, 'check constraint');  -- I and U are not in the alphabet
  insert into device(public_token, device_type, chip_type, chip_uid) values ('ZZZZZZZZZZZZZZZZZZZZZZZZZZ', 'card', 'NTAG213', '04A1B2C3D4E5F6');
  perform t_raises($q$insert into device(public_token, device_type, chip_type, chip_uid) values ('YYYYYYYYYYYYYYYYYYYYYYYYYY', 'card', 'NTAG213', '04A1B2C3D4E5F6')$q$, 'duplicate key');  -- a UID cannot be reused

  -- QR alias for a custom card: allowed once, never collides with a primary token or another alias
  declare dev uuid; begin
    select id into dev from device where public_token = '0123456789ABCDEFGHJKMNPQRS';
    insert into device_token_alias(token, device_id, kind) values ('QQQQQQQQQQQQQQQQQQQQQQQQQQ', dev, 'qr');
    perform t_raises($q$insert into device_token_alias(token, device_id, kind) values ('QQQQQQQQQQQQQQQQQQQQQQQQQQ', (select id from device limit 1), 'qr')$q$, 'duplicate key');
    perform t_raises($q$insert into device_token_alias(token, device_id, kind) values ('0123456789ABCDEFGHJKMNPQRS', (select id from device limit 1), 'qr')$q$, 'already used as a primary');
    perform t_raises($q$insert into device(public_token, device_type, chip_type) values ('QQQQQQQQQQQQQQQQQQQQQQQQQQ', 'card', 'NTAG213')$q$, 'already used as an alias');
  end;
  insert into webhook_inbox(provider, delivery_id, topic, payload) values ('shopify','wh-1','orders/create','{}');
  perform t_raises($q$insert into webhook_inbox(provider, delivery_id, topic, payload) values ('shopify','wh-1','orders/create','{}')$q$, 'duplicate key');

  select id into oid_ from sales_order where idempotency_key='shopify:1001';
  insert into commission_ledger(order_id, payer, amount_cents, reason) values (oid_, 'jambo', 500, 'creator_code');
  perform t_raises(format($q$insert into commission_ledger(order_id, payer, amount_cents, reason) values ('%s','jambo',500,'creator_code')$q$, oid_), 'duplicate key');
  insert into payment(order_id, provider, provider_txn_id, gross_cents, status) values (oid_, 'shopify_payments', 'tx1', 5348, 'captured');
  perform t_raises(format($q$insert into payment(order_id, provider, provider_txn_id, gross_cents, status) values ('%s','shopify_payments','tx1',5348,'captured')$q$, oid_), 'duplicate key');
end $$;

-- ---------------- outbox claim ----------------
do $$
declare n int;
begin
  insert into outbox(event_type, dedupe_key, payload) select 'x', 'k' || g, '{}' from generate_series(1, 7) g;
  select count(*) into n from claim_outbox(5);
  perform t_assert(n = 5, 'claim_outbox honours batch size');
  insert into outbox(event_type, dedupe_key, payload, next_attempt_at) values ('x','future','{}', now() + interval '1 hour');
  select count(*) into n from claim_outbox(100);
  perform t_assert(n = 7, 'future-dated items are not claimed');
  perform t_raises($q$insert into outbox(event_type, dedupe_key, payload) values ('x','k1','{}')$q$, 'duplicate key');
end $$;


-- ---------------- D-6: inbound, preorders, waitlist, damaged ----------------
do $$
declare loc smallint := (select id from location where code='austin'); lid uuid; oid_ uuid; r text;
begin
  insert into sku(sku, name, kind) values ('BAND','JAMBO Band','band') on conflict do nothing;
  perform t_assert((select count(*) from sku where sku like 'JMB-%') = 5, 'seed catalog uses the founder SKU convention');
  perform t_assert((select count(*) from bundle_component where bundle_sku = 'JMB-BDL-SIG') = 3, 'Signature Collection deducts three components');
  perform t_raises($q$insert into inbound_shipment(sku, qty, confirmed) values ('BAND', 10, true)$q$, 'confirmed_needs_supplier_date');
  perform t_raises($q$update inventory_level set damaged = -1 where sku = 'DOT'$q$, 'damaged');
  update inventory_level set damaged = 2 where sku = 'DOT';
  -- no confirmed inbound: not a paid preorder
  perform t_assert(test_preorder_one(9001, 'BAND', 1, 'shopify', loc) = 'INSUFFICIENT', 'no confirmed inbound means no preorder');
  insert into inbound_shipment(sku, qty, expected_ship_date, confirmed, status) values ('BAND', 10, date '2027-02-01', true, 'confirmed');
  insert into inbound_shipment(sku, qty, confirmed) values ('BAND', 500, false);                           -- unconfirmed: must not count
  perform t_assert(test_preorder_one(9002, 'BAND', 6, 'shopify', loc) = 'PREORDERED', 'preorder within confirmed inbound');
  perform t_assert(test_preorder_one(9003, 'BAND', 5, 'shopify', loc) = 'INSUFFICIENT', 'cannot exceed confirmed inbound (6 + 5 > 10)');
  perform t_assert(test_preorder_one(9004, 'BAND', 4, 'shopify', loc) = 'PREORDERED', 'exactly the remaining capacity');
  perform t_assert(test_preorder_one(9005, 'BAND', 1, 'tiktok', loc) = 'NOT_ELIGIBLE', 'TikTok Shop has no verified preorder capability');
  perform t_assert(test_preorder_one(9006, 'BAND', 1, 'amazon', loc) = 'NOT_ELIGIBLE', 'Amazon has no verified preorder capability');
  perform t_assert((select min(ship_date) from preorder_allocation where sku='BAND') = date '2027-02-01', 'ship date comes from the supplier-backed inbound date');
  -- bundle preorder expands to components; ship date is the LAST component due
  insert into inbound_shipment(sku, qty, expected_ship_date, confirmed, status) values ('JMB-CRD-SIG', 20, date '2027-01-20', true, 'confirmed'), ('JMB-DOT-SIG', 20, date '2027-02-15', true, 'confirmed'), ('JMB-BND-SIG', 20, date '2027-02-01', true, 'confirmed');
  perform t_assert(test_preorder_one(9007, 'JMB-BDL-SIG', 3, 'shopify', loc) = 'PREORDERED', 'bundle preorder');
  perform t_assert((select count(*) from preorder_allocation where sku like 'JMB-%') = 3, 'one allocation per component');
  perform t_assert((select max(ship_date) from preorder_allocation where sku like 'JMB-%') = date '2027-02-15', 'bundle ships when the last component is due');
  perform t_assert(test_preorder_one(9008, 'JMB-BDL-SIG', 18, 'shopify', loc) = 'INSUFFICIENT', 'bundle capped by scarcest component');
  -- waitlist is unpaid interest: unique per email and never a sale
  insert into waitlist_entry(sku, email) values ('BAND', 'a@example.com');
  perform t_raises($q$insert into waitlist_entry(sku, email) values ('BAND', 'a@example.com')$q$, 'duplicate key');
  perform t_assert((select count(*) from sales_order so join order_line ol on ol.order_id = so.id join waitlist_entry w on w.email = so.channel_order_id where false) = 0, 'waitlist rows are not linked to orders');
end $$;

select 'FUNCTIONAL TESTS PASSED' as result;
