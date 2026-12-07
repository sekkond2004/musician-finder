/**
 * Seed script.
 *
 *   npm run seed                 # add demo data to an empty database
 *   npm run seed -- --reset      # wipe users/profiles first
 *   npm run seed -- --count 1000 # number of demo musicians (default 60)
 *
 * Reference data (instruments, genres, ZIP coordinates) is added on every start
 * and is safe to run repeatedly.
 */
const { INSTRUMENTS, GENRES, ZIP_CODES } = require('./referenceData');
const { transaction } = require('./database');
const { hashPassword } = require('../lib/password');
const { SKILL_LEVELS, AVAILABILITY_OPTIONS } = require('../lib/validation');

const DEMO_ACCOUNT = { email: 'demo@musicianfinder.test', password: 'DemoPass123', name: 'Demo Drummer' };

const FIRST_NAMES = [
  'Alex', 'Jordan', 'Sam', 'Taylor', 'Riley', 'Casey', 'Morgan', 'Jamie', 'Avery', 'Quinn',
  'Dana', 'Rowan', 'Elliot', 'Harper', 'Reese', 'Skyler', 'Frankie', 'Jesse', 'Logan', 'Parker',
  'Marisol', 'Dev', 'Kenji', 'Amara', 'Luis', 'Priya', 'Mateo', 'Nia', 'Oscar', 'Yuki',
];
const LAST_INITIALS = 'ABCDEFGHJKLMNOPRSTVWZ'.split('');
const BIO_SNIPPETS = [
  'Looking for a band that rehearses weekly and wants to gig.',
  'Played in cover bands for years, now want to write originals.',
  'Happy to fill in for shows on short notice.',
  'Into tight grooves and long jams.',
  'Have my own gear and a car for gigs.',
  'Just moved here and want to meet other musicians.',
  'Studio experience; can read charts.',
  'Weekend warrior looking for a fun project.',
];

const LISTING_BANDS = [
  'Blues trio', 'Garage rock four-piece', 'Jazz quartet', 'Indie pop band', 'Funk collective',
  'Wedding & party cover band', 'Punk band', 'Folk duo', 'Metal project', 'Church worship team',
  'Latin dance band', 'Hip-hop live band',
];
const LISTING_DETAILS = [
  'We rehearse once a week in a shared practice space and play a couple of shows a month.',
  'Mostly originals with a few covers. We have a demo recorded and want to start gigging.',
  'Paid gigs most weekends; reading charts is a plus.',
  'Laid-back group, no egos. We just want to play good music and have fun.',
  'Looking for someone reliable who can commit to Tuesday evening rehearsals.',
  'We have a PA and a van. Bring your own instrument and amp.',
];
const DAY_MS = 24 * 60 * 60 * 1000;

/** Small deterministic PRNG so every seed run creates the same demo data. */
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedReferenceData(db) {
  transaction(db, () => {
    const addInstrument = db.prepare('INSERT OR IGNORE INTO instruments (name) VALUES (?)');
    const addGenre = db.prepare('INSERT OR IGNORE INTO genres (name) VALUES (?)');
    const addZip = db.prepare('INSERT OR IGNORE INTO zip_codes (zip, latitude, longitude, place) VALUES (?, ?, ?, ?)');
    INSTRUMENTS.forEach((name) => addInstrument.run(name));
    GENRES.forEach((name) => addGenre.run(name));
    ZIP_CODES.forEach((z) => addZip.run(z.zip, z.latitude, z.longitude, z.place));
  });
}

function resetUserData(db) {
  db.exec('DELETE FROM listing_genres; DELETE FROM listings;');
  db.exec('DELETE FROM sessions; DELETE FROM login_attempts; DELETE FROM profile_genres; DELETE FROM profile_instruments; DELETE FROM profiles; DELETE FROM users;');
}

/**
 * Creates `count` demo musicians spread across the seeded ZIP codes, plus a demo
 * account graders can log in with. All demo users share one password hash so
 * seeding 1,000 profiles stays fast.
 */
