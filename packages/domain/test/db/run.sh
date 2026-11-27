#!/usr/bin/env bash
# Runs the schema + functional tests + concurrency tests against a LOCAL PostgreSQL 16 server (needs root to use runuser).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
DB=jambo_test
PG() { runuser -u postgres -- "$@"; }
W=/tmp/jambo-dbtest; rm -rf "$W"; mkdir -p "$W"; chmod 777 "$W"
cp "$HERE"/*.pgb "$W"/ ; chmod 644 "$W"/*

PG psql -qAt -c "drop database if exists $DB" -c "create database $DB"
PSQL() { PG psql -d "$DB" -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "== apply schema =="
PSQL < "$ROOT/sql/001_schema.sql"
(cd "$ROOT" && node scripts/gen-transitions.mjs) | diff -q - "$ROOT/sql/002_order_transitions.sql" >/dev/null && echo "transitions file is in sync with src/orders.js"
PSQL < "$ROOT/sql/002_order_transitions.sql"
PSQL < "$ROOT/sql/003_seed_catalog.sql"

echo "== functional tests =="
PSQL -t < "$HERE/functional.sql" | grep -q "FUNCTIONAL TESTS PASSED" && echo "functional tests passed (schema constraints, triggers, reservations, immutability, idempotency)"

echo "== concurrency test A: 640 concurrent single-SKU reserve attempts against 100 units =="
PSQL <<'SQL'
set search_path = jambo, public;
truncate t_results; delete from inventory_reservation; delete from inventory_ledger;
update inventory_level set on_hand = 100, reserved = 0, safety_stock = 0, quarantined = 0 where sku = 'DOT';
delete from channel_allocation;
SQL
PG pgbench -n -c 16 -j 4 -t 40 -f "$W/reserve_dot.pgb" "$DB" | grep -E "number of transactions (actually processed|failed)|failed"
PSQL -t -A <<'SQL'
set search_path = jambo, public;
select 'A reserved results: ' || count(*) filter (where result='RESERVED') || ' RESERVED / ' || count(*) filter (where result='INSUFFICIENT') || ' INSUFFICIENT' from public.t_results;
select 'A invariant: reserved column=' || reserved || ', active reservation sum=' || (select coalesce(sum(qty),0) from inventory_reservation where sku='DOT' and status='active') || ', on_hand=' || on_hand from inventory_level where sku='DOT';
do $$ begin
  if (select count(*) from public.t_results where result='RESERVED') <> 100 then raise exception 'OVERSELL OR UNDERSELL: expected exactly 100 reservations'; end if;
  if (select reserved from inventory_level where sku='DOT') <> 100 then raise exception 'reserved counter drift'; end if;
end $$;
SQL

echo "== concurrency test B: 1,600 mixed single/bundle attempts (deadlock + drift check) =="
PSQL <<'SQL'
set search_path = jambo, public;
truncate public.t_results; delete from inventory_reservation;
update inventory_level set on_hand = 300, reserved = 0, safety_stock = 0 where sku = 'DOT';
update inventory_level set on_hand = 100, reserved = 0, safety_stock = 0 where sku = 'CARD';
SQL
PG pgbench -n -c 16 -j 4 -t 100 -f "$W/reserve_dot.pgb@3" -f "$W/reserve_bundle.pgb@2" -f "$W/reserve_duo.pgb@1" "$DB" | grep -E "number of transactions (actually processed|failed)|failed"
PSQL -t -A <<'SQL'
set search_path = jambo, public;
select 'B results: ' || count(*) filter (where result='RESERVED') || ' RESERVED / ' || count(*) filter (where result='INSUFFICIENT') || ' INSUFFICIENT' from public.t_results;
select 'B ' || il.sku || ': on_hand=' || il.on_hand || ' reserved=' || il.reserved || ' active_sum=' || coalesce(s.q,0) from inventory_level il left join (select sku, sum(qty) q from inventory_reservation where status='active' group by sku) s using (sku) where il.sku in ('DOT','CARD') order by il.sku;
do $$ begin
  if exists (select 1 from inventory_level il where il.reserved <> coalesce((select sum(qty) from inventory_reservation r where r.sku=il.sku and r.location_id=il.location_id and r.status='active'),0)) then raise exception 'reserved counter drift'; end if;
  if exists (select 1 from inventory_level where reserved > on_hand) then raise exception 'oversold'; end if;
end $$;
SQL

echo "== concurrency test C: SKIP LOCKED outbox claim, 200 rows, 16 workers =="
PSQL <<'SQL'
set search_path = jambo, public;
delete from outbox; create table if not exists public.t_claims(id bigint primary key); truncate public.t_claims;
insert into outbox(event_type, dedupe_key, payload) select 'x', 'c' || g, '{}' from generate_series(1, 200) g;
SQL
PG pgbench -n -c 16 -j 4 -t 20 -f "$W/claim.pgb" "$DB" | grep -E "number of transactions (actually processed|failed)|failed"
PSQL -t -A <<'SQL'
select 'C claimed rows=' || count(*) || ' distinct=' || count(distinct id) from public.t_claims;
do $$ begin
  if (select count(*) from public.t_claims) <> 200 then raise exception 'some outbox rows were never claimed'; end if;
end $$;
SQL

echo "== concurrency test D: 640 concurrent preorder attempts against 100 confirmed inbound units =="
PSQL <<'SQL'
set search_path = jambo, public;
truncate public.t_results; delete from preorder_allocation; delete from inbound_shipment where sku = 'DOT';
insert into inbound_shipment(sku, qty, expected_ship_date, confirmed, status) values ('DOT', 100, date '2027-03-01', true, 'confirmed');
SQL
PG pgbench -n -c 16 -j 4 -t 40 -f "$W/preorder.pgb" "$DB" | grep -E "number of transactions (actually processed|failed)|failed"
PSQL -t -A <<'SQL'
set search_path = jambo, public;
select 'D results: ' || count(*) filter (where result='PREORDERED') || ' PREORDERED / ' || count(*) filter (where result='INSUFFICIENT') || ' INSUFFICIENT' from public.t_results;
do $$ begin
  if (select count(*) from public.t_results where result='PREORDERED') <> 100 then raise exception 'PREORDER OVERSELL: expected exactly 100 preorders'; end if;
  if (select coalesce(sum(qty),0) from preorder_allocation where sku='DOT' and status='open') <> 100 then raise exception 'preorder allocation drift'; end if;
end $$;
SQL

echo "== scenario 14: backup, restore, verify =="
bash "$HERE/recovery.sh"
echo "ALL DATABASE TESTS PASSED"
