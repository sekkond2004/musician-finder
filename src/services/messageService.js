/**
 * Business rules for messaging.
 *
 *   US-8  Message another musician from their profile or a listing. A message
 *         is 1–2,000 characters (empty is rejected), the recipient sees an
 *         unread count on their next page load, and a user can send at most
 *         30 messages per hour.
 *   US-9  One inbox, most recent conversation first. Opening a conversation
 *         marks its messages as read, and a reply appears at the bottom.
 *
 * Dependencies are injected (repositories, clock, config) so the rules — in
 * particular the hourly rate limit — are unit tested with a fake clock.
 */
const { ValidationError, NotFoundError, AppError, RateLimitError, ForbiddenError } = require('../lib/errors');
const { toId } = require('../lib/validation');
const { NO_BLOCKS } = require('./safetyService');

const PREVIEW_LENGTH = 120;
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());

class MessageService {
  /**
   * @param {object} deps
   * @param {import('../repositories/messageRepository').MessageRepository} deps.messages
   * @param {import('../repositories/profileRepository').ProfileRepository} deps.profiles
   * @param {import('../repositories/listingRepository').ListingRepository} deps.listings
   * @param {{now:() => number}} deps.clock
   * @param {{messaging:{maxLength:number, maxPerWindow:number, windowMs:number}}} deps.config
   * @param {import('./safetyService').SafetyService} [deps.safety]
   */
  constructor({ messages, profiles, listings, clock, config, safety = NO_BLOCKS }) {
    this.safety = safety;
    this.messages = messages;
    this.profiles = profiles;
    this.listings = listings;
    this.clock = clock;
    this.limits = config.messaging;
  }

