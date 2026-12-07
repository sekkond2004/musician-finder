/**
 * Controller for band listings (US-6, US-7). Turns HTTP requests into
 * ListingService calls; no business rules or SQL here.
 *
 * Route order matters: /api/listings/mine is registered before
 * /api/listings/:id so "mine" is never treated as an id.
 */
const { requireAuth } = require('../middleware');

function registerListingRoutes(router, { listingService }) {
  const noStore = (res) => res.setHeader('Cache-Control', 'no-store');

  router.get('/api/listings', requireAuth, (req, res) => {
    noStore(res);
    res.json(listingService.search(req.user.id, req.query));
  });

  router.get('/api/listings/mine', requireAuth, (req, res) => {
    noStore(res);
    res.json({ listings: listingService.listMine(req.user.id) });
  });

  router.post('/api/listings', requireAuth, async (req, res) => {
    const listing = await listingService.create(req.user.id, req.body);
    res.status(201).json({ listing, redirectTo: `/listings/${listing.id}` });
  });

  router.get('/api/listings/:id', requireAuth, (req, res) => {
    noStore(res);
    res.json({ listing: listingService.getListing(req.user.id, req.params.id) });
  });

  router.put('/api/listings/:id', requireAuth, async (req, res) => {
    const listing = await listingService.update(req.user.id, req.params.id, req.body);
    res.json({ listing, redirectTo: `/listings/${listing.id}` });
  });

  router.post('/api/listings/:id/close', requireAuth, (req, res) => {
    res.json({ listing: listingService.close(req.user.id, req.params.id) });
  });

  router.post('/api/listings/:id/reopen', requireAuth, (req, res) => {
    res.json({ listing: listingService.reopen(req.user.id, req.params.id) });
  });
}

module.exports = { registerListingRoutes };
