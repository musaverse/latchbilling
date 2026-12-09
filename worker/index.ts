/**
 * Latch Billing API, served by the same Worker as the app.
 *
 * - Data lives in Cloudflare D1 (binding DB). Nothing is kept in browsers.
 * - Sign-in is email + 6-digit PIN. PINs are peppered (Worker secret PIN_PEPPER),
 *   salted and hashed; accounts lock after repeated misses and network addresses
 *   are throttled.
 * - Setting or resetting a PIN needs a Cloudflare Access email code: Access guards
 *   /api/setup/* and this Worker verifies the Access token itself.
 * - Sessions are random tokens in an HttpOnly, Secure, SameSite=Strict cookie;
 *   only their SHA-256 is stored.
 */

export interface Env {
  DB: D1Database;
  /** Cloudflare Workers AI: reads uploaded past invoices. Data stays inside Cloudflare. */
  AI: Ai;
  /** Secret mixed into every PIN hash. Set with `wrangler secret put PIN_PEPPER`. */
  PIN_PEPPER?: string;
  /** e.g. latchinfinity.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN: string;
  /** Audience tag of the Access application that guards /api/setup. */
  ACCESS_AUD: string;
  /** Local development only (.dev.vars): treat this email as verified on localhost. */
  DEV_ACCESS_EMAIL?: string;
}

const COOKIE = '__Host-lb_session';
const SESSION_SECONDS = 12 * 60 * 60;
const PIN_ITERATIONS = 10_000;
const SOFT_LOCK_AFTER = 5; // wrong PINs in a row → 15-minute lock
const SOFT_LOCK_SECONDS = 15 * 60;
const HARD_LOCK_AFTER = 10; // wrong PINs in a row → locked until a new PIN is set
const HARD_LOCKED = Number.MAX_SAFE_INTEGER;
const IP_MAX_FAILS = 20; // wrong PINs from one address per hour
const MAX_BODY = 1_000_000;

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    try {
      return withSecurityHeaders(await route(request, env, url));
    } catch (e) {
      if (e instanceof HttpError) return withSecurityHeaders(json({ error: e.message }, e.status));
      console.error(e);
      return withSecurityHeaders(json({ error: 'Something went wrong. Please try again.' }, 500));
    }
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = req.method;

  if (method !== 'GET' && method !== 'HEAD') checkSameOrigin(req, url);

  // --- Sign-in -------------------------------------------------------------
  if (path === '/api/login' && method === 'POST') return login(req, env);
  if (path === '/api/logout' && method === 'POST') return logout(req, env);

  // --- Setting a PIN (behind Cloudflare Access) ----------------------------
  if (path === '/api/setup/start' && method === 'GET') {
    const email = await accessEmail(req, env);
    const user = email ? await getUser(env, email) : null;
    if (!user) return page('This email is not approved for Latch Billing.', 403);
    return new Response(null, { status: 302, headers: { Location: '/#/setup' } });
  }
  if (path === '/api/setup/me' && method === 'GET') {
    const user = await setupUser(req, env);
    return json({ email: user.email, name: user.name, hasPin: !!user.pin_hash });
  }
  if (path === '/api/setup/pin' && method === 'POST') return setPin(req, env);

  // --- Everything below needs a signed-in session --------------------------
  const me = await sessionUser(req, env);
  if (!me) throw new HttpError(401, 'Please sign in.');

  const owner = me.role === 'owner';
  if (path === '/api/me' && method === 'GET') return json({ email: me.email, name: me.name, role: owner ? 'owner' : 'staff' });

  if (path === '/api/data' && method === 'GET') {
    const hideCats = owner ? '' : ` WHERE category NOT IN (${PRIVATE_CATEGORIES.map((c) => `'${c}'`).join(',')})`;
    const hideKinds = owner ? '' : ` WHERE kind NOT IN (${PRIVATE_KINDS.map((k) => `'${k}'`).join(',')})`;
    const [company, clients, invoices, payees, payments] = await env.DB.batch([
      env.DB.prepare('SELECT data FROM company WHERE id = 1'),
      env.DB.prepare('SELECT data FROM clients ORDER BY rowid'),
      env.DB.prepare('SELECT data FROM invoices ORDER BY rowid'),
      env.DB.prepare(`SELECT data FROM payees${hideKinds} ORDER BY rowid`),
      env.DB.prepare(`SELECT data FROM payments${hideCats} ORDER BY date, rowid`),
    ]);
    const rows = (r: D1Result) => (r.results as { data: string }[]).map((x) => JSON.parse(x.data));
    return json({
      company: rows(company)[0] ?? null,
      clients: rows(clients),
      invoices: rows(invoices),
      payees: rows(payees),
      payments: rows(payments),
      me: { email: me.email, name: me.name, role: owner ? 'owner' : 'staff' },
    });
  }

  const money = path.match(/^\/api\/(payees|payments)\/([A-Za-z0-9_-]{1,80})$/);
  if (money) {
    const [, kind, id] = money;
    if (method === 'PUT') return kind === 'payees' ? savePayee(req, env, me.email, owner, id) : savePayment(req, env, me.email, owner, id);
    if (method === 'DELETE') return kind === 'payees' ? deletePayee(env, me.email, owner, id) : deletePayment(env, me.email, owner, id);
  }

  if (path === '/api/company' && method === 'PUT') {
    const company = await body<Record<string, unknown>>(req);
    if (!isObject(company) || typeof company.name !== 'string') throw new HttpError(400, 'Company details are incomplete.');
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO company (id, data, updated_at, updated_by) VALUES (1, ?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?1, updated_at = ?2, updated_by = ?3',
      ).bind(JSON.stringify(company), now(), me.email),
      audit(env, me.email, 'save', 'company', '1'),
    ]);
    return json({ ok: true });
  }

  const item = path.match(/^\/api\/(clients|invoices)\/([A-Za-z0-9_-]{1,80})$/);
  if (item) {
    const [, kind, id] = item;
    if (method === 'PUT') return kind === 'clients' ? saveClient(req, env, me.email, id) : saveInvoice(req, env, me.email, id);
    if (method === 'DELETE') return kind === 'clients' ? deleteClient(env, me.email, id) : deleteInvoice(env, me.email, id);
  }

  if (path === '/api/import' && method === 'POST') return importData(req, env, me.email);
  if (path === '/api/extract' && method === 'POST') return extractInvoice(req, env, me.email);
  if (path === '/api/extract-bill' && method === 'POST') return extractBill(req, env, me.email);
  if (path === '/api/fx' && method === 'GET') return fxRate(url);

  throw new HttpError(404, 'Not found.');
}

