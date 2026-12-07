const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { SafetyService, REPORTS_PER_DAY, NO_BLOCKS } = require('../../src/services/safetyService');
const { SearchService } = require('../../src/services/searchService');
const { ProfileService } = require('../../src/services/profileService');
const { ListingService } = require('../../src/services/listingService');
const { MessageService } = require('../../src/services/messageService');
const { GeocodingService } = require('../../src/services/geocodingService');
const { loadConfig } = require('../../src/config');
const {
  FakeClock,
  FakeProfileRepository,
  FakeSafetyRepository,
  FakeListingRepository,
  FakeMessageRepository,
  FakeLookupRepository,
} = require('../helpers/fakes');

const ZIP = { zip: '60614', latitude: 41.9227, longitude: -87.6533 };

function addProfile(profiles, userId, name) {
  profiles.save({
    userId, displayName: name, bio: '', zip: ZIP.zip, latitude: ZIP.latitude, longitude: ZIP.longitude,
    availability: [], links: [], instruments: [{ id: 1, skillLevel: 'advanced' }], genreIds: [1],
  });
}

describe('SafetyService (US-10)', () => {
  let profiles;
  let repo;
  let clock;
  let safety;

  beforeEach(() => {
    profiles = new FakeProfileRepository();
    repo = new FakeSafetyRepository();
    clock = new FakeClock();
    safety = new SafetyService({ safety: repo, profiles, clock });
    [1, 2, 3].forEach((id) => addProfile(profiles, id, `User ${id}`));
  });

  describe('blocking', () => {
    it('blocks a musician; the block hides both people from each other', () => {
      assert.deepEqual(safety.block(1, '2'), { blocked: true, userId: 2 });
      assert.deepEqual(safety.hiddenUserIds(1), [2]);
      assert.deepEqual(safety.hiddenUserIds(2), [1], 'the blocked user also stops seeing the blocker');
      assert.deepEqual(safety.hiddenUserIds(3), []);
      assert.equal(safety.isEitherBlocked(1, 2), true);
      assert.equal(safety.isEitherBlocked(2, 1), true);
      assert.deepEqual(safety.status(1, 2), { blockedByMe: true, blockedMe: false });
      assert.deepEqual(safety.status(2, 1), { blockedByMe: false, blockedMe: true });
    });

    it('blocking twice is harmless', () => {
      safety.block(1, 2);
      safety.block(1, 2);
      assert.equal(safety.listBlocked(1).length, 1);
    });

    it("rejects blocking yourself, a bad id, or someone who doesn't exist", () => {
      assert.throws(() => safety.block(1, 1), (e) => /yourself/.test(e.details.userId));
      assert.throws(() => safety.block(1, 'x'), (e) => !!e.details.userId);
      assert.throws(() => safety.block(1, 99), (e) => e.status === 404);
    });

    it('lists blocked musicians newest first and unblocks from settings', () => {
      safety.block(1, 2);
      clock.advance(1000);
      safety.block(1, 3);
      const list = safety.listBlocked(1);
      assert.deepEqual(list.map((b) => b.id), [3, 2]);
      assert.equal(list[0].blockedAt, new Date(clock.now()).toISOString());

      assert.deepEqual(safety.unblock(1, '3'), { unblocked: true, userId: 3 });
      assert.deepEqual(safety.listBlocked(1).map((b) => b.id), [2]);
      assert.equal(safety.isEitherBlocked(1, 3), false);
      assert.equal(safety.unblock(1, 3).unblocked, false, 'unblocking again is harmless');
      assert.throws(() => safety.unblock(1, 'nope'), (e) => !!e.details.userId);
    });
  });

  describe('reporting', () => {
    it('requires a reason from the list and saves the report with a timestamp', () => {
      assert.throws(() => safety.report(1, 2, {}), (e) => !!e.details.reason);
      assert.throws(() => safety.report(1, 2, { reason: 'rude' }), (e) => !!e.details.reason);
      const { report, blocked } = safety.report(1, 2, { reason: 'spam', details: '  buy my mixtape  ' });
      assert.equal(report.reason, 'spam');
      assert.equal(report.createdAt, new Date(clock.now()).toISOString());
      assert.equal(blocked, false);
      assert.equal(repo.reports[0].details, 'buy my mixtape');
      assert.equal(repo.reports[0].createdAt, clock.now());
    });

    it('requires details for "Something else" and limits them to 1,000 characters', () => {
      assert.throws(() => safety.report(1, 2, { reason: 'other' }), (e) => !!e.details.details);
      assert.throws(() => safety.report(1, 2, { reason: 'spam', details: 'x'.repeat(1001) }), (e) => !!e.details.details);
      assert.throws(() => safety.report(1, 2, { reason: 'spam', details: 5 }), (e) => !!e.details.details);
      assert.ok(safety.report(1, 2, { reason: 'other', details: 'Kept asking for my address' }));
    });

    it('can block in the same step', () => {
      const result = safety.report(1, 2, { reason: 'harassment', block: true });
      assert.equal(result.blocked, true);
      assert.equal(safety.isEitherBlocked(1, 2), true);
    });

    it("can't report yourself, and limits each user to 20 reports a day", () => {
      assert.throws(() => safety.report(1, 1, { reason: 'spam' }), (e) => /yourself/.test(e.details.userId));
      for (let i = 0; i < REPORTS_PER_DAY; i += 1) safety.report(1, 2 + (i % 2), { reason: 'spam' });
      assert.throws(() => safety.report(1, 2, { reason: 'spam' }), (e) => e.status === 429);
      clock.advance(24 * 60 * 60 * 1000 + 1);
      assert.ok(safety.report(1, 2, { reason: 'spam' }));
    });
  });
});

