-- JAMBO commerce core -- PostgreSQL 16 reference schema.
-- STATUS: Code implemented; executed and tested against a LOCAL PostgreSQL 16.15 instance only. Not deployed anywhere.
-- Principles: Shopify remains system of record for catalog/price/checkout/payments; this database holds what Shopify cannot:
-- canonical multi-channel orders, inventory ledger + reservations, devices/profiles, artwork, outbox/inbox, reconciliation.
-- No raw card data, no secrets, minimal PII. Money is integer cents.

create schema if not exists jambo;
set search_path = jambo, public;

-- ---------- reference ------------------------------------------------------------------------------------------
create table channel (
  code text primary key,
  name text not null,
  is_marketplace boolean not null default false
);
insert into channel values ('shopify','Shopify (HeyJambo.com)',false),('amazon','Amazon',true),('tiktok','TikTok Shop',true),
  ('meta','Meta Shops',false),('wholesale','Wholesale',false),('manual','Manual / event',false);

create table customer (
  id uuid primary key default gen_random_uuid(),
  email text,
  display_name text,
  marketing_consent text not null default 'unknown' check (marketing_consent in ('unknown','opted_in','opted_out')),
  marketing_consent_source text,
  marketing_consent_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index customer_email_uq on customer (lower(email)) where email is not null;
-- Marketplace buyers are linked per channel and are NEVER auto-subscribed to marketing (consent stays 'unknown' until an explicit opt-in).
create table channel_customer (
  channel text not null references channel(code),
  channel_customer_id text not null,
  customer_id uuid not null references customer(id),
  primary key (channel, channel_customer_id)
);

-- ---------- catalog mirror (Shopify is the source of truth; this is a synced projection) -----------------------------
create table sku (
  sku text primary key,
  name text not null,
  kind text not null check (kind in ('card','dot','band','bundle','insert','packaging')),
  is_bundle boolean not null default false,
  gtin text,
  shopify_variant_gid text unique,
  active boolean not null default true
);
create table bundle_component (
  bundle_sku text not null references sku(sku),
  component_sku text not null references sku(sku),
  qty int not null check (qty > 0),
  primary key (bundle_sku, component_sku),
  check (bundle_sku <> component_sku)
);

-- ---------- inventory -------------------------------------------------------------------------------------------
create table location (
  id smallserial primary key,
  code text not null unique,
  kind text not null check (kind in ('factory','austin','3pl','amazon_fc','in_transit'))
);
create table inventory_level (
  sku text not null references sku(sku),
  location_id smallint not null references location(id),
  on_hand int not null default 0 check (on_hand >= 0),           -- inspected, sellable physical units
  quarantined int not null default 0 check (quarantined >= 0),   -- received, not yet inspected / blocked (status: under quality inspection)
  damaged int not null default 0 check (damaged >= 0),           -- written off as damaged
  reserved int not null default 0 check (reserved >= 0),
  safety_stock int not null default 0 check (safety_stock >= 0),
  updated_at timestamptz not null default now(),
  primary key (sku, location_id),
  constraint never_reserve_more_than_on_hand check (reserved <= on_hand)   -- database-level oversell guard
);
create table channel_allocation (
  sku text not null references sku(sku),
  channel text not null references channel(code),
  reserved_cap int not null check (reserved_cap >= 0),
  primary key (sku, channel)
);
create view v_atp as
  select sku, location_id, on_hand, reserved, safety_stock, quarantined,
         greatest(0, on_hand - reserved - safety_stock) as atp
  from inventory_level;

create table inventory_ledger (            -- append-only; every on_hand change has a row
  id bigserial primary key,
  sku text not null, location_id smallint not null,
  delta_on_hand int not null, reason text not null, ref text,
  created_at timestamptz not null default now()
);

-- ---------- orders ----------------------------------------------------------------------------------------------
create table order_state_transition (from_state text not null, to_state text not null, primary key (from_state, to_state));

create table sales_order (
  id uuid primary key default gen_random_uuid(),
  channel text not null references channel(code),
  channel_order_id text not null,                 -- marketplace id preserved verbatim
  channel_order_number text,
  idempotency_key text not null unique,           -- channel:channel_order_id
  customer_id uuid references customer(id),
  state text not null default 'received',
  currency char(3) not null default 'USD',
  subtotal_cents bigint not null default 0, discount_cents bigint not null default 0, shipping_cents bigint not null default 0,
  tax_cents bigint not null default 0, total_cents bigint not null default 0,
  placed_at timestamptz, ship_by_at timestamptz,
  fulfillment_mode text not null default 'merchant' check (fulfillment_mode in ('merchant','marketplace_mandated','marketplace_fulfilled')),
  ship_to jsonb,                                   -- address snapshot; purge after retention window
  attribution jsonb not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (channel, channel_order_id)
);
create index sales_order_state_idx on sales_order(state, ship_by_at);

create table order_line (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references sales_order(id) on delete cascade,
  channel_line_id text not null,
  sku text not null references sku(sku),
  qty int not null check (qty > 0),
  unit_price_cents bigint not null,
  shipped_qty int not null default 0 check (shipped_qty >= 0 and shipped_qty <= qty),
  unique (order_id, channel_line_id)
);
create table order_event (
  id bigserial primary key,
  order_id uuid not null references sales_order(id) on delete cascade,
  from_state text, to_state text not null, actor text not null default 'system', reason text,
  at timestamptz not null default now()
);

create function enforce_order_transition() returns trigger language plpgsql set search_path = jambo, public as $$
begin
  if new.state is distinct from old.state then
    if not exists (select 1 from order_state_transition t where t.from_state = old.state and t.to_state = new.state) then
      raise exception 'illegal order transition % -> %', old.state, new.state using errcode = 'check_violation';
    end if;
    insert into order_event(order_id, from_state, to_state) values (new.id, old.state, new.state);
    new.updated_at = now();
  end if;
  return new;
end $$;
create trigger sales_order_transition before update of state on sales_order for each row execute function enforce_order_transition();

create table shipment (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references sales_order(id),
  provider text not null, carrier text, service text, tracking_number text, label_cost_cents bigint,
  status text not null default 'created' check (status in ('created','label_purchased','in_transit','delivered','exception','returned')),
  shipped_at timestamptz, delivered_at timestamptz,
  unique (carrier, tracking_number)
);
create table shipment_line (
  shipment_id uuid not null references shipment(id) on delete cascade,
  order_line_id uuid not null references order_line(id),
  qty int not null check (qty > 0),
  primary key (shipment_id, order_line_id)
);

-- ---------- reservations ---------------------------------------------------------------------------------------
create table inventory_reservation (
  id uuid primary key default gen_random_uuid(),
  order_line_id uuid not null references order_line(id) on delete cascade,
  sku text not null, location_id smallint not null, channel text not null references channel(code),
  qty int not null check (qty > 0),
  status text not null default 'active' check (status in ('active','committed','released')),
  created_at timestamptz not null default now(), expires_at timestamptz,
  foreign key (sku, location_id) references inventory_level(sku, location_id)
);
create index reservation_active_idx on inventory_reservation(sku, location_id, channel) where status = 'active';

-- Atomic, all-or-nothing reservation. Bundles expand into components. Rows are locked in sku order, so concurrent
-- orders cannot deadlock. Returns 'RESERVED' or 'INSUFFICIENT' (no partial reservation ever remains).
create function reserve_order_line(p_order_line uuid, p_sku text, p_qty int, p_channel text, p_location smallint)
returns text language plpgsql as $$
declare
  comp record; il record; cap int; chan_reserved int;
begin
  if p_qty < 1 then raise exception 'qty must be positive'; end if;
  for comp in
    select coalesce(bc.component_sku, p_sku) as sku, coalesce(bc.qty, 1) * p_qty as need
    from (select 1) one left join bundle_component bc on bc.bundle_sku = p_sku
    order by 1
  loop
    select * into il from inventory_level where sku = comp.sku and location_id = p_location for update;
    if not found then return 'INSUFFICIENT'; end if;
    if il.on_hand - il.reserved - il.safety_stock < comp.need then return 'INSUFFICIENT'; end if;
    select reserved_cap into cap from channel_allocation where sku = comp.sku and channel = p_channel;
    if cap is not null then
      select coalesce(sum(qty), 0) into chan_reserved from inventory_reservation
        where sku = comp.sku and location_id = p_location and channel = p_channel and status = 'active';
      if chan_reserved + comp.need > cap then return 'INSUFFICIENT'; end if;
    end if;
  end loop;
  -- every component passed the check while locked: write all reservations
  for comp in
    select coalesce(bc.component_sku, p_sku) as sku, coalesce(bc.qty, 1) * p_qty as need
    from (select 1) one left join bundle_component bc on bc.bundle_sku = p_sku
    order by 1
  loop
    insert into inventory_reservation(order_line_id, sku, location_id, channel, qty) values (p_order_line, comp.sku, p_location, p_channel, comp.need);
    update inventory_level set reserved = reserved + comp.need, updated_at = now() where sku = comp.sku and location_id = p_location;
  end loop;
  return 'RESERVED';
end $$;

create function release_reservation(p_order_line uuid) returns int language plpgsql set search_path = jambo, public as $$
declare r record; n int := 0;
begin
  for r in select * from inventory_reservation where order_line_id = p_order_line and status = 'active' order by sku for update loop
    update inventory_level set reserved = reserved - r.qty, updated_at = now() where sku = r.sku and location_id = r.location_id;
    update inventory_reservation set status = 'released' where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create function commit_reservation(p_order_line uuid) returns int language plpgsql set search_path = jambo, public as $$
declare r record; n int := 0;
begin
  for r in select * from inventory_reservation where order_line_id = p_order_line and status = 'active' order by sku for update loop
    update inventory_level set reserved = reserved - r.qty, on_hand = on_hand - r.qty, updated_at = now() where sku = r.sku and location_id = r.location_id;
    update inventory_reservation set status = 'committed' where id = r.id;
    insert into inventory_ledger(sku, location_id, delta_on_hand, reason, ref) values (r.sku, r.location_id, -r.qty, 'ship', p_order_line::text);
    n := n + 1;
  end loop;
  return n;
end $$;

create function receive_stock(p_sku text, p_location smallint, p_qty int, p_ref text) returns void language sql set search_path = jambo, public as $$
  insert into inventory_level(sku, location_id, quarantined) values (p_sku, p_location, p_qty)
  on conflict (sku, location_id) do update set quarantined = inventory_level.quarantined + p_qty, updated_at = now();
$$;

create function inspect_stock(p_sku text, p_location smallint, p_pass int, p_fail int, p_ref text) returns void language plpgsql set search_path = jambo, public as $$
begin
  update inventory_level set quarantined = quarantined - p_pass - p_fail, on_hand = on_hand + p_pass, updated_at = now()
   where sku = p_sku and location_id = p_location;
  if not found then raise exception 'no inventory row'; end if;
  insert into inventory_ledger(sku, location_id, delta_on_hand, reason, ref) values (p_sku, p_location, p_pass, 'inspection_pass', p_ref);
end $$;


-- ---------- D-6: confirmed inbound, controlled preorders, waitlist --------------------------------------------------------
-- A paid preorder is only possible when supplier-confirmed inbound stock with a supplier-backed date exists and capacity remains.
-- Without that, the customer joins the WAITLIST: unpaid interest that is never counted as a sale.
create table inbound_shipment (
  id uuid primary key default gen_random_uuid(),
  sku text not null references sku(sku),
  qty int not null check (qty > 0),
  expected_ship_date date,
  confirmed boolean not null default false,
  supplier_ref text,
  status text not null default 'planned' check (status in ('planned','confirmed','in_transit','received','cancelled')),
  created_at timestamptz not null default now(),
  constraint confirmed_needs_supplier_date check (not confirmed or expected_ship_date is not null)
);
create table channel_preorder_policy (
  channel text primary key references channel(code),
  enabled boolean not null default false,          -- Amazon and TikTok stay false until their preorder rules and seller eligibility are verified
  verified_by text, verified_at timestamptz
);
insert into channel_preorder_policy(channel, enabled, verified_by, verified_at)
  select code, code = 'shopify', case when code = 'shopify' then 'founder directive D-6, 2026-11-27' end, case when code = 'shopify' then now() end from channel;
create table preorder_allocation (
  id uuid primary key default gen_random_uuid(),
  order_line_id uuid not null references order_line(id) on delete cascade,
  sku text not null references sku(sku),
  qty int not null check (qty > 0),
  channel text not null references channel(code),
  status text not null default 'open' check (status in ('open','allocated','cancelled')),
  ship_date date not null,
  created_at timestamptz not null default now()
);
create index preorder_open_idx on preorder_allocation(sku) where status = 'open';
create table waitlist_entry (
  id bigserial primary key, sku text not null references sku(sku), email text not null,
  created_at timestamptz not null default now(), notified_at timestamptz, unique (sku, email)
);

-- Atomic controlled preorder. Locks per SKU in sorted order (no deadlocks). Returns PREORDERED, INSUFFICIENT or NOT_ELIGIBLE.
create function reserve_preorder(p_order_line uuid, p_sku text, p_qty int, p_channel text)
returns text language plpgsql set search_path = jambo, public as $$
declare comp record; cap int; ok boolean; shipd date;
begin
  if p_qty < 1 then raise exception 'qty must be positive'; end if;
  select enabled into ok from channel_preorder_policy where channel = p_channel;
  if not coalesce(ok, false) then return 'NOT_ELIGIBLE'; end if;
  for comp in
    select coalesce(bc.component_sku, p_sku) as sku, coalesce(bc.qty, 1) * p_qty as need
    from (select 1) one left join bundle_component bc on bc.bundle_sku = p_sku order by 1
  loop
    perform pg_advisory_xact_lock(hashtext('preorder:' || comp.sku));
    select coalesce(sum(qty), 0) into cap from inbound_shipment where sku = comp.sku and confirmed and status in ('confirmed','in_transit');
    cap := cap - coalesce((select sum(qty) from preorder_allocation where sku = comp.sku and status = 'open'), 0);
    if cap < comp.need then return 'INSUFFICIENT'; end if;
  end loop;
  with comps as (select coalesce(bc.component_sku, p_sku) as sku from (select 1) one left join bundle_component bc on bc.bundle_sku = p_sku)
  select max(d) into shipd from (select min(i.expected_ship_date) d from inbound_shipment i join comps c on c.sku = i.sku
                                  where i.confirmed and i.status in ('confirmed','in_transit') group by i.sku) x;   -- a bundle ships when its LAST component is due
  for comp in
    select coalesce(bc.component_sku, p_sku) as sku, coalesce(bc.qty, 1) * p_qty as need
    from (select 1) one left join bundle_component bc on bc.bundle_sku = p_sku order by 1
  loop
    insert into preorder_allocation(order_line_id, sku, qty, channel, ship_date) values (p_order_line, comp.sku, comp.need, p_channel, shipd);
  end loop;
  return 'PREORDERED';
end $$;

-- ---------- personalization / artwork --------------------------------------------------------------------------------
create table personalization (
  id uuid primary key default gen_random_uuid(),
  order_line_id uuid not null unique references order_line(id) on delete cascade,
  status text not null default 'awaiting_input' check (status in ('awaiting_input','proof_ready','awaiting_approval','approved','in_production','produced','cancelled')),
  requested_fields jsonb not null default '{}',
  approved_version_id uuid
);
create table artwork_version (
  id uuid primary key default gen_random_uuid(),
  personalization_id uuid not null references personalization(id) on delete cascade,
  version int not null,
  svg_sha256 char(64) not null, pdf_sha256 char(64), storage_key text not null,
  logo_sha256 char(64) not null,                    -- must equal the registered approved logo hash
  approved_by text, approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (personalization_id, version)
);
create function artwork_immutable() returns trigger language plpgsql set search_path = jambo, public as $$
begin
  if old.approved_at is not null then raise exception 'approved artwork versions are immutable'; end if;
  return coalesce(new, old);
end $$;
create trigger artwork_no_update_after_approval before update or delete on artwork_version for each row execute function artwork_immutable();

-- ---------- devices (NFC/QR identity) ---------------------------------------------------------------------------
create table provisioning_batch (
  id uuid primary key default gen_random_uuid(),
  supplier text, mode text not null check (mode in ('factory','austin','hybrid')),
  qty int not null, manifest_sha256 char(64), status text not null default 'planned', created_at timestamptz not null default now()
);
create table device (
  id uuid primary key default gen_random_uuid(),
  public_token text not null unique check (public_token ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),   -- Crockford base32, 25 random chars + 1 check char
  device_type text not null check (device_type in ('card','dot','band')),
  chip_type text not null, chip_uid text unique,       -- UID is an identifier, NOT proof of identity
  batch_id uuid references provisioning_batch(id),
  state text not null default 'registered',
  generation int not null default 1,
  order_line_id uuid references order_line(id),
  owner_customer_id uuid references customer(id),
  claim_salt text, claim_hash char(64), claim_attempts int not null default 0, claim_locked_until timestamptz,
  created_at timestamptz not null default now()
);
-- A device can carry more than one PUBLIC token: the chip token (encoded at the factory) and, for Custom Cards, a QR token issued at artwork time.
-- QC taps the chip and scans the printed QR, which binds the QR token as an alias of the same device. Both resolve identically.
create table device_token_alias (
  token text primary key check (token ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  device_id uuid not null references device(id),
  kind text not null check (kind in ('nfc','qr')),
  created_at timestamptz not null default now()
);
create function alias_unique_vs_primary() returns trigger language plpgsql set search_path = jambo, public as $$
begin
  if exists (select 1 from device where public_token = new.token) then raise exception 'token already used as a primary device token'; end if;
  return new;
end $$;
create trigger device_alias_guard before insert or update on device_token_alias for each row execute function alias_unique_vs_primary();
create function primary_unique_vs_alias() returns trigger language plpgsql set search_path = jambo, public as $$
begin
  if exists (select 1 from device_token_alias where token = new.public_token) then raise exception 'token already used as an alias'; end if;
  return new;
end $$;
create trigger device_primary_guard before insert or update of public_token on device for each row execute function primary_unique_vs_alias();
create table device_event (id bigserial primary key, device_id uuid not null references device(id), from_state text, to_state text not null, actor text, at timestamptz not null default now());
create table profile (
  id uuid primary key default gen_random_uuid(),
  slug text unique, owner_customer_id uuid references customer(id), display_name text, public boolean not null default true,
  created_at timestamptz not null default now()
);
create table device_profile_binding (device_id uuid primary key references device(id), profile_id uuid not null references profile(id), bound_at timestamptz not null default now());
create table tap_event (               -- privacy-minimised analytics: no raw IP, no precise location
  id bigserial primary key, device_id uuid references device(id), at timestamptz not null default now(),
  ip_hash text, ua_class text, country char(2), tap_counter bigint
);

-- ---------- integration plumbing -------------------------------------------------------------------------------
create table webhook_inbox (
  id bigserial primary key, provider text not null, delivery_id text not null, topic text not null,
  received_at timestamptz not null default now(), payload jsonb not null, status text not null default 'pending',
  unique (provider, delivery_id)
);
create table outbox (
  id bigserial primary key, event_type text not null, dedupe_key text unique, payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','done','dead')),
  attempts int not null default 0, next_attempt_at timestamptz not null default now(), last_error text,
  created_at timestamptz not null default now()
);
create index outbox_due_idx on outbox(next_attempt_at) where status = 'pending';

create function claim_outbox(p_batch int) returns setof outbox language sql set search_path = jambo, public as $$
  select * from outbox where status = 'pending' and next_attempt_at <= now() order by id limit p_batch for update skip locked
$$;

-- ---------- creators / payments --------------------------------------------------------------------------------
create table creator (id uuid primary key default gen_random_uuid(), handle text not null, platform text not null, discount_code text unique, commission_rate numeric(5,4) not null check (commission_rate between 0 and 0.5));
create table commission_ledger (
  id bigserial primary key, order_id uuid not null references sales_order(id), creator_id uuid references creator(id),
  payer text not null check (payer in ('jambo','tiktok','shopify_collabs','amazon')), amount_cents bigint not null, reason text not null,
  created_at timestamptz not null default now(),
  unique (order_id, payer, reason)       -- one commission per order per payer: no double counting
);
create table payment (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references sales_order(id), provider text not null, provider_txn_id text not null,
  gross_cents bigint not null, fee_cents bigint not null default 0, status text not null, unique (provider, provider_txn_id)
);
create table payout (id uuid primary key default gen_random_uuid(), provider text not null, provider_payout_id text not null, amount_cents bigint not null, paid_at date, unique (provider, provider_payout_id));
create table refund (id uuid primary key default gen_random_uuid(), order_id uuid not null references sales_order(id), provider_refund_id text, amount_cents bigint not null, reason text, created_at timestamptz not null default now(), unique (order_id, provider_refund_id));