// ---------------------------------------------------------------------------
// Sign-in

interface User {
  email: string;
  name: string;
  role?: string;
  pin_hash: string | null;
  pin_salt: string | null;
  failed: number;
  locked_until: number;
}

async function getUser(env: Env, email: string): Promise<User | null> {
  return env.DB.prepare('SELECT email, name, pin_hash, pin_salt, failed, locked_until FROM users WHERE email = ?')
    .bind(email.trim().toLowerCase())
    .first<User>();
}

async function login(req: Request, env: Env): Promise<Response> {
  if (!env.PIN_PEPPER) throw new HttpError(503, 'Sign-in is not configured yet.');
  const { email, pin } = await body<{ email?: unknown; pin?: unknown }>(req);
  if (typeof email !== 'string' || typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
    throw new HttpError(400, 'Enter your email and 6-digit PIN.');
  }

  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  const t = now();
  const ipRow = await env.DB.prepare('SELECT count, window_start FROM ip_fails WHERE ip = ?').bind(ip).first<{ count: number; window_start: number }>();
  if (ipRow && t - ipRow.window_start < 3600 && ipRow.count >= IP_MAX_FAILS) {
    throw new HttpError(429, 'Too many attempts from this network. Try again in an hour.');
  }

  const user = await getUser(env, email);
  if (user && user.locked_until > t) {
    if (user.locked_until === HARD_LOCKED) {
      throw new HttpError(423, 'This account is locked after too many wrong PINs. Set a new PIN with an email code.');
    }
    const mins = Math.ceil((user.locked_until - t) / 60);
    throw new HttpError(423, `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }

  // Hash even when the user is unknown, so timing does not reveal who exists.
  const ok = user?.pin_hash && user.pin_salt ? await pinMatches(env, pin, user.pin_salt, user.pin_hash) : (await hashPin(env, pin, 'AAAAAAAAAAAAAAAAAAAAAA'), false);

  if (!ok || !user) {
    const fresh = !ipRow || t - ipRow.window_start >= 3600;
    const stmts = [
      fresh
        ? env.DB.prepare(
            'INSERT INTO ip_fails (ip, count, window_start) VALUES (?1, 1, ?2) ON CONFLICT(ip) DO UPDATE SET count = 1, window_start = ?2',
          ).bind(ip, t)
        : env.DB.prepare('UPDATE ip_fails SET count = count + 1 WHERE ip = ?').bind(ip),
    ];
    if (user?.pin_hash) {
      const failed = user.failed + 1;
      const lock = failed >= HARD_LOCK_AFTER ? HARD_LOCKED : failed % SOFT_LOCK_AFTER === 0 ? t + SOFT_LOCK_SECONDS : 0;
      stmts.push(env.DB.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE email = ?').bind(failed, lock, user.email));
      stmts.push(audit(env, user.email, 'login-failed', 'user', user.email));
    }
    await env.DB.batch(stmts);
    throw new HttpError(401, 'Email or PIN is not right.');
  }

  await env.DB.batch([
    env.DB.prepare('UPDATE users SET failed = 0, locked_until = 0 WHERE email = ?').bind(user.email),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
    audit(env, user.email, 'login', 'user', user.email),
  ]);
  return startSession(env, user, { ok: true, name: user.name });
}

async function startSession(env: Env, user: User, payload: unknown): Promise<Response> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const t = now();
  await env.DB.prepare('INSERT INTO sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), user.email, t, t + SESSION_SECONDS)
    .run();
  const res = json(payload);
  res.headers.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`);
  return res;
}

async function logout(req: Request, env: Env): Promise<Response> {
  const token = cookie(req, COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  const res = json({ ok: true });
  res.headers.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
  return res;
}

async function sessionUser(req: Request, env: Env): Promise<User | null> {
  const token = cookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const row = await env.DB.prepare(
    'SELECT u.email, u.name, u.role, u.pin_hash, u.pin_salt, u.failed, u.locked_until FROM sessions s JOIN users u ON u.email = s.email WHERE s.token_hash = ? AND s.expires_at > ?',
  )
    .bind(await sha256(token), now())
    .first<User>();
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Setting a PIN, after Cloudflare Access has checked an email code

async function setupUser(req: Request, env: Env): Promise<User> {
  const email = await accessEmail(req, env);
  if (!email) throw new HttpError(401, 'Open the email-code link from the sign-in page first.');
  const user = await getUser(env, email);
  if (!user) throw new HttpError(403, 'This email is not approved for Latch Billing.');
  return user;
}

async function setPin(req: Request, env: Env): Promise<Response> {
  if (!env.PIN_PEPPER) throw new HttpError(503, 'Sign-in is not configured yet.');
  const user = await setupUser(req, env);
  const { pin } = await body<{ pin?: unknown }>(req);
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) throw new HttpError(400, 'The PIN must be exactly 6 digits.');
  if (weakPin(pin)) throw new HttpError(400, 'That PIN is too easy to guess. Avoid repeats and runs like 123456.');

  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPin(env, pin, salt);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pin_hash = ?, pin_salt = ?, failed = 0, locked_until = 0, updated_at = ? WHERE email = ?').bind(hash, salt, now(), user.email),
    // A new PIN signs out every other device.
    env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(user.email),
    audit(env, user.email, 'set-pin', 'user', user.email),
  ]);
  return startSession(env, user, { ok: true, name: user.name });
}

