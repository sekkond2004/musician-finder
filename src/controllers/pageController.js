/**
 * Serves the HTML pages (the V in MVC). Pages are static; their JavaScript
 * calls the JSON API and renders the result. Signed-in pages are guarded on the
 * server and sent with Cache-Control: no-store, so after logout the back button
 * can't show them again (US-2).
 */
const path = require('node:path');
const { requirePageAuth } = require('../middleware');

function registerPageRoutes(router, { config }) {
  const page = (name) => (req, res) => res.sendFile(path.join(config.publicDir, name), { noStore: true });
  const guestOnly = (name) => (req, res) =>
    req.user ? res.redirect('/dashboard') : page(name)(req, res);

  router.get('/', page('index.html'));
  router.get('/register', guestOnly('register.html'));
  router.get('/login', guestOnly('login.html'));
  router.get('/dashboard', requirePageAuth, page('dashboard.html'));
  router.get('/profile/edit', requirePageAuth, page('profile-edit.html'));
  router.get('/search', requirePageAuth, page('search.html'));
  router.get('/musicians/:id', requirePageAuth, page('musician.html'));
  // Listings: fixed paths before /listings/:id so "new" and "mine" aren't read as ids.
  router.get('/listings', requirePageAuth, page('listings.html'));
  router.get('/listings/new', requirePageAuth, page('listing-edit.html'));
  router.get('/listings/mine', requirePageAuth, page('listings-mine.html'));
  router.get('/listings/:id', requirePageAuth, page('listing.html'));
  router.get('/listings/:id/edit', requirePageAuth, page('listing-edit.html'));
  router.get('/messages', requirePageAuth, page('inbox.html'));
  router.get('/messages/new', requirePageAuth, page('conversation.html'));
  router.get('/messages/:id', requirePageAuth, page('conversation.html'));
  router.get('/settings', requirePageAuth, page('settings.html'));
}

module.exports = { registerPageRoutes };
