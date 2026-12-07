/**
 * Business rules for blocking and reporting (US-10).
 *
 *   - A blocked user can't message me, and neither of us appears in the
 *     other's search (musicians or listings). Blocks are one-sided to create
 *     but two-sided in effect.
 *   - A report needs a reason picked from a list and is saved with a
 *     timestamp. Reporting can also block in the same step.
 *   - I can unblock a user from my settings page.
 *
 * Other services (search, profiles, listings, messaging) receive this service
 * through their constructors and ask it two questions: "who should this
 * viewer not see?" (hiddenUserIds) and "is there a block between these two?"
 * (isEitherBlocked). That keeps the blocking rules in one place.
 */
const { ValidationError, NotFoundError, RateLimitError } = require('../lib/errors');
const { REPORT_REASONS, toId } = require('../lib/validation');

const REASON_KEYS = REPORT_REASONS.map((r) => r.key);
const DETAILS_MAX = 1000;
const REPORTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

class SafetyService {
  /**
   * @param {object} deps
   * @param {import('../repositories/safetyRepository').SafetyRepository} deps.safety
   * @param {import('../repositories/profileRepository').ProfileRepository} deps.profiles
   * @param {{now:() => number}} deps.clock
   */
  constructor({ safety, profiles, clock }) {
    this.safety = safety;
    this.profiles = profiles;
    this.clock = clock;
  }

  /** Validate a target user id: a real musician who isn't me. */
  requireTarget(userId, targetId, verb) {
    const id = toId(targetId);
    if (!id) throw new ValidationError({ userId: 'Choose a musician.' });
    if (id === userId) throw new ValidationError({ userId: `You can't ${verb} yourself.` });
    if (!this.profiles.findByUserId(id)) throw new NotFoundError('That musician could not be found.');
    return id;
  }

  block(userId, targetId) {
    const id = this.requireTarget(userId, targetId, 'block');
    this.safety.block(userId, id, this.clock.now());
    return { blocked: true, userId: id };
  }

  /** US-10: unblock from the settings page. Unblocking someone not blocked is harmless. */
  unblock(userId, targetId) {
    const id = toId(targetId);
    if (!id) throw new ValidationError({ userId: 'Choose a musician.' });
    return { unblocked: this.safety.unblock(userId, id), userId: id };
  }

  listBlocked(userId) {
    return this.safety.listBlockedBy(userId).map((b) => ({ ...b, blockedAt: iso(b.blockedAt) }));
  }

  /** US-10: a report needs a reason from the list; details are required for "Something else". */
  report(userId, targetId, { reason, details, block } = {}) {
    const id = this.requireTarget(userId, targetId, 'report');
    const errors = {};
    if (!REASON_KEYS.includes(reason)) errors.reason = 'Choose a reason from the list.';
    const text = typeof details === 'string' ? details.trim() : '';
    if (details !== undefined && details !== null && typeof details !== 'string') errors.details = 'Details must be text.';
    else if (text.length > DETAILS_MAX) errors.details = `Details must be ${DETAILS_MAX} characters or fewer.`;
    else if (reason === 'other' && !text) errors.details = 'Tell us what happened.';
    if (Object.keys(errors).length) throw new ValidationError(errors);

    const now = this.clock.now();
    // Stops one account flooding moderators with reports.
    if (this.safety.countReportsSince(userId, now - DAY_MS) >= REPORTS_PER_DAY) {
      throw new RateLimitError("You've sent a lot of reports today. Please try again tomorrow.", 60 * 60);
    }
    const reportId = this.safety.createReport({ reporterId: userId, reportedId: id, reason, details: text, now });
    if (block === true) this.safety.block(userId, id, now);
    return { report: { id: reportId, reason, createdAt: iso(now) }, blocked: block === true || this.safety.isBlocked(userId, id) };
  }

  /** IDs this viewer must not see: people they blocked and people who blocked them. */
  hiddenUserIds(userId) {
    return this.safety.hiddenUserIds(userId);
  }

  isEitherBlocked(a, b) {
    return this.safety.isBlocked(a, b) || this.safety.isBlocked(b, a);
  }

  /** How a pair relates, from `viewerId`'s side. */
  status(viewerId, otherId) {
    return {
      blockedByMe: this.safety.isBlocked(viewerId, otherId),
      blockedMe: this.safety.isBlocked(otherId, viewerId),
    };
  }
}

/**
 * Null object used when a service is built without blocking (e.g. in unit
 * tests that don't care about it): nobody is hidden and nothing is blocked.
 */
const NO_BLOCKS = Object.freeze({
  hiddenUserIds: () => [],
  isEitherBlocked: () => false,
  status: () => ({ blockedByMe: false, blockedMe: false }),
});

module.exports = { SafetyService, REPORTS_PER_DAY, NO_BLOCKS };
