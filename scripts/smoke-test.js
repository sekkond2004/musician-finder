#!/usr/bin/env node
/**
 * Smoke test: start the real server the same way Render does (`npm start`
 * entry point, file-based SQLite, demo seed) and check the endpoints a user
 * hits first. Unit and integration tests build the app in-process; this
 * catches problems they can't — a crash on boot, a bad start script, a schema
 * that fails on a fresh database file.
 *
 *   node scripts/smoke-test.js            # used by CI
 *   SMOKE_URL=https://... node scripts/smoke-test.js   # check a deployed site instead
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3999;
const remote = process.env.SMOKE_URL;
const base = remote || `http://127.0.0.1:${PORT}`;

async function waitForHealth(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return res.json();
      lastError = new Error(`/health returned ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw lastError || new Error('server did not start');
}

async function expectStatus(urlPath, status, check) {
  const res = await fetch(base + urlPath, { redirect: 'manual' });
  if (res.status !== status) throw new Error(`${urlPath}: expected ${status}, got ${res.status}`);
  if (check) check(await res.text());
  console.log(`  ✔ ${urlPath} → ${status}`);
}

/** Signed-in checks with the demo account. Read-only apart from the session, so safe against production. */
async function signedInChecks() {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@musicianfinder.test', password: 'DemoPass123' }),
  });
  if (res.status !== 200) throw new Error(`demo login failed with ${res.status}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const get = async (urlPath) => {
    const r = await fetch(base + urlPath, { headers: { Cookie: cookie } });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const post = async (urlPath, body) => {
    const r = await fetch(base + urlPath, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const check = (label, ok, detail = '') => {
    if (!ok) throw new Error(`${label} ${detail}`.trim());
    console.log(`  ✔ ${label}${detail ? ` → ${detail}` : ''}`);
  };

  const me = await get('/api/auth/me');
  check('demo login + /api/auth/me', me.status === 200 && typeof me.json.unreadCount === 'number', `unread ${me.json.unreadCount}`);

  const search = await get('/api/musicians?distance=50');
  check('US-4 musician search', search.status === 200 && search.json.total > 0, `${search.json.total} musicians`);

  const listings = await get('/api/listings?distance=50');
  check('US-7 open listings', listings.status === 200 && listings.json.total > 0 && listings.json.results.every((l) => l.status === 'open'), `${listings.json.total} open`);

  const mine = await get('/api/listings/mine');
  check('US-6 my listings', mine.status === 200 && Array.isArray(mine.json.listings), `${mine.json.listings.length} listings`);

  const inbox = await get('/api/conversations');
  check('US-9 inbox', inbox.status === 200 && Array.isArray(inbox.json.conversations), `${inbox.json.conversations.length} conversations`);

  const blocks = await get('/api/blocks');
  check('US-10 settings block list', blocks.status === 200 && Array.isArray(blocks.json.blocked));

  const opts = await get('/api/options');
  check('US-10 report reasons', Array.isArray(opts.json.reportReasons) && opts.json.reportReasons.length >= 5);

  // Error conditions: each must be rejected without changing any data.
  check('bad listing filter → 400', (await get('/api/listings?distance=7')).status === 400);
  const other = search.json.results[0];
  check('empty message → 400', (await post('/api/messages', { recipientId: other.id, body: '   ' })).status === 400);
  check('message to yourself → 400', (await post('/api/messages', { recipientId: me.json.user.id, body: 'hi' })).status === 400);
  check('report without a reason → 400', (await post('/api/reports', { userId: other.id })).status === 400);
  check('unknown listing → 404', (await get('/api/listings/999999')).status === 404);
  check('signed-out inbox → 401', (await fetch(`${base}/api/conversations`)).status === 401);
}

async function main() {
  let child;
  let dir;
  if (!remote) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-smoke-'));
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'production',
        DATABASE_PATH: path.join(dir, 'smoke.db'),
        SEED_COUNT: '10',
        ZIP_LOOKUP_ENABLED: 'false',
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  }

  try {
    console.log(`Smoke testing ${base}`);
    const health = await waitForHealth(remote ? 90_000 : 15_000);
    if (health.status !== 'ok') throw new Error(`health status is ${health.status}`);
    console.log(`  ✔ /health → ok (version ${health.version})`);
    await expectStatus('/', 200, (html) => {
      if (!html.includes('Musician Finder')) throw new Error('home page is missing its title');
    });
    await expectStatus('/css/styles.css', 200);
    await expectStatus('/dashboard', 302);
    await expectStatus('/api/auth/me', 401);
    await expectStatus('/no-such-page', 404);
    for (const page of ['/listings', '/messages', '/settings']) await expectStatus(page, 302);
    await signedInChecks();
    console.log('Smoke test passed.');
  } finally {
    if (child) child.kill('SIGTERM');
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`Smoke test FAILED: ${err.message}`);
  process.exit(1);
});
