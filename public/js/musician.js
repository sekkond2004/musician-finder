(async function () {
  const id = window.location.pathname.split('/').pop();
  const errorBox = document.getElementById('load-error');
  if (new URLSearchParams(window.location.search).get('saved')) {
    document.getElementById('saved').hidden = false;
  }
  if (document.referrer && new URL(document.referrer).pathname === '/search') {
    document.getElementById('back-link').addEventListener('click', (e) => {
      e.preventDefault();
      history.back();
    });
  }

  const [me, opts] = await Promise.all([MF.loadMe(), MF.options()]);
  if (!me) return;

  let musician;
  try {
    ({ musician } = await MF.api(`/api/musicians/${encodeURIComponent(id)}`));
  } catch (err) {
    MF.setAlert(errorBox, err.message);
    return;
  }

  document.title = `${musician.displayName} — Musician Finder`;
  const avatar = document.getElementById('avatar');
  avatar.textContent = MF.initials(musician.displayName);
  avatar.style.background = MF.avatarColor(musician.id);
  document.getElementById('name').textContent = musician.displayName;
  document.getElementById('distance').textContent = musician.isOwnProfile
    ? 'This is your profile'
    : MF.distanceLabel(musician.distanceMiles);

  document.getElementById('instruments').innerHTML = musician.instruments
    .map((i) => `<div>${MF.escape(i.name)} <span class="skill">— ${MF.escape(MF.capitalize(i.skillLevel))}</span></div>`)
    .join('');
  document.getElementById('genres').innerHTML = musician.genres.length
    ? `<div class="tags">${musician.genres.map((g) => `<span class="tag">${MF.escape(g.name)}</span>`).join('')}</div>`
    : '<span class="muted">Not listed</span>';
  document.getElementById('availability').textContent = musician.availability.length
    ? musician.availability.map((a) => MF.availabilityLabel(opts, a)).join(', ')
    : 'Not listed';
  const bio = document.getElementById('bio');
  bio.textContent = musician.bio || 'No bio yet.';
  if (!musician.bio) bio.classList.add('muted');
  document.getElementById('links').innerHTML = musician.links.length
    ? musician.links
        .map((l) => `<div><a href="${MF.escape(l)}" target="_blank" rel="noopener noreferrer nofollow">${MF.escape(l)}</a></div>`)
        .join('')
    : '<span class="muted">None yet</span>';

  const actions = document.getElementById('actions');
  document.getElementById('blocked-notice').hidden = !musician.blockedByMe;
  if (musician.isOwnProfile) {
    actions.innerHTML = '<a class="btn btn-primary" href="/profile/edit">Edit profile</a>';
  } else {
    // US-5 / US-8: the Message button opens a conversation with this musician
    // (hidden while I have them blocked — US-10).
    if (!musician.blockedByMe) actions.innerHTML = `<a class="btn btn-primary" href="/messages/new?to=${musician.id}">Message ${MF.escape(
      musician.displayName.split(' ')[0],
    )}</a>`;
  }
  document.getElementById('profile').hidden = false;
  if (!musician.isOwnProfile) setUpSafety(musician, opts);
})();

/** US-10: block, unblock and report controls for another musician's profile. */
function setUpSafety(musician, opts) {
  const section = document.getElementById('safety');
  const notice = document.getElementById('safety-notice');
  const form = document.getElementById('report-form');
  const toggle = document.getElementById('report-toggle');
  const blockBtn = document.getElementById('block-btn');
  const reload = (message) => {
    sessionStorage.setItem('mf-safety-notice', message);
    window.location.reload();
  };

  form.reason.insertAdjacentHTML(
    'beforeend',
    opts.reportReasons.map((r) => `<option value="${MF.escape(r.key)}">${MF.escape(r.label)}</option>`).join(''),
  );
  blockBtn.hidden = musician.blockedByMe;
  form.block.closest('label').hidden = musician.blockedByMe;
  section.hidden = false;

  const pending = sessionStorage.getItem('mf-safety-notice');
  if (pending) {
    sessionStorage.removeItem('mf-safety-notice');
    MF.setAlert(notice, pending, 'success');
  }
  if (window.location.hash === '#safety') section.scrollIntoView();

  blockBtn.addEventListener('click', async () => {
    MF.setBusy(blockBtn, true);
    try {
      await MF.api('/api/blocks', { method: 'POST', body: { userId: musician.id } });
      reload(`You blocked ${musician.displayName}. You can unblock them any time in Settings.`);
    } catch (err) {
      MF.setBusy(blockBtn, false);
      MF.setAlert(notice, err.message, 'error');
    }
  });

  document.getElementById('unblock-btn').addEventListener('click', async (e) => {
    MF.setBusy(e.target, true);
    try {
      await MF.api(`/api/blocks/${musician.id}`, { method: 'DELETE' });
      reload(`${musician.displayName} is unblocked.`);
    } catch (err) {
      MF.setBusy(e.target, false);
      MF.setAlert(notice, err.message, 'error');
    }
  });

  const showForm = (show) => {
    form.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
    if (show) form.reason.focus();
  };
  toggle.addEventListener('click', () => showForm(form.hidden));
  document.getElementById('report-cancel').addEventListener('click', () => showForm(false));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('report-alert');
    MF.setAlert(alertBox, '');
    const submit = document.getElementById('report-submit');
    MF.setBusy(submit, true, 'Sending…');
    try {
      const result = await MF.api('/api/reports', {
        method: 'POST',
        body: {
          userId: musician.id,
          reason: form.reason.value,
          details: form.details.value,
          block: !musician.blockedByMe && form.block.checked,
        },
      });
      const message = `Thanks — your report was sent.${result.blocked ? ` ${musician.displayName} is blocked.` : ''}`;
      if (result.blocked && !musician.blockedByMe) reload(message);
      else {
        MF.setBusy(submit, false);
        form.reset();
        showForm(false);
        MF.setAlert(notice, message, 'success');
      }
    } catch (err) {
      MF.setBusy(submit, false);
      MF.setAlert(alertBox, err.message);
      MF.showFieldErrors(form, err.fields);
    }
  });
}
