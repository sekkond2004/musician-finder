/**
 * Integration tests for blocking and reporting (US-10): the whole stack over
 * HTTP with a real in-memory SQLite database.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');

describe('block and report over HTTP (US-10)', () => {
  let t;
  let me;
  let pest;
  let other;

  before(async () => {
    t = await startTestServer();
    me = await t.musician('me@example.com', { displayName: 'Me Musician' });
    pest = await t.musician('pest@example.com', { displayName: 'Pest P.', zip: '60613' });
    other = await t.musician('other@example.com', { displayName: 'Other O.', zip: '60613' });
    await pest.client.request('/api/messages', { method: 'POST', body: { recipientId: me.id, body: 'unwanted message' } });
    await pest.client.request('/api/listings', {
      method: 'POST',
      body: { title: 'Pest band', instrumentId: 5, genreIds: [1], zip: '60613', description: 'Spam band.' },
    });
  });
  after(() => t.close());

  const searchIds = async (c) => (await c.request('/api/musicians?distance=50')).json.results.map((r) => r.id);

  it('lists report reasons in /api/options', async () => {
    const res = await me.client.request('/api/options');
    assert.deepEqual(res.json.reportReasons.map((r) => r.key), ['spam', 'harassment', 'inappropriate', 'fake-profile', 'scam', 'other']);
  });

  it('a report needs a reason from the list and is saved with a timestamp', async () => {
    const missing = await me.client.request('/api/reports', { method: 'POST', body: { userId: pest.id } });
    assert.equal(missing.status, 400);
    assert.ok(missing.json.error.fields.reason);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM reports').get().n, 0);

    const ok = await me.client.request('/api/reports', {
      method: 'POST',
      body: { userId: pest.id, reason: 'harassment', details: 'Keeps messaging me.' },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.blocked, false);
    const row = t.db.prepare('SELECT reporter_id, reported_id, reason, details, created_at FROM reports').get();
    assert.deepEqual(
      { ...row, created_at: typeof row.created_at },
      { reporter_id: me.id, reported_id: pest.id, reason: 'harassment', details: 'Keeps messaging me.', created_at: 'number' },
    );
    assert.ok(Math.abs(row.created_at - Date.now()) < 5000);
  });

  it('before blocking, both appear in search and can message', async () => {
    assert.ok((await searchIds(me.client)).includes(pest.id));
    assert.ok((await searchIds(pest.client)).includes(me.id));
  });

  it('blocking hides both people from each other everywhere and stops messages', async () => {
    const block = await me.client.request('/api/blocks', { method: 'POST', body: { userId: pest.id } });
    assert.equal(block.status, 201);

    assert.ok(!(await searchIds(me.client)).includes(pest.id), 'blocked user gone from my search');
    assert.ok(!(await searchIds(pest.client)).includes(me.id), 'I am gone from their search');
    assert.ok((await searchIds(me.client)).includes(other.id), 'other musicians unaffected');

    const listings = await me.client.request('/api/listings?distance=50');
    assert.ok(!listings.json.results.some((l) => l.owner.id === pest.id), "blocked user's listings hidden");

    const send = await pest.client.request('/api/messages', { method: 'POST', body: { recipientId: me.id, body: 'hello?' } });
    assert.equal(send.status, 403);
    assert.equal(send.json.error.code, 'BLOCKED');
    const reply = await me.client.request('/api/messages', { method: 'POST', body: { recipientId: pest.id, body: 'x' } });
    assert.equal(reply.status, 403);

    const theirView = await pest.client.request(`/api/musicians/${me.id}`);
    assert.equal(theirView.status, 404, "the blocked user can't open the blocker's profile");
    const myView = await me.client.request(`/api/musicians/${pest.id}`);
    assert.equal(myView.json.musician.blockedByMe, true);

    const inbox = await me.client.request('/api/conversations');
    assert.equal(inbox.json.conversations[0].canReply, false);
  });

  it('settings lists blocked musicians and unblocking restores everything', async () => {
    const list = await me.client.request('/api/blocks');
    assert.deepEqual(list.json.blocked.map((b) => [b.id, b.displayName]), [[pest.id, 'Pest P.']]);

    const unblock = await me.client.request(`/api/blocks/${pest.id}`, { method: 'DELETE' });
    assert.equal(unblock.status, 200);
    assert.equal(unblock.json.unblocked, true);
    assert.deepEqual((await me.client.request('/api/blocks')).json.blocked, []);
    assert.ok((await searchIds(pest.client)).includes(me.id));
    const send = await pest.client.request('/api/messages', { method: 'POST', body: { recipientId: me.id, body: 'sorry' } });
    assert.equal(send.status, 201);
  });

  it('report and block in one step', async () => {
    const res = await other.client.request('/api/reports', {
      method: 'POST',
      body: { userId: pest.id, reason: 'spam', block: true },
    });
    assert.equal(res.status, 201);
    assert.equal(res.json.blocked, true);
    assert.deepEqual((await other.client.request('/api/blocks')).json.blocked.map((b) => b.id), [pest.id]);
  });

  it('validates targets and requires a session', async () => {
    assert.equal((await me.client.request('/api/blocks', { method: 'POST', body: { userId: me.id } })).status, 400);
    assert.equal((await me.client.request('/api/blocks', { method: 'POST', body: { userId: 99999 } })).status, 404);
    assert.equal((await me.client.request('/api/blocks/abc', { method: 'DELETE' })).status, 400);
    assert.equal((await t.client().request('/api/blocks')).status, 401);
    assert.equal((await t.client().request('/api/reports', { method: 'POST', body: { userId: 1, reason: 'spam' } })).status, 401);
    assert.equal((await me.client.request('/settings')).status, 200);
    assert.equal((await t.client().request('/settings')).status, 302);
  });
});
