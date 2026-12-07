/** Controller for blocking and reporting (US-10). */
const { requireAuth } = require('../middleware');

function registerSafetyRoutes(router, { safetyService }) {
  // Settings page: the people I've blocked.
  router.get('/api/blocks', requireAuth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ blocked: safetyService.listBlocked(req.user.id) });
  });

  router.post('/api/blocks', requireAuth, (req, res) => {
    res.status(201).json(safetyService.block(req.user.id, req.body.userId));
  });

  router.delete('/api/blocks/:userId', requireAuth, (req, res) => {
    res.json(safetyService.unblock(req.user.id, req.params.userId));
  });

  router.post('/api/reports', requireAuth, (req, res) => {
    const { userId, ...rest } = req.body;
    res.status(201).json(safetyService.report(req.user.id, userId, rest));
  });
}

module.exports = { registerSafetyRoutes };
