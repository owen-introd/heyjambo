-- Launch catalog seed using the founder's SKU convention (Drive: 03 - Ecommerce Product Catalog): JMB-<FAMILY>-<COLOR>.
-- SIG = Signature (Signature Black at launch). JMB-CRD-CUS (personalized card) is PROPOSED by engineering: it is not in the founder's folder list.
set search_path = jambo, public;
insert into location(code, kind) values ('austin', 'austin') on conflict (code) do nothing;
insert into sku(sku, name, kind, is_bundle) values
  ('JMB-CRD-SIG', 'JAMBO Card - Signature Black', 'card', false),
  ('JMB-DOT-SIG', 'JAMBO Dot - Signature Black', 'dot', false),
  ('JMB-BND-SIG', 'JAMBO Band - Signature Black', 'band', false),
  ('JMB-CRD-CUS', 'JAMBO Custom Card (personalized)', 'card', false),
  ('JMB-BDL-SIG', 'JAMBO Signature Collection (Card + Dot + Band)', 'bundle', true)
on conflict (sku) do nothing;
insert into bundle_component(bundle_sku, component_sku, qty) values
  ('JMB-BDL-SIG', 'JMB-CRD-SIG', 1), ('JMB-BDL-SIG', 'JMB-DOT-SIG', 1), ('JMB-BDL-SIG', 'JMB-BND-SIG', 1)
on conflict do nothing;
