-- Musician Finder schema.
-- Mirrors the database design in the project plan. Sprint 2 adds listings,
-- conversations and messages; Sprint 3 adds blocks and reports.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Session tokens are stored hashed (SHA-256) so a leaked database can't be used to hijack sessions.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Failed login attempts, used for the 5-in-15-minutes lockout (US-2).
CREATE TABLE IF NOT EXISTS login_attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT    NOT NULL COLLATE NOCASE,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email ON login_attempts(email, attempted_at);

-- Cache of ZIP code -> coordinates. Filled by the seed and by Zippopotam.us lookups.
CREATE TABLE IF NOT EXISTS zip_codes (
  zip       TEXT PRIMARY KEY,
  latitude  REAL NOT NULL,
  longitude REAL NOT NULL,
  place     TEXT
);

CREATE TABLE IF NOT EXISTS instruments (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS genres (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT    NOT NULL,
  bio          TEXT    NOT NULL DEFAULT '',
  zip          TEXT    NOT NULL,
  latitude     REAL    NOT NULL,
  longitude    REAL    NOT NULL,
  availability TEXT    NOT NULL DEFAULT '[]', -- JSON array of availability keys
  links        TEXT    NOT NULL DEFAULT '[]', -- JSON array of up to 3 recording URLs
  updated_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_profiles_location ON profiles(latitude, longitude);

CREATE TABLE IF NOT EXISTS profile_instruments (
  profile_id    INTEGER NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  instrument_id INTEGER NOT NULL REFERENCES instruments(id),
  skill_level   TEXT    NOT NULL CHECK (skill_level IN ('beginner','intermediate','advanced','professional')),
  PRIMARY KEY (profile_id, instrument_id)
);
CREATE INDEX IF NOT EXISTS idx_profile_instruments_instrument ON profile_instruments(instrument_id, skill_level);

CREATE TABLE IF NOT EXISTS profile_genres (
  profile_id INTEGER NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
  genre_id   INTEGER NOT NULL REFERENCES genres(id),
  PRIMARY KEY (profile_id, genre_id)
);
CREATE INDEX IF NOT EXISTS idx_profile_genres_genre ON profile_genres(genre_id);

-- Sprint 2: band "looking for" listings (US-6, US-7).
-- Timestamps are epoch milliseconds from the injected clock so tests control time.
CREATE TABLE IF NOT EXISTS listings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  instrument_id INTEGER NOT NULL REFERENCES instruments(id),
  description   TEXT    NOT NULL,
  zip           TEXT    NOT NULL,
  latitude      REAL    NOT NULL,
  longitude     REAL    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  closed_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_listings_open_location ON listings(status, latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_listings_owner ON listings(owner_id);

CREATE TABLE IF NOT EXISTS listing_genres (
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  genre_id   INTEGER NOT NULL REFERENCES genres(id),
  PRIMARY KEY (listing_id, genre_id)
);
CREATE INDEX IF NOT EXISTS idx_listing_genres_genre ON listing_genres(genre_id);

-- Sprint 2: messaging (US-8, US-9). One conversation per pair of users;
-- user_low < user_high so the pair is stored once whichever side starts it.
CREATE TABLE IF NOT EXISTS conversations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_low        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL,
  UNIQUE (user_low, user_high),
  CHECK (user_low < user_high)
);
CREATE INDEX IF NOT EXISTS idx_conversations_low ON conversations(user_low, last_message_at);
CREATE INDEX IF NOT EXISTS idx_conversations_high ON conversations(user_high, last_message_at);

CREATE TABLE IF NOT EXISTS messages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id      INTEGER REFERENCES listings(id) ON DELETE SET NULL, -- set when sent from a listing
  body            TEXT    NOT NULL,
  created_at      INTEGER NOT NULL,
  read_at         INTEGER                                        -- NULL = unread by the recipient
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_sender_time ON messages(sender_id, created_at); -- 30/hour limit
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(conversation_id, read_at);

-- Sprint 3: safety (US-10). A block works in both directions: neither user
-- can message the other or see the other in search.
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);

-- Reports are kept for moderators even if the reporter later unblocks.
CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL CHECK (reason IN ('spam','harassment','inappropriate','fake-profile','scam','other')),
  details     TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed')),
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_reported ON reports(reported_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id, created_at);
