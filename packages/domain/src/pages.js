// Server-rendered pages for the permanent resolver. Strict escaping; no scripts; no third-party assets; no personal data beyond what the owner made public.
// Colors and typography come from the approved JAMBO developer tokens (brand red #ED0925, green #009B36, background #0A0A0A, Montserrat/Inter).
export const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-robots-tag': 'noindex',
});

export function esc(s) {
  return String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
}

const STYLE = 'body{margin:0;background:#0A0A0A;color:#fff;font-family:Inter,Helvetica,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}main{max-width:28rem;padding:2rem}h1{font-family:Montserrat,Helvetica,Arial,sans-serif;font-size:1.75rem;margin:0 0 .75rem}p{color:#B8B8BC;line-height:1.5}a{color:#fff}a.btn{display:inline-block;margin:.4rem;padding:.7rem 1.2rem;border-radius:9999px;background:#D40820;color:#fff;text-decoration:none}';

function shell(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export const PAGES = Object.freeze({
  hello: () => shell('Hello from JAMBO', '<h1>Your world starts with Hello.</h1><p>This JAMBO device is ready.</p><a class="btn" href="https://heyjambo.com">Visit JAMBO</a>'),
  lost: () => shell('Lost JAMBO device', '<h1>This JAMBO device was reported lost.</h1><p>If you found it, please keep it safe. Thank you.</p>'),
  paused: () => shell('JAMBO device paused', '<h1>This JAMBO device is paused.</h1><p>Its owner has paused it for now.</p>'),
  revoked: () => shell('JAMBO device deactivated', '<h1>This JAMBO device has been deactivated.</h1><p>It no longer links to a profile.</p>'),
  notFound: () => shell('Not found', '<h1>Hello.</h1><p>We could not find that page.</p><a class="btn" href="https://heyjambo.com">Visit JAMBO</a>'),
});

/** Public profile page. Only fields in `profile.public_fields` are rendered. Links must be http(s). */
export function renderProfileHtml(profile) {
  const links = (profile.links || []).filter((l) => /^https?:\/\//i.test(String(l.url))).slice(0, 12)
    .map((l) => `<a class="btn" rel="noopener nofollow" href="${esc(l.url)}">${esc(l.label)}</a>`).join('');
  const photo = profile.photoUrl && /^https:\/\//i.test(profile.photoUrl) ? `<img alt="" width="96" height="96" style="border-radius:9999px" src="${esc(profile.photoUrl)}">` : '';
  return shell(`${profile.displayName || 'JAMBO profile'}`, `${photo}<h1>${esc(profile.displayName)}</h1><p>${esc(profile.headline || '')}</p>${links}<p style="font-size:.8rem">Powered by <a href="https://heyjambo.com">JAMBO</a></p>`);
}
