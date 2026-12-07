/**
 * Controller for messaging (US-8, US-9). Turns HTTP requests into
 * MessageService calls; no business rules or SQL here.
 */
const { requireAuth } = require('../middleware');

function registerMessageRoutes(router, { messageService }) {
  const noStore = (res) => res.setHeader('Cache-Control', 'no-store');

  // US-8: start (or continue) a conversation from a profile or listing.
  router.post('/api/messages', requireAuth, (req, res) => {
    const result = messageService.send(req.user.id, req.body);
    res.status(201).json({ ...result, redirectTo: `/messages/${result.conversationId}` });
  });

  router.get('/api/conversations', requireAuth, (req, res) => {
    noStore(res);
    res.json({
      conversations: messageService.listConversations(req.user.id),
      unreadCount: messageService.unreadCount(req.user.id),
    });
  });

  // Registered before /:id so "with" is never treated as an id.
  router.get('/api/conversations/with/:userId', requireAuth, (req, res) => {
    noStore(res);
    res.json(messageService.findConversationWith(req.user.id, req.params.userId));
  });

  router.get('/api/conversations/:id', requireAuth, (req, res) => {
    noStore(res);
    res.json({ conversation: messageService.getConversation(req.user.id, req.params.id) });
  });

  // US-9: reply inside a conversation.
  router.post('/api/conversations/:id/messages', requireAuth, (req, res) => {
    res.status(201).json(messageService.reply(req.user.id, req.params.id, req.body));
  });
}

module.exports = { registerMessageRoutes };
