const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { MessageService, PREVIEW_LENGTH } = require('../../src/services/messageService');
const { loadConfig } = require('../../src/config');
const {
  FakeClock,
  FakeProfileRepository,
  FakeListingRepository,
  FakeMessageRepository,
} = require('../helpers/fakes');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function addProfile(profiles, userId, name) {
  profiles.save({
    userId, displayName: name, bio: '', zip: '60614', latitude: 41.92, longitude: -87.65,
    availability: [], links: [], instruments: [{ id: 1, skillLevel: 'advanced' }], genreIds: [1],
  });
}

describe('MessageService (US-8, US-9)', () => {
  let profiles;
  let listings;
  let messages;
  let clock;
  let service;

  beforeEach(() => {
    profiles = new FakeProfileRepository();
    listings = new FakeListingRepository(profiles);
    messages = new FakeMessageRepository(listings);
    clock = new FakeClock();
    service = new MessageService({ messages, profiles, listings, clock, config: loadConfig({}) });
    addProfile(profiles, 1, 'Alice Ames');
    addProfile(profiles, 2, 'Bob Burke');
    addProfile(profiles, 3, 'Cara Cole');
  });

  describe('sending (US-8)', () => {
    it('starts a conversation and reuses it for later messages in either direction', () => {
      const first = service.send(1, { recipientId: 2, body: 'Hi Bob' });
      const back = service.send(2, { recipientId: '1', body: 'Hi Alice' });
      assert.equal(first.conversationId, back.conversationId);
      assert.equal(first.message.body, 'Hi Bob');
      assert.equal(first.message.fromMe, true);
      assert.equal(first.message.sentAt, new Date(clock.now()).toISOString());
      assert.equal(messages.conversations.length, 1);
    });

    it('accepts 1 to 2,000 characters and rejects empty or whitespace-only messages', () => {
      for (const body of ['', '   \n  ', undefined, 42]) {
        assert.throws(() => service.send(1, { recipientId: 2, body }), (err) => {
          assert.equal(err.code, 'VALIDATION_ERROR');
          assert.ok(err.details.body);
          return true;
        });
      }
      assert.throws(() => service.send(1, { recipientId: 2, body: 'x'.repeat(2001) }), (e) => /2,000/.test(e.details.body));
      assert.equal(service.send(1, { recipientId: 2, body: 'x'.repeat(2000) }).message.body.length, 2000);
      assert.equal(service.send(1, { recipientId: 2, body: '  trimmed  ' }).message.body, 'trimmed');
      assert.equal(messages.messages.length, 2, 'rejected messages are never saved');
    });

    it("can't message yourself, an unknown musician, or without a profile", () => {
      assert.throws(() => service.send(1, { recipientId: 1, body: 'me' }), (e) => /yourself/.test(e.details.recipientId));
      assert.throws(() => service.send(1, { recipientId: 'abc', body: 'x' }), (e) => !!e.details.recipientId);
      assert.throws(() => service.send(1, { recipientId: 99, body: 'x' }), (e) => e.status === 404);
      assert.throws(() => service.send(77, { recipientId: 1, body: 'x' }), (e) => e.code === 'PROFILE_REQUIRED');
    });

    it("links a message to the recipient's listing, and rejects someone else's listing", () => {
      const listingId = listings.create({
        ownerId: 2, title: 'Need drums', instrumentId: 1, description: 'd', zip: '60614',
        latitude: 41.92, longitude: -87.65, genreIds: [1], now: clock.now(),
      });
      const sent = service.send(1, { recipientId: 2, body: 'Interested!', listingId });
      assert.deepEqual(sent.message.listing, { id: listingId, title: 'Need drums' });
      assert.throws(() => service.send(1, { recipientId: 3, body: 'x', listingId }), (e) => !!e.details.listingId);
      assert.throws(() => service.send(1, { recipientId: 2, body: 'x', listingId: 999 }), (e) => !!e.details.listingId);
      assert.equal(service.send(1, { recipientId: 2, body: 'no listing', listingId: '' }).message.listing, null);
    });

    it('allows 30 messages per rolling hour, then says when you can send again', () => {
      for (let i = 0; i < 30; i += 1) {
        service.send(1, { recipientId: i % 2 ? 2 : 3, body: `message ${i}` });
        clock.advance(MINUTE);
      }
      assert.throws(() => service.send(1, { recipientId: 2, body: 'one too many' }), (err) => {
        assert.equal(err.status, 429);
        assert.equal(err.code, 'RATE_LIMITED');
        assert.match(err.message, /30 messages/);
        assert.match(err.message, /30 minutes/, 'the oldest message expires in 30 minutes');
        assert.equal(err.details.retryAfterSeconds, 30 * 60);
        return true;
      });
      // The limit is per sender: Bob can still write.
      assert.ok(service.send(2, { recipientId: 1, body: 'still fine' }));
      // Once the oldest message is an hour old, a slot opens again.
      clock.advance(30 * MINUTE);
      assert.ok(service.send(1, { recipientId: 2, body: 'slot opened' }));
    });

    it('counts replies toward the same limit', () => {
      const { conversationId } = service.send(1, { recipientId: 2, body: 'first' });
      for (let i = 0; i < 29; i += 1) service.reply(1, conversationId, { body: `reply ${i}` });
      assert.throws(() => service.reply(1, conversationId, { body: 'over' }), (e) => e.status === 429);
      clock.advance(HOUR + 1);
      assert.ok(service.reply(1, conversationId, { body: 'ok again' }));
    });
  });

  describe('unread counts (US-8)', () => {
    it("counts the recipient's unread messages and never the sender's own", () => {
      service.send(1, { recipientId: 2, body: 'one' });
      service.send(1, { recipientId: 2, body: 'two' });
      service.send(3, { recipientId: 2, body: 'from cara' });
      assert.equal(service.unreadCount(2), 3);
      assert.equal(service.unreadCount(1), 0);
    });
  });

  describe('inbox and conversations (US-9)', () => {
    it('sorts conversations by most recent message with previews and unread counts', () => {
      service.send(1, { recipientId: 2, body: 'old conversation' });
      clock.advance(MINUTE);
      service.send(3, { recipientId: 1, body: 'newer conversation' });
      clock.advance(MINUTE);
      service.send(2, { recipientId: 1, body: 'x'.repeat(300) }); // Bob's thread is now the newest

      const inbox = service.listConversations(1);
      assert.deepEqual(inbox.map((c) => c.otherUser.id), [2, 3]);
      assert.equal(inbox[0].unreadCount, 1);
      assert.equal(inbox[0].lastMessage.fromMe, false);
      assert.ok(inbox[0].lastMessage.preview.length <= PREVIEW_LENGTH + 1);
      assert.ok(inbox[0].lastMessage.preview.endsWith('…'));
      assert.equal(inbox[0].canReply, true);
    });

    it('opening a conversation marks only the other person’s messages as read', () => {
      const { conversationId } = service.send(1, { recipientId: 2, body: 'hello' });
      service.send(2, { recipientId: 1, body: 'hi back' });

      const forBob = service.getConversation(2, conversationId);
      assert.equal(forBob.markedRead, 1);
      assert.equal(service.unreadCount(2), 0);
      assert.equal(service.unreadCount(1), 1, "Bob opening the thread doesn't read Alice's copy");
      assert.deepEqual(forBob.messages.map((m) => [m.body, m.fromMe]), [['hello', false], ['hi back', true]]);
      assert.equal(forBob.otherUser.displayName, 'Alice Ames');
      assert.equal(service.getConversation(2, conversationId).markedRead, 0, 'already read');
    });

    it('a reply appears at the bottom of the conversation', () => {
      const { conversationId } = service.send(1, { recipientId: 2, body: 'first' });
      clock.advance(MINUTE);
      service.reply(2, conversationId, { body: 'second' });
      clock.advance(MINUTE);
      const reply = service.reply(1, conversationId, { body: 'third' });
      assert.equal(reply.conversationId, conversationId);
      const bodies = service.getConversation(1, conversationId).messages.map((m) => m.body);
      assert.deepEqual(bodies, ['first', 'second', 'third']);
    });

    it("hides other people's conversations behind a 404", () => {
      const { conversationId } = service.send(1, { recipientId: 2, body: 'private' });
      assert.throws(() => service.getConversation(3, conversationId), (e) => e.status === 404);
      assert.throws(() => service.reply(3, conversationId, { body: 'intrude' }), (e) => e.status === 404);
      assert.throws(() => service.getConversation(1, 'nope'), (e) => e.status === 404);
      assert.throws(() => service.getConversation(1, 999), (e) => e.status === 404);
    });

    it('finds an existing conversation for a Message button', () => {
      assert.equal(service.findConversationWith(1, 2).conversationId, null);
      const { conversationId } = service.send(1, { recipientId: 2, body: 'hey' });
      const found = service.findConversationWith(2, '1');
      assert.equal(found.conversationId, conversationId);
      assert.equal(found.otherUser.displayName, 'Alice Ames');
      assert.throws(() => service.findConversationWith(1, 1), (e) => e.status === 404);
      assert.throws(() => service.findConversationWith(1, 99), (e) => e.status === 404);
    });
  });
});