function weakPin(pin: string): boolean {
  if (/^(\d)\1{5}$/.test(pin)) return true; // 000000, 111111…
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return true; // 123456, 654321
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin)) return true; // 121212, 123123
  return false;
}

let certCache: { at: number; keys: JsonWebKey[] } | null = null;

/** Verifies the Cloudflare Access token and returns the signed-in email. */
async function accessEmail(req: Request, env: Env): Promise<string | null> {
  const url = new URL(req.url);
  if (env.DEV_ACCESS_EMAIL && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    return env.DEV_ACCESS_EMAIL.toLowerCase();
  }
  const jwt = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!jwt || !env.ACCESS_AUD || !env.ACCESS_TEAM_DOMAIN) return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
    if (header.alg !== 'RS256') return null;

    if (!certCache || Date.now() - certCache.at > 3600_000) {
      const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
      if (!r.ok) return null;
      certCache = { at: Date.now(), keys: ((await r.json()) as { keys: JsonWebKey[] }).keys };
    }
    const jwk = certCache.keys.find((k) => (k as { kid?: string }).kid === header.kid);
    if (!jwk) {
      certCache = null;
      return null;
    }
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;

    const aud: string[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(env.ACCESS_AUD)) return null;
    if (claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
    if (typeof claims.exp !== 'number' || claims.exp < now()) return null;
    return typeof claims.email === 'string' ? claims.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Data

async function saveClient(req: Request, env: Env, by: string, id: string): Promise<Response> {
  const client = await body<Record<string, unknown>>(req);
  if (!isObject(client) || client.id !== id || typeof client.name !== 'string') throw new HttpError(400, 'Client details are incomplete.');
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO clients (id, data, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET data = ?2, updated_at = ?3, updated_by = ?4',
    ).bind(id, JSON.stringify(client), now(), by),
    audit(env, by, 'save', 'client', id),
  ]);
  return json({ ok: true });
}

async function deleteClient(env: Env, by: string, id: string): Promise<Response> {
  const used = await env.DB.prepare('SELECT 1 FROM invoices WHERE client_id = ? LIMIT 1').bind(id).first();
  if (used) throw new HttpError(409, 'This client has invoices, so it cannot be deleted.');
  await env.DB.batch([env.DB.prepare('DELETE FROM clients WHERE id = ?').bind(id), audit(env, by, 'delete', 'client', id)]);
  return json({ ok: true });
}

async function saveInvoice(req: Request, env: Env, by: string, id: string): Promise<Response> {
  const inv = await body<Record<string, unknown>>(req);
  if (!isObject(inv) || inv.id !== id || typeof inv.number !== 'string' || !inv.number || typeof inv.clientId !== 'string') {
    throw new HttpError(400, 'Invoice details are incomplete.');
  }
  const taken = await env.DB.prepare('SELECT id FROM invoices WHERE number = ? AND id != ?').bind(inv.number, id).first();
  if (taken) throw new HttpError(409, `Invoice number ${inv.number} is already used. Someone may have just saved one; open New invoice again for the next number.`);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO invoices (id, number, client_id, data, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(id) DO UPDATE SET number = ?2, client_id = ?3, data = ?4, updated_at = ?5, updated_by = ?6',
    ).bind(id, inv.number, inv.clientId, JSON.stringify(inv), now(), by),
    audit(env, by, 'save', 'invoice', id),
  ]);
  return json({ ok: true });
}

async function deleteInvoice(env: Env, by: string, id: string): Promise<Response> {
  await env.DB.batch([env.DB.prepare('DELETE FROM invoices WHERE id = ?').bind(id), audit(env, by, 'delete', 'invoice', id)]);
  return json({ ok: true });
}

