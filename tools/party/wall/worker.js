// Runs before every request. Off, or unsure, means no file of the party map is ever touched.
const HOST = 'nyc-explorer-nye.pages.dev';   // the one address the party map opens on
const KEY_PRINTS = __KEY_PRINTS__;   // fingerprints of the keys on Stephen's phone and PC; empty = first upload: no files, nobody can switch
const HOURS4 = 4 * 3600e3;   // Stephen, Dec 27: 8 hours is too long
const INFO = __INFO__, SWITCH = __SWITCH__;
const READY = KEY_PRINTS.length === 2 && KEY_PRINTS[0] !== KEY_PRINTS[1] && KEY_PRINTS.every(f => /^[0-9a-f]{64}$/.test(f));   // exactly two keys, or nothing opens
const PARTY = __PARTY__;   // the site's own _headers values, for every map file
const CSP = "default-src 'self'; script-src 'self' __HASHES__; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HEAD = { 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000', 'permissions-policy': 'geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), camera=(), microphone=()' };
const send = (body, type, status = 200) => new Response(body, { status, headers: { ...HEAD, 'content-type': type } });
const closed = path => /\.[a-z0-9]+$/i.test(path) && !/\.html?$/i.test(path) ? send('closed', 'text/plain', 503) : send(INFO, 'text/html; charset=utf-8');
const print = async key => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map(b => b.toString(16).padStart(2, '0')).join('');

const read = async env => {
  const q = () => env.DB.prepare('SELECT rev, on_at FROM party WHERE id = 1').first();
  let row; try { row = await q(); } catch { row = await q(); }
  const ok = n => Number.isSafeInteger(n) && n >= 0;
  if (!row || !ok(row.rev) || !ok(row.on_at)) throw new Error('bad row');   // a missing or odd row means closed (ChatGPT r3)
  return row;
};
// on_at is when it was switched on, by the server's clock. A time still to come never counts as on.
const left = row => {
  if (!row || typeof row.on_at !== 'number' || !Number.isFinite(row.on_at)) return 0;
  const age = Date.now() - row.on_at;
  return age >= 0 && age < HOURS4 ? HOURS4 - age : 0;
};
const readCapped = async (request, cap) => {
  if (!request.body) return '';
  const reader = request.body.getReader(), parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    n += value.byteLength; if (n > cap) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(all); } catch { return null; }
};
// The table is made once by hand in the D1 console (plan step 3): CREATE TABLE party (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL CHECK (rev >= 0), on_at INTEGER NOT NULL CHECK (on_at >= 0)) STRICT; INSERT INTO party VALUES (1, 0, 0);
const change = async (request, env) => {
  const no = status => send('{"ok":false}', 'application/json', status);
  if (request.method !== 'POST' || request.headers.get('origin') !== 'https://' + HOST) return no(405);
  if (!READY) return no(403);
  if (request.headers.get('content-type') !== 'application/json') return no(400);
  const said = request.headers.get('content-length');
  if (said !== null && !(Number(said) >= 0 && Number(said) <= 500)) return no(400);
  const text = await readCapped(request, 500); if (text === null) return no(400);   // at most 500 bytes read, with or without a length
  let ask; try { ask = JSON.parse(text); } catch { return no(400); }
  if (typeof ask?.key !== 'string' || !/^[0-9a-f]{64}$/.test(ask.key) || !['on', 'off', 'look'].includes(ask.want) || !Number.isSafeInteger(ask.rev) || ask.rev < 0) return no(400);
  if (KEY_PRINTS.includes(ask.key) || !KEY_PRINTS.includes(await print(ask.key))) return no(403);   // a fingerprint is never a key
  await read(env);                                            // refuses to switch on an odd row
  let done = true;
  if (ask.want === 'on' || ask.want === 'off') {             // a late or repeated tap carries an old number and does nothing
    const r = await env.DB.prepare('UPDATE party SET rev = rev + 1, on_at = ? WHERE id = 1 AND rev = ?').bind(ask.want === 'on' ? Date.now() : 0, ask.rev).run();
    done = r.meta.changes === 1;
  }
  const row = await read(env);
  return send(JSON.stringify({ ok: done, rev: row.rev, left: left(row) }), 'application/json');
};
export default {
  async fetch(request, env) {
    let path = '/';
    try {
      const url = new URL(request.url); path = url.pathname;
      if (url.protocol !== 'https:' || url.host !== HOST) return closed(path);                // other addresses stay closed, even when ON
      if (path === '/switch/do') {
        try { return await change(request, env); } catch { return send('{"ok":false,"error":"unknown"}', 'application/json', 503); }
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return closed(path);
      if (path === '/switch') return send(SWITCH, 'text/html; charset=utf-8');
      if (!READY || !left(await read(env))) return closed(path);   // no keys = no map files, whatever the database says
      const file = await env.ASSETS.fetch(request), out = new Response(file.body, file);
      for (const [k, v] of Object.entries(PARTY)) out.headers.set(k, v);
      out.headers.set('cache-control', 'no-store');
      return out;
    } catch { return closed(path); }
  }
};
