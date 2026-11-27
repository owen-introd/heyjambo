// Pure cart logic (no DOM): easy to test, safe to run in the browser. Money is integer cents. Quantities are capped and validated.
export const STORAGE_KEY = 'jambo.cart.v1';

export function createCartStore({ catalog, storage = null, maxQty = 10 }) {
  const bySku = new Map(catalog.map((p) => [p.sku, p]));
  let items = load();
  const listeners = new Set();

  function load() {
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out = new Map();
      for (const it of parsed) {
        if (!it || !bySku.has(it.sku) || !Number.isInteger(it.qty) || it.qty < 1) continue;   // drop anything unknown or malformed
        out.set(it.sku, Math.min(it.qty, maxQty));
      }
      return [...out].map(([sku, qty]) => ({ sku, qty }));
    } catch { return []; }
  }
  function save() { try { storage?.setItem(STORAGE_KEY, JSON.stringify(items)); } catch { /* storage may be blocked: the cart still works for this page */ } }
  function emit() { save(); for (const fn of listeners) fn(summary()); }

  function summary() {
    const lines = items.map(({ sku, qty }) => { const p = bySku.get(sku); return { sku, name: p.name, handle: p.handle, qty, unitCents: p.priceCents, lineCents: p.priceCents * qty }; });
    return { lines, count: lines.reduce((a, l) => a + l.qty, 0), subtotalCents: lines.reduce((a, l) => a + l.lineCents, 0) };
  }
  return {
    summary,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    add(sku, qty = 1) {
      if (!bySku.has(sku)) throw new Error(`unknown sku ${sku}`);
      if (!Number.isInteger(qty) || qty < 1) throw new Error('quantity must be a positive integer');
      const cur = items.find((i) => i.sku === sku);
      if (cur) cur.qty = Math.min(cur.qty + qty, maxQty); else items.push({ sku, qty: Math.min(qty, maxQty) });
      emit();
    },
    setQty(sku, qty) {
      const cur = items.find((i) => i.sku === sku); if (!cur) return;
      if (!Number.isInteger(qty) || qty < 1) items = items.filter((i) => i.sku !== sku); else cur.qty = Math.min(qty, maxQty);
      emit();
    },
    remove(sku) { items = items.filter((i) => i.sku !== sku); emit(); },
    clear() { items = []; emit(); },
  };
}
