const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { ListingService, PAGE_SIZE, preview } = require('../../src/services/listingService');
const { GeocodingService } = require('../../src/services/geocodingService');
const {
  FakeClock,
  FakeProfileRepository,
  FakeListingRepository,
  FakeLookupRepository,
} = require('../helpers/fakes');

const ZIPS = {
  60614: { zip: '60614', latitude: 41.9227, longitude: -87.6533 }, // Lincoln Park (viewer)
  60613: { zip: '60613', latitude: 41.9543, longitude: -87.6575 }, // Lakeview, ~2 mi
  60201: { zip: '60201', latitude: 42.0546, longitude: -87.6942 }, // Evanston, ~9 mi
  60540: { zip: '60540', latitude: 41.7662, longitude: -88.1411 }, // Naperville, ~27 mi
};
const DAY = 24 * 60 * 60 * 1000;

const validInput = (overrides = {}) => ({
  title: 'Blues trio needs a drummer',
  instrumentId: 1,
  genreIds: [1, 2],
  zip: '60613',
  description: 'We rehearse Tuesdays and gig twice a month.',
  ...overrides,
});

function addProfile(profiles, userId, name, zip = '60614') {
  const z = ZIPS[zip];
  profiles.save({
    userId,
    displayName: name,
    bio: '',
    zip,
    latitude: z.latitude,
    longitude: z.longitude,
    availability: [],
    links: [],
    instruments: [{ id: 1, skillLevel: 'advanced' }],
    genreIds: [1],
  });
}

