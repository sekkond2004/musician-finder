/**
 * Shared harness for integration tests: starts the real app (router,
 * middleware, controllers, services, repositories) on a random port with a
 * fresh in-memory SQLite database, and provides a cookie-keeping HTTP client.
 */
const http = require('node:http');
const { createApp } = require('../../src/app');
const { loadConfig } = require('../../src/config');
const { openDatabase } = require('../../src/db/database');
const { hashPassword, verifyPassword } = require('../../src/lib/password');

const fastHasher = {
  hashPassword: (pw) => hashPassword(pw, { N: 1024, r: 8, p: 1 }),
  verifyPassword,
};

/**
 * @param {object} [options]
 * @param {{now:() => number}} [options.clock]
 * @param {object} [options.logger]
 * @param {object} [options.configOverrides]
 */
async function startTestServer({ clock, logger, configOverrides = {} } = {}) {
  const db = openDatabase(':memory:');
  const config = { ...loadConfig({}), databasePath: ':memory:', zipLookupEnabled: false, ...configOverrides };
  const app = createApp({ config, db, hasher: fastHasher, ...(clock ? { clock } : {}), ...(logger ? { logger } : {}) });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  /** A client that keeps its session cookie between requests, like a browser tab. */
  function client() {
    let cookie = '';
    return {
      async request(path, { method = 'GET', body, headers = {} } = {}) {
        const res = await fetch(baseUrl + path, {
          method,
          redirect: 'manual',
          headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(cookie ? { Cookie: cookie } : {}),
            ...headers,
          },
          body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        });
        const setCookie = res.headers.get('set-cookie');
        if (setCookie) {
          const [pair] = setCookie.split(';');
          cookie = pair.endsWith('=') ? '' : pair;
        }
        const text = await res.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          /* not JSON */
        }
        return { status: res.status, headers: res.headers, json, text };
      },
    };
  }

  /** Register a user with a profile; returns { client, id }. */
  async function musician(email, profile = {}) {
    const c = client();
    const reg = await c.request('/api/auth/register', { method: 'POST', body: { email, password: 'password-123' } });
    if (reg.status !== 201) throw new Error(`register ${email} failed: ${reg.text}`);
    const saved = await c.request('/api/profile', {
      method: 'PUT',
      body: {
        displayName: email.split('@')[0],
        instruments: [{ instrumentId: 5, skillLevel: 'advanced' }], // Drums
        genreIds: [1],
        zip: '60614',
        ...profile,
      },
    });
    if (saved.status !== 200) throw new Error(`profile ${email} failed: ${saved.text}`);
    return { client: c, id: reg.json.user.id };
  }

  return {
    app,
    db,
    baseUrl,
    client,
    musician,
    close: () => new Promise((resolve) => server.close(() => (db.close(), resolve()))),
  };
}

module.exports = { startTestServer, fastHasher };
