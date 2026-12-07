/** US-6 / US-7: one listing, with owner controls (edit, close, reopen). */
(async function () {
  const id = window.location.pathname.split('/')[2];
  const errorBox = document.getElementById('load-error');
  const notice = document.getElementById('notice');
  const params = new URLSearchParams(window.location.search);
  if (params.get('saved')) MF.setAlert(notice, 'Listing saved. This is how other musicians see it.', 'success');

  const me = await MF.loadMe();
  if (!me) return;

  function render(listing) {
    document.title = `${listing.title} — Musician Finder`;
    const status = document.getElementById('status');
    status.className = `status-badge ${listing.status}`;
    status.textContent = listing.status === 'open' ? 'Open' : 'Closed';
    document.getElementById('posted').textContent =
      `Posted ${MF.formatDate(listing.postedAt)}` +
      (listing.closedAt ? ` · Closed ${MF.formatDate(listing.closedAt)}` : '');
    document.getElementById('title').textContent = listing.title;
    document.getElementById('distance').textContent = MF.distanceLabel(listing.distanceMiles);
    document.getElementById('instrument').textContent = listing.instrument.name;
    document.getElementById('genres').innerHTML = `<div class="tags">${listing.genres
      .map((g) => `<span class="tag">${MF.escape(g.name)}</span>`)
      .join('')}</div>`;
    document.getElementById('owner').innerHTML = listing.isOwner
      ? 'You'
      : `<a href="/musicians/${listing.owner.id}">${MF.escape(listing.owner.displayName)}</a>`;
    document.getElementById('description').textContent = listing.description;

    const actions = document.getElementById('actions');
    if (listing.isOwner) {
      actions.innerHTML =
        `<a class="btn btn-primary" href="/listings/${listing.id}/edit">Edit listing</a>` +
        (listing.status === 'open'
          ? '<button type="button" class="btn btn-secondary" id="toggle">Close listing</button>'
          : '<button type="button" class="btn btn-secondary" id="toggle">Reopen listing</button>');
      document.getElementById('toggle').addEventListener('click', async (e) => {
        const action = listing.status === 'open' ? 'close' : 'reopen';
        MF.setBusy(e.target, true);
        try {
          const data = await MF.api(`/api/listings/${listing.id}/${action}`, { method: 'POST' });
          MF.setAlert(
            notice,
            action === 'close' ? 'Listing closed. It no longer appears in search.' : 'Listing reopened.',
            'success',
          );
          render(data.listing);
        } catch (err) {
          MF.setBusy(e.target, false);
          MF.setAlert(errorBox, err.message);
        }
      });
    } else {
      // US-8: message the poster from the listing; the message remembers which listing it's about.
      actions.innerHTML =
        (listing.status === 'open'
          ? `<a class="btn btn-primary" href="/messages/new?to=${listing.owner.id}&listing=${listing.id}">Message ${MF.escape(
              listing.owner.displayName.split(' ')[0],
            )}</a>`
          : '') +
        `<a class="btn btn-secondary" href="/musicians/${listing.owner.id}">View ${MF.escape(
          listing.owner.displayName,
        )}'s profile</a>`;
    }
    document.getElementById('listing').hidden = false;
  }

  try {
    const { listing } = await MF.api(`/api/listings/${encodeURIComponent(id)}`);
    render(listing);
  } catch (err) {
    MF.setAlert(errorBox, err.message);
  }
})();
