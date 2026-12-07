/** US-6: create a listing (/listings/new) or edit one (/listings/:id/edit). */
(async function () {
  const form = document.getElementById('listing-form');
  const alertBox = document.getElementById('form-alert');
  const parts = window.location.pathname.split('/'); // ['', 'listings', 'new'] or ['', 'listings', '7', 'edit']
  const editingId = parts[3] === 'edit' ? parts[2] : null;

  const [me, opts, profileData] = await Promise.all([
    MF.loadMe(),
    MF.options(),
    MF.api('/api/profile').catch(() => ({ profile: null })),
  ]);
  if (!me) return;
  if (!profileData.profile) {
    document.getElementById('profile-required').hidden = false;
    return;
  }

  let listing = null;
  if (editingId) {
    try {
      ({ listing } = await MF.api(`/api/listings/${encodeURIComponent(editingId)}`));
      if (!listing.isOwner) throw new Error('Only the musician who posted this listing can edit it.');
    } catch (err) {
      form.hidden = false;
      form.querySelectorAll('div:not(.alert), fieldset').forEach((el) => (el.hidden = true));
      MF.setAlert(alertBox, err.message);
      return;
    }
    document.title = 'Edit listing — Musician Finder';
    document.getElementById('page-title').textContent = 'Edit your listing';
    document.getElementById('submit-btn').textContent = 'Save changes';
    document.getElementById('cancel-link').href = `/listings/${listing.id}`;
  }

  form.instrumentId.insertAdjacentHTML(
    'beforeend',
    opts.instruments.map((i) => `<option value="${i.id}">${MF.escape(i.name)}</option>`).join(''),
  );
  const selectedGenres = listing ? listing.genres.map((g) => String(g.id)) : [];
  document.getElementById('genre-checks').innerHTML = opts.genres
    .map(
      (g) =>
        `<label class="check"><input type="checkbox" name="genre-option" value="${g.id}"${
          selectedGenres.includes(String(g.id)) ? ' checked' : ''
        }> ${MF.escape(g.name)}</label>`,
    )
    .join('');

  if (listing) {
    form.title.value = listing.title;
    form.instrumentId.value = String(listing.instrument.id);
    form.zip.value = listing.zip;
    form.description.value = listing.description;
  } else {
    form.zip.value = profileData.profile.zip; // most bands rehearse near the poster
  }

  const counter = document.getElementById('description-count');
  const updateCount = () => (counter.textContent = `${form.description.value.length} / 1000`);
  form.description.addEventListener('input', updateCount);
  updateCount();
  form.hidden = false;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    MF.setAlert(alertBox, '');
    const body = {
      title: form.title.value,
      instrumentId: Number(form.instrumentId.value) || null,
      genreIds: [...form.querySelectorAll('input[name="genre-option"]:checked')].map((c) => Number(c.value)),
      zip: form.zip.value,
      description: form.description.value,
    };
    const button = document.getElementById('submit-btn');
    MF.setBusy(button, true, 'Saving…');
    try {
      const data = await MF.api(listing ? `/api/listings/${listing.id}` : '/api/listings', {
        method: listing ? 'PUT' : 'POST',
        body,
      });
      window.location.href = `${data.redirectTo}?saved=1`;
    } catch (err) {
      MF.setBusy(button, false);
      MF.setAlert(alertBox, err.message);
      MF.showFieldErrors(form, err.fields);
    }
  });
})();