  /** Trim and check the body: 1 to maxLength characters. */
  validateBody(body) {
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text) throw new ValidationError({ body: 'Write a message before sending.' });
    if (text.length > this.limits.maxLength) {
      throw new ValidationError({ body: `Messages can be at most ${this.limits.maxLength.toLocaleString('en-US')} characters.` });
    }
    return text;
  }

  /**
   * US-8 rate limit: at most `maxPerWindow` messages in any rolling window.
   * The error says how long until the oldest message in the window expires.
   */
  enforceRateLimit(senderId) {
    const now = this.clock.now();
    const recent = this.messages.sentSince(senderId, now - this.limits.windowMs);
    if (recent.length < this.limits.maxPerWindow) return;
    const retryMs = recent[0] + this.limits.windowMs - now;
    const minutes = Math.max(1, Math.ceil(retryMs / 60000));
    throw new RateLimitError(
      `You've sent ${this.limits.maxPerWindow} messages in the last hour. You can send more in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      Math.max(1, Math.ceil(retryMs / 1000)),
    );
  }

  /**
   * US-10: a blocked user can't message me (and I can't message someone I
   * blocked). The error doesn't say which side blocked, so a blocked user
   * can't confirm they were blocked.
   */
  assertCanMessage(senderId, recipientId) {
    if (this.safety.isEitherBlocked(senderId, recipientId)) {
      throw new ForbiddenError("You can't message this musician.", 'BLOCKED');
    }
  }

  /** US-8: send a message to another musician (starts or continues a conversation). */
  send(senderId, { recipientId, body, listingId } = {}) {
    const id = toId(recipientId);
    if (!id) throw new ValidationError({ recipientId: 'Choose who to message.' });
    if (id === senderId) throw new ValidationError({ recipientId: "You can't message yourself." });
    if (!this.profiles.findByUserId(senderId)) {
      throw new AppError(409, 'PROFILE_REQUIRED', 'Create your profile first so musicians know who is messaging them.');
    }
    const recipient = this.profiles.findByUserId(id);
    if (!recipient) throw new NotFoundError('That musician could not be found.');

    const text = this.validateBody(body);

    // A message sent from a listing remembers it, so the band sees which listing it's about.
    let listing = null;
    if (listingId !== undefined && listingId !== null && listingId !== '') {
      const lid = toId(listingId);
      listing = lid ? this.listings.findById(lid) : null;
      if (!listing || listing.ownerId !== id) {
        throw new ValidationError({ listingId: 'That listing does not belong to this musician.' });
      }
    }

    this.assertCanMessage(senderId, id);
    this.enforceRateLimit(senderId);

    const now = this.clock.now();
    const { conversationId, messageId } = this.messages.addMessage({
      senderId,
      recipientId: id,
      body: text,
      listingId: listing ? listing.id : null,
      now,
    });
    return {
      conversationId,
      message: {
        id: messageId,
        body: text,
        fromMe: true,
        sentAt: iso(now),
        listing: listing ? { id: listing.id, title: listing.title } : null,
      },
    };
  }

  /** Load a conversation the user is part of, or 404 (never reveal other people's conversations). */
  requireParticipant(userId, conversationId) {
    const id = toId(conversationId);
    const conversation = id ? this.messages.findConversation(id) : null;
    if (!conversation || !conversation.userIds.includes(userId)) {
      throw new NotFoundError('That conversation could not be found.');
    }
    return conversation;
  }

  /** US-9: reply inside a conversation. Same rules as send() (length, rate limit, blocks). */
  reply(userId, conversationId, { body } = {}) {
    const conversation = this.requireParticipant(userId, conversationId);
    const otherId = conversation.userIds.find((u) => u !== userId);
    return this.send(userId, { recipientId: otherId, body });
  }

  otherUser(userId) {
    const profile = this.profiles.findByUserId(userId);
    return { id: userId, displayName: profile ? profile.displayName : 'Former member' };
  }

  /** US-10: whether the viewer can reply, and why not. */
  relationship(viewerId, otherId) {
    const { blockedByMe, blockedMe } = this.safety.status(viewerId, otherId);
    if (blockedByMe) {
      return { canReply: false, blockedByMe: true, blockReason: 'You blocked this musician. Unblock them in Settings to message them again.' };
    }
    if (blockedMe) return { canReply: false, blockedByMe: false, blockReason: "You can't reply to this conversation." };
    return { canReply: true, blockedByMe: false };
  }

  /** US-9: the inbox, most recent conversation first, with unread counts. */
  listConversations(userId) {
    return this.messages.listConversations(userId).map((c) => {
      const body = c.lastMessage.body;
      return {
        id: c.id,
        otherUser: c.otherUser,
        lastMessage: {
          preview: body.length > PREVIEW_LENGTH ? `${body.slice(0, PREVIEW_LENGTH).trimEnd()}…` : body,
          fromMe: c.lastMessage.senderId === userId,
          sentAt: iso(c.lastMessage.createdAt),
        },
        unreadCount: c.unreadCount,
        ...this.relationship(userId, c.otherUser.id),
      };
    });
  }

  /** US-9: open a conversation — returns messages oldest first and marks the other person's as read. */
  getConversation(userId, conversationId) {
    const conversation = this.requireParticipant(userId, conversationId);
    const otherId = conversation.userIds.find((u) => u !== userId);
    const markedRead = this.messages.markRead(conversation.id, userId, this.clock.now());
    return {
      id: conversation.id,
      otherUser: this.otherUser(otherId),
      markedRead,
      messages: this.messages.listMessages(conversation.id).map((m) => ({
        id: m.id,
        body: m.body,
        fromMe: m.senderId === userId,
        sentAt: iso(m.createdAt),
        readAt: iso(m.readAt),
        listing: m.listing,
      })),
      ...this.relationship(userId, otherId),
    };
  }

  /** For "Message" buttons: the existing conversation with someone, if there is one. */
  findConversationWith(userId, otherUserId) {
    const id = toId(otherUserId);
    if (!id || id === userId || !this.profiles.findByUserId(id)) {
      throw new NotFoundError('That musician could not be found.');
    }
    return {
      conversationId: this.messages.findConversationBetween(userId, id),
      otherUser: this.otherUser(id),
      ...this.relationship(userId, id),
    };
  }

  /** US-8: shown as a badge in the header on every page load. */
  unreadCount(userId) {
    return this.messages.unreadCount(userId);
  }
}

module.exports = { MessageService, PREVIEW_LENGTH };