describe('blocking is enforced by the other services (US-10)', () => {
  let profiles;
  let safety;
  let clock;

  beforeEach(() => {
    profiles = new FakeProfileRepository();
    clock = new FakeClock();
    safety = new SafetyService({ safety: new FakeSafetyRepository(), profiles, clock });
    [1, 2, 3].forEach((id) => addProfile(profiles, id, `User ${id}`));
  });

  it('musician search hides both sides of a block', () => {
    const search = new SearchService({ profiles, safety });
    safety.block(1, 2);
    assert.deepEqual(search.search(1, {}).results.map((r) => r.id), [3]);
    assert.deepEqual(search.search(2, {}).results.map((r) => r.id), [3]);
    assert.deepEqual(search.search(3, {}).results.map((r) => r.id).sort(), [1, 2]);
  });

  it("a blocker's profile disappears for the blocked user; the blocker sees it marked as blocked", () => {
    const lookups = new FakeLookupRepository({ 60614: ZIP });
    const service = new ProfileService({ profiles, lookups, geocoder: new GeocodingService({ lookups, enabled: false }), safety });
    safety.block(1, 2);
    assert.throws(() => service.getPublicProfile(2, 1), (e) => e.status === 404);
    assert.equal(service.getPublicProfile(1, 2).blockedByMe, true);
    assert.equal(service.getPublicProfile(3, 2).blockedByMe, false);
    assert.equal(service.getPublicProfile(1, 1).isOwnProfile, true);
  });

  it('listing search and listing pages hide listings across a block', async () => {
    const lookups = new FakeLookupRepository({ 60614: ZIP });
    const listings = new FakeListingRepository(profiles);
    const service = new ListingService({
      listings, profiles, lookups, clock, safety, geocoder: new GeocodingService({ lookups, enabled: false }),
    });
    const { id } = await service.create(2, { title: 'Need bass', instrumentId: 2, genreIds: [1], zip: '60614', description: 'd' });
    safety.block(1, 2);
    assert.equal(service.search(1, {}).total, 0);
    assert.throws(() => service.getListing(1, id), (e) => e.status === 404);
    assert.equal(service.search(3, {}).total, 1);
    assert.equal(service.getListing(2, id).isOwner, true, 'the owner always sees their own listing');
  });

  it("a blocked user can't message the blocker (or vice versa), and the thread says why", () => {
    const listings = new FakeListingRepository(profiles);
    const messages = new FakeMessageRepository(listings);
    const service = new MessageService({ messages, profiles, listings, clock, config: loadConfig({}), safety });
    const { conversationId } = service.send(2, { recipientId: 1, body: 'hello' });
    safety.block(1, 2);

    for (const [from, to] of [[2, 1], [1, 2]]) {
      assert.throws(() => service.send(from, { recipientId: to, body: 'hi' }), (e) => {
        assert.equal(e.status, 403);
        assert.equal(e.code, 'BLOCKED');
        assert.doesNotMatch(e.message, /blocked you/i, "doesn't reveal who blocked whom");
        return true;
      });
    }
    assert.throws(() => service.reply(2, conversationId, { body: 'please' }), (e) => e.code === 'BLOCKED');

    const mine = service.getConversation(1, conversationId);
    assert.equal(mine.canReply, false);
    assert.equal(mine.blockedByMe, true);
    assert.match(mine.blockReason, /Unblock/);
    const theirs = service.getConversation(2, conversationId);
    assert.equal(theirs.canReply, false);
    assert.equal(theirs.blockedByMe, false);
    assert.equal(service.listConversations(1)[0].canReply, false);

    safety.unblock(1, 2);
    assert.ok(service.send(2, { recipientId: 1, body: 'thanks for unblocking' }));
  });

  it('NO_BLOCKS hides nobody', () => {
    assert.deepEqual(NO_BLOCKS.hiddenUserIds(1), []);
    assert.equal(NO_BLOCKS.isEitherBlocked(1, 2), false);
    assert.deepEqual(NO_BLOCKS.status(1, 2), { blockedByMe: false, blockedMe: false });
  });
});
