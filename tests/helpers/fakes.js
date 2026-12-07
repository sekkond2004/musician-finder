/**
 * In-memory fakes with the same methods as the real repositories. Unit tests
 * hand these to services so business rules can be tested without a database
 * — this is what the Repository pattern buys us.
 */
class FakeClock {
  constructor(start = Date.UTC(2026, 10, 15, 12, 0, 0)) {
    this.time = start;
  }
  now() {
    return this.time;
  }
  advance(ms) {
    this.time += ms;
  }
}

/** Fast, deterministic stand-in for scrypt: "hashed:<password>". */
const fakeHasher = {
  async hashPassword(password) {
    return `hashed:${password}`;
  },
  async verifyPassword(password, stored) {
    return stored === `hashed:${password}`;
  },
};

class FakeUserRepository {
  constructor() {
    this.rows = [];
  }
  create(email, passwordHash) {
    const user = { id: this.rows.length + 1, email, passwordHash, createdAt: '2026-11-15' };
    this.rows.push(user);
    return { id: user.id, email };
  }
  findByEmail(email) {
    return this.rows.find((u) => u.email === email) || null;
  }
  findById(id) {
    const u = this.rows.find((r) => r.id === id);
    return u ? { id: u.id, email: u.email, createdAt: u.createdAt } : null;
  }
}

class FakeSessionRepository {
  constructor() {
    this.rows = new Map();
  }
  create(tokenHash, userId, expiresAt, now) {
    this.rows.set(tokenHash, { userId, expiresAt, createdAt: now });
  }
  findValid(tokenHash, now) {
    const s = this.rows.get(tokenHash);
    return s && s.expiresAt > now ? { userId: s.userId, expiresAt: s.expiresAt } : null;
  }
  delete(tokenHash) {
    this.rows.delete(tokenHash);
  }
  deleteExpired(now) {
    let n = 0;
    for (const [k, v] of this.rows) {
      if (v.expiresAt <= now) {
        this.rows.delete(k);
        n += 1;
      }
    }
    return n;
  }
}

class FakeLoginAttemptRepository {
  constructor() {
    this.rows = [];
  }
  recordFailure(email, at) {
    this.rows.push({ email, at });
  }
  failuresSince(email, since) {
    return this.rows
      .filter((r) => r.email === email && r.at > since)
      .map((r) => r.at)
      .sort((a, b) => b - a);
  }
  clear(email) {
    this.rows = this.rows.filter((r) => r.email !== email);
  }
}

const INSTRUMENTS = [
  { id: 1, name: 'Drums' },
  { id: 2, name: 'Bass' },
  { id: 3, name: 'Vocals' },
];
const GENRES = [
  { id: 1, name: 'Blues' },
  { id: 2, name: 'Rock' },
  { id: 3, name: 'Jazz' },
];

class FakeLookupRepository {
  constructor(zips = {}) {
    this.zips = new Map(Object.entries(zips));
  }
  listInstruments() {
    return INSTRUMENTS;
  }
  listGenres() {
    return GENRES;
  }
  findZip(zip) {
    return this.zips.get(zip) || null;
  }
  saveZip(z) {
    this.zips.set(z.zip, z);
  }
}

