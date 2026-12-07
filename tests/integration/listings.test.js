/**
 * Integration tests for band listings (US-6, US-7): the whole stack over HTTP
 * with a real in-memory SQLite database.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');

describe('band listings over HTTP (US-6, US-7)', () => {
  let t;
  let bo; // band leader in Lakeview
  let val; // viewer in Lincoln Park
  let listingId;

  const body = (overrides = {}) => ({
    title: 'Blues trio needs a bassist',
    instrumentId: 4, // Bass
    genreIds: [2], // Blues
    zip: '60613',
    description: 'Weekly rehearsals, gigs on weekends.',
    ...overrides,
  });

  before(async () => {
    t = await startTestServer();
    bo = await t.musician('bo@example.com', { displayName: 'Bo Band', zip: '60613' });
    val = await t.musician('val@example.com', { displayName: 'Val Viewer', zip: '60614' });
  });
  after(() => t.close());

  it('US-6: posts a listing and returns its posted date', async () => {
    const res = await bo.client.request('/api/listings', { method: 'POST', body: body() });
    assert.equal(res.status, 201);
    listingId = res.json.listing.id;
    assert.equal(res.json.redirectTo, `/listings/${listingId}`);
    assert.equal(res.json.listing.status, 'open');
    assert.ok(!Number.isNaN(Date.parse(res.json.listing.postedAt)));
    assert.deepEqual(res.json.listing.genres.map((g) => g.name), ['Blues']);
  });

  it('US-6: rejects an incomplete listing with field errors and saves nothing', async () => {
    const before = t.db.prepare('SELECT COUNT(*) n FROM listings').get().n;
    const res = await bo.client.request('/api/listings', {
      method: 'POST',
      body: { title: 'x', genreIds: [], zip: 'abc', description: '' },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.json.error.fields).sort(), ['description', 'genreIds', 'instrumentId', 'zip']);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM listings').get().n, before);
  });

  it('US-7: shows open listings near me with links to the listing and poster, and no ZIP', async () => {
    const res = await val.client.request('/api/listings?instrument=4&distance=5');
    assert.equal(res.status, 200);
    assert.equal(res.json.total, 1);
    const [result] = res.json.results;
    assert.equal(result.id, listingId);
    assert.deepEqual(result.owner, { id: bo.id, displayName: 'Bo Band' });
    assert.equal(result.distanceMiles, 2);
    assert.equal(result.isOwner, false);
    assert.deepEqual(result.genres.map((g) => g.name), ['Blues'], 'results carry their genres');
    assert.doesNotMatch(res.text, /60613|bo@example\.com|latitude/);
  });

  it('US-7: filters by genre and rejects bad filters', async () => {
    const jazz = await val.client.request('/api/listings?genre=3');
    assert.equal(jazz.json.total, 0);
    assert.ok(jazz.json.suggestion);
    const bad = await val.client.request('/api/listings?distance=12');
    assert.equal(bad.status, 400);
  });

  it('only the owner can edit or close a listing', async () => {
    const edit = await val.client.request(`/api/listings/${listingId}`, { method: 'PUT', body: body({ title: 'Hijacked' }) });
    assert.equal(edit.status, 403);
    const close = await val.client.request(`/api/listings/${listingId}/close`, { method: 'POST' });
    assert.equal(close.status, 403);
    const view = await val.client.request(`/api/listings/${listingId}`);
    assert.equal(view.json.listing.title, 'Blues trio needs a bassist');
    assert.equal(view.json.listing.zip, undefined);
  });

  it('US-6: the owner edits, closes (hidden from search) and reopens a listing', async () => {
    const edit = await bo.client.request(`/api/listings/${listingId}`, {
      method: 'PUT',
      body: body({ title: 'Blues quartet needs a bassist' }),
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.json.listing.title, 'Blues quartet needs a bassist');

    const close = await bo.client.request(`/api/listings/${listingId}/close`, { method: 'POST' });
    assert.equal(close.json.listing.status, 'closed');
    const hidden = await val.client.request('/api/listings?distance=50');
    assert.equal(hidden.json.total, 0, 'closed listing disappears from search');

    const mine = await bo.client.request('/api/listings/mine');
    assert.equal(mine.json.listings[0].status, 'closed');

    const reopen = await bo.client.request(`/api/listings/${listingId}/reopen`, { method: 'POST' });
    assert.equal(reopen.json.listing.status, 'open');
    const visible = await val.client.request('/api/listings?distance=50');
    assert.equal(visible.json.total, 1);
  });

  it('returns 404 for unknown listings and 401 when signed out', async () => {
    assert.equal((await val.client.request('/api/listings/99999')).status, 404);
    assert.equal((await val.client.request('/api/listings/not-a-number')).status, 404);
    for (const path of ['/api/listings', '/api/listings/mine', `/api/listings/${listingId}`]) {
      assert.equal((await t.client().request(path)).status, 401, path);
    }
  });

  it('serves the listing pages to signed-in users and redirects everyone else', async () => {
    for (const path of ['/listings', '/listings/new', '/listings/mine', `/listings/${listingId}`, `/listings/${listingId}/edit`]) {
      const page = await val.client.request(path);
      assert.equal(page.status, 200, path);
      assert.match(page.text, /<html/);
      const anon = await t.client().request(path);
      assert.equal(anon.status, 302, path);
    }
  });

  it('a user without a profile is asked to create one before posting or browsing', async () => {
    const c = t.client();
    await c.request('/api/auth/register', { method: 'POST', body: { email: 'np@example.com', password: 'password-123' } });
    assert.equal((await c.request('/api/listings', { method: 'POST', body: body() })).json.error.code, 'PROFILE_REQUIRED');
    assert.equal((await c.request('/api/listings')).json.error.code, 'PROFILE_REQUIRED');
  });
});