describe('ListingService (US-6, US-7)', () => {
  let profiles;
  let listings;
  let clock;
  let service;

  beforeEach(() => {
    profiles = new FakeProfileRepository();
    listings = new FakeListingRepository(profiles);
    clock = new FakeClock();
    const lookups = new FakeLookupRepository(ZIPS);
    const geocoder = new GeocodingService({ lookups, enabled: false });
    service = new ListingService({ listings, profiles, lookups, geocoder, clock });
    addProfile(profiles, 1, 'Viewer Val');
    addProfile(profiles, 2, 'Band Leader Bo', '60613');
    addProfile(profiles, 3, 'Evanston Eve', '60201');
  });

  describe('posting (US-6)', () => {
    it('creates a listing with its posted date, genres and distance', async () => {
      const listing = await service.create(2, validInput());
      assert.equal(listing.title, 'Blues trio needs a drummer');
      assert.equal(listing.status, 'open');
      assert.equal(listing.postedAt, new Date(clock.now()).toISOString());
      assert.deepEqual(listing.genres.map((g) => g.name), ['Blues', 'Rock']);
      assert.equal(listing.instrument.name, 'Drums');
      assert.equal(listing.owner.displayName, 'Band Leader Bo');
      assert.equal(listing.isOwner, true);
      assert.equal(listing.zip, '60613', 'the owner sees the ZIP so the edit form can show it');
      assert.equal(listing.distanceMiles, 0);
    });

    it('requires an instrument, at least one genre, a ZIP and a description', async () => {
      await assert.rejects(
        service.create(2, { title: 'x', instrumentId: null, genreIds: [], zip: '', description: '   ' }),
        (err) => {
          assert.equal(err.code, 'VALIDATION_ERROR');
          assert.ok(err.details.instrumentId);
          assert.ok(err.details.genreIds);
          assert.ok(err.details.zip);
          assert.ok(err.details.description);
          return true;
        },
      );
      assert.equal(listings.rows.size, 0, 'nothing is saved when validation fails');
    });

    it('limits the description to 1,000 characters and the title to 80', async () => {
      await assert.rejects(service.create(2, validInput({ description: 'a'.repeat(1001) })), /fix/);
      await assert.rejects(service.create(2, validInput({ title: 't'.repeat(81) })), (err) => !!err.details.title);
      const ok = await service.create(2, validInput({ description: 'a'.repeat(1000) }));
      assert.equal(ok.description.length, 1000);
    });

    it('rejects unknown instruments, unknown genres, too many genres and bad ZIPs', async () => {
      await assert.rejects(service.create(2, validInput({ instrumentId: 99 })), (e) => !!e.details.instrumentId);
      await assert.rejects(service.create(2, validInput({ genreIds: [42] })), (e) => !!e.details.genreIds);
      await assert.rejects(service.create(2, validInput({ genreIds: [1, 2, 3, 1, 2, 3] })), (e) => !!e.details.genreIds);
      await assert.rejects(service.create(2, validInput({ genreIds: 'rock' })), (e) => !!e.details.genreIds);
      await assert.rejects(service.create(2, validInput({ zip: '123' })), (e) => !!e.details.zip);
      await assert.rejects(service.create(2, validInput({ zip: '99999' })), (e) => !!e.details.zip, 'unknown ZIP');
    });

    it('de-duplicates genres and trims text', async () => {
      const listing = await service.create(2, validInput({ genreIds: [2, 2, 1], title: '  Padded  ' }));
      assert.equal(listing.title, 'Padded');
      assert.equal(listing.genres.length, 2);
    });

    it('requires the poster to have a profile', async () => {
      await assert.rejects(service.create(77, validInput()), (err) => err.code === 'PROFILE_REQUIRED');
    });
  });

  describe('editing, closing and reopening (US-6)', () => {
    it('lets the owner edit a listing', async () => {
      const { id } = await service.create(2, validInput());
      clock.advance(DAY);
      const edited = await service.update(2, id, validInput({ title: 'Now a quartet', zip: '60201' }));
      assert.equal(edited.title, 'Now a quartet');
      assert.equal(edited.zip, '60201');
      assert.notEqual(edited.updatedAt, edited.postedAt);
    });

    it('stops anyone else editing or closing it (403) and reports missing listings (404)', async () => {
      const { id } = await service.create(2, validInput());
      await assert.rejects(service.update(1, id, validInput()), (err) => err.status === 403);
      assert.throws(() => service.close(1, id), (err) => err.status === 403);
      assert.throws(() => service.close(2, 999), (err) => err.status === 404);
      assert.throws(() => service.close(2, 'abc'), (err) => err.status === 404);
    });

    it('closing removes a listing from search and records when; reopening restores it', async () => {
      const { id } = await service.create(2, validInput());
      assert.equal(service.search(1, {}).total, 1);

      clock.advance(DAY);
      const closed = service.close(2, id);
      assert.equal(closed.status, 'closed');
      assert.equal(closed.closedAt, new Date(clock.now()).toISOString());
      assert.equal(service.search(1, {}).total, 0, 'closed listings disappear from search');

      // A closed listing is still reachable by its link and says it's closed.
      assert.equal(service.getListing(1, id).status, 'closed');

      const reopened = service.reopen(2, id);
      assert.equal(reopened.status, 'open');
      assert.equal(reopened.closedAt, null);
      assert.equal(service.search(1, {}).total, 1);
    });

    it('closing an already-closed listing is harmless', async () => {
      const { id } = await service.create(2, validInput());
      service.close(2, id);
      assert.equal(service.close(2, id).status, 'closed');
    });

    it('lists my listings with open ones first, newest first', async () => {
      const a = await service.create(2, validInput({ title: 'Older open' }));
      clock.advance(DAY);
      const b = await service.create(2, validInput({ title: 'Newer open' }));
      clock.advance(DAY);
      const c = await service.create(2, validInput({ title: 'Closed one' }));
      service.close(2, c.id);
      await service.create(3, validInput({ title: 'Someone else' }));
      assert.deepEqual(service.listMine(2).map((l) => l.id), [b.id, a.id, c.id]);
    });
  });

  describe('browsing (US-7)', () => {
    beforeEach(async () => {
      await service.create(2, validInput({ title: 'Lakeview drums', zip: '60613' })); // ~2 mi, drums, blues+rock
      clock.advance(DAY);
      await service.create(3, validInput({ title: 'Evanston bass', zip: '60201', instrumentId: 2, genreIds: [3] })); // ~9 mi
      clock.advance(DAY);
      await service.create(3, validInput({ title: 'Naperville drums', zip: '60540' })); // ~27 mi
    });

    it('returns only listings within the distance, nearest first', () => {
      const res = service.search(1, { distance: '10' });
      assert.deepEqual(res.results.map((r) => r.title), ['Lakeview drums', 'Evanston bass']);
      assert.deepEqual(res.results.map((r) => r.distanceMiles), [2, 9]);
      assert.equal(service.search(1, { distance: '50' }).total, 3);
    });

    it('filters by instrument and genre, and every result matches all filters', () => {
      const drums = service.search(1, { instrument: '1', distance: '50' });
      assert.deepEqual(drums.results.map((r) => r.title), ['Lakeview drums', 'Naperville drums']);
      assert.ok(drums.results.every((r) => r.instrument.id === 1));
      const jazz = service.search(1, { genre: '3', distance: '50' });
      assert.deepEqual(jazz.results.map((r) => r.title), ['Evanston bass']);
      assert.equal(service.search(1, { instrument: '2', genre: '1', distance: '50' }).total, 0);
    });

    it("links each result to the listing and to the poster's profile", () => {
      const [first] = service.search(1, {}).results;
      assert.ok(Number.isInteger(first.id));
      assert.deepEqual(first.owner, { id: 2, displayName: 'Band Leader Bo' });
      assert.equal(first.zip, undefined, 'results never include the ZIP code');
    });

    it('sorts listings at the same distance newest first', async () => {
      clock.advance(DAY);
      await service.create(3, validInput({ title: 'Newest Lakeview', zip: '60613' }));
      const titles = service.search(1, { distance: '5' }).results.map((r) => r.title);
      assert.deepEqual(titles, ['Newest Lakeview', 'Lakeview drums']);
    });

    it('suggests a wider distance when nothing matches', () => {
      const res = service.search(1, { instrument: '3', distance: '5' });
      assert.equal(res.total, 0);
      assert.equal(res.widerDistance, 10);
      assert.match(res.suggestion, /within 10 miles/);
      const widest = service.search(1, { instrument: '3', distance: '50' });
      assert.equal(widest.widerDistance, null);
      assert.match(widest.suggestion, /removing a filter/);
    });

    it('pages results 20 at a time', async () => {
      for (let i = 0; i < PAGE_SIZE + 3; i += 1) await service.create(2, validInput({ title: `Extra ${i}` }));
      const page1 = service.search(1, { distance: '50' });
      const page2 = service.search(1, { distance: '50', page: '2' });
      assert.equal(page1.results.length, PAGE_SIZE);
      assert.equal(page2.results.length, 6);
      assert.equal(page1.totalPages, 2);
    });

    it('rejects invalid filters and requires the viewer to have a profile', () => {
      assert.throws(() => service.search(1, { distance: '7' }), (e) => !!e.details.distance);
      assert.throws(() => service.search(1, { instrument: 'x', genre: '-1', page: '0' }), (e) => {
        assert.ok(e.details.instrument && e.details.genre && e.details.page);
        return true;
      });
      assert.throws(() => service.search(77, {}), (e) => e.code === 'PROFILE_REQUIRED');
    });

    it('shortens long descriptions in results but not on the listing page', async () => {
      const long = 'word '.repeat(100).trim();
      const { id } = await service.create(2, validInput({ title: 'Long one', description: long }));
      const result = service.search(1, {}).results.find((r) => r.id === id);
      assert.ok(result.description.length <= 161);
      assert.ok(result.description.endsWith('…'));
      assert.equal(service.getListing(1, id).description, long);
    });
  });

  it('preview() keeps short text and never cuts mid-word when it can avoid it', () => {
    assert.equal(preview('short'), 'short');
    assert.equal(preview('aaaa bbbb cccc', 10), 'aaaa bbbb…');
    assert.equal(preview('x'.repeat(20), 10), `${'x'.repeat(10)}…`);
  });
});
