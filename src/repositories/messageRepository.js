/**
 * Repository for conversations and messages (US-8, US-9). Every query is
 * parameterized. A conversation is stored once per pair of users, with the
 * smaller user id in user_low, so "Alice → Bob" and "Bob → Alice" share it.
 */
const { transaction } = require('../db/database');

const orderPair = (a, b) => (a < b ? [a, b] : [b, a]);

class MessageRepository {
  constructor(db) {
    this.db = db;
    this.findPairStmt = db.prepare('SELECT id FROM conversations WHERE user_low = ? AND user_high = ?');
    this.insertConversationStmt = db.prepare(
      'INSERT INTO conversations (user_low, user_high, created_at, last_message_at) VALUES (?, ?, ?, ?)',
    );
    this.touchStmt = db.prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?');
    this.insertMessageStmt = db.prepare(
      'INSERT INTO messages (conversation_id, sender_id, listing_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    this.findConversationStmt = db.prepare(
      'SELECT id, user_low, user_high, created_at, last_message_at FROM conversations WHERE id = ?',
    );
    this.sentSinceStmt = db.prepare(
      'SELECT created_at FROM messages WHERE sender_id = ? AND created_at > ? ORDER BY created_at ASC',
    );
    this.messagesStmt = db.prepare(
      `SELECT m.id, m.sender_id, m.body, m.created_at, m.read_at, m.listing_id, l.title AS listing_title
         FROM messages m LEFT JOIN listings l ON l.id = m.listing_id
        WHERE m.conversation_id = ? ORDER BY m.id ASC`,
    );
    this.markReadStmt = db.prepare(
      'UPDATE messages SET read_at = ? WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL',
    );
    this.unreadCountStmt = db.prepare(
      `SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
        WHERE (c.user_low = ? OR c.user_high = ?) AND m.sender_id <> ? AND m.read_at IS NULL`,
    );
    // Inbox: one row per conversation with the other user's name, the latest
    // message and this user's unread count, most recent conversation first.
    this.inboxStmt = db.prepare(
      `SELECT c.id, c.last_message_at,
              CASE WHEN c.user_low = :me THEN c.user_high ELSE c.user_low END AS other_id,
              p.display_name AS other_name,
              last.body AS last_body, last.sender_id AS last_sender_id, last.created_at AS last_created_at,
              (SELECT COUNT(*) FROM messages u
                WHERE u.conversation_id = c.id AND u.sender_id <> :me AND u.read_at IS NULL) AS unread
         FROM conversations c
         JOIN messages last ON last.id = (SELECT MAX(id) FROM messages WHERE conversation_id = c.id)
         LEFT JOIN profiles p ON p.user_id = (CASE WHEN c.user_low = :me THEN c.user_high ELSE c.user_low END)
        WHERE c.user_low = :me OR c.user_high = :me
        ORDER BY c.last_message_at DESC, c.id DESC`,
    );
  }

  findConversationBetween(userA, userB) {
    const row = this.findPairStmt.get(...orderPair(userA, userB));
    return row ? row.id : null;
  }

  findConversation(id) {
    const row = this.findConversationStmt.get(id);
    return row
      ? { id: row.id, userIds: [row.user_low, row.user_high], createdAt: row.created_at, lastMessageAt: row.last_message_at }
      : null;
  }

  /**
   * Add a message, creating the conversation if this is the pair's first
   * message. Runs in one transaction so a conversation never exists without
   * its first message.
   * @returns {{conversationId:number, messageId:number}}
   */
  addMessage({ senderId, recipientId, body, listingId = null, now }) {
    return transaction(this.db, () => {
      let conversationId = this.findConversationBetween(senderId, recipientId);
      if (!conversationId) {
        const [low, high] = orderPair(senderId, recipientId);
        conversationId = Number(this.insertConversationStmt.run(low, high, now, now).lastInsertRowid);
      } else {
        this.touchStmt.run(now, conversationId);
      }
      const messageId = Number(this.insertMessageStmt.run(conversationId, senderId, listingId, body, now).lastInsertRowid);
      return { conversationId, messageId };
    });
  }

  /** Send times (oldest first) of a user's messages after `since`, for the hourly limit. */
  sentSince(senderId, since) {
    return this.sentSinceStmt.all(senderId, since).map((r) => r.created_at);
  }

  listMessages(conversationId) {
    return this.messagesStmt.all(conversationId).map((r) => ({
      id: r.id,
      senderId: r.sender_id,
      body: r.body,
      createdAt: r.created_at,
      readAt: r.read_at,
      listing: r.listing_id ? { id: r.listing_id, title: r.listing_title } : null,
    }));
  }

  /** Mark every message the other person sent in this conversation as read. */
  markRead(conversationId, readerId, now) {
    return Number(this.markReadStmt.run(now, conversationId, readerId).changes);
  }

  unreadCount(userId) {
    return Number(this.unreadCountStmt.get(userId, userId, userId).n);
  }

  listConversations(userId) {
    return this.inboxStmt.all({ me: userId }).map((r) => ({
      id: r.id,
      lastMessageAt: r.last_message_at,
      otherUser: { id: r.other_id, displayName: r.other_name || 'Former member' },
      lastMessage: { body: r.last_body, senderId: r.last_sender_id, createdAt: r.last_created_at },
      unreadCount: Number(r.unread),
    }));
  }
}

module.exports = { MessageRepository };