class FakeProfileRepository {
  constructor() {
    this.rows = new Map();
  }
  findByUserId(userId) {
    const p = this.rows.get(userId);
    if (!p) return null;
    return {
      ...p,
      instruments: p.instruments.map((i) => ({
        id: i.id,
        name: INSTRUMENTS.find((x) => x.id === i.id).name,
        skillLevel: i.skillLevel,
      })),
      genres: p.genreIds.map((id) => GENRES.find((g) => g.id === id)),
    };
  }
  save(profile) {
    this.rows.set(profile.userId, { ...profile });
    return this.findByUserId(profile.userId);
  }
  count() {
    return this.rows.size;
  }
  findCandidates({ box, excludeUserId, excludeUserIds = [], instrumentId, genreId, skillLevel }) {
    return [...this.rows.values()]
      .filter(
        (p) =>
          p.userId !== excludeUserId &&
          !excludeUserIds.includes(p.userId) &&
          p.latitude >= box.minLat &&
          p.latitude <= box.maxLat &&
          p.longitude >= box.minLon &&
          p.longitude <= box.maxLon &&
          (!instrumentId && !skillLevel
            ? true
            : p.instruments.some(
                (i) => (!instrumentId || i.id === instrumentId) && (!skillLevel || i.skillLevel === skillLevel),
              )) &&
          (!genreId || p.genreIds.includes(genreId)),
      )
      .map((p) => ({
        userId: p.userId,
        displayName: p.displayName,
        latitude: p.latitude,
        longitude: p.longitude,
        availability: p.availability,
      }));
  }
  findTagsForProfiles(ids) {
    return new Map(
      ids.map((id) => {
        const p = this.findByUserId(id);
        return [id, { instruments: p.instruments, genres: p.genres }];
      }),
    );
  }
}

class FakeListingRepository {
  constructor(profiles) {
    this.profiles = profiles; // to look up owner names like the SQL join does
    this.rows = new Map();
    this.nextId = 1;
  }
  hydrate(row) {
    const owner = this.profiles ? this.profiles.findByUserId(row.ownerId) : null;
    return {
      ...row,
      ownerName: owner ? owner.displayName : 'Former member',
      instrument: { id: row.instrumentId, name: INSTRUMENTS.find((i) => i.id === row.instrumentId).name },
      genres: row.genreIds.map((id) => GENRES.find((g) => g.id === id)),
    };
  }
  create({ ownerId, title, instrumentId, description, zip, latitude, longitude, genreIds, now }) {
    const id = this.nextId++;
    this.rows.set(id, {
      id, ownerId, title, instrumentId, description, zip, latitude, longitude, genreIds,
      status: 'open', createdAt: now, updatedAt: now, closedAt: null,
    });
    return id;
  }
  update(id, fields) {
    const row = this.rows.get(id);
    Object.assign(row, { ...fields, updatedAt: fields.now });
    delete row.now;
  }
  setStatus(id, status, now) {
    Object.assign(this.rows.get(id), { status, closedAt: status === 'closed' ? now : null, updatedAt: now });
  }
  findById(id) {
    const row = this.rows.get(id);
    return row ? this.hydrate(row) : null;
  }
  findByOwner(ownerId) {
    return [...this.rows.values()]
      .filter((r) => r.ownerId === ownerId)
      .sort((a, b) => (a.status === 'closed') - (b.status === 'closed') || b.createdAt - a.createdAt)
      .map((r) => this.hydrate(r));
  }
  findOpenCandidates({ box, instrumentId, genreId, excludeOwnerIds = [] }) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.status === 'open' &&
          r.latitude >= box.minLat && r.latitude <= box.maxLat &&
          r.longitude >= box.minLon && r.longitude <= box.maxLon &&
          (!instrumentId || r.instrumentId === instrumentId) &&
          (!genreId || r.genreIds.includes(genreId)) &&
          !excludeOwnerIds.includes(r.ownerId),
      )
      .map((r) => this.hydrate(r));
  }
}

