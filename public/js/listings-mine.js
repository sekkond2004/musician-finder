/** US-6: the signed-in user's listings, with quick close/reopen. */
(async function () {
  const listEl = document.getElementById('mine');
  const errorBox = document.getElementById('load-error');
  const me = await MF.loadMe();
  if (!me) return;

  function render(listings) {
    document.getElementById('empty').hidden = listings.length > 0;
    listEl.innerHTML = listings
      .map((l) =>
        MF.listingCard(l, {
          showStatus: true,
          actions: `<div class="actions">
            <a class="btn btn-secondary btn-small" href="/listings/${l.id}/edit">Edit</a>
            <button type="button" class="btn btn-secondary btn-small" data-id="${l.id}" data-action="${
              l.status === 'open' ? 'close' : 'reopen'
            }">${l.status === 'open' ? 'Close' : 'Reopen'}</button>
          </div>`,
        }),
      )
      .join('');
  }

  async function load() {
    try {
      const { listings } = await MF.api('/api/listings/mine');
      render(listings);
    } catch (err) {
      MF.setAlert(errorBox, err.message);
    }
  }

  listEl.addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-action]');
    if (!button) return;
    MF.setBusy(button, true);
    try {
      await MF.api(`/api/listings/${button.dataset.id}/${button.dataset.action}`, { method: 'POST' });
      await load();
    } catch (err) {
      MF.setBusy(button, false);
      MF.setAlert(errorBox, err.message);
    }
  });

  load();
})();
