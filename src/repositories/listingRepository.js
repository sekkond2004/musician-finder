/**
 * Repository for band "looking for" listings (US-6, US-7). Every query is
 * parameterized. Like ProfileRepository, search returns candidates inside a
 * bounding box and ListingService computes exact distances.
 */
const { transaction } = require('../db/database');

const LISTING_COLUMNS = `l.id, l.owner_id, l.title, l.instrument_id, i.name AS instrument_name, l.description,
  l.zip, l.latitude, l.longitude, l.status, l.created_at, l.updated_at, l.closed_at,
  p.display_name AS owner_name`;

function toListing(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name || 'Former member',
    title: row.title,
    instrument: { id: row.instrument_id, name: row.instrument_name },
    description: row.description,
    zip: row.zip,
    latitude: row.latitude,
    longitude: row.longitude,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
    genres: [],
  };
}

class ListingRepository {
  constructor(db) {
    this.db = db;
    this.insertStmt = db.prepare(
      `INSERT INTO listings (owner_id, title, instrument_id, description, zip, latitude, longitude, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    );
    this.updateStmt = db.prepare(
      `UPDATE listings SET title = ?, instrument_id = ?, description = ?, zip = ?, latitude = ?, longitude = ?, updated_at = ?
        WHERE id = ?`,
    );
    this.statusStmt = db.prepare('UPDATE listings SET status = ?, closed_at = ?, updated_at = ? WHERE id = ?');
    this.findStmt = db.prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l
         JOIN instruments i ON i.id = l.instrument_id
         LEFT JOIN profiles p ON p.user_id = l.owner_id
        WHERE l.id = ?`,
    );
    this.byOwnerStmt = db.prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l
         JOIN instruments i ON i.id = l.instrument_id
         LEFT JOIN profiles p ON p.user_id = l.owner_id
        WHERE l.owner_id = ? ORDER BY l.status = 'closed', l.created_at DESC, l.id DESC`,
    );
    this.clearGenresStmt = db.prepare('DELETE FROM listing_genres WHERE listing_id = ?');
    this.addGenreStmt = db.prepare('INSERT INTO listing_genres (listing_id, genre_id) VALUES (?, ?)');
  }

  /** @returns {number} the new listing id */
  create({ ownerId, title, instrumentId, description, zip, latitude, longitude, genreIds, now }) {
    return transaction(this.db, () => {
      const result = this.insertStmt.run(ownerId, title, instrumentId, description, zip, latitude, longitude, now, now);
      const id = Number(result.lastInsertRowid);
      genreIds.forEach((g) => this.addGenreStmt.run(id, g));
      return id;
    });
  }

  update(id, { title, instrumentId, description, zip, latitude, longitude, genreIds, now }) {
    transaction(this.db, () => {
      this.updateStmt.run(title, instrumentId, description, zip, latitude, longitude, now, id);
      this.clearGenresStmt.run(id);
      genreIds.forEach((g) => this.addGenreStmt.run(id, g));
    });
  }

  setStatus(id, status, now) {
    this.statusStmt.run(status, status === 'closed' ? now : null, now, id);
  }

  findById(id) {
    const row = this.findStmt.get(id);
    if (!row) return null;
    const listing = toListing(row);
    listing.genres = this.findGenresFor([id]).get(id);
    return listing;
  }

  findByOwner(ownerId) {
    const listings = this.byOwnerStmt.all(ownerId).map(toListing);
    const genres = this.findGenresFor(listings.map((l) => l.id));
    listings.forEach((l) => (l.genres = genres.get(l.id)));
    return listings;
  }

  /**
   * Open listings inside a lat/lng box matching every filter given.
   * @param {{box:{minLat,maxLat,minLon,maxLon}, instrumentId?:number, genreId?:number,
   *          excludeOwnerIds?:number[]}} criteria
   */
  findOpenCandidates({ box, instrumentId, genreId, excludeOwnerIds = [] }) {
    const where = ["l.status = 'open'", 'l.latitude BETWEEN ? AND ?', 'l.longitude BETWEEN ? AND ?'];
    const params = [box.minLat, box.maxLat, box.minLon, box.maxLon];
    if (instrumentId) {
      where.push('l.instrument_id = ?');
      params.push(instrumentId);
    }
    if (genreId) {
      where.push('EXISTS (SELECT 1 FROM listing_genres lg WHERE lg.listing_id = l.id AND lg.genre_id = ?)');
      params.push(genreId);
    }
    if (excludeOwnerIds.length) {
      where.push(`l.owner_id NOT IN (${excludeOwnerIds.map(() => '?').join(',')})`);
      params.push(...excludeOwnerIds);
    }
    const rows = this.db
      .prepare(
        `SELECT ${LISTING_COLUMNS} FROM listings l
           JOIN instruments i ON i.id = l.instrument_id
           LEFT JOIN profiles p ON p.user_id = l.owner_id
          WHERE ${where.join(' AND ')}`,
      )
      .all(...params)
      .map(toListing);
    const genres = this.findGenresFor(rows.map((l) => l.id));
    rows.forEach((l) => (l.genres = genres.get(l.id)));
    return rows;
  }

  /** Genres for many listings in one query (avoids N+1 on a results page). */
  findGenresFor(listingIds) {
    const map = new Map(listingIds.map((id) => [id, []]));
    if (listingIds.length === 0) return map;
    const rows = this.db
      .prepare(
        `SELECT lg.listing_id, g.id, g.name FROM listing_genres lg JOIN genres g ON g.id = lg.genre_id
          WHERE lg.listing_id IN (${listingIds.map(() => '?').join(',')}) ORDER BY g.name`,
      )
      .all(...listingIds);
    rows.forEach((r) => map.get(r.listing_id).push({ id: r.id, name: r.name }));
    return map;
  }
}

module.exports = { ListingRepository };
