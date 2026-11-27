#!/usr/bin/env bash
# Scenario 14 (local, safe test environment): logical backup, simulated disaster, restore into a fresh database, verify data + invariants.
# NOT demonstrated: point-in-time recovery (needs WAL archiving / a managed Postgres), cross-region restore, restore of Shopify/marketplace data.
set -euo pipefail
PG() { runuser -u postgres -- "$@"; }
SRC=jambo_test; DST=jambo_restore; DUMP=/tmp/jambo-dbtest/jambo.dump
mkdir -p /tmp/jambo-dbtest; chmod 777 /tmp/jambo-dbtest
count() { PG psql -d "$1" -qAt -c "select (select count(*) from jambo.sales_order)||'/'||(select count(*) from jambo.inventory_reservation)||'/'||(select count(*) from jambo.outbox)||'/'||(select count(*) from jambo.inventory_ledger)||'/'||(select count(*) from jambo.order_event)"; }
SIG() { PG psql -d "$1" -qAt -c "select md5(string_agg(x, '|' order by x)) from (select 'o:'||idempotency_key||state as x from jambo.sales_order union all select 'i:'||sku||on_hand||reserved from jambo.inventory_level union all select 'r:'||id::text||status from jambo.inventory_reservation) t"; }
BEFORE=$(count $SRC); SIG_BEFORE=$(SIG $SRC)
T0=$(date +%s.%N)
PG pg_dump -Fc -d "$SRC" -f "$DUMP"
T1=$(date +%s.%N)
PG psql -qAt -c "drop database if exists $DST" -c "create database $DST"
PG pg_restore -d "$DST" --no-owner "$DUMP"
T2=$(date +%s.%N)
AFTER=$(count $DST); SIG_AFTER=$(SIG $DST)
echo "rows (orders/reservations/outbox/ledger/events) before=$BEFORE after=$AFTER"
echo "content signature before=$SIG_BEFORE after=$SIG_AFTER"
[ "$BEFORE" = "$AFTER" ] && [ "$SIG_BEFORE" = "$SIG_AFTER" ] || { echo "RECOVERY MISMATCH"; exit 1; }
# invariants must still hold and the restored database must still enforce its rules
PG psql -d "$DST" -qAt -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if exists (select 1 from jambo.inventory_level where reserved > on_hand) then raise exception 'oversold after restore'; end if;
  begin
    update jambo.sales_order set state = 'received' where state = 'refunded';
    raise exception 'state-machine trigger missing after restore';
  exception when check_violation then null; end;
end $$;
SQL
awk -v a="$T0" -v b="$T1" -v c="$T2" 'BEGIN{printf "dump %.2fs, restore %.2fs (tiny test dataset: not representative of production RTO/RPO)\n", b-a, c-b}'
PG psql -qAt -c "drop database $DST"
echo "SCENARIO 14 (local logical backup/restore) PASSED"
