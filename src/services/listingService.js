/**
 * Business rules for band "looking for" listings.
 *
 *   US-6  Post a listing: instrument, 1+ genres, ZIP and a description of up to
 *         1,000 characters. The owner can edit, close and reopen it; closed
 *         listings drop out of search. Each listing shows when it was posted.
 *   US-7  Browse open listings near me: filter by instrument, genre and
 *         distance; open listings only, nearest first; each result links to the
 *         listing and to the poster's profile.
 *
 * Like the other services, every dependency is injected so the rules are unit
 * tested with in-memory fakes and a fake clock.
 */
const { ValidationError, NotFoundError, ForbiddenError, AppError } = require('../lib/errors');
const { DISTANCE_OPTIONS, isNonEmptyString, toId } = require('../lib/validation');
const { haversineMiles, boundingBox, roundMiles } = require('../lib/geo');
const { NO_BLOCKS } = require('./safetyService');

const LIMITS = { title: 80, description: 1000, genres: 5, preview: 160 };
const PAGE_SIZE = 20;
const DEFAULT_DISTANCE = 25;

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

/** Shorten a description for result cards without cutting a word in half. */
function preview(text, max = LIMITS.preview) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

class ListingService {
  /**
   * @param {object} deps
   * @param {import('../repositories/listingRepository').ListingRepository} deps.listings
   * @param {import('../repositories/profileRepository').ProfileRepository} deps.profiles
   * @param {import('../repositories/lookupRepository').LookupRepository} deps.lookups
   * @param {import('./geocodingService').GeocodingService} deps.geocoder
   * @param {{now:() => number}} deps.clock
   * @param {import('./safetyService').SafetyService} [deps.safety]
   */
  constructor({ listings, profiles, lookups, geocoder, clock, safety = NO_BLOCKS }) {
    this.safety = safety;
    this.listings = listings;
    this.profiles = profiles;
    this.lookups = lookups;
    this.geocoder = geocoder;
    this.clock = clock;
  }

  /** Validate a create/edit form; returns cleaned values (ZIP not yet geocoded). */
  validate(input = {}) {
    const errors = {};
    const instrumentIds = new Set(this.lookups.listInstruments().map((i) => i.id));
    const genreIds = new Set(this.lookups.listGenres().map((g) => g.id));

    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title) errors.title = 'Give your listing a short title.';
    else if (title.length > LIMITS.title) errors.title = `Title must be ${LIMITS.title} characters or fewer.`;

    const instrumentId = toId(input.instrumentId);
    if (!instrumentId || !instrumentIds.has(instrumentId)) errors.instrumentId = 'Choose the instrument you need.';