class FakeMessageRepository {
  constructor(listings) {
    this.listings = listings;
    this.conversations = [];
    this.messages = [];
  }
  pair(a, b) {
    return a < b ? [a, b] : [b, a];
  }
  findConversationBetween(a, b) {
    const [lo, hi] = this.pair(a, b);
    const c = this.conversations.find((x) => x.userIds[0] === lo && x.userIds[1] === hi);
    return c ? c.id : null;
  }
  findConversation(id) {
    return this.conversations.find((c) => c.id === id) || null;
  }
  addMessage({ senderId, recipientId, body, listingId = null, now }) {
    let conversationId = this.findConversationBetween(senderId, recipientId);
    if (!conversationId) {
      conversationId = this.conversations.length + 1;
      this.conversations.push({ id: conversationId, userIds: this.pair(senderId, recipientId), createdAt: now, lastMessageAt: now });
    } else {
      this.findConversation(conversationId).lastMessageAt = now;
    }
    const messageId = this.messages.length + 1;
    this.messages.push({ id: messageId, conversationId, senderId, body, listingId, createdAt: now, readAt: null });
    return { conversationId, messageId };
  }
  sentSince(senderId, since) {
    return this.messages.filter((m) => m.senderId === senderId && m.createdAt > since).map((m) => m.createdAt).sort((a, b) => a - b);
  }
  listMessages(conversationId) {
    return this.messages
      .filter((m) => m.conversationId === conversationId)
      .map((m) => {
        const l = m.listingId && this.listings ? this.listings.findById(m.listingId) : null;
        return { ...m, listing: m.listingId ? { id: m.listingId, title: l ? l.title : null } : null };
      });
  }
  markRead(conversationId, readerId, now) {
    let n = 0;
    this.messages.forEach((m) => {
      if (m.conversationId === conversationId && m.senderId !== readerId && m.readAt === null) {
        m.readAt = now;
        n += 1;
      }
    });
    return n;
  }
  unreadCount(userId) {
    return this.messages.filter((m) => {
      const c = this.findConversation(m.conversationId);
      return c.userIds.includes(userId) && m.senderId !== userId && m.readAt === null;
    }).length;
  }
  listConversations(userId) {
    return this.conversations
      .filter((c) => c.userIds.includes(userId))
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt || b.id - a.id)
      .map((c) => {
        const msgs = this.messages.filter((m) => m.conversationId === c.id);
        const last = msgs[msgs.length - 1];
        const otherId = c.userIds.find((u) => u !== userId);
        return {
          id: c.id,
          lastMessageAt: c.lastMessageAt,
          otherUser: { id: otherId, displayName: `User ${otherId}` },
          lastMessage: { body: last.body, senderId: last.senderId, createdAt: last.createdAt },
          unreadCount: msgs.filter((m) => m.senderId !== userId && m.readAt === null).length,
        };
      });
  }
}

class FakeSafetyRepository {
  constructor() {
    this.blocks = [];
    this.reports = [];
  }
  block(blockerId, blockedId, now) {
    if (!this.isBlocked(blockerId, blockedId)) this.blocks.push({ blockerId, blockedId, createdAt: now });
  }
  unblock(blockerId, blockedId) {
    const before = this.blocks.length;
    this.blocks = this.blocks.filter((b) => !(b.blockerId === blockerId && b.blockedId === blockedId));
    return this.blocks.length < before;
  }
  isBlocked(blockerId, blockedId) {
    return this.blocks.some((b) => b.blockerId === blockerId && b.blockedId === blockedId);
  }
  listBlockedBy(userId) {
    return this.blocks
      .filter((b) => b.blockerId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((b) => ({ id: b.blockedId, displayName: `User ${b.blockedId}`, blockedAt: b.createdAt }));
  }
  hiddenUserIds(userId) {
    const ids = new Set();
    this.blocks.forEach((b) => {
      if (b.blockerId === userId) ids.add(b.blockedId);
      if (b.blockedId === userId) ids.add(b.blockerId);
    });
    return [...ids];
  }
  createReport(report) {
    this.reports.push({ id: this.reports.length + 1, ...report, createdAt: report.now });
    return this.reports.length;
  }
  countReportsSince(reporterId, since) {
    return this.reports.filter((r) => r.reporterId === reporterId && r.createdAt > since).length;
  }
}

/** A Response-like object for faking fetch(). */
function fakeResponse(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

module.exports = {
  FakeClock,
  fakeHasher,
  FakeUserRepository,
  FakeSessionRepository,
  FakeLoginAttemptRepository,
  FakeLookupRepository,
  FakeProfileRepository,
  FakeListingRepository,
  FakeMessageRepository,
  FakeSafetyRepository,
  fakeResponse,
  INSTRUMENTS,
  GENRES,
};