/** Moves data a browser saved before the database existed. Existing records are never overwritten. */
async function importData(req: Request, env: Env, by: string): Promise<Response> {
  const { company, clients, invoices } = await body<{ company?: unknown; clients?: unknown; invoices?: unknown }>(req);
  const t = now();
  const stmts: D1PreparedStatement[] = [];
  if (isObject(company) && typeof company.name === 'string') {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO company (id, data, updated_at, updated_by) VALUES (1, ?, ?, ?)').bind(JSON.stringify(company), t, by));
  }
  for (const c of Array.isArray(clients) ? clients : []) {
    if (isObject(c) && typeof c.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(c.id)) {
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO clients (id, data, updated_at, updated_by) VALUES (?, ?, ?, ?)').bind(c.id, JSON.stringify(c), t, by));
    }
  }
  for (const i of Array.isArray(invoices) ? invoices : []) {
    if (isObject(i) && typeof i.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(i.id) && typeof i.number === 'string' && typeof i.clientId === 'string') {
      stmts.push(
        env.DB.prepare('INSERT OR IGNORE INTO invoices (id, number, client_id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)').bind(
          i.id,
          i.number,
          i.clientId,
          JSON.stringify(i),
          t,
          by,
        ),
      );
    }
  }
  stmts.push(audit(env, by, 'import', 'browser-data', null));
  const results = await env.DB.batch(stmts);
  const added = results.slice(0, -1).reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  return json({ ok: true, added, skipped: stmts.length - 1 - added });
}

// ---------------------------------------------------------------------------
// Reading a past invoice file (PDF, Excel, Word or photo) with Workers AI.
// The file is converted to text and the fields are pulled out; nothing is
// stored here. The browser shows the result for review before saving.

const EXTRACT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const MAX_UPLOAD = 8 * 1024 * 1024;
const UPLOAD_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    invoiceNumber: { type: ['string', 'null'] },
    invoiceDate: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
    currency: { type: ['string', 'null'], description: 'INR, USD, EUR, GBP, AED or SGD' },
    title: { type: ['string', 'null'], description: 'Short name of the work, e.g. "Social media - Oct 2026"' },
    client: {
      type: 'object',
      properties: {
        billingName: { type: ['string', 'null'], description: 'Full legal name exactly as in Bill To' },
        shortName: { type: ['string', 'null'], description: 'Short name for the register, e.g. KIS' },
        address: { type: ['string', 'null'], description: 'Bill To address without the name' },
        gstin: { type: ['string', 'null'] },
        email: { type: ['string', 'null'] },
      },
      required: ['billingName', 'shortName', 'address', 'gstin', 'email'],
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          hsn: { type: ['string', 'null'] },
          quantity: { type: ['number', 'null'] },
          rate: { type: ['number', 'null'] },
          amount: { type: ['number', 'null'] },
        },
        required: ['description', 'hsn', 'quantity', 'rate', 'amount'],
      },
    },
    taxableValue: { type: ['number', 'null'] },
    cgst: { type: ['number', 'null'] },
    sgst: { type: ['number', 'null'] },
    igst: { type: ['number', 'null'] },
    taxTotal: { type: ['number', 'null'], description: 'Total tax amount when it is shown as one line' },
    taxRate: { type: ['number', 'null'], description: 'GST rate in percent, e.g. 18' },
    total: { type: ['number', 'null'] },
  },
  required: ['invoiceNumber', 'invoiceDate', 'currency', 'title', 'client', 'items', 'taxableValue', 'cgst', 'sgst', 'igst', 'taxTotal', 'taxRate', 'total'],
};

const EXTRACT_PROMPT = `You read Indian GST tax invoices issued BY Latch Infinity Private Limited (GSTIN 29AAFCL7230F1ZI, Bengaluru) TO a client.
Return only JSON matching the schema.
- "client" is the buyer (Bill to / Billed to / Customer / To), never Latch Infinity itself.
- The Bill To block often holds the name and address in one paragraph, e.g. "Kodaikanal International School, P.B. No. 25, Seven Roads Junction, Kodaikanal, Tamil Nadu, 624101, India".
  client.billingName is the organisation's full legal name exactly as written there (keep its spelling); client.address is the rest of that block.
- client.shortName is a short register name: if the file name starts with a short code (e.g. "KIS_Digital_Marketing_Oct.pdf" gives "KIS"), use it; otherwise the initials or the main word of the name.
- Customer GSTIN may be labelled GSTIN, GSTN, GST No or Customer GSTN.
- If tax is shown as one line ("Tax", "GST"), put that amount in taxTotal and leave cgst, sgst and igst null. taxRate is the percentage shown.
- invoiceDate as YYYY-MM-DD. Indian dates are day first: 05/09/2026 is 5 September 2026.
- Amounts are plain numbers without currency symbols or commas. CGST, SGST and IGST are tax AMOUNTS, not rates.
- items are the line items of the invoice table; amount = quantity x rate before tax.
- title: a short name for the invoice, usually the main line item.
- Use null for anything not on the invoice. Do not guess numbers.`;

async function extractInvoice(req: Request, env: Env, by: string): Promise<Response> {
  if (!env.AI) throw new HttpError(503, 'Reading invoice files is not set up yet.');
  const len = Number(req.headers.get('Content-Length') ?? 0);
  if (len > MAX_UPLOAD + 100_000) throw new HttpError(413, 'That file is larger than 8 MB.');
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'No file received.');
  if (file.size > MAX_UPLOAD) throw new HttpError(413, 'That file is larger than 8 MB.');
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  const mime = UPLOAD_TYPES[ext];
  if (!mime) throw new HttpError(415, 'Use a PDF, Excel, Word or image file (PNG, JPG, WebP).');

  const converted = await env.AI.toMarkdown({ name: file.name, blob: new Blob([await file.arrayBuffer()], { type: mime }) });
  if (converted.format === 'error' || !converted.data.trim()) {
    throw new HttpError(422, 'Could not read any text in this file. If it is a scan, try a clearer photo or the original PDF.');
  }
  const text = converted.data.slice(0, 20_000);

  const out = (await env.AI.run(EXTRACT_MODEL, {
    messages: [
      { role: 'system', content: EXTRACT_PROMPT },
      { role: 'user', content: `File name: ${file.name}\n\n${text}` },
    ],
    response_format: { type: 'json_schema', json_schema: EXTRACT_SCHEMA },
    max_tokens: 2000,
    temperature: 0,
  } as never)) as { response?: unknown };

  let data: unknown = out?.response;
  if (typeof data === 'string') {
    const m = data.match(/\{[\s\S]*\}/);
    try {
      data = m ? JSON.parse(m[0]) : null;
    } catch {
      data = null;
    }
  }
  if (!isObject(data)) throw new HttpError(422, 'Could not find invoice details in this file.');
  await audit(env, by, 'extract', 'file', file.name.slice(0, 120)).run();
  return json({ file: file.name, data });
}

