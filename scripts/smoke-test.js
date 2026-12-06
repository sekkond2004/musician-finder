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

async function login() {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@musicianfinder.test', password: 'DemoPass123' }),
  });
  if (res.status !== 200) throw new Error(`demo login failed with ${res.status}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const search = await fetch(`${base}/api/musicians?distance=50`, { headers: { Cookie: cookie } });
  const data = await search.json();
  if (search.status !== 200 || data.total < 1) throw new Error('search returned no demo musicians');
  console.log(`  ✔ demo login + search → ${data.total} musicians`);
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
    await login();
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
