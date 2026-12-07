/** Repository for blocks and reports (US-10). Every query is parameterized. */
class SafetyRepository {
  constructor(db) {
    this.blockStmt = db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)');
    this.unblockStmt = db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?');
    this.isBlockedStmt = db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?');
    this.listStmt = db.prepare(
      `SELECT b.blocked_id, b.created_at, p.display_name FROM blocks b
         LEFT JOIN profiles p ON p.user_id = b.blocked_id
        WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    );
    // Everyone this user blocked plus everyone who blocked this user.
    this.hiddenStmt = db.prepare(
      'SELECT blocked_id AS id FROM blocks WHERE blocker_id = ? UNION SELECT blocker_id FROM blocks WHERE blocked_id = ?',
    );
    this.insertReportStmt = db.prepare(
      'INSERT INTO reports (reporter_id, reported_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    this.reportsSinceStmt = db.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?');
  }

  block(blockerId, blockedId, now) {
    this.blockStmt.run(blockerId, blockedId, now);
  }

  unblock(blockerId, blockedId) {
    return Number(this.unblockStmt.run(blockerId, blockedId).changes) > 0;
  }

  isBlocked(blockerId, blockedId) {
    return Boolean(this.isBlockedStmt.get(blockerId, blockedId));
  }

  listBlockedBy(userId) {
    return this.listStmt.all(userId).map((r) => ({
      id: r.blocked_id,
      displayName: r.display_name || 'Former member',
      blockedAt: r.created_at,
    }));
  }

  hiddenUserIds(userId) {
    return this.hiddenStmt.all(userId, userId).map((r) => r.id);
  }

  createReport({ reporterId, reportedId, reason, details, now }) {
    return Number(this.insertReportStmt.run(reporterId, reportedId, reason, details, now).lastInsertRowid);
  }

  countReportsSince(reporterId, since) {
    return Number(this.reportsSinceStmt.get(reporterId, since).n);
  }
}

module.exports = { SafetyRepository };