// ---------------------------------------------------------------------------
// Reading a bill Latch received (supplier invoice, rent bill, card receipt), to fill
// in a payment. Scanned PDFs have no text, so the browser also sends a picture of the
// first page and a vision model reads the text and the picture together. Nothing is
// stored; the browser shows the result in the payment form for review.

const BILL_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const MAX_PAGE_IMAGE = 4 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const nullable = (type: string, description?: string) => ({ type: [type, 'null'], ...(description ? { description } : {}) });

const BILL_SCHEMA = {
  type: 'object',
  properties: {
    documentType: nullable('string', 'tax invoice, receipt, bill, proforma or other'),
    vendor: {
      type: 'object',
      properties: {
        name: nullable('string', 'Legal name of the seller who issued the bill'),
        gstin: nullable('string'),
        pan: nullable('string'),
        country: nullable('string'),
        email: nullable('string'),
        phone: nullable('string'),
        bankName: nullable('string'),
        accountNumber: nullable('string'),
        ifsc: nullable('string'),
      },
      required: ['name', 'gstin', 'pan', 'country', 'email', 'phone', 'bankName', 'accountNumber', 'ifsc'],
    },
    buyer: {
      type: 'object',
      properties: { name: nullable('string'), gstin: nullable('string') },
      required: ['name', 'gstin'],
    },
    billNumber: nullable('string', "The seller's invoice number"),
    billDate: nullable('string', 'YYYY-MM-DD'),
    dueDate: nullable('string', 'YYYY-MM-DD'),
    periodFrom: nullable('string', 'YYYY-MM-DD, start of the period billed for'),
    periodTo: nullable('string', 'YYYY-MM-DD'),
    currency: nullable('string', 'INR, USD, EUR, ...'),
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { description: { type: 'string' }, hsn: nullable('string'), amount: nullable('number') },
        required: ['description', 'hsn', 'amount'],
      },
    },
    taxableValue: nullable('number'),
    cgst: nullable('number'),
    sgst: nullable('number'),
    igst: nullable('number'),
    taxRate: nullable('number', 'GST rate in percent, e.g. 18'),
    reverseCharge: nullable('boolean'),
    total: nullable('number'),
    paid: nullable('boolean'),
    paidDate: nullable('string', 'YYYY-MM-DD'),
    paymentMethod: nullable('string', 'e.g. Visa card, UPI, bank transfer'),
    paymentReference: nullable('string', 'Receipt number, UTR or transaction id'),
    category: { type: 'string', enum: ['product', 'service', 'rent', 'consultant', 'welfare', 'travel', 'misc'] },
    summary: nullable('string', 'What the bill is for, in under 70 characters'),
  },
  required: [
    'documentType', 'vendor', 'buyer', 'billNumber', 'billDate', 'dueDate', 'periodFrom', 'periodTo', 'currency', 'items', 'taxableValue',
    'cgst', 'sgst', 'igst', 'taxRate', 'reverseCharge', 'total', 'paid', 'paidDate', 'paymentMethod', 'paymentReference', 'category', 'summary',
  ],
};

const BILL_PROMPT = `You read bills, invoices and receipts that Latch Infinity Private Limited (GSTIN 29AAFCL7230F1ZI, Bengaluru) RECEIVED from a supplier, so that the payment can be recorded.
Return only JSON matching the schema.
- "vendor" is the seller who issued the bill (its name usually sits at the top or beside "From"). Never Latch Infinity. "buyer" is who it is billed to (Buyer, Bill to).
- vendor.pan: the PAN if printed ("Company's PAN"); otherwise null. vendor.gstin exactly as printed, even if it is a foreign GST registration.
- vendor bank details are the seller's account printed for payment (Bank Name, A/c No., IFSC). The IFSC is 11 characters like SBIN0040552; take it out of a "Branch & IFS Code" line.
- billNumber is the seller's invoice number (Invoice No., Invoice number), not a receipt number. A receipt or transaction number goes in paymentReference.
- billDate is the invoice date (Invoice date, Date of issue, Dated, Date). Dates as YYYY-MM-DD. Indian dates are day first: 05/09/2026 is 5 September 2026; "1-Dec-26" is 2026-12-01.
- periodFrom / periodTo: the service or subscription period if shown (e.g. "Period: 01-12-2026 to 31-12-2026", "Dec 7, 2026-Jan 7, 2027", or "Rent for the Month of Dec 2026").
- Amounts are plain numbers without currency symbols or commas. cgst, sgst and igst are tax AMOUNTS, not rates. total is the grand total of the bill.
- currency is the currency the amounts are written in: $ or US$ = USD, € = EUR, £ = GBP, ₹ or Rs = INR, S$ = SGD. Many bills come from foreign companies in USD: never assume INR just because the buyer is in India.
- reverseCharge is true only if the bill says tax is payable on reverse charge.
- paid is true only if the document shows the money was already paid (a receipt, "Amount paid", "Paid on"); a plain or draft tax invoice is false.
- category: rent = office or building rent (often with maintenance, internet or seats from the same landlord, HSN 9972xx); service = software, subscriptions, internet, repairs, agencies and other services from a business;
  product = goods bought; consultant = professional fees billed by an individual; travel = cabs, flights, hotels, fuel; welfare = food, team events, gifts for staff; misc = anything else.
- summary: e.g. "Office rent, seats, internet and maintenance for Dec 2026" or "Team plan, 3 seats, 7 Dec 2026 to 7 Jan 2027".
- Use null for anything not on the bill. Do not guess numbers.`;