    const genres = [];
    if (!Array.isArray(input.genreIds) || input.genreIds.length === 0) {
      errors.genreIds = 'Choose at least one genre.';
    } else if (input.genreIds.length > LIMITS.genres) {
      errors.genreIds = `Choose up to ${LIMITS.genres} genres.`;
    } else {
      for (const raw of input.genreIds) {
        const id = toId(raw);
        if (!id || !genreIds.has(id)) {
          errors.genreIds = 'Choose genres from the list.';
          break;
        }
        if (!genres.includes(id)) genres.push(id);
      }
    }

    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!description) errors.description = 'Describe the band and who you are looking for.';
    else if (description.length > LIMITS.description) {
      errors.description = `Description must be ${LIMITS.description} characters or fewer.`;
    }

    if (!isNonEmptyString(input.zip)) errors.zip = 'ZIP code is required.';
    else if (!/^\d{5}$/.test(input.zip.trim())) errors.zip = 'Enter a 5-digit US ZIP code.';

    if (Object.keys(errors).length) throw new ValidationError(errors);
    return { title, instrumentId, genreIds: genres, description, zip: input.zip.trim() };
  }

  /** The owner must have a profile, because every listing links to the poster's profile (US-7). */
  requireProfile(userId) {
    const profile = this.profiles.findByUserId(userId);
    if (!profile) {
      throw new AppError(409, 'PROFILE_REQUIRED', 'Create your profile first so musicians can see who posted the listing.');
    }
    return profile;
  }

  /** Load a listing the user owns, or throw 404 / 403. */
  requireOwned(userId, listingId) {
    const id = toId(listingId);
    const listing = id ? this.listings.findById(id) : null;
    if (!listing) throw new NotFoundError('That listing could not be found.');
    if (listing.ownerId !== userId) throw new ForbiddenError('Only the musician who posted this listing can change it.');
    return listing;
  }

  /** US-6: post a new listing. */
  async create(userId, input) {
    this.requireProfile(userId);
    const clean = this.validate(input);
    const location = await this.geocoder.resolve(clean.zip);
    const id = this.listings.create({
      ownerId: userId,
      ...clean,
      latitude: location.latitude,
      longitude: location.longitude,
      now: this.clock.now(),
    });
    return this.getListing(userId, id);
  }

  /** US-6: the owner edits a listing (open or closed). */
  async update(userId, listingId, input) {
    const listing = this.requireOwned(userId, listingId);
    const clean = this.validate(input);
    const location = await this.geocoder.resolve(clean.zip);
    this.listings.update(listing.id, {
      ...clean,
      latitude: location.latitude,
      longitude: location.longitude,
      now: this.clock.now(),
    });
    return this.getListing(userId, listing.id);
  }

  /** US-6: closing hides the listing from search; reopening brings it back. */
  setStatus(userId, listingId, status) {
    const listing = this.requireOwned(userId, listingId);
    if (listing.status !== status) this.listings.setStatus(listing.id, status, this.clock.now());
    return this.getListing(userId, listing.id);
  }

  close(userId, listingId) {
    return this.setStatus(userId, listingId, 'closed');
  }

  reopen(userId, listingId) {
    return this.setStatus(userId, listingId, 'open');
  }

  /** Shape a listing for the viewer. Only the owner sees the ZIP code (for the edit form). */
  present(listing, viewerId, viewerLocation) {
    const isOwner = listing.ownerId === viewerId;
    const distance = viewerLocation ? haversineMiles(viewerLocation, listing) : null;
    return {
      id: listing.id,
      title: listing.title,
      instrument: listing.instrument,
      genres: listing.genres,
      description: listing.description,
      status: listing.status,
      postedAt: iso(listing.createdAt),
      updatedAt: iso(listing.updatedAt),
      closedAt: iso(listing.closedAt),
      distanceMiles: distance === null ? null : roundMiles(distance),
      owner: { id: listing.ownerId, displayName: listing.ownerName },
      isOwner,
      ...(isOwner ? { zip: listing.zip } : {}),
    };
  }

  /** Full listing page. Closed listings stay reachable by link but say they're closed. */
  getListing(viewerId, listingId) {
    const id = toId(listingId);
    const listing = id ? this.listings.findById(id) : null;
    // US-10: listings from someone on either side of a block are hidden like they don't exist.
    if (!listing || (listing.ownerId !== viewerId && this.safety.isEitherBlocked(viewerId, listing.ownerId))) {
      throw new NotFoundError('That listing could not be found.');
    }
    return this.present(listing, viewerId, this.profiles.findByUserId(viewerId));
  }

  /** The signed-in user's own listings: open first, newest first. */
  listMine(userId) {
    const viewer = this.profiles.findByUserId(userId);
    return this.listings.findByOwner(userId).map((l) => this.present(l, userId, viewer));
  }

  parseFilters(query = {}) {
    const errors = {};
    const filters = { distance: DEFAULT_DISTANCE, page: 1 };
    if (query.instrument) {
      filters.instrumentId = toId(query.instrument);
      if (!filters.instrumentId) errors.instrument = 'Unknown instrument.';
    }
    if (query.genre) {
      filters.genreId = toId(query.genre);
      if (!filters.genreId) errors.genre = 'Unknown genre.';
    }
    if (query.distance) {
      const d = Number(query.distance);
      if (DISTANCE_OPTIONS.includes(d)) filters.distance = d;
      else errors.distance = `Distance must be one of ${DISTANCE_OPTIONS.join(', ')} miles.`;
    }
    if (query.page) {
      const p = Number(query.page);
      if (Number.isInteger(p) && p >= 1 && p <= 1000) filters.page = p;
      else errors.page = 'Page must be a positive whole number.';
    }
    if (Object.keys(errors).length) throw new ValidationError(errors, 'Some search filters are invalid.');
    return filters;
  }

  /** US-10: owners whose listings this viewer must not see (either side of a block). */
  hiddenOwnerIds(viewerId) {
    return this.safety.hiddenUserIds(viewerId);
  }

  /** US-7: open listings near the viewer, nearest first (ties: newest first), 20 per page. */
  search(viewerId, query) {
    const filters = this.parseFilters(query);
    const viewer = this.profiles.findByUserId(viewerId);
    if (!viewer) {
      throw new AppError(409, 'PROFILE_REQUIRED', 'Create your profile first so we know where to search from.');
    }

    const inRange = this.listings
      .findOpenCandidates({
        box: boundingBox(viewer, filters.distance),
        instrumentId: filters.instrumentId,
        genreId: filters.genreId,
        excludeOwnerIds: this.hiddenOwnerIds(viewerId),
      })
      .map((l) => ({ listing: l, distance: haversineMiles(viewer, l) }))
      .filter((c) => c.distance <= filters.distance)
      .sort((a, b) => a.distance - b.distance || b.listing.createdAt - a.listing.createdAt);

    const total = inRange.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const results = inRange.slice((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE).map(({ listing }) => {
      const item = this.present(listing, viewerId, viewer);
      item.description = preview(listing.description);
      delete item.zip;
      return item;
    });

    const widerDistance = DISTANCE_OPTIONS.find((d) => d > filters.distance) || null;
    return {
      filters,
      total,
      page: filters.page,
      pageSize: PAGE_SIZE,
      totalPages,
      results,
      suggestion:
        total === 0
          ? widerDistance
            ? `No open listings match those filters within ${filters.distance} miles. Try searching within ${widerDistance} miles.`
            : 'No open listings match those filters within 50 miles. Try removing a filter.'
          : null,
      widerDistance: total === 0 ? widerDistance : null,
    };
  }
}

module.exports = { ListingService, LIMITS, PAGE_SIZE, preview };
