/**
 * Integration tests for messaging (US-8, US-9): the whole stack over HTTP
 * with a real in-memory SQLite database (including the inbox SQL).
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { FakeClock } = require('../helpers/fakes');

describe('messaging over HTTP (US-8, US-9)', () => {
  let t;
  let clock;
  let alice;
  let bob;
  let cara;
  let conversationId;

  before(async () => {
    clock = new FakeClock(Date.now());
    t = await startTestServer({ clock });
    alice = await t.musician('alice@example.com', { displayName: 'Alice A.' });
    bob = await t.musician('bob@example.com', { displayName: 'Bob B.', zip: '60613' });
    cara = await t.musician('cara@example.com', { displayName: 'Cara C.' });
  });
  after(() => t.close());

  it('US-8: sends a first message from a profile and creates the conversation', async () => {
    const res = await alice.client.request('/api/messages', {
      method: 'POST',
      body: { recipientId: bob.id, body: '  Want to jam on Saturday?  ' },
    });
    assert.equal(res.status, 201);
    conversationId = res.json.conversationId;
    assert.equal(res.json.redirectTo, `/messages/${conversationId}`);
    assert.equal(res.json.message.body, 'Want to jam on Saturday?');
  });

  it('US-8: rejects empty and too-long messages without saving them', async () => {
    const before = t.db.prepare('SELECT COUNT(*) n FROM messages').get().n;
    const empty = await alice.client.request('/api/messages', { method: 'POST', body: { recipientId: bob.id, body: '   ' } });
    assert.equal(empty.status, 400);
    assert.ok(empty.json.error.fields.body);
    const long = await alice.client.request('/api/messages', {
      method: 'POST',
      body: { recipientId: bob.id, body: 'x'.repeat(2001) },
    });
    assert.equal(long.status, 400);
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM messages').get().n, before);
  });

  it("US-8: the recipient sees an unread count on their next page load (/api/auth/me)", async () => {
    const me = await bob.client.request('/api/auth/me');
    assert.equal(me.json.unreadCount, 1);
    const sender = await alice.client.request('/api/auth/me');
    assert.equal(sender.json.unreadCount, 0);
  });

  it('US-9: opening a conversation marks it read and lists messages oldest first', async () => {
    const res = await bob.client.request(`/api/conversations/${conversationId}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.conversation.otherUser.displayName, 'Alice A.');
    assert.equal(res.json.conversation.markedRead, 1);
    assert.equal(res.json.conversation.messages[0].fromMe, false);
    assert.equal((await bob.client.request('/api/auth/me')).json.unreadCount, 0);
    assert.doesNotMatch(res.text, /alice@example\.com/);
  });

  it('US-9: a reply appears at the bottom of the conversation', async () => {
    clock.advance(60 * 1000);
    const reply = await bob.client.request(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: { body: 'Saturday works!' },
    });
    assert.equal(reply.status, 201);
    const thread = await alice.client.request(`/api/conversations/${conversationId}`);
    const bodies = thread.json.conversation.messages.map((m) => m.body);
    assert.deepEqual(bodies, ['Want to jam on Saturday?', 'Saturday works!']);
  });

  it('US-9: the inbox is sorted by most recent message with unread counts', async () => {
    clock.advance(60 * 1000);
    await cara.client.request('/api/messages', { method: 'POST', body: { recipientId: alice.id, body: 'Hi from Cara' } });
    const inbox = await alice.client.request('/api/conversations');
    assert.equal(inbox.status, 200);
    assert.deepEqual(inbox.json.conversations.map((c) => c.otherUser.displayName), ['Cara C.', 'Bob B.']);
    // Alice already opened Bob's thread in the previous test, so only Cara's message is unread.
    assert.deepEqual(inbox.json.conversations.map((c) => c.unreadCount), [1, 0]);
    assert.equal(inbox.json.unreadCount, 1);
    assert.equal(inbox.json.conversations[1].lastMessage.preview, 'Saturday works!');

    // A new message in Bob's conversation moves it back to the top.
    clock.advance(60 * 1000);
    await bob.client.request(`/api/conversations/${conversationId}/messages`, { method: 'POST', body: { body: 'Bring sticks' } });
    const again = await alice.client.request('/api/conversations');
    assert.equal(again.json.conversations[0].otherUser.displayName, 'Bob B.');
  });

  it('US-8: messages sent from a listing remember the listing', async () => {
    const listing = await bob.client.request('/api/listings', {
      method: 'POST',
      body: { title: 'Trio needs drums', instrumentId: 5, genreIds: [1], zip: '60613', description: 'Weekly jams.' },
    });
    const sent = await cara.client.request('/api/messages', {
      method: 'POST',
      body: { recipientId: bob.id, body: "I'm interested", listingId: listing.json.listing.id },
    });
    assert.equal(sent.status, 201);
    const thread = await bob.client.request(`/api/conversations/${sent.json.conversationId}`);
    assert.deepEqual(thread.json.conversation.messages[0].listing, { id: listing.json.listing.id, title: 'Trio needs drums' });
  });

  it('finds an existing conversation for the Message button', async () => {
    const res = await alice.client.request(`/api/conversations/with/${bob.id}`);
    assert.equal(res.json.conversationId, conversationId);
    assert.equal(res.json.otherUser.displayName, 'Bob B.');
    assert.equal((await alice.client.request('/api/conversations/with/99999')).status, 404);
  });

  it("keeps conversations private: outsiders get 404 and signed-out users get 401", async () => {
    assert.equal((await cara.client.request(`/api/conversations/${conversationId}`)).status, 404);
    const intrude = await cara.client.request(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: { body: 'hi' },
    });
    assert.equal(intrude.status, 404);
    for (const path of ['/api/conversations', `/api/conversations/${conversationId}`]) {
      assert.equal((await t.client().request(path)).status, 401, path);
    }
    assert.equal((await t.client().request('/api/messages', { method: 'POST', body: { recipientId: 1, body: 'x' } })).status, 401);
  });

  it('US-8: enforces 30 messages per hour with a 429 and Retry-After', async () => {
    const dana = await t.musician('dana@example.com', { displayName: 'Dana D.' });
    for (let i = 0; i < 30; i += 1) {
      const ok = await dana.client.request('/api/messages', { method: 'POST', body: { recipientId: alice.id, body: `m${i}` } });
      assert.equal(ok.status, 201, `message ${i + 1} should be allowed`);
    }
    const limited = await dana.client.request('/api/messages', { method: 'POST', body: { recipientId: bob.id, body: 'one more' } });
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error.code, 'RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);

    clock.advance(60 * 60 * 1000 + 1000);
    const later = await dana.client.request('/api/messages', { method: 'POST', body: { recipientId: bob.id, body: 'an hour later' } });
    assert.equal(later.status, 201);
  });

  it('serves the inbox and conversation pages only to signed-in users', async () => {
    for (const path of ['/messages', '/messages/new', `/messages/${conversationId}`]) {
      assert.equal((await alice.client.request(path)).status, 200, path);
      assert.equal((await t.client().request(path)).status, 302, path);
    }
  });
});