async function extractBill(req: Request, env: Env, by: string): Promise<Response> {
  if (!env.AI) throw new HttpError(503, 'Reading bills is not set up yet.');
  const len = Number(req.headers.get('Content-Length') ?? 0);
  if (len > MAX_UPLOAD + MAX_PAGE_IMAGE + 100_000) throw new HttpError(413, 'That file is larger than 8 MB.');
  const form = await req.formData();
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'No file received.');
  if (file.size > MAX_UPLOAD) throw new HttpError(413, 'That file is larger than 8 MB.');
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  const mime = UPLOAD_TYPES[ext];
  if (!mime) throw new HttpError(415, 'Use a PDF, Excel, Word or image file (PNG, JPG, WebP).');

  // A picture of the bill: the file itself when it is a photo, or the first page the browser drew.
  let image: Blob | null = mime.startsWith('image/') ? file : null;
  const page = form.get('page');
  if (!image && page && typeof page !== 'string' && IMAGE_TYPES.includes(page.type) && page.size <= MAX_PAGE_IMAGE) image = page;

  // The text layer, when the file has one (scans have none).
  let text = '';
  if (!mime.startsWith('image/')) {
    try {
      const converted = await env.AI.toMarkdown({ name: file.name, blob: new Blob([await file.arrayBuffer()], { type: mime }) });
      if (converted.format !== 'error') text = converted.data.trim().slice(0, 15_000);
    } catch {
      text = '';
    }
  }
  if (text.replace(/[^A-Za-z0-9]/g, '').length < 40) text = '';
  if (!text && !image) throw new HttpError(422, 'Could not read any text in this file. If it is a scan, try a clear photo of it instead.');

  const head = `File name: ${file.name}\n\n`;
  let imagePart: unknown = null;
  if (image) {
    const bytes = new Uint8Array(await image.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    imagePart = { type: 'image_url', image_url: { url: `data:${image.type || 'image/png'};base64,${btoa(bin)}` } };
  }

  // Ways to read the bill, best first. If one fails or finds nothing, the next is tried.
  const attempts: { label: string; model: string; content: unknown; schema: boolean }[] = [];
  // Text first: the text-only model is the fastest, and a PDF with real text needs nothing else.
  if (text) attempts.push({ label: 'text', model: EXTRACT_MODEL, content: `${head}Text found in the file:\n${text}`, schema: true });
  if (text && imagePart) attempts.push({ label: 'text+picture', model: BILL_MODEL, content: [{ type: 'text', text: `${head}Text found in the file:\n${text}` }, imagePart], schema: true });
  if (imagePart) attempts.push({ label: 'picture', model: BILL_MODEL, content: [{ type: 'text', text: `${head}Read the bill in the picture.` }, imagePart], schema: true });
  if (imagePart) attempts.push({ label: 'picture, free JSON', model: BILL_MODEL, content: [{ type: 'text', text: `${head}Read the bill in the picture. Reply with one JSON object only, with the keys: ${Object.keys(BILL_SCHEMA.properties).join(', ')}.` }, imagePart], schema: false });

  let data: Record<string, unknown> | null = null;
  for (const a of attempts) {
    try {
      const out = (await env.AI.run(a.model as never, {
        messages: [
          { role: 'system', content: BILL_PROMPT },
          { role: 'user', content: a.content },
        ],
        ...(a.schema ? { response_format: { type: 'json_schema', json_schema: BILL_SCHEMA } } : {}),
        max_tokens: 1200,
        temperature: 0,
      } as never)) as { response?: unknown };
      const found = parseModelJson(out?.response);
      if (found && billLooksRead(found)) {
        data = found;
        break;
      }
      console.warn(`extract-bill: ${a.label} found nothing in ${file.name}`);
    } catch (e) {
      console.error(`extract-bill: ${a.label} failed for ${file.name}`, e);
    }
  }
  if (!data) throw new HttpError(422, 'Could not find bill details in this file. Try a clearer photo or the original PDF.');

  // No invoice date from the model: take the one printed next to a date label in the text.
  const billDate = typeof data.billDate === 'string' ? data.billDate.trim() : '';
  if (!billDate && text) {
    const m = text.match(/(?:invoice\s*date|date\s*of\s*issue|issue\s*date|bill\s*date|dated|date)\s*[:\-]?\s*\**\s*([0-9A-Za-z][0-9A-Za-z ,./\-]{5,24}\d)/i);
    if (m) data.billDate = m[1].trim();
  }

  // The model sometimes calls a dollar bill INR (the buyer is in India). When the text shows
  // only one foreign currency and no rupees, that currency wins.
  const seen = currencyInText(text);
  const said = typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : '';
  if (seen && seen !== 'INR' && (!said || said === 'INR' || said === '₹')) data.currency = seen;
  else if (!said && seen) data.currency = seen;
  await audit(env, by, 'extract', 'bill', file.name.slice(0, 120)).run();
  return json({ file: file.name, data });
}

