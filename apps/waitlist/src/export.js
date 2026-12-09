// CSV export of waitlist rows. Spreadsheet formula injection is neutralised: a cell that starts with = + - @ tab or CR gets a leading apostrophe.
const COLS = ['email', 'sku', 'consentAt', 'consentVersion', 'source', 'status'];
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function signupsToCsv(items) {
  const rows = [...items].sort((a, b) => String(a.consentAt).localeCompare(String(b.consentAt)) || String(a.email).localeCompare(String(b.email)));
  return [COLS.join(','), ...rows.map((r) => COLS.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