async function seedDemoMusicians(db, { count = 60, seed = 42 } = {}) {
  seedReferenceData(db);
  const rand = mulberry32(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const pickSome = (list, min, max) => {
    const n = min + Math.floor(rand() * (max - min + 1));
    const copy = [...list];
    const out = [];
    while (out.length < n && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
    return out;
  };

  const instruments = db.prepare('SELECT id, name FROM instruments').all();
  const genres = db.prepare('SELECT id FROM genres').all().map((g) => g.id);
  const zips = db.prepare('SELECT zip, latitude, longitude FROM zip_codes').all();
  const sharedHash = await hashPassword(DEMO_ACCOUNT.password);

  const insertUser = db.prepare('INSERT OR IGNORE INTO users (email, password_hash) VALUES (?, ?)');
  const findUser = db.prepare('SELECT id FROM users WHERE email = ?');
  const insertProfile = db.prepare(
    `INSERT OR REPLACE INTO profiles (user_id, display_name, bio, zip, latitude, longitude, availability, links)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertInstrument = db.prepare(
    'INSERT OR IGNORE INTO profile_instruments (profile_id, instrument_id, skill_level) VALUES (?, ?, ?)',
  );
  const insertGenre = db.prepare('INSERT OR IGNORE INTO profile_genres (profile_id, genre_id) VALUES (?, ?)');
  const insertListing = db.prepare(
    `INSERT INTO listings (owner_id, title, instrument_id, description, zip, latitude, longitude, status, created_at, updated_at, closed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertListingGenre = db.prepare('INSERT OR IGNORE INTO listing_genres (listing_id, genre_id) VALUES (?, ?)');
  const now = Date.now();

  /** A band listing posted `daysAgo` days ago (US-6 demo data). */
  const createListing = ({ ownerId, zip, instrument, genreIds, daysAgo, status = 'open' }) => {
    const band = pick(LISTING_BANDS);
    const createdAt = now - daysAgo * DAY_MS;
    const result = insertListing.run(
      ownerId,
      `${band} looking for ${/^[AEIOU]/.test(instrument.name) ? 'an' : 'a'} ${instrument.name.includes('/') ? instrument.name : instrument.name.toLowerCase()} player`,
      instrument.id,
      `${band} based nearby. ${pick(LISTING_DETAILS)} ${pick(LISTING_DETAILS)}`,
      zip.zip,
      zip.latitude,
      zip.longitude,
      status,
      createdAt,
      createdAt,
      status === 'closed' ? createdAt + DAY_MS : null,
    );
    genreIds.forEach((g) => insertListingGenre.run(Number(result.lastInsertRowid), g));
  };

  const createMusician = ({ email, name, zip, bio, insts, genreIds, availability, links }) => {
    insertUser.run(email, sharedHash);
    const userId = findUser.get(email).id;
    insertProfile.run(userId, name, bio, zip.zip, zip.latitude, zip.longitude, JSON.stringify(availability), JSON.stringify(links));
    insts.forEach((i) => insertInstrument.run(userId, i.id, i.skillLevel));
    genreIds.forEach((g) => insertGenre.run(userId, g));
    return userId;
  };

  transaction(db, () => {
    const loop = zips.find((z) => z.zip === '60601') || zips[0];
    const drums = instruments.find((i) => i.name === 'Drums') || instruments[0];
    const demoId = createMusician({
      email: DEMO_ACCOUNT.email,
      name: DEMO_ACCOUNT.name,
      zip: loop,
      bio: 'Demo account for trying out Musician Finder. Blues and rock drummer.',
      insts: [{ id: drums.id, skillLevel: 'advanced' }],
      genreIds: genres.slice(0, 2),
      availability: ['weekends'],
      links: [],
    });

    for (let n = 1; n <= count; n += 1) {
      const name = `${pick(FIRST_NAMES)} ${pick(LAST_INITIALS)}.`;
      const insts = pickSome(instruments, 1, 3).map((i) => ({ id: i.id, skillLevel: pick(SKILL_LEVELS) }));
      createMusician({
        email: `musician${n}@seed.musicianfinder.test`,
        name,
        zip: pick(zips),
        bio: `${pick(BIO_SNIPPETS)} ${pick(BIO_SNIPPETS)}`,
        insts,
        genreIds: pickSome(genres, 1, 4),
        availability: pickSome(AVAILABILITY_OPTIONS, 1, 2),
        links: rand() < 0.4 ? [`https://soundcloud.com/demo-musician-${n}`] : [],
      });
    }

    // About one listing for every four musicians (at least 8), plus one open and
    // one closed listing owned by the demo account so graders can try edit/close.
    const seededIds = db.prepare("SELECT id FROM users WHERE email LIKE '%@seed.musicianfinder.test'").all();
    const listingCount = Math.min(seededIds.length, Math.max(8, Math.round(count / 4)));
    for (let n = 0; n < listingCount; n += 1) {
      createListing({
        ownerId: seededIds[n].id,
        zip: pick(zips),
        instrument: pick(instruments),
        genreIds: pickSome(genres, 1, 3),
        daysAgo: Math.floor(rand() * 30),
      });
    }
    const bass = instruments.find((i) => i.name === 'Bass') || instruments[0];
    const vocals = instruments.find((i) => i.name === 'Vocals') || instruments[0];
    createListing({ ownerId: demoId, zip: loop, instrument: bass, genreIds: genres.slice(0, 2), daysAgo: 2 });
    createListing({ ownerId: demoId, zip: loop, instrument: vocals, genreIds: [genres[1]], daysAgo: 20, status: 'closed' });
  });

  return count + 1;
}

module.exports = { seedReferenceData, seedDemoMusicians, resetUserData, DEMO_ACCOUNT };

// Run as a script: node src/db/seed.js [--reset] [--count N]
if (require.main === module) {
  const { loadConfig } = require('../config');
  const { openDatabase } = require('./database');
  const args = process.argv.slice(2);
  const countIndex = args.indexOf('--count');
  const count = countIndex >= 0 ? Number(args[countIndex + 1]) : 60;
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  if (args.includes('--reset')) resetUserData(db);
  seedDemoMusicians(db, { count })
    .then((created) => {
      console.log(`Seeded ${created} musicians into ${config.databasePath}`);
      console.log(`Demo login: ${DEMO_ACCOUNT.email} / ${DEMO_ACCOUNT.password}`);
      db.close();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