/** The one currency a bill's text is written in, or null when it shows none or several. */
function currencyInText(text: string): string | null {
  if (!text) return null;
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const found = {
    INR: count(/₹|\bINR\b|\bRs\.?\s?\d/g),
    USD: count(/\bUSD\b|US\$|(?<![A-Z])\$\s?\d/g),
    EUR: count(/€|\bEUR\b/g),
    GBP: count(/£|\bGBP\b/g),
    AED: count(/\bAED\b/g),
    SGD: count(/\bSGD\b|(?<!U)S\$\s?\d/g),
  };
  const present = Object.entries(found).filter(([, n]) => n > 0);
  return present.length === 1 ? present[0][0] : null;
}

/** The model's reply as an object: it may come parsed, or as text with JSON inside. */
function parseModelJson(v: unknown): Record<string, unknown> | null {
  if (isObject(v)) return v;
  if (typeof v !== 'string') return null;
  const m = v.match(/\{[\s\S]*\}/);
  try {
    const parsed = m ? JSON.parse(m[0]) : null;
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A reading counts only if it found who sent the bill or what it adds up to. */
function billLooksRead(d: Record<string, unknown>): boolean {
  const vendor = isObject(d.vendor) ? d.vendor : {};
  return (typeof vendor.name === 'string' && vendor.name.trim() !== '') || (typeof d.total === 'number' && d.total > 0) || (typeof d.total === 'string' && /\d/.test(d.total));
}

// ---------------------------------------------------------------------------
// Market exchange rate to INR for a bill in another currency (European Central Bank
// reference rates through Frankfurter; a second free source for currencies the ECB
// does not publish, such as AED). Cached for a day.

const FX_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'SGD'];

async function fxRate(url: URL): Promise<Response> {
  const from = (url.searchParams.get('from') ?? '').toUpperCase();
  const asked = url.searchParams.get('date') ?? '';
  if (!FX_CURRENCIES.includes(from)) throw new HttpError(400, 'Unknown currency.');
  const today = new Date().toISOString().slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked < today ? asked : 'latest';

  const cache = caches.default;
  const key = new Request(`https://fx.latch-billing.internal/${from}/${date}`);
  const hit = await cache.match(key);
  if (hit) return hit;

  const rateFrom = (d: unknown): number | null => {
    const r = isObject(d) && isObject(d.rates) ? d.rates.INR : null;
    return typeof r === 'number' && r > 0 ? r : null;
  };
  const sources = [
    { url: `https://api.frankfurter.dev/v1/${date}?base=${from}&symbols=INR`, name: 'European Central Bank (Frankfurter)' },
    { url: `https://api.frankfurter.app/${date}?from=${from}&to=INR`, name: 'European Central Bank (Frankfurter)' },
    ...(date === 'latest' || from === 'AED' ? [{ url: `https://open.er-api.com/v6/latest/${from}`, name: 'ExchangeRate-API (today)' }] : []),
  ];
  for (const s of sources) {
    try {
      const res = await fetch(s.url, { headers: { Accept: 'application/json' } });
      if (!res.ok) continue;
      const d = (await res.json()) as Record<string, unknown>;
      const rate = rateFrom(d);
      if (!rate) continue;
      const on = typeof d.date === 'string' ? d.date : today;
      const out = json({ from, to: 'INR', rate: Math.round(rate * 10000) / 10000, date: on, source: s.name });
      out.headers.set('Cache-Control', 'max-age=86400');
      await cache.put(key, out.clone());
      return out;
    } catch (e) {
      console.warn('fx: source failed', s.url, e);
    }
  }
  throw new HttpError(502, 'Could not get the market rate right now. Type the rate in.');
}

// ---------------------------------------------------------------------------
// Payments out and payees. Salaries and consultant fees are owner-only.

const PRIVATE_CATEGORIES = ['salary', 'consultant'];
const PRIVATE_KINDS = ['employee', 'consultant'];
const CATEGORY_KEYS = ['salary', 'consultant', 'product', 'service', 'rent', 'welfare', 'travel', 'misc'];
const KIND_KEYS = ['employee', 'consultant', 'vendor', 'landlord', 'other'];

async function savePayee(req: Request, env: Env, by: string, owner: boolean, id: string): Promise<Response> {
  const p = await body<Record<string, unknown>>(req);
  if (!isObject(p) || p.id !== id || typeof p.name !== 'string' || !p.name.trim() || !KIND_KEYS.includes(p.kind as string)) {
    throw new HttpError(400, 'Payee details are incomplete.');
  }
  const before = await env.DB.prepare('SELECT kind FROM payees WHERE id = ?').bind(id).first<{ kind: string }>();
  if (!owner && (PRIVATE_KINDS.includes(p.kind as string) || (before && PRIVATE_KINDS.includes(before.kind)))) {
    throw new HttpError(403, 'Only the owner can manage employees and consultants.');
  }
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO payees (id, kind, data, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(id) DO UPDATE SET kind = ?2, data = ?3, updated_at = ?4, updated_by = ?5',
    ).bind(id, p.kind, JSON.stringify(p), now(), by),
    audit(env, by, 'save', 'payee', id),
  ]);
  return json({ ok: true });
}

async function deletePayee(env: Env, by: string, owner: boolean, id: string): Promise<Response> {
  const before = await env.DB.prepare('SELECT kind FROM payees WHERE id = ?').bind(id).first<{ kind: string }>();
  if (!before) return json({ ok: true });
  if (!owner && PRIVATE_KINDS.includes(before.kind)) throw new HttpError(403, 'Only the owner can manage employees and consultants.');
  const used = await env.DB.prepare('SELECT 1 FROM payments WHERE payee_id = ? LIMIT 1').bind(id).first();
  if (used) throw new HttpError(409, 'This payee has payments, so it cannot be deleted. Mark it inactive instead.');
  await env.DB.batch([env.DB.prepare('DELETE FROM payees WHERE id = ?').bind(id), audit(env, by, 'delete', 'payee', id)]);
  return json({ ok: true });
}

async function savePayment(req: Request, env: Env, by: string, owner: boolean, id: string): Promise<Response> {
  const p = await body<Record<string, unknown>>(req);
  if (
    !isObject(p) ||
    p.id !== id ||
    !CATEGORY_KEYS.includes(p.category as string) ||
    typeof p.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(p.date) ||
    typeof p.amount !== 'number' ||
    !(p.amount > 0)
  ) {
    throw new HttpError(400, 'Payment details are incomplete.');
  }
  const before = await env.DB.prepare('SELECT category FROM payments WHERE id = ?').bind(id).first<{ category: string }>();
  if (!owner && (PRIVATE_CATEGORIES.includes(p.category as string) || (before && PRIVATE_CATEGORIES.includes(before.category)))) {
    throw new HttpError(403, 'Only the owner can record salaries and consultant fees.');
  }
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO payments (id, category, payee_id, date, data, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(id) DO UPDATE SET category = ?2, payee_id = ?3, date = ?4, data = ?5, updated_at = ?6, updated_by = ?7',
    ).bind(id, p.category, typeof p.payeeId === 'string' ? p.payeeId : '', p.date, JSON.stringify(p), now(), by),
    audit(env, by, 'save', 'payment', id),
  ]);
  return json({ ok: true });
}

async function deletePayment(env: Env, by: string, owner: boolean, id: string): Promise<Response> {
  const before = await env.DB.prepare('SELECT category FROM payments WHERE id = ?').bind(id).first<{ category: string }>();
  if (!before) return json({ ok: true });
  if (!owner && PRIVATE_CATEGORIES.includes(before.category)) throw new HttpError(403, 'Only the owner can delete salaries and consultant fees.');
  await env.DB.batch([env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(id), audit(env, by, 'delete', 'payment', id)]);
  return json({ ok: true });
}

function audit(env: Env, email: string, action: string, entity: string, id: string | null): D1PreparedStatement {
  return env.DB.prepare('INSERT INTO audit (at, email, action, entity, entity_id) VALUES (?, ?, ?, ?, ?)').bind(now(), email, action, entity, id);
}

// ---------------------------------------------------------------------------
// Helpers

async function hashPin(env: Env, pin: string, salt: string): Promise<string> {
  const pepperKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PIN_PEPPER ?? ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const peppered = await crypto.subtle.sign('HMAC', pepperKey, new TextEncoder().encode(pin));
  const base = await crypto.subtle.importKey('raw', peppered, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64url(salt), iterations: PIN_ITERATIONS }, base, 256);
  return `pbkdf2$${PIN_ITERATIONS}$${b64url(new Uint8Array(bits))}`;
}

async function pinMatches(env: Env, pin: string, salt: string, stored: string): Promise<boolean> {
  const a = new TextEncoder().encode(await hashPin(env, pin, salt));
  const b = new TextEncoder().encode(stored);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

async function sha256(s: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function cookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** Blocks cross-site form posts: writes must come from this site, as JSON. */
function checkSameOrigin(req: Request, url: URL) {
  const origin = req.headers.get('Origin');
  if (!origin || origin !== url.origin) throw new HttpError(403, 'Request blocked.');
  const type = req.headers.get('Content-Type') ?? '';
  const upload = (url.pathname === '/api/extract' || url.pathname === '/api/extract-bill') && type.startsWith('multipart/form-data');
  if (req.method !== 'DELETE' && !upload && !type.startsWith('application/json')) {
    throw new HttpError(415, 'Request blocked.');
  }
}

async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'That is too much data in one go.');
  try {
    return JSON.parse(text || '{}') as T;
  } catch {
    throw new HttpError(400, 'Could not read the request.');
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function now(): number {
  return Math.floor(Date.now() / 1000);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function page(message: string, status: number): Response {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Latch Billing</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#333A32;color:#B1F7BB;font:16px system-ui,sans-serif;padding:16px;text-align:center"><div><p>${message}</p><p><a href="/" style="color:#B1F7BB">Back to sign in</a></p></div>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function withSecurityHeaders(res: Response): Response {
  const r = new Response(res.body, res);
  r.headers.set('Cache-Control', 'no-store');
  r.headers.set('X-Content-Type-Options', 'nosniff');
  r.headers.set('X-Frame-Options', 'DENY');
  r.headers.set('Referrer-Policy', 'no-referrer');
  r.headers.set('Strict-Transport-Security', 'max-age=31536000');
  return r;
}
